"""Irreversible panel actions (SPEC items 11 to 13, package P7): delete entities and devices, install updates, back up.

Every command is admin only and runs through `actions.async_run_action`: the target is checked against the current
cycle and against Home Assistant's own rule for its UI; a call without the confirmation returns the preview the dialog
shows (`{ok: false, confirm_required: true, preview}`); the one call goes to Home Assistant's own API (the registries
as HA's config handlers use them, services with the admin's context so HA checks the admin itself); the action log
keeps what was done, for deletes everything that was removed.

Nothing here can be undone in Home Assistant: a deleted entity or device is gone (with its name, area, labels and
settings), an installed update has no downgrade (the backup made before is the way back), a backup stays until it is
deleted on HA's backup page. An update install and a backup run on after the command returned: their log entry stays
`pending` until HA's own call ends (an update until the entity reports the new version), and a Core update, which
restarts Home Assistant, is finished from the stored entry when the panel reads the snapshot after the restart.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from functools import partial
from typing import TYPE_CHECKING, Any

import attr
import voluptuous as vol
from homeassistant import loader
from homeassistant.components import websocket_api
from homeassistant.components.update import UpdateEntityFeature
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Context, Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from ..const import DOMAIN
from . import api
from .actions import ActionContext, ActionError, ActionLog, Result, async_run_action
from .removal import device_removal, entity_removable
from .snapshot import _name

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

_LOGGER = logging.getLogger(__name__)

ACTIONS: tuple[str, ...] = ("delete_entity", "delete_device", "install_update", "start_backup")
CONFIRM_DELETE = "delete"
CONFIRM_CORE = "core"
BACKUP_SETTINGS_PATH = "/config/backup/settings"
# How long a command waits for HA to start an install or a backup (a refusal comes at once), then answers `pending`.
INSTALL_START_WAIT = 30.0
BACKUP_START_WAIT = 5.0
# How long the log follows an install (after that the entry stays `pending`, the panel shows a hint) or a backup
# (after that its result is `unknown`).
INSTALL_TIMEOUT = 3600.0
BACKUP_TIMEOUT = 7200.0
# After HA's install call returned: how long the entity may take to report the new version.
VERSION_GRACE = 60.0
# After HA's backup call returned: how long its sensors and event entity may take to report the outcome.
BACKUP_EVIDENCE_GRACE = 30.0
# The backup integration's own entities (unique IDs as HA sets them): the two automatic-backup times and the
# automatic-backup event entity, whose last event (`completed` / `failed`, restored after a restart) HA writes for
# every backup it creates (components/backup/event.py, `AutomaticBackupEvent`).
_BACKUP_SUCCESS = "last_successful_automatic_backup"
_BACKUP_ATTEMPT = "last_attempted_automatic_backup"
_BACKUP_EVENT = "automatic_backup_event"
# How soon after the log entry HA records the attempt of the backup the panel started (it does so right at the start).
BACKUP_ATTEMPT_WINDOW = timedelta(minutes=1)

DATA_FOLLOWERS: HassKey[dict[str, asyncio.Task[None]]] = HassKey(f"{DOMAIN}_panel_followers")


# --- Home Assistant's rules (in removal.py, shared with the snapshot rows) -------------------------------------


def _removed_with_device(device: Any, config_entry_id: str, entity: er.RegistryEntry) -> bool:
    """Whether HA's entity registry removes the entity with the device (else it only drops the device link)."""
    if entity.config_entry_id != config_entry_id:
        return False
    subentry = getattr(entity, "config_subentry_id", None)
    if isinstance(getattr(device, "config_entry_id", None), str):
        return subentry == getattr(device, "config_subentry_id", None)
    subentries = getattr(device, "config_entries_subentries", None) or {}
    return subentry in subentries.get(config_entry_id, {None})


# --- Plans: what a delete would remove, recomputed for every call ----------------------------------------------


def _entity_row(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entry: er.RegistryEntry
) -> dict[str, Any]:
    facts = coord.cycle_zombies.get(entry.entity_id) or {}
    return {
        "kind": "entity",
        "entity_id": entry.entity_id,
        "name": _name(hass.states.get(entry.entity_id), entry, entry.entity_id),
        "unique_id": entry.unique_id,
        "platform": entry.platform,
        "device_id": entry.device_id,
        "disabled": entry.disabled_by is not None,
        "zombie": entry.entity_id in coord.cycle_zombies,
        "reason": facts.get("reason"),
        "since": facts.get("since"),
    }


def digest(items: Iterable[dict[str, Any]]) -> str:
    """`expected`: sha256 of what the dialog lists (kind and ID of every row, in the order shown)."""
    keys = [[item["kind"], item.get("entity_id") or item.get("device_id")] for item in items]
    return hashlib.sha256(json.dumps(keys, separators=(",", ":")).encode()).hexdigest()


@dataclass
class DeletePlan:
    """Rows in the dialog's order: the device first (device delete), then every entity that goes."""

    items: list[dict[str, Any]]
    unlinked: list[dict[str, Any]] = field(
        default_factory=list
    )  # stay, but lose the device (other integration)
    device: Any = None
    config_entry: ConfigEntry | None = None

    @property
    def expected(self) -> str:
        return digest([*self.items, *({**row, "kind": "unlink"} for row in self.unlinked)])

    def preview(self, action: str, target: str) -> dict[str, Any]:
        return {
            "action": action,
            "target": target,
            "items": self.items,
            "unlinked": self.unlinked,
            "count": sum(1 for item in self.items if item["kind"] == "entity"),
            "expected": self.expected,
            "confirm": CONFIRM_DELETE,
        }


def _require_result(coord: HaghsDataUpdateCoordinator) -> None:
    if not coord.data:
        raise ActionError("incomplete")


def _require_complete_cycle(coord: HaghsDataUpdateCoordinator) -> None:
    """A delete needs the zombie list of a complete cycle (the rule of Ignore and Disable): `incomplete` when the
    cycle failed, its zombie check waited for the start or the application pillar fell back."""
    _require_result(coord)
    if (
        coord.data.get("update_cycle_failed")
        or coord.cycle_zombies_deferred
        or "application" in coord.cycle_fallbacks
    ):
        raise ActionError("incomplete")


def _ignored_since_cycle(
    coord: HaghsDataUpdateCoordinator, entity_id: str, entry: er.RegistryEntry
) -> bool:
    """A zombie of the cycle that an ignore label or pattern excludes now (live registries): it was ignored since
    the cycle the user saw. Being disabled is no ignore here (a disabled entity of a device goes with it)."""
    found = coord.exclusion_for(entity_id, attr.evolve(entry, disabled_by=None))
    return found is not None


def entity_plan(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> DeletePlan:
    """One zombie entity HA would let its UI delete; raises the refusal otherwise."""
    _require_complete_cycle(coord)
    if entity_id not in coord.cycle_zombies:
        raise ActionError("not_a_zombie")
    entry = er.async_get(hass).async_get(entity_id)
    if entry is None:
        raise ActionError("changed")
    if _ignored_since_cycle(coord, entity_id, entry):
        raise ActionError("not_a_zombie")  # as Ignore and Disable: excluded since the cycle
    if not entity_removable(hass, entity_id):
        raise ActionError("not_removable", "still_provided")
    row = _entity_row(hass, coord, entry)
    device = dr.async_get(hass).async_get(entry.device_id) if entry.device_id else None
    row["device_name"] = (device.name_by_user or device.name) if device is not None else None
    return DeletePlan(items=[row])


def device_plan(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, device_id: str
) -> DeletePlan:
    """A device whose every enabled entity is a zombie and whose integration lets HA remove it."""
    _require_complete_cycle(coord)
    removal = device_removal(hass, device_id, coord.cycle_zombies)
    if any(
        _ignored_since_cycle(coord, entry.entity_id, entry)
        for entry in removal.entities
        if entry.entity_id in coord.cycle_zombies
    ):
        # One of its zombies (or the device, its parent or area) was ignored since the cycle.
        raise ActionError("not_a_zombie")
    device, config_entry = removal.device, removal.config_entry
    config_entry_id = config_entry.entry_id
    rows = sorted(removal.entities, key=lambda entry: entry.entity_id)
    items: list[dict[str, Any]] = [
        {
            "kind": "device",
            "device_id": device.id,
            "name": device.name_by_user or device.name,
            "integration": config_entry.domain,
            "integration_title": config_entry.title,
        }
    ]
    unlinked = []
    for entry in rows:
        (items if _removed_with_device(device, config_entry_id, entry) else unlinked).append(
            _entity_row(hass, coord, entry)
        )
    return DeletePlan(items=items, unlinked=unlinked, device=device, config_entry=config_entry)


@dataclass(frozen=True)
class UpdatePlan:
    entity_id: str
    title: str | None
    installed: str | None
    latest: str | None
    core: bool
    features: int

    def supports(self, feature: UpdateEntityFeature) -> bool:
        return bool(self.features & feature)

    def preview(self) -> dict[str, Any]:
        return {
            "action": "install_update",
            "target": self.entity_id,
            "title": self.title,
            "installed": self.installed,
            "latest": self.latest,
            "core": self.core,
            "installable": self.supports(UpdateEntityFeature.INSTALL),
            "supports_backup": self.supports(UpdateEntityFeature.BACKUP),
            "supports_progress": self.supports(UpdateEntityFeature.PROGRESS),
            "has_release_notes": self.supports(UpdateEntityFeature.RELEASE_NOTES),
            "confirm": CONFIRM_CORE if self.core else True,
        }


def update_plan(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> UpdatePlan:
    """A pending update HAGHS lists in this cycle (not ignored); `changed` when it is no longer there."""
    _require_result(coord)
    state = hass.states.get(entity_id)
    if entity_id not in coord.cycle_updates or state is None or state.state != "on":
        raise ActionError("changed")
    return UpdatePlan(
        entity_id=entity_id,
        title=state.attributes.get("title") or state.attributes.get("friendly_name"),
        installed=state.attributes.get("installed_version"),
        latest=state.attributes.get("latest_version"),
        core=entity_id == coord._detect_core_update_entity(),
        features=int(state.attributes.get("supported_features") or 0),
    )


# --- The snapshot hook -----------------------------------------------------------------------------------------


def enabled_actions(hass: HomeAssistant, context: api.EntryContext) -> set[str]:
    """Which of the four actions have a target in this cycle (the rows say which one). Also finishes the log entries
    of installs and backups whose follower a restart ended (a Core update always does)."""
    resolve_lost(hass, context.entry.entry_id, context.log)
    found: set[str] = set()
    if hass.services.has_service("backup", "create_automatic"):
        found.add("start_backup")
    coord = context.coordinator
    if coord is None or not coord.data:
        return found
    if any(_offers(entity_plan, hass, coord, entity_id) for entity_id in coord.cycle_zombies):
        found.add("delete_entity")
    ent_reg = er.async_get(hass)
    devices = {
        entry.device_id
        for entity_id in coord.cycle_zombies
        if (entry := ent_reg.async_get(entity_id)) is not None and entry.device_id
    }
    if any(_offers(device_plan, hass, coord, device_id) for device_id in devices):
        found.add("delete_device")
    for entity_id in coord.cycle_updates:
        if _offers(update_plan, hass, coord, entity_id) and update_plan(
            hass, coord, entity_id
        ).supports(UpdateEntityFeature.INSTALL):
            found.add("install_update")
            break
    return found


def _offers(plan: Callable[..., Any], *args: Any) -> bool:
    try:
        plan(*args)
    except ActionError:
        return False
    return True


# --- Followers: installs and backups run on after the command answered ------------------------------------------


def _followers(hass: HomeAssistant) -> dict[str, asyncio.Task[None]]:
    return hass.data.setdefault(DATA_FOLLOWERS, {})


async def _finish(
    hass: HomeAssistant,
    entry_id: str,
    log: ActionLog,
    log_id: str,
    result: Result,
    after: Any,
    error_code: str | None = None,
) -> None:
    if not log.resolve(log_id, result, after=after, error_code=error_code):
        return
    _LOGGER.info("HAGHS: Panel action %s finished (%s)", log_id, result)
    entry = hass.config_entries.async_get_entry(entry_id)
    coord = api._loaded_coordinator(entry) if entry is not None else None
    if coord is not None:
        await coord.async_request_refresh()


def _start_follower(
    hass: HomeAssistant, log_id: str, follow: Callable[[], Awaitable[None]]
) -> None:
    followers = _followers(hass)

    async def run() -> None:
        try:
            await follow()
        except asyncio.CancelledError:
            raise  # HA stops: the entry stays pending and is finished after the start
        except Exception:
            _LOGGER.exception("HAGHS: Following the panel action %s failed", log_id)
        finally:
            followers.pop(log_id, None)

    followers[log_id] = hass.async_create_background_task(run(), f"haghs panel follow {log_id}")


def _call_message(err: BaseException) -> dict[str, Any]:
    return {"message": str(err) or type(err).__name__}


async def _wait_version(hass: HomeAssistant, entity_id: str, version: str | None) -> str | None:
    """The installed version once it equals ``version`` (or what it is after `VERSION_GRACE`)."""
    reached = asyncio.Event()

    def installed() -> str | None:
        state = hass.states.get(entity_id)
        return state.attributes.get("installed_version") if state is not None else None

    @callback
    def changed(_event: Event[Any]) -> None:
        if installed() == version:
            reached.set()

    if installed() == version:
        return version
    unsub = async_track_state_change_event(hass, [entity_id], changed)
    try:
        async with asyncio.timeout(VERSION_GRACE):
            await reached.wait()
    except TimeoutError:
        pass
    finally:
        unsub()
    return installed()


async def _follow_install(
    hass: HomeAssistant,
    entry_id: str,
    log: ActionLog,
    log_id: str,
    task: asyncio.Task[Any],
    entity_id: str,
    version: str | None,
) -> None:
    try:
        await asyncio.wait_for(asyncio.shield(task), INSTALL_TIMEOUT)
    except TimeoutError:
        return  # stays pending; HA's install goes on
    except (HomeAssistantError, ValueError, Unauthorized) as err:
        await _finish(
            hass,
            entry_id,
            log,
            log_id,
            "error",
            {"version": version, **_call_message(err)},
            "ha_refused",
        )
        return
    except Exception as err:
        _LOGGER.warning("HAGHS: The update install of %s failed", entity_id, exc_info=True)
        await _finish(
            hass,
            entry_id,
            log,
            log_id,
            "error",
            {"version": version, **_call_message(err)},
            "error",
        )
        return
    installed = await _wait_version(hass, entity_id, version)
    after = {"version": version, "installed": installed}
    # HA's call returned without an error: ok once the entity reports the new version, else unknown (an error only
    # when HA's call failed, like a backup). A version that shows later turns it ok (`resolve_lost`).
    await _finish(hass, entry_id, log, log_id, "ok" if installed == version else "unknown", after)


async def _follow_backup(
    hass: HomeAssistant,
    entry_id: str,
    log: ActionLog,
    log_id: str,
    task: asyncio.Task[Any],
    started: datetime,
) -> None:
    """HA's call raised: error. It returned (HA returns also when the upload failed): what HA's backup entities
    report. Not over after `BACKUP_TIMEOUT`: unknown."""
    try:
        await asyncio.wait_for(asyncio.shield(task), BACKUP_TIMEOUT)
    except TimeoutError:
        await _finish(hass, entry_id, log, log_id, "unknown", None)
        return
    except (HomeAssistantError, ValueError, Unauthorized) as err:
        await _finish(hass, entry_id, log, log_id, "error", _call_message(err), "ha_refused")
        return
    except Exception as err:
        _LOGGER.warning("HAGHS: The backup started from the panel failed", exc_info=True)
        await _finish(hass, entry_id, log, log_id, "error", _call_message(err), "error")
        return
    outcome = await _wait_backup_outcome(hass, started)
    await _finish(
        hass, entry_id, log, log_id, outcome, None, "error" if outcome == "error" else None
    )


def _backup_entity(hass: HomeAssistant, domain: str, unique_id: str) -> str | None:
    """An entity of the backup integration, found through the entity registry (not by a fixed ID). A disabled one
    counts as absent: it never gets a state, so waiting for it would keep a lost backup pending for good."""
    for entry in er.async_get(hass).entities.values():
        if (
            entry.platform == "backup"
            and entry.domain == domain
            and entry.unique_id == unique_id
            and entry.disabled_by is None
        ):
            return entry.entity_id
    return None


def _state_time(hass: HomeAssistant, entity_id: str | None) -> datetime | None:
    state = hass.states.get(entity_id) if entity_id is not None else None
    if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return None
    return dt_util.parse_datetime(state.state)


def backup_outcome(hass: HomeAssistant, started: datetime) -> Result | None:
    """The result of the backup the panel started at ``started``, from HA's own backup entities; None while they
    are registered but not back yet (Home Assistant is starting)."""
    attempt_id = _backup_entity(hass, "sensor", _BACKUP_ATTEMPT)
    if attempt_id is not None and (
        (state := hass.states.get(attempt_id)) is None or state.state == STATE_UNAVAILABLE
    ):
        return None
    event_id = _backup_entity(hass, "event", _BACKUP_EVENT)
    event = hass.states.get(event_id) if event_id is not None else None
    failed_at = (
        _state_time(hass, event_id)
        if event is not None and event.attributes.get("event_type") == "failed"
        else None
    )
    return _lost_backup_result(
        started,
        _state_time(hass, attempt_id),
        _state_time(hass, _backup_entity(hass, "sensor", _BACKUP_SUCCESS)),
        failed_at,
    )


async def _wait_backup_outcome(hass: HomeAssistant, started: datetime) -> Result:
    """HA's backup entities update a moment after its call returned (its coordinator refreshes in a task): wait up
    to `BACKUP_EVIDENCE_GRACE` for ok or error, else unknown."""

    def decided() -> Result | None:
        outcome = backup_outcome(hass, started)
        return outcome if outcome in ("ok", "error") else None

    if (outcome := decided()) is not None:
        return outcome
    entity_ids = [
        entity_id
        for domain, unique_id in (
            ("sensor", _BACKUP_ATTEMPT),
            ("sensor", _BACKUP_SUCCESS),
            ("event", _BACKUP_EVENT),
        )
        if (entity_id := _backup_entity(hass, domain, unique_id)) is not None
    ]
    if not entity_ids:
        return "unknown"
    reached = asyncio.Event()

    @callback
    def changed(_event: Event[Any]) -> None:
        if decided() is not None:
            reached.set()

    unsub = async_track_state_change_event(hass, entity_ids, changed)
    try:
        async with asyncio.timeout(BACKUP_EVIDENCE_GRACE):
            await reached.wait()
    except TimeoutError:
        pass
    finally:
        unsub()
    return decided() or "unknown"


def resolve_lost(hass: HomeAssistant, entry_id: str, log: ActionLog) -> None:
    """Finish pending installs and backups nobody follows in this process (Home Assistant restarted meanwhile).

    An install is ok when the entity now reports the target version, unknown when it reports another one and no
    install runs (HA reported no failure) or when its entity is gone (removed or disabled); anything else stays
    pending (the entity is not back yet). An install
    that ended unknown turns ok once its entity reports the target version (later cycles, or after a restart). A
    backup as `backup_outcome` reads HA's backup entities: ok, error or unknown; pending only while those entities
    are not back yet (a disabled one counts as absent). Nothing else changes a finished entry. While the log cannot be read in place (`blocked`), it
    changes nothing: the entries are not known, and the file is never written over (Deniz 2026-12-11, P4 r2).
    """
    if log.blocked:
        return
    followers = _followers(hass)
    for record in log.entries():
        if record.get("id") in followers:
            continue
        result = record.get("result")
        if record.get("action") == "install_update" and result in ("pending", "unknown"):
            _resolve_install(hass, log, record)
        elif record.get("action") == "start_backup" and result == "pending":
            started = dt_util.parse_datetime(str(record.get("ts", "")))
            outcome = backup_outcome(hass, started) if started is not None else None
            if outcome is not None:
                log.resolve(
                    record["id"], outcome, error_code="error" if outcome == "error" else None
                )


def _resolve_install(hass: HomeAssistant, log: ActionLog, record: dict[str, Any]) -> None:
    """A pending install nobody follows: ok or unknown once its entity is back and not installing; unknown when its
    entity is gone (no state and no enabled registry entry: removed or disabled, so it never comes back with a
    state). An unknown one: ok once its entity reports the target version."""
    target = str(record.get("target"))
    state = hass.states.get(target)
    if state is None and record.get("result") == "pending":
        registered = er.async_get(hass).async_get(target)
        if registered is None or registered.disabled_by is not None:
            log.resolve(record["id"], "unknown", after=record.get("after"))
            return
    if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return
    version = (record.get("after") or {}).get("version")
    installed = state.attributes.get("installed_version")
    after = {"version": version, "installed": installed}
    if record.get("result") == "unknown":
        if (
            version is not None
            and installed == version
            and log.confirm_install(record["id"], after=after)
        ):
            _LOGGER.info(
                "HAGHS: Panel action %s finished (ok, the new version showed later)", record["id"]
            )
        return
    if state.attributes.get("in_progress") not in (None, False):
        return
    log.resolve(record["id"], "ok" if installed == version else "unknown", after=after)


def _lost_backup_result(
    started: datetime,
    attempt: datetime | None,
    success: datetime | None,
    failed_at: datetime | None,
) -> Result:
    """The result of a panel backup from HA's own reports. HA sets the attempt time when an automatic backup starts
    (backup/manager.py `async_initiate_backup`), the success time when one finished without errors, and fires a
    `failed` backup event when one fails (same file: the `CreateBackupEvent(... state=FAILED)` after a failed start
    or generation, and after a failed upload); the event entity keeps that last event over a restart.

    The run is the panel's own when the last attempt lies within `BACKUP_ATTEMPT_WINDOW` of the start. Ok only with
    proof: a success at or after that attempt. Error only when HA reported the failure: a `failed` event at or
    after that attempt. Everything else is unknown: no attempt since the start, a later automatic backup (a nightly
    success says nothing about the panel's run), or no report either way.

    HA writes the attempt time in whole seconds (its timestamp sensors use `isoformat(timespec="seconds")`), while
    the start carries microseconds: the start counts from its whole second, so an attempt in the same second is the
    panel's.
    """
    since = started.replace(microsecond=0)
    ours = attempt is not None and since <= attempt <= started + BACKUP_ATTEMPT_WINDOW
    if ours and success is not None and success >= attempt:
        return "ok"
    if ours and failed_at is not None and failed_at >= attempt:
        return "error"
    return "unknown"


# --- Commands --------------------------------------------------------------------------------------------------


async def _command(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    action: str,
    target: str | None,
    parts: Callable[
        [HaghsDataUpdateCoordinator, ActionContext],
        tuple[
            Callable[[ActionContext], Awaitable[None]],
            Callable[[ActionContext], bool],
            Callable[[ActionContext], dict[str, Any]],
            Callable[[ActionContext], Awaitable[None]],
        ],
    ],
) -> None:
    """Look up the entry, run the action through the write layer, answer, and start a follower if one is needed."""
    entry_context = await api.async_entry_context(hass, connection, msg)
    if entry_context is None:
        return
    coord = entry_context.coordinator
    assert coord is not None  # required loaded
    params = {key: value for key, value in msg.items() if key not in ("id", "type", "entry_id")}
    context = ActionContext(action=action, target=target, user_id=connection.user.id, params=params)
    check, confirmed, preview, execute = parts(coord, context)

    async def refresh() -> int:
        # The runner calls this once the `pending` entry is in the log. The follower is registered before the
        # recalculation is awaited, so a snapshot served meanwhile never takes the entry for a lost one.
        follow = context.extra.get("follow")
        if follow is not None and context.log_id is not None:
            _start_follower(
                hass,
                context.log_id,
                partial(
                    follow,
                    entry_id=entry_context.entry.entry_id,
                    log=entry_context.log,
                    log_id=context.log_id,
                ),
            )
        await coord.async_refresh()
        return coord.result_rev

    try:
        result = await async_run_action(
            hass,
            entry_id=entry_context.entry.entry_id,
            log=entry_context.log,
            context=context,
            check=check,
            confirmed=confirmed,
            preview=preview,
            execute=execute,
            refresh=refresh,
        )
    except ActionError as err:
        if err.code == "confirm_required":
            connection.send_result(
                msg["id"], {"ok": False, "confirm_required": True, "preview": err.preview}
            )
        else:
            connection.send_error(msg["id"], err.code, err.message or err.code)
        return
    connection.send_result(msg["id"], result)


def _delete_confirmed(context: ActionContext) -> bool:
    return context.params.get("confirm") == CONFIRM_DELETE and isinstance(
        context.params.get("expected"), str
    )


def _check_expected(context: ActionContext, plan: DeletePlan) -> None:
    """`changed` when a confirmed call names another list than the one the server finds now."""
    if _delete_confirmed(context) and context.params["expected"] != plan.expected:
        raise ActionError("changed")


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/delete_entity",
        vol.Required("entry_id"): str,
        vol.Required("entity_id"): str,
        vol.Optional("confirm"): vol.Any(bool, str),
        vol.Optional("expected"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_entity(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Remove one zombie entity from the entity registry (HA's `config/entity_registry/remove`)."""
    entity_id = msg["entity_id"]

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            plan = entity_plan(hass, coord, entity_id)
            _check_expected(ctx, plan)
            ctx.extra["plan"] = plan

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return ctx.extra["plan"].preview("delete_entity", entity_id)

        async def execute(ctx: ActionContext) -> None:
            plan: DeletePlan = ctx.extra["plan"]
            ctx.before = {"items": plan.items}
            er.async_get(hass).async_remove(entity_id)

        return check, _delete_confirmed, preview, execute

    await _command(hass, connection, msg, "delete_entity", entity_id, parts)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/delete_device",
        vol.Required("entry_id"): str,
        vol.Required("device_id"): str,
        vol.Optional("confirm"): vol.Any(bool, str),
        vol.Optional("expected"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_device(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Remove a device the way HA's device page does: the integration agrees, then the registry removes it."""
    device_id = msg["device_id"]

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            plan = device_plan(hass, coord, device_id)
            _check_expected(ctx, plan)
            ctx.extra["plan"] = plan

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return ctx.extra["plan"].preview("delete_device", device_id)

        async def execute(ctx: ActionContext) -> None:
            plan: DeletePlan = ctx.extra["plan"]
            config_entry = plan.config_entry
            assert config_entry is not None
            try:
                integration = await loader.async_get_integration(hass, config_entry.domain)
                component = await integration.async_get_component()
            except (ImportError, loader.IntegrationNotFound) as err:
                # The panel's own translated reason, no English text from here.
                raise ActionError("not_removable", "integration_missing") from err
            if not await component.async_remove_config_entry_device(
                hass, config_entry, plan.device
            ):
                raise ActionError("not_removable", "integration_refused")
            ctx.before = {"items": plan.items, "unlinked": plan.unlinked}
            dev_reg = dr.async_get(hass)
            if dev_reg.async_get(device_id) is None:
                return  # the integration removed it already, as HA allows
            if isinstance(getattr(plan.device, "config_entry_id", None), str):
                dev_reg.async_remove_device(device_id)  # HA 2026.11+: one config entry per device
            else:
                dev_reg.async_update_device(device_id, remove_config_entry_id=config_entry.entry_id)

        return check, _delete_confirmed, preview, execute

    await _command(hass, connection, msg, "delete_device", device_id, parts)


async def _started(
    hass: HomeAssistant, task: asyncio.Task[Any], wait: float, entity_id: str | None = None
) -> None:
    """Wait until HA's call ended, the update entity reports `in_progress`, or ``wait`` passed. Raises HA's refusal."""
    started = asyncio.Event()
    unsub: Callable[[], None] | None = None
    if entity_id is not None:

        @callback
        def changed(event: Event[Any]) -> None:
            new = event.data.get("new_state")
            if new is not None and new.attributes.get("in_progress") not in (None, False):
                started.set()

        unsub = async_track_state_change_event(hass, [entity_id], changed)
    waiter = asyncio.ensure_future(started.wait())
    try:
        await asyncio.wait({task, waiter}, timeout=wait, return_when=asyncio.FIRST_COMPLETED)
    finally:
        waiter.cancel()
        if unsub is not None:
            unsub()
    if not task.done():
        return
    if task.cancelled():
        # HA cancelled its own call (it stops): nothing runs. Not a CancelledError of this command, which would leave
        # the attempt unlogged and the command unanswered.
        raise ActionError("error")
    if (error := task.exception()) is not None:
        raise error


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/install_update",
        vol.Required("entry_id"): str,
        vol.Required("entity_id"): str,
        vol.Required("version"): str,
        vol.Optional("backup", default=False): bool,
        vol.Optional("confirm"): vol.Any(bool, str),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_install_update(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """`update.install` for a pending update HAGHS lists, with the admin's context; answers once HA started it."""
    entity_id = msg["entity_id"]
    version = msg["version"]
    backup = msg["backup"]
    user_id = connection.user.id

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            plan = update_plan(hass, coord, entity_id)
            if plan.latest != version:
                raise ActionError("changed")  # HA offers another version than the dialog showed
            ctx.extra["plan"] = plan

        def confirmed(ctx: ActionContext) -> bool:
            # Asked before `check` (the write layer decides first whether this call is an attempt), so Core is
            # recognised here directly, the same way `update_plan` does.
            confirm = ctx.params.get("confirm")
            core = entity_id == coord._detect_core_update_entity()
            return confirm == CONFIRM_CORE if core else confirm is True

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return {**ctx.extra["plan"].preview(), "backup": backup}

        async def execute(ctx: ActionContext) -> None:
            plan: UpdatePlan = ctx.extra["plan"]
            data: dict[str, Any] = {"entity_id": entity_id, "backup": backup}
            # HA refuses a version for entities without SPECIFIC_VERSION; without it HA installs the latest version,
            # which the check above compared with the one the dialog showed.
            if plan.supports(UpdateEntityFeature.SPECIFIC_VERSION):
                data["version"] = version
            ctx.before = {
                "title": plan.title,
                "installed": plan.installed,
                "latest": plan.latest,
                "core": plan.core,
                "backup": backup,
            }
            task = hass.async_create_background_task(
                hass.services.async_call(
                    "update", "install", data, blocking=True, context=Context(user_id=user_id)
                ),
                f"haghs panel install {entity_id}",
            )
            await _started(hass, task, INSTALL_START_WAIT, entity_id)
            ctx.after = {"version": version}
            ctx.result = "pending"

            ctx.extra["follow"] = partial(
                _follow_install, hass, task=task, entity_id=entity_id, version=version
            )

        return check, confirmed, preview, execute

    await _command(hass, connection, msg, "install_update", entity_id, parts)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/start_backup",
        vol.Required("entry_id"): str,
        vol.Optional("confirm"): vol.Any(bool, str),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_start_backup(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """`backup.create_automatic` (HA's admin service, automatic backup settings) with the admin's context."""
    user_id = connection.user.id

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            return None  # HA refuses itself (no backup integration, no location, a backup running)

        def confirmed(ctx: ActionContext) -> bool:
            return ctx.params.get("confirm") is True

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return {"action": "start_backup", "settings": BACKUP_SETTINGS_PATH, "confirm": True}

        async def execute(ctx: ActionContext) -> None:
            ctx.before = {"status": (coord.data or {}).get("backup_status")}
            started = dt_util.utcnow()  # HA records the attempt after this
            task = hass.async_create_background_task(
                hass.services.async_call(
                    "backup",
                    "create_automatic",
                    {},
                    blocking=True,
                    context=Context(user_id=user_id),
                ),
                "haghs panel backup",
            )
            await _started(hass, task, BACKUP_START_WAIT)
            ctx.result = "pending"

            ctx.extra["follow"] = partial(_follow_backup, hass, task=task, started=started)

        return check, confirmed, preview, execute

    await _command(hass, connection, msg, "start_backup", None, parts)


COMMANDS: tuple[Callable[..., Any], ...] = (
    ws_delete_entity,
    ws_delete_device,
    ws_install_update,
    ws_start_backup,
)
