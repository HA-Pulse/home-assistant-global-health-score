"""The panel's reversible actions (SPEC item 2, 3, 4; P4): recalculate, ignore, unignore, disable, enable.

Every command is for administrators only, takes the `entry_id` of a loaded HAGHS entry and runs through the one
write layer (`actions.async_run_action`: one write per entry at a time, rate limit for recalculate, target checked
against the current cycle, confirmation, one change through Home Assistant's own registry API, action log entry,
recalculation). Ignore and Disable work only on an entity of the current zombie set; Unignore and Enable only on
an entity whose single-entity exclusion row says so (label on the entity, disabled by the user). The writes are
the ones Home Assistant's own entity settings make (`config/entity_registry/update`): the entity's labels and its
`disabled_by`. Ignore without any ignore label creates the label `haghs_ignore` (the setup's own path) and adds it
to the ignore labels of this entry.

A call without `confirm: true` changes nothing and answers `{ok: false, code: "confirm_required", preview}` with
what the dialog shows. Refusals answer with the fixed error codes (SPEC D.2).
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING, Any

import attr
import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import RELOAD_AFTER_UPDATE_DELAY, ConfigEntry
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util

from ..config_flow import _ensure_default_label
from ..const import (
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_IGNORE_LABEL,
    CONF_IGNORE_LABELS,
    CONF_STALE_WATCH_LABELS,
    DEFAULT_IGNORE_LABEL_NAME,
    DOMAIN,
)
from ..coordinator import (
    DeviceEntry,
    available_devices_once,
    context_entity,
    zombie_domain,
    zombie_state,
)
from ..scoring import Change, apply_change, gain
from . import actions
from .actions import (
    ActionContext,
    ActionError,
    ActionLog,
    record_label,
    require_complete_cycle,
)
from .api import async_entry_context
from .snapshot import _area_id

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

_LOGGER = logging.getLogger(__name__)

PREVIEW_FORMAT = "haghs-action-preview/1"
# The actions this module offers; the snapshot's `actions_enabled` turns them on while the module is registered.
ACTIONS: tuple[str, ...] = ("recalculate", "ignore", "unignore", "disable", "enable")
# The options that name labels: a rollback never deletes a label one of them names.
_LABEL_OPTIONS: tuple[str, ...] = (
    CONF_IGNORE_LABELS,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_STALE_WATCH_LABELS,
    CONF_IGNORE_LABEL,
)
# Exclusion kinds whose entity row Unignore undoes (the label is on the entity itself).
_LABEL_KINDS = frozenset({"label", "conditional_label"})


def _refused(code: str, message: str | None = None) -> ActionError:
    return ActionError(code, message)


def _label_info(hass: HomeAssistant, label_id: str | None) -> dict[str, Any] | None:
    if label_id is None:
        return None
    label = lr.async_get(hass).async_get_label(label_id)
    return {"label_id": label_id, "name": label.name if label is not None else label_id}


def _configured_labels(hass: HomeAssistant, entry: ConfigEntry) -> list[str]:
    """The entry's ignore labels (not the conditional ones) that still exist, in their configured order."""
    options = {**entry.data, **entry.options}
    registry = lr.async_get(hass)
    return [
        label
        for label in options.get(CONF_IGNORE_LABELS) or []
        if isinstance(label, str) and registry.async_get_label(label) is not None
    ]


def _default_label_id(hass: HomeAssistant) -> str | None:
    """The existing label named like the default ignore label (what `_ensure_default_label` would reuse)."""
    for label_id, label in lr.async_get(hass).labels.items():
        if label.name.lower() == DEFAULT_IGNORE_LABEL_NAME.lower():
            return label_id
    return None


def _where(hass: HomeAssistant, reg_entry: er.RegistryEntry) -> dict[str, Any]:
    """Name, integration and area of the entity, as the dialog shows them."""
    state = hass.states.get(reg_entry.entity_id)
    name = (
        (state.attributes.get("friendly_name") if state is not None else None)
        or reg_entry.name
        or reg_entry.original_name
        or reg_entry.entity_id
    )
    device = dr.async_get(hass).async_get(reg_entry.device_id) if reg_entry.device_id else None
    area_id = _area_id(hass, reg_entry, device)  # older cores: the entity's area, else its device's
    area = ar.async_get(hass).async_get_area(area_id) if area_id else None
    return {
        "name": str(name),
        "integration": reg_entry.platform,
        "area_name": area.name if area is not None else None,
    }


def available_devices_now(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, now: datetime
) -> Callable[[], set[DeviceEntry]]:
    """The devices with a sibling that vouches (#316) as the zombie check sees them at `now` (its regular grace):
    computed on the first call only, so one preview builds them at most once and only when an unavailable button or
    an `unknown` configuration entity (b6) needs them."""

    def recently_changed(sibling: State) -> bool:
        return coord._within_regular_grace(sibling, now)

    return available_devices_once(hass, er.async_get(hass), recently_changed)


def _would_count(
    hass: HomeAssistant,
    coord: HaghsDataUpdateCoordinator,
    entity_id: str,
    available_devices: Callable[[], set[DeviceEntry]] | None = None,
    now: datetime | None = None,
) -> bool | None:
    """Whether the entity would count as a zombie without its exclusion (as the Excluded row's chip says).

    A bulk preview passes one `now` and one `available_devices_now` for all its rows; a single preview gets its
    own. The target's grace and its siblings' use the same `now`."""
    if not zombie_domain(entity_id.split(".", 1)[0]):
        return False  # a pending update (the Core lag row) is never a zombie
    state = hass.states.get(entity_id)
    if state is None:
        return None  # a disabled entity has no state: unknown until it runs again
    now = now or dt_util.utcnow()
    reg_entry = er.async_get(hass).async_get(entity_id)
    return (
        zombie_state(state.domain, state.state)  # the zombie check's own state rule
        and coord._past_grace(state, now)
        and "integration_health" not in entity_id
        # A context button (#316) or configuration entity (b6) of a working device; the device pass runs only for an
        # unavailable button or an `unknown` configuration entity.
        and not context_entity(
            state,
            reg_entry,
            available_devices
            if available_devices is not None
            else available_devices_now(hass, coord, now),
        )
    )


def _gain(coord: HaghsDataUpdateCoordinator, entity_ids: list[str]) -> dict[str, Any] | None:
    """What these zombies less bring (the score formula itself, as the group chip); None without complete
    inputs. One for the single dialogs, the eligible ones for a bulk preview (Q8): never a sum of single gains."""
    inputs = coord.score_inputs
    if not inputs.complete:
        return None
    change = Change.zombie_subset(
        len(entity_ids), coord.zombies_per_failed_entry(entity_ids, coord.cycle_failed_entries)
    )
    found = gain(inputs, change)
    return {
        "points": found.points,
        "score_before": inputs.score,
        "score_after": found.score_after,
        "application_before": inputs.application,
        "application_after": apply_change(inputs, change).application,
        "blocked_by": found.blocked_by,
        "blockers": list(found.blockers),
    }


def _preview(context: ActionContext, **fields: Any) -> dict[str, Any]:
    """Every preview has the same fields (None where a field does not apply)."""
    base: dict[str, Any] = {
        "format": PREVIEW_FORMAT,
        "action": context.action,
        "entity_id": context.target,
        "name": None,
        "integration": None,
        "area_name": None,
        "gain": None,
        "label": None,
        "labels": [],
        "create_label": None,
        "adds_ignore_label": False,
        "would_count": None,
        "still_excluded": None,
        "reload_after_s": None,
    }
    base.update(context.extra.get("where", {}))
    base.update(fields)
    return base


def _current_zombie(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> er.RegistryEntry:
    """The registry entry of a zombie of the current cycle that is still counted, else a refusal."""
    require_complete_cycle(coord)  # Ignore and Disable need a complete zombie list
    if entity_id not in coord.cycle_zombies:
        raise _refused("not_a_zombie")
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is None:
        # Without a registry entry Home Assistant keeps no labels or settings for the entity.
        raise _refused("ha_refused")
    if coord.exclusion_for(entity_id, reg_entry) is not None:
        raise _refused("not_a_zombie")  # excluded since the cycle (ignored or disabled meanwhile)
    return reg_entry


def _excluded_entity(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> tuple[er.RegistryEntry, Any]:
    """The registry entry and exclusion of an entity of a single-entity Excluded row, else `not_excluded`."""
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is None:
        raise _refused("not_excluded")
    state = hass.states.get(entity_id)
    # The Excluded list covers the zombie domains and pending updates (the Core lag row included).
    listed = zombie_domain(reg_entry.domain) or (
        reg_entry.domain == "update" and state is not None and state.state == "on"
    )
    found = coord.exclusion_for(entity_id, reg_entry) if listed else None
    if found is None:
        raise _refused("not_excluded")
    return reg_entry, found


def _last_lasting(
    log: ActionLog, action: str, target: str, label_id: str | None = None
) -> str | None:
    """The log id of the last successful `action` on `target` (what Unignore / Enable undo), if HAGHS made it.

    With `label_id` (Unignore) only an ignore of that label matches; ignores and unignores of another label on the
    same entity are about that other label and neither match nor end the search.
    """
    for record in reversed(log.entries()):
        if record.get("target") == target and record.get("result") == "ok":
            if (
                label_id is not None
                and record.get("action") in ("ignore", "unignore")
                and record_label(record) != label_id
            ):
                continue
            if record.get("action") == action:
                return record.get("id")
            if record.get("action") in ("ignore", "unignore", "disable", "enable"):
                return None
    return None


def _label_in_use(hass: HomeAssistant, label_id: str) -> bool:
    """Whether an entity, device or area carries the label, or an option of a HAGHS entry names it."""
    if er.async_entries_for_label(er.async_get(hass), label_id):
        return True
    if dr.async_entries_for_label(dr.async_get(hass), label_id):
        return True
    if ar.async_entries_for_label(ar.async_get(hass), label_id):
        return True
    return any(
        label_id in _option_labels({**entry.data, **entry.options})
        for entry in hass.config_entries.async_entries(DOMAIN)
    )


def _option_labels(options: dict[str, Any]) -> set[str]:
    """Every label a HAGHS option names: the ignore labels, the conditional ignore labels (the labels of the
    label-and-helper pair), the stale watch labels and the legacy single ignore label."""
    found: set[str] = set()
    for key in _LABEL_OPTIONS:
        value = options.get(key)
        if isinstance(value, str):
            found.add(value)
        elif isinstance(value, (list, tuple, set)):
            found.update(item for item in value if isinstance(item, str))
    return found


def _registered(registry: er.EntityRegistry, entity_id: str) -> er.RegistryEntry:
    """The entry the check found; gone since the check means the list changed."""
    reg_entry = registry.async_get(entity_id)
    if reg_entry is None:
        raise _refused("changed")
    return reg_entry


# --- The actions ------------------------------------------------------------------------------------------------


class _Action:
    """check / preview / execute of one action; `run` hands them to the write layer."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        coord: HaghsDataUpdateCoordinator,
        log: ActionLog,
        context: ActionContext,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.coord = coord
        self.log = log
        self.context = context
        self.options_changed = False

    async def check(self, context: ActionContext) -> None:
        raise NotImplementedError

    @staticmethod
    def confirmed(context: ActionContext) -> bool:
        """Only `confirm: true` writes; anything else (false, missing) answers with the preview."""
        return context.params.get("confirm") is True

    def preview(self, context: ActionContext) -> dict[str, Any]:
        return _preview(context)

    async def execute(self, context: ActionContext) -> None:
        raise NotImplementedError

    def result(self, result: dict[str, Any]) -> dict[str, Any]:
        return result

    async def refresh(self) -> int | None:
        if self.options_changed:
            return None  # the entry reloads with the new ignore labels and calculates then
        await self.coord.async_refresh()
        return self.coord.result_rev

    async def run(self) -> dict[str, Any]:
        result = await actions.async_run_action(
            self.hass,
            entry_id=self.entry.entry_id,
            log=self.log,
            context=self.context,
            check=self.check,
            confirmed=self.confirmed,
            preview=self.preview,
            execute=self.execute,
            refresh=self.refresh,
        )
        return self.result(result)


class _Recalculate(_Action):
    async def check(self, context: ActionContext) -> None:
        return None

    async def execute(self, context: ActionContext) -> None:
        return None  # the recalculation is the refresh that follows


class _Ignore(_Action):
    async def check(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        reg_entry = _current_zombie(self.hass, self.coord, entity_id)
        configured = _configured_labels(self.hass, self.entry)
        wanted = context.params.get("label_id")
        if wanted is not None and wanted not in configured:
            raise _refused("no_ignore_label")
        label_id = wanted or (configured[0] if configured else None)
        context.extra.update(
            where=_where(self.hass, reg_entry),
            configured=configured,
            label_id=label_id,
            create=label_id is None,
        )
        context.before = {"labels": sorted(reg_entry.labels)}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        configured = context.extra["configured"]
        label_id = context.extra["label_id"]
        create_label = None
        if context.extra["create"]:
            # No ignore label yet: an existing label named haghs_ignore is reused, else it is created.
            label_id = _default_label_id(self.hass)
            create_label = DEFAULT_IGNORE_LABEL_NAME if label_id is None else None
        return _preview(
            context,
            gain=_gain(self.coord, [str(context.target)]),
            label=_label_info(self.hass, label_id),
            labels=[_label_info(self.hass, label) for label in configured],
            create_label=create_label,
            adds_ignore_label=context.extra["create"],
        )

    def result(self, result: dict[str, Any]) -> dict[str, Any]:
        # True when the new ignore label reloads the entry: the panel updates after the reload, not now.
        return {**result, "reloading": self.options_changed}

    async def execute(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        registry = er.async_get(self.hass)
        label_id = context.extra["label_id"]
        created = False
        if context.extra["create"]:
            existed = _default_label_id(self.hass)
            label_id = _ensure_default_label(self.hass)
            if label_id is None:
                raise _refused("no_ignore_label")
            created = existed is None
        # Set once the entity's labels are written: what the rollback gives back.
        previous: set[str] | None = None
        try:
            current = set(_registered(registry, entity_id).labels)
            labels = current | {label_id}
            registry.async_update_entity(entity_id, labels=labels)
            previous = current
            after: dict[str, Any] = {"labels": sorted(labels), "label_id": label_id}
            if context.extra["create"]:
                # Second step of the same action: the label becomes an ignore label of this entry (the entry
                # reloads).
                raw = list({**self.entry.data, **self.entry.options}.get(CONF_IGNORE_LABELS) or [])
                ignore_labels = raw if label_id in raw else [*raw, label_id]
                context.before = {**context.before, "ignore_labels": raw}
                # True only when the options changed (and so the entry reloads); a stale id of a deleted
                # haghs_ignore that came back under the same id changes nothing, so the panel recalculates now.
                changed = self.hass.config_entries.async_update_entry(
                    self.entry, options={**self.entry.options, CONF_IGNORE_LABELS: ignore_labels}
                )
                self.options_changed = changed is True
                after.update(ignore_labels=ignore_labels, label_created=created)
        except Exception:
            # Nothing would exclude the entity by that label: what this action wrote goes back, and the action is
            # logged as refused or failed with its own error, as any other (a failed rollback only adds a WARNING).
            self._roll_back(entity_id, label_id, previous, created)
            raise
        context.after = after

    def _roll_back(
        self, entity_id: str, label_id: str, previous: set[str] | None, created: bool
    ) -> None:
        """Undo a failed Ignore: the entity gets its labels from before back, and a label this action created goes
        again while nothing else uses it. Never raises: the original error is what the action log records."""
        if previous is not None:
            try:
                er.async_get(self.hass).async_update_entity(entity_id, labels=previous)
            except Exception:
                _LOGGER.warning(
                    "HAGHS: The failed panel action ignore could not give %s its labels back; remove the"
                    " label %s from it by hand",
                    entity_id,
                    label_id,
                    exc_info=True,
                )
        if not created:
            return
        try:
            if not _label_in_use(self.hass, label_id):
                lr.async_get(self.hass).async_delete(label_id)
        except Exception:
            _LOGGER.warning(
                "HAGHS: The failed panel action ignore could not delete the label %s it created",
                label_id,
                exc_info=True,
            )


class _Unignore(_Action):
    async def check(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        reg_entry, found = _excluded_entity(self.hass, self.coord, entity_id)
        label_id = context.params["label_id"]
        if (
            found.kind not in _LABEL_KINDS
            or found.via != "entity"
            or found.label_id != label_id
            or label_id not in reg_entry.labels
        ):
            raise _refused("not_excluded")
        # What still excludes the entity once this label is gone: another ignore label on it, its device, parent
        # device or area (a pattern or a disabled entity would have made this row a different kind).
        without = attr.evolve(reg_entry, labels=set(reg_entry.labels) - {label_id})
        context.extra.update(
            where=_where(self.hass, reg_entry),
            label_id=label_id,
            remaining=self.coord.exclusion_for(entity_id, without),
        )
        context.before = {"labels": sorted(reg_entry.labels)}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        remaining = context.extra["remaining"]
        return _preview(
            context,
            label=_label_info(self.hass, context.extra["label_id"]),
            would_count=False
            if remaining is not None
            else _would_count(self.hass, self.coord, str(context.target)),
            still_excluded=None
            if remaining is None
            else {
                "kind": remaining.kind,
                "via": remaining.via,
                "label": _label_info(self.hass, remaining.label_id),
            },
        )

    async def execute(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        registry = er.async_get(self.hass)
        labels = set(_registered(registry, entity_id).labels) - {context.extra["label_id"]}
        registry.async_update_entity(entity_id, labels=labels)
        context.after = {"labels": sorted(labels), "label_id": context.extra["label_id"]}


class _Disable(_Action):
    async def check(self, context: ActionContext) -> None:
        reg_entry = _current_zombie(self.hass, self.coord, str(context.target))
        context.extra["where"] = _where(self.hass, reg_entry)
        context.before = {"disabled_by": None}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        return _preview(context, gain=_gain(self.coord, [str(context.target)]))

    async def execute(self, context: ActionContext) -> None:
        er.async_get(self.hass).async_update_entity(
            str(context.target), disabled_by=er.RegistryEntryDisabler.USER
        )
        context.after = {"disabled_by": er.RegistryEntryDisabler.USER.value}


class _Enable(_Action):
    async def check(self, context: ActionContext) -> None:
        reg_entry, found = _excluded_entity(self.hass, self.coord, str(context.target))
        if found.kind != "disabled_entity" or found.disabled_by != "user":
            raise _refused("not_excluded")
        # As Home Assistant's own entity settings: an entity of a disabled device or entry cannot be enabled
        # (HA 2026.11 would quietly mark it disabled by the device instead).
        device = (
            dr.async_get(self.hass).async_get(reg_entry.device_id) if reg_entry.device_id else None
        )
        if device is not None and device.disabled:
            raise _refused("device_disabled")
        config_entry = (
            self.hass.config_entries.async_get_entry(reg_entry.config_entry_id)
            if reg_entry.config_entry_id
            else None
        )
        if config_entry is not None and config_entry.disabled_by is not None:
            # As Home Assistant: not while its integration entry is disabled.
            raise _refused("ha_refused")
        # Home Assistant reloads the entity's integration entry about 30 s after enabling; without an entry
        # (or one that cannot unload) it needs a restart, as its own entity settings say.
        reload_after = (
            RELOAD_AFTER_UPDATE_DELAY
            if config_entry is not None and config_entry.supports_unload
            else None
        )
        context.extra.update(where=_where(self.hass, reg_entry), reload_after_s=reload_after)
        context.before = {"disabled_by": "user"}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        return _preview(context, reload_after_s=context.extra["reload_after_s"])

    async def execute(self, context: ActionContext) -> None:
        er.async_get(self.hass).async_update_entity(str(context.target), disabled_by=None)
        context.after = {"disabled_by": None}

    def result(self, result: dict[str, Any]) -> dict[str, Any]:
        return {**result, "reload_after_s": self.context.extra["reload_after_s"]}


_UNDO_OF = {"unignore": "ignore", "enable": "disable"}


async def _async_handle(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    action: str,
    kind: type[_Action],
) -> None:
    found = await async_entry_context(hass, connection, msg)
    if found is None:
        return
    target = msg.get("entity_id")
    params = {key: msg[key] for key in ("confirm", "label_id") if key in msg}
    if action == "recalculate":
        params["confirm"] = True  # changes no data: nothing to confirm
    undone = _UNDO_OF.get(action)
    context = ActionContext(
        action=action,
        target=target,
        user_id=connection.user.id if connection.user is not None else None,
        params=params,
        # An Unignore undoes only the ignore of its own label on the same entity (Enable has no label).
        undo_of=_last_lasting(found.log, undone, target, params.get("label_id"))
        if undone and target
        else None,
    )
    coordinator = found.coordinator
    if (
        coordinator is None
    ):  # async_entry_context requires a loaded entry; kept for the type checker
        connection.send_error(msg["id"], "not_loaded", "The HAGHS entry is not loaded")
        return
    runner = kind(hass, found.entry, coordinator, found.log, context)
    try:
        result = await runner.run()
    except ActionError as err:
        if err.code == "confirm_required":
            connection.send_result(
                msg["id"], {"ok": False, "code": "confirm_required", "preview": err.preview}
            )
            return
        connection.send_error(msg["id"], err.code, err.message or err.code)
        return
    connection.send_result(msg["id"], result)


def _command(action: str, kind: type[_Action], schema: dict[Any, Any]) -> Callable[..., Any]:
    @websocket_api.websocket_command(
        {
            vol.Required("type"): "haghs/recalculate"
            if action == "recalculate"
            else f"haghs/action/{action}",
            vol.Required("entry_id"): str,
            **schema,
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def handler(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        await _async_handle(hass, connection, msg, action, kind)

    handler.__name__ = handler.__qualname__ = f"ws_{action}"
    return handler


_CONFIRM = {vol.Optional("confirm", default=False): bool}
_ENTITY = {vol.Required("entity_id"): cv.entity_id}

ws_recalculate = _command("recalculate", _Recalculate, {})
ws_ignore = _command(
    "ignore", _Ignore, {**_ENTITY, vol.Optional("label_id"): cv.string, **_CONFIRM}
)
ws_unignore = _command(
    "unignore", _Unignore, {**_ENTITY, vol.Required("label_id"): cv.string, **_CONFIRM}
)
ws_disable = _command("disable", _Disable, {**_ENTITY, **_CONFIRM})
ws_enable = _command("enable", _Enable, {**_ENTITY, **_CONFIRM})

COMMANDS: tuple[Callable[..., Any], ...] = (
    ws_recalculate,
    ws_ignore,
    ws_unignore,
    ws_disable,
    ws_enable,
)
