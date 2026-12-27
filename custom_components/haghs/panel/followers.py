"""What runs on after the click: following an install or a backup to its real end, also across a restart."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from ..const import DATA_BOOT_TIME, DOMAIN
from . import api
from .action_log import ActionLog, Result

_LOGGER = logging.getLogger(__name__)
# After a start of Home Assistant: how long the entity of a running update, or the backup integration, may take to be
# back. Longer means that its integration does not load, and nobody can say how it ended.
LOST_WAIT = timedelta(hours=1)
# How long an update that ended `unknown` can still turn `ok`. A version that comes later came some other way.
CONFIRM_WINDOW = timedelta(days=1)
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


def start_follower(hass: HomeAssistant, log_id: str, follow: Callable[[], Awaitable[None]]) -> None:
    """Follow Home Assistant's own call for as long as it runs, however long that is. A restart ends the follower; the
    entry stays pending then and is finished after the start (`resolve_lost`)."""

    async def run() -> None:
        try:
            await follow()
        except asyncio.CancelledError:
            raise
        except Exception:
            _LOGGER.exception("HAGHS: Following the panel action %s failed", log_id)

    followers = _followers(hass)
    task = hass.async_create_background_task(run(), f"haghs panel follow {log_id}")
    if not task.done():  # it may be over before it waited for anything
        followers[log_id] = task
        task.add_done_callback(lambda _task: followers.pop(log_id, None))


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


async def follow_install(
    hass: HomeAssistant,
    entry_id: str,
    log: ActionLog,
    log_id: str,
    task: asyncio.Task[Any],
    entity_id: str,
    version: str | None,
) -> None:
    try:
        await asyncio.shield(task)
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


async def follow_backup(
    hass: HomeAssistant,
    entry_id: str,
    log: ActionLog,
    log_id: str,
    task: asyncio.Task[Any],
    started: datetime,
) -> None:
    """HA's call raised: error. It returned (HA returns also when the upload failed): what HA's backup entities
    report."""
    try:
        await asyncio.shield(task)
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
    event_id = _backup_entity(hass, "event", _BACKUP_EVENT)
    if any(
        entity_id is not None
        and ((state := hass.states.get(entity_id)) is None or state.state == STATE_UNAVAILABLE)
        for entity_id in (attempt_id, event_id)
    ):
        return None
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


def _waited(hass: HomeAssistant) -> bool:
    """Home Assistant runs for longer than `LOST_WAIT`: what is not back by now does not come back by waiting."""
    boot = hass.data.get(DOMAIN, {}).get(DATA_BOOT_TIME)
    return boot is not None and dt_util.utcnow() - boot > LOST_WAIT


def resolve_lost(hass: HomeAssistant, entry_id: str, log: ActionLog) -> bool:
    """Finish pending installs and backups nobody follows in this process (Home Assistant restarted meanwhile).

    An install is ok when the entity now reports the target version, unknown when it reports another one and no
    install runs (HA reported no failure) or when its entity is gone (removed or disabled); it stays pending while the
    entity is not back yet, at most for `LOST_WAIT`. An install that ended unknown turns ok once its entity reports the
    target version within `CONFIRM_WINDOW`. A backup as `backup_outcome` reads HA's backup entities: ok, error or
    unknown; pending only while those entities are not back yet (a disabled one counts as absent), at most for
    `LOST_WAIT` as well. Nothing else changes a finished entry. While the log cannot be read in place (`blocked`), it
    changes nothing: the entries are not known, and the file is never written over (Deniz 2026-12-11, P4 r2).

    Returns whether an entry changed, so an open panel can be told.
    """
    if log.blocked:
        return False
    changed = False
    followers = _followers(hass)
    for record in log.entries():
        if record.get("id") in followers:
            continue
        result = record.get("result")
        if record.get("action") == "install_update" and result in ("pending", "unknown"):
            changed |= _resolve_install(hass, log, record)
        elif record.get("action") == "start_backup" and result == "pending":
            started = dt_util.parse_datetime(str(record.get("ts", "")))
            outcome = backup_outcome(hass, started) if started is not None else None
            if outcome is None and _waited(hass):
                outcome = "unknown"
            if outcome is not None:
                changed |= log.resolve(
                    record["id"], outcome, error_code="error" if outcome == "error" else None
                )
    return changed


def _entity_gone(hass: HomeAssistant, entity_id: str) -> bool:
    """No enabled registry entry: removed or disabled, so it never comes back with a state."""
    registered = er.async_get(hass).async_get(entity_id)
    return registered is None or registered.disabled_by is not None


def _confirm_later(log: ActionLog, record: dict[str, Any], after: dict[str, Any]) -> bool:
    """An install that ended unknown: ok once its entity reports the target version, as long as that can be its doing."""
    started = dt_util.parse_datetime(str(record.get("ts", "")))
    if (
        after["version"] is None
        or after["installed"] != after["version"]
        or started is None
        or dt_util.utcnow() - started > CONFIRM_WINDOW
        or not log.confirm_install(record["id"], after=after)
    ):
        return False
    _LOGGER.info("HAGHS: Panel action %s finished (ok, the new version showed later)", record["id"])
    return True


def _resolve_install(hass: HomeAssistant, log: ActionLog, record: dict[str, Any]) -> bool:
    """A pending install nobody follows: ok or unknown once its entity is back and not installing; unknown when its
    entity is gone, or not back after `LOST_WAIT`. An unknown one: `_confirm_later`."""
    target = str(record.get("target"))
    state = hass.states.get(target)
    if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        if record.get("result") == "pending" and (
            _waited(hass) or (state is None and _entity_gone(hass, target))
        ):
            return log.resolve(record["id"], "unknown", after=record.get("after"))
        return False
    version = (record.get("after") or {}).get("version")
    installed = state.attributes.get("installed_version")
    after = {"version": version, "installed": installed}
    if record.get("result") == "unknown":
        return _confirm_later(log, record, after)
    if state.attributes.get("in_progress") not in (None, False):
        return False
    return log.resolve(record["id"], "ok" if installed == version else "unknown", after=after)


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
