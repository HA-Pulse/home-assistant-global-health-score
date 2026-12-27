"""Bulk actions of the panel (Q8): several zombies or Excluded rows in one confirmed run.

Two commands, administrators only, each with the `entry_id` of a loaded HAGHS entry:

- `haghs/action/bulk_preview` (read): for every selected element the single action's own check on the live state;
  eligible elements with their hash (`expected`), skipped ones with the fixed code. With the gain of the whole
  selection from the score formula itself (`gain(inputs, Change.zombie_subset(n))`, as the group chip), never a sum
  of single gains. Writes nothing and is not logged, as the single preview.
- `haghs/action/bulk` (write, a subscription): `actions.async_run_items` runs the elements in the order shown, each
  with the single action's own check and execute (`actions_api` for Ignore, Disable, Unignore, Enable; the delete
  plan of `actions_irreversible` for Delete) after comparing its hash; one log entry per element with the run's
  `bulk_id`; one calculation at the end. Unsubscribing (Stop, a closed tab, a lost connection) stops the run after
  the element in hand.

The actions: `ignore`, `disable` and `delete_entity` on zombies, `undo` on single-entity Excluded rows (Unignore
for a label on the entity, Enable for an entity the user disabled; decided per row). At most 100 elements per run,
25 for Delete. No new Home Assistant right or API: the same registry calls with the same checks as the singles.
Bulk Ignore without any ignore label gives the entities the default one and sets it up after the run (`new_label.py`).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from collections import deque
from collections.abc import Callable, Collection, Mapping
from typing import TYPE_CHECKING, Any

import attr
import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er
from homeassistant.util.hass_dict import HassKey

from ..const import DEFAULT_IGNORE_LABEL_NAME
from . import action_log, actions, api
from .action_log import ActionLog
from .action_parts import (
    LABEL_KINDS,
    Action,
    configured_labels,
    counts_after,
    excluded_entity,
    gain_of,
    label_info,
    last_lasting,
    place_of,
)
from .actions import ActionContext, ActionError
from .actions_api import UNDO_OF, DisableAction, EnableAction, IgnoreAction, UnignoreAction
from .irreversible_plans import CONFIRM_DELETE, entity_plan
from .new_label import NewIgnoreLabel

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

PREVIEW_FORMAT = "haghs-bulk-preview/1"
# The action this module offers; the snapshot's `actions_enabled.bulk` turns on while its command is registered.
ACTIONS: tuple[str, ...] = ("bulk",)
BULK_ACTIONS: tuple[str, ...] = ("ignore", "disable", "undo", "delete_entity")
LIMIT = 100  # one page of rows; a fifth of the action log at most per run would be 500 entries, now 2000
DELETE_LIMIT = 25  # a list someone really reads before an irreversible step
_SINGLE: dict[str, type[Action]] = {
    "ignore": IgnoreAction,
    "disable": DisableAction,
    "unignore": UnignoreAction,
    "enable": EnableAction,
}


# The runs of this Home Assistant session that started, per entry (the panel's `run_id`, fresh per confirmation):
# the same run once more (a client that subscribes anew after a reconnect sends the same message) is refused,
# never run again.
DATA_RUNS_STARTED: HassKey[dict[str, deque[str]]] = HassKey("haghs_panel_bulk_runs_started")
_RUNS_KEPT = 50
_RUN_ID = vol.All(str, vol.Match(r"^[0-9a-f]{32}$"))


def limit_of(action: str) -> int:
    return DELETE_LIMIT if action == "delete_entity" else LIMIT


def element_hash(action: str, reg_entry: er.RegistryEntry, label_id: str | None = None) -> str:
    """`expected` of one reversible element: sha256 of what its action depends on (as P7's `digest`). Ignore and
    Unignore include the label they write, so a changed ignore label between preview and run is `changed`."""
    disabled_by = reg_entry.disabled_by.value if reg_entry.disabled_by is not None else None
    parts: list[Any] = (
        [action, reg_entry.entity_id, label_id, sorted(reg_entry.labels)]
        if action in ("ignore", "unignore")
        else [action, reg_entry.entity_id, disabled_by]
    )
    return hashlib.sha256(json.dumps(parts, separators=(",", ":")).encode()).hexdigest()


def _undo_kind(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> tuple[str, str | None]:
    """The single action that undoes the Excluded row of one entity, with its label: Unignore for an ignore label
    on the entity itself, Enable for an entity the user disabled. Raises `not_excluded` for any other row."""
    _reg_entry, found = excluded_entity(hass, coord, entity_id)
    if found.kind in LABEL_KINDS and found.via == "entity" and found.label_id:
        return "unignore", found.label_id
    if found.kind == "disabled_entity" and found.disabled_by == "user":
        return "enable", None
    raise ActionError("not_excluded")


# One element of a finished Ignore or Disable run, for its undo: the single undo action, the run's own label
# (Ignore) and the log id it undoes.
type _RunRecord = tuple[str, str | None, str]


def _run_records(log: ActionLog, bulk_id: str) -> dict[str, _RunRecord]:
    """The ok Ignore and Disable elements of the run `bulk_id`, by target: what undoes each of them."""
    found: dict[str, _RunRecord] = {}
    for record in log.entries():
        if (
            record.get("bulk_id") == bulk_id
            and record.get("result") == "ok"
            and record.get("action") in ("ignore", "disable")
        ):
            undo = "unignore" if record["action"] == "ignore" else "enable"
            label = action_log.record_label(record) if undo == "unignore" else None
            found[str(record.get("target"))] = (undo, label, str(record.get("id")))
    return found


class _Bulk:
    """One bulk preview or run of one entry: the per-element context, check and execute. With `undo_of` (the
    records of one run, `_run_records`) an Undo takes back exactly that run: the run's own label, its log ids."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        coord: HaghsDataUpdateCoordinator,
        log: ActionLog,
        action: str,
        user_id: str | None,
        label_id: str | None,
        undo_of: dict[str, _RunRecord] | None = None,
    ) -> None:
        self.undo_of = undo_of
        self.hass = hass
        self.entry = entry
        self.coord = coord
        self.log = log
        self.action = action
        self.user_id = user_id
        self.label_id = label_id
        # The first ignore label of this entry, when there is none yet.
        self.new_label = (
            NewIgnoreLabel(hass, entry)
            if action == "ignore" and not configured_labels(hass, entry)
            else None
        )
        self.labelled = False  # an element of this run was written
        # One `now` and one device pass for the whole preview, only if a row needs it (#316).
        self.missing = coord.missing_now()

    def prepare(self, target: str) -> ActionContext:
        """The element's context as a single command builds it: its action, label and `undo_of`."""
        action, label_id = self.action, self.label_id
        if action == "undo" and self.undo_of is not None:
            undo, label, record_id = self.undo_of.get(target, ("unignore", None, ""))
            params = {"label_id": label} if label is not None else {}
            return ActionContext(
                action=undo,
                target=target,
                user_id=self.user_id,
                params=params,
                undo_of=record_id or None,
            )
        if action == "undo":
            try:
                action, label_id = _undo_kind(self.hass, self.coord, target)
            except ActionError:
                # No undoable row any more: logged under the action its registry entry would need (the check
                # refuses it with `not_excluded`).
                reg_entry = er.async_get(self.hass).async_get(target)
                action = "enable" if reg_entry is not None and reg_entry.disabled_by else "unignore"
                label_id = None
        params = {"label_id": label_id} if label_id is not None else {}
        undone = UNDO_OF.get(action)
        return ActionContext(
            action=action,
            target=target,
            user_id=self.user_id,
            params=params,
            undo_of=last_lasting(self.log, undone, target, label_id) if undone else None,
        )

    async def check(self, context: ActionContext) -> str:
        """The single action's own check against the live state; returns the element's hash, else refuses."""
        target = str(context.target)
        if context.action == "delete_entity":
            plan = entity_plan(self.hass, self.coord, target)
            context.extra["plan"] = plan
            return plan.expected
        if self.undo_of is not None:
            return await self._check_undo_of(context)
        if self.action == "undo" and _undo_kind(self.hass, self.coord, target)[0] != context.action:
            raise ActionError("not_excluded")
        if context.action == "unignore" and "label_id" not in context.params:
            raise ActionError("not_excluded")
        runner = _SINGLE[context.action](self.hass, self.entry, self.coord, self.log, context)
        await runner.check(context)
        if context.extra.get("create"):
            if self.new_label is None:  # every ignore label was deleted since the run began
                raise ActionError("no_ignore_label")
            context.extra.update(create=False, label_id=DEFAULT_IGNORE_LABEL_NAME)
        context.extra["runner"] = runner
        reg_entry = er.async_get(self.hass).async_get(target)
        if reg_entry is None:
            raise ActionError("changed")
        return element_hash(
            context.action, reg_entry, context.extra.get("label_id", context.params.get("label_id"))
        )

    async def _check_undo_of(self, context: ActionContext) -> str:
        """Undo of one run's element: its record must still be the element's last lasting action. Unignore removes
        the run's own label, never another ignore label HAGHS reports first; Enable is the single's check."""
        target = str(context.target)
        found = self.undo_of.get(target) if self.undo_of is not None else None
        if found is None:
            raise ActionError("not_excluded")
        undo, label, record_id = found
        if last_lasting(self.log, UNDO_OF[undo], target, label) != record_id:
            raise ActionError("not_excluded")
        runner = _SINGLE[undo](self.hass, self.entry, self.coord, self.log, context)
        if undo == "enable":
            await runner.check(context)
        else:
            reg_entry = er.async_get(self.hass).async_get(target)
            if reg_entry is None or label is None or label not in reg_entry.labels:
                raise ActionError("not_excluded")
            without = attr.evolve(reg_entry, labels=set(reg_entry.labels) - {label})
            context.extra.update(
                where=place_of(self.hass, reg_entry),
                label_id=label,
                remaining=self.coord.exclusions.find(target, without),
            )
            context.before = {"labels": sorted(reg_entry.labels)}
        context.extra["runner"] = runner
        reg_entry = er.async_get(self.hass).async_get(target)
        if reg_entry is None:
            raise ActionError("changed")
        return element_hash(undo, reg_entry, label)

    async def execute(self, context: ActionContext) -> None:
        if context.action == "delete_entity":
            context.before = {"items": context.extra["plan"].items}
            er.async_get(self.hass).async_remove(str(context.target))
            return
        if self.new_label is not None:
            context.extra["label_id"] = self.new_label.ensure()
        await context.extra["runner"].execute(context)
        self.labelled = True

    def settle_label(self) -> bool:
        """After the run: whether the entry reloads with its first ignore label."""
        return self.new_label is not None and self.new_label.settle(self.labelled)

    async def refresh(self) -> int | None:
        if self.settle_label():
            return None  # the entry calculates once it is back
        await self.coord.async_refresh()
        return self.coord.result_rev

    def row(self, context: ActionContext, expected: str) -> dict[str, Any]:
        """One eligible element as the preview lists it."""
        target = str(context.target)
        reg_entry = er.async_get(self.hass).async_get(target)
        zombie = self.coord.cycle.zombies.get(target)
        where = (
            place_of(self.hass, reg_entry)
            if reg_entry is not None
            else {"name": target, "integration": None, "area_name": None}
        )
        would_count = None
        if context.action == "unignore":
            would_count = (
                False
                if context.extra.get("remaining") is not None
                else counts_after(self.hass, self.coord, target, self.missing)
            )
        elif context.action == "enable":
            would_count = counts_after(self.hass, self.coord, target, self.missing)
        return {
            "entity_id": target,
            **where,
            "reason": zombie.reason if zombie is not None else None,
            "since": zombie.since.isoformat() if zombie is not None else None,
            "action": context.action,
            "label_id": context.params.get("label_id"),
            "expected": expected,
            "would_count": would_count,
            "reload_after_s": context.extra.get("reload_after_s"),
            "config_entry_id": reg_entry.config_entry_id if reg_entry is not None else None,
        }


def _skipped(hass: HomeAssistant, target: str, code: str, reason: str | None) -> dict[str, Any]:
    state = hass.states.get(target)
    reg_entry = er.async_get(hass).async_get(target)
    name = (state.attributes.get("friendly_name") if state is not None else None) or (
        reg_entry.name or reg_entry.original_name if reg_entry is not None else None
    )
    return {"entity_id": target, "name": str(name or target), "code": code, "reason": reason}


def _undo_targets(log: ActionLog, bulk_id: str) -> list[tuple[str, bool]]:
    """The elements of a finished Ignore or Disable run, in its order (the check refuses those undone or replaced
    since with `not_excluded`)."""
    return [(target, True) for target in _run_records(log, bulk_id)]


async def _preview(bulk: _Bulk, targets: list[tuple[str, bool]]) -> dict[str, Any]:
    """`haghs-bulk-preview/1`; raises `ActionError` when the whole selection is refused (a stopping code)."""
    hass, coord, action = bulk.hass, bulk.coord, bulk.action
    eligible: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    delete_items: list[dict[str, Any]] = []
    for target, open_ in targets:
        context = bulk.prepare(target)
        try:
            if not open_:
                raise ActionError("not_excluded")
            expected = await bulk.check(context)
        except ActionError as err:
            if err.code not in actions.BULK_ELEMENT_CODES:
                raise
            skipped.append(_skipped(hass, target, err.code, err.message))
            continue
        eligible.append(bulk.row(context, expected))
        if action == "delete_entity":
            delete_items.extend(context.extra["plan"].items)
    reversible_gain = action in ("ignore", "disable") and bool(eligible)
    enables = [row for row in eligible if row["action"] == "enable"]
    configured = configured_labels(hass, bulk.entry) if action == "ignore" else []
    label = label_info(hass, bulk.label_id or (configured[0] if configured else None))
    if bulk.new_label is not None:
        label = {"label_id": None, "name": DEFAULT_IGNORE_LABEL_NAME}
    return {
        "format": PREVIEW_FORMAT,
        "action": action,
        "limit": limit_of(action),
        "confirm": CONFIRM_DELETE if action == "delete_entity" else True,
        "eligible": eligible,
        "skipped": skipped,
        "gain": gain_of(coord, [row["entity_id"] for row in eligible]) if reversible_gain else None,
        "label": label if action == "ignore" else None,
        "adds_ignore_label": bulk.new_label is not None,
        "labels": [label_info(hass, label) for label in configured],
        "would_count": sum(1 for row in eligible if row["would_count"])
        if action == "undo"
        else None,
        "reload_integrations": len(
            {row["config_entry_id"] for row in enables if row["reload_after_s"]}
        ),
        "restart_needed": any(row["reload_after_s"] is None for row in enables),
        "delete": {"items": delete_items, "count": len(delete_items)}
        if action == "delete_entity"
        else None,
    }


def _bulk_for(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    found: api.EntryContext,
) -> _Bulk:
    coord = found.coordinator
    assert coord is not None  # async_entry_context requires a loaded entry
    undo_of_bulk = msg.get("undo_of_bulk")
    return _Bulk(
        hass,
        found.entry,
        coord,
        found.log,
        msg["action"],
        connection.user.id if connection.user is not None else None,
        msg.get("label_id"),
        _run_records(found.log, undo_of_bulk) if undo_of_bulk is not None else None,
    )


def _too_many(connection: websocket_api.ActiveConnection, msg: dict[str, Any], count: int) -> bool:
    """Delete takes at most 25 elements (the schema caps every action at 100): `invalid_format` above."""
    if count <= limit_of(msg["action"]):
        return False
    connection.send_error(
        msg["id"], websocket_api.ERR_INVALID_FORMAT, f"At most {limit_of(msg['action'])} elements"
    )
    return True


def _unique(targets: list[str]) -> list[str]:
    return list(dict.fromkeys(targets))


def _no_label_refusal(bulk: _Bulk) -> ActionError | None:
    """A chosen label must be one of the ignore labels."""
    if bulk.action != "ignore" or bulk.label_id is None:
        return None
    if bulk.label_id in configured_labels(bulk.hass, bulk.entry):
        return None
    return ActionError("no_ignore_label")


_TARGETS = vol.All([cv.entity_id], vol.Length(min=1, max=LIMIT))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/bulk_preview",
        vol.Required("entry_id"): str,
        vol.Required("action"): vol.In(BULK_ACTIONS),
        vol.Exclusive("targets", "selection"): _TARGETS,
        vol.Exclusive("undo_of_bulk", "selection"): cv.string,
        vol.Optional("label_id"): cv.string,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_bulk_preview(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """What a bulk run would do: eligible elements with their hash, skipped ones with their code, the gain."""
    undo_of_bulk = msg.get("undo_of_bulk")
    if ("targets" in msg) == (undo_of_bulk is not None) or (
        undo_of_bulk is not None and msg["action"] != "undo"
    ):
        connection.send_error(
            msg["id"], websocket_api.ERR_INVALID_FORMAT, "Either targets or undo_of_bulk"
        )
        return
    found = await api.async_entry_context(hass, connection, msg)
    if found is None:
        return
    if found.log.blocked and not await found.log.async_try_unblock():
        # As the single preview: nothing is checked while the action log cannot be read.
        connection.send_error(msg["id"], "log_unreadable", "log_unreadable")
        return
    targets = (
        _undo_targets(found.log, undo_of_bulk)
        if undo_of_bulk is not None
        else [(target, True) for target in _unique(msg["targets"])]
    )
    if _too_many(connection, msg, len(targets)):
        return
    bulk = _bulk_for(hass, connection, msg, found)
    try:
        if (refusal := _no_label_refusal(bulk)) is not None:
            raise refusal
        payload = await _preview(bulk, targets)
    except ActionError as err:
        connection.send_error(msg["id"], err.code, err.message or err.code)
        return
    connection.send_result(msg["id"], {**payload, "undo_of_bulk": undo_of_bulk})


def _not_to_run(
    msg: Mapping[str, Any], elements: int, runs_started: Collection[str]
) -> tuple[str, str] | None:
    """Why this run may not start, as (code, message)."""
    if elements > limit_of(msg["action"]):
        return websocket_api.ERR_INVALID_FORMAT, f"At most {limit_of(msg['action'])} elements"
    if msg["confirm"] != (CONFIRM_DELETE if msg["action"] == "delete_entity" else True):
        return "confirm_required", "confirm_required"
    if msg["run_id"] in runs_started:
        return "changed", "This run already ran; ask for a new preview"
    return None


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/bulk",
        vol.Required("entry_id"): str,
        vol.Required("action"): vol.In(BULK_ACTIONS),
        vol.Required("items"): vol.All(
            [{vol.Required("target"): cv.entity_id, vol.Required("expected"): cv.string}],
            vol.Length(min=1, max=LIMIT),
        ),
        vol.Optional("label_id"): cv.string,
        vol.Optional("undo_of_bulk"): cv.string,
        vol.Required("run_id"): _RUN_ID,
        vol.Optional("confirm", default=False): vol.Any(bool, str),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_bulk(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Run a confirmed bulk run as a subscription: events `started`, `item` per element, `done`.

    The stop flag is in `connection.subscriptions` before anything is awaited, so an unsubscribe or a closed
    connection always reaches the run; it then ends after the element in hand.
    """
    run = _Subscription(connection, msg["id"])
    try:
        await _start_bulk(hass, connection, msg, run)
    except ActionError as err:
        if run.accepted:  # never after the start: the runner reports through its events
            raise
        run.refuse(err.code, err.message or err.code)
    finally:
        # The run is over (or never started, also by an unexpected error before it): the subscription ends with it,
        # so a message sent again (a client that subscribes anew after a reconnect) is a new command that needs its
        # own confirmation, never this run going on.
        run.end()


class _Subscription:
    """The client's side of one bulk run: its stop flag, its events and its refusal."""

    def __init__(self, connection: websocket_api.ActiveConnection, message_id: int) -> None:
        self._connection = connection
        self._id = message_id
        self.stop = asyncio.Event()
        self.accepted = False
        connection.subscriptions[message_id] = self.stop.set

    def refuse(self, code: str, message: str) -> None:
        self.end()
        self._connection.send_error(self._id, code, message)

    def accept(self) -> None:
        self.accepted = True
        self._connection.send_result(self._id)

    def send(self, event: dict[str, Any]) -> None:
        self._connection.send_message(websocket_api.event_message(self._id, event))

    def end(self) -> None:
        self._connection.subscriptions.pop(self._id, None)


async def _start_bulk(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    run: _Subscription,
) -> None:
    """Check the confirmed run and run it to its end."""
    if "undo_of_bulk" in msg and msg["action"] != "undo":
        run.refuse(websocket_api.ERR_INVALID_FORMAT, "undo_of_bulk only with undo")
        return
    found = await api.async_entry_context(hass, connection, msg)
    if found is None:
        return
    expected: dict[str, str] = {}
    for item in msg["items"]:
        expected.setdefault(item["target"], item["expected"])
    runs_started = hass.data.setdefault(DATA_RUNS_STARTED, {}).setdefault(
        found.entry.entry_id, deque(maxlen=_RUNS_KEPT)
    )
    if (reason := _not_to_run(msg, len(expected), runs_started)) is not None:
        run.refuse(*reason)
        return
    bulk = _bulk_for(hass, connection, msg, found)
    if (refusal := _no_label_refusal(bulk)) is not None:
        run.refuse(refusal.code, refusal.code)
        return

    async def step(context: ActionContext) -> None:
        if await bulk.check(context) != expected[str(context.target)]:
            raise ActionError("changed")
        await bulk.execute(context)

    def accept() -> None:
        runs_started.append(msg["run_id"])  # past the gate: this run never starts again
        run.accept()

    await actions.async_run_items(
        hass,
        entry_id=found.entry.entry_id,
        log=found.log,
        targets=list(expected),
        prepare=bulk.prepare,
        step=step,
        loaded=lambda: api._loaded_coordinator(found.entry) is bulk.coord,
        refresh=bulk.refresh,
        accept=accept,
        send=run.send,
        cancelled=run.stop.is_set,
    )
    bulk.settle_label()  # the entry was unloaded meanwhile, so nothing was refreshed


COMMANDS: tuple[Callable[..., Any], ...] = (ws_bulk_preview, ws_bulk)
