"""The log of the panel's actions: who did what, with which result, and the way back."""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import UnsupportedStorageVersionError
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from ..const import DOMAIN

_LOGGER = logging.getLogger(__name__)

ACTION_LOG_FORMAT = "haghs-actions/1"
ACTION_LOG_VERSION = 1
# 2000 since Q8 (Deniz 2026-12-12): a bulk run writes one entry per element (up to 100), so 500 were five runs.
ACTION_LOG_MAX_ENTRIES = 2000
ACTION_LOG_MAX_AGE = timedelta(days=365)
# Actions whose effect stays until it is undone: the exclusion rows they created are "set in HAGHS".
_LASTING = {"ignore": "unignore", "disable": "enable"}

# `unknown`: an action HA went on with whose outcome nobody could follow and HA did not report (a backup the panel
# started while Home Assistant restarted, an update whose new version did not show); never written as a refusal or
# an error.
Result = Literal["ok", "refused", "error", "pending", "unknown"]
# What a pending entry can end as.
RESOLVED_RESULTS: frozenset[str] = frozenset({"ok", "error", "unknown"})


# The repairs of an unreadable action log (HAGHS's own repairs never count in the score, see
# `HaghsDataUpdateCoordinator._calc_repairs`). Two kinds with separate ids, so one never replaces the other:
# - "moved aside" (`action_log_unreadable`): one per kept file, its stamp in the id; only the user's confirmation
#   removes it (no restart, unblock, later block or entry removal does);
# - "actions are paused" (`action_log_unreadable_not_moved`, `action_log_newer_version`): one per entry; it goes as
#   soon as the log can be read again or the entry is deleted.
ACTION_LOG_UNREADABLE = "action_log_unreadable"
ACTION_LOG_UNREADABLE_NOT_MOVED = "action_log_unreadable_not_moved"
ACTION_LOG_NEWER_VERSION = "action_log_newer_version"
ACTION_LOG_PAUSED = "action_log_paused"
_PAUSE_REPAIRS = frozenset({ACTION_LOG_UNREADABLE_NOT_MOVED, ACTION_LOG_NEWER_VERSION})


def action_log_key(entry_id: str) -> str:
    return f"{DOMAIN}.actions.{entry_id}"


def action_log_issue_id(entry_id: str, aside_path: str) -> str:
    """The "moved aside" repair of one kept file: the stamp of its name (``….unreadable-<stamp>``) is in the id."""
    return f"{ACTION_LOG_UNREADABLE}_{entry_id}_{aside_path.rsplit('.unreadable-', 1)[-1]}"


def action_log_pause_issue_id(entry_id: str) -> str:
    """The "actions are paused" repair of one entry (not moved, newer version)."""
    return f"{ACTION_LOG_PAUSED}_{entry_id}"


class _UnreadableLog(Exception):
    """The stored log is there but is not a log this version wrote (not ``{"entries": [...]}``)."""


def _move_aside(path: str, stamp: str) -> str | None:
    """Rename the file to ``<path>.unreadable-<stamp>`` (never over an existing file); None when there is no file.

    Runs in the executor. Raises OSError when the file is there but cannot be moved.
    """
    if not os.path.exists(path):
        return None
    target = f"{path}.unreadable-{stamp}"
    number = 1
    while os.path.exists(target):
        number += 1
        target = f"{path}.unreadable-{stamp}-{number}"
    os.rename(path, target)
    return target


class ActionLog:
    """The last 2000 actions of one entry, nothing older than 365 days, kept in the entry's own Store.

    A log that loads but is not one this version wrote (wrong shape or type) is never overwritten: it is renamed
    aside with the date and time, a WARNING and a repair say so, and a new log starts. A log that stays unreadable
    in place blocks the log (`blocked`): it could not be renamed, it is of a newer HAGHS (a downgrade), or the read
    failed (I/O, permissions). Then nothing is written into it or over it, and every panel action is refused with
    ``log_unreadable`` until one more read finds it readable (`async_try_unblock`, Deniz 2026-12-11). Invalid JSON
    never gets here: Home Assistant's Store moves the file to ``.corrupt.<time>`` itself, raises its own repair and
    loads nothing, so the log starts empty.
    """

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._hass = hass
        self._entry_id = entry_id
        self._store: Store[dict[str, Any]] = Store(
            hass, ACTION_LOG_VERSION, action_log_key(entry_id)
        )
        self._entries: list[dict[str, Any]] = []
        # When this run wrote each entry's result (entry id -> time), in memory only: the panel history matches an
        # action to the first cycle that started after it finished (``ts`` is when it started).
        self.written_at: dict[str, datetime] = {}
        self._loaded = False
        # The file stays unreadable where it is: never write into it or over it, refuse every action.
        self._save_blocked = False
        self._load_lock = asyncio.Lock()  # two first reads at once load once

    @property
    def blocked(self) -> bool:
        """The log cannot be read in place (read error, newer version, not renamed): actions wait."""
        return self._save_blocked

    async def _async_read(self) -> list[Any]:
        """The stored entries (empty without a file); raises when the log cannot be used."""
        try:
            stored = await self._store.async_load()
        except (KeyError, TypeError) as err:
            # Valid JSON without Home Assistant's storage envelope (no "version" or "data", a list, null, a version
            # that is no number): Store fails on its own fields before HAGHS sees the content. It is a file HAGHS did
            # not write, not a failed read, so it is moved aside like any other content of the wrong shape.
            raise _UnreadableLog(f"no storage envelope: {type(err).__name__}: {err}") from err
        if stored is None:
            return []
        found = stored.get("entries") if isinstance(stored, dict) else None
        if not isinstance(found, list):
            raise _UnreadableLog(f"unexpected content: {type(stored).__name__}")
        return found

    async def async_try_unblock(self) -> bool:
        """One more read of a blocked log; True when it can be read now (writes go on), else it stays blocked.

        Quiet while it still fails (the first read already warned and raised the repair); a log that reads again
        lifts the block and its repair.
        """
        async with self._load_lock:
            if not self._save_blocked:
                return True
            try:
                entries = await self._async_read()
            except Exception:  # still unreadable: stays blocked, nothing renamed or written
                _LOGGER.debug("HAGHS: The panel action log still cannot be read", exc_info=True)
                return False
            self._entries = [e for e in entries if isinstance(e, dict)]
            self._prune(dt_util.utcnow())
            self._save_blocked = False
            self._delete_pause_repair()  # a "moved aside" notice from before stays until the user confirms it
            _LOGGER.info("HAGHS: The panel action log can be read again; panel actions go on")
            return True

    async def async_load(self) -> None:
        async with self._load_lock:
            if self._loaded:
                return
            entries: list[Any] = []
            try:
                entries = await self._async_read()
            except _UnreadableLog as err:  # content this version did not write: renamed aside
                await self._async_set_aside(err)
                entries = []
            except (
                UnsupportedStorageVersionError
            ) as err:  # a downgrade: the newer HAGHS needs the file again
                self._keep_newer(err)
                entries = []
            except Exception as err:  # a read error (I/O, permissions) never blocks the panel
                self._keep_in_place(err)
                entries = []
            else:
                # A clean read: a "paused" repair left from an earlier run (it is persistent) no longer applies. The
                # "moved aside" repair stays until the user confirms it: the new log may have no file yet, and its
                # clean read says nothing about the file that was kept.
                self._delete_pause_repair()
            self._entries = [e for e in entries if isinstance(e, dict)]
            self._prune(dt_util.utcnow())
            self._loaded = True

    def _delete_pause_repair(self) -> None:
        """Delete only this entry's "actions are paused" repair; a "moved aside" one has its own id and stays."""
        ir.async_delete_issue(self._hass, DOMAIN, action_log_pause_issue_id(self._entry_id))

    def _keep_newer(self, err: UnsupportedStorageVersionError) -> None:
        """Leave the log of a newer HAGHS in place, never write over it, warn and raise the repair."""
        self._save_blocked = True
        path = self._store.path
        _LOGGER.warning(
            "HAGHS: The panel action log was written by a newer HAGHS version (%s); it is kept as it is and"
            " panel actions are paused until it can be read again (update HAGHS): %s",
            err,
            path,
        )
        self._async_raise_issue(ACTION_LOG_NEWER_VERSION, {"store_path": path})

    def _keep_in_place(self, err: Exception) -> None:
        """A read that failed (I/O, permissions) may hit a good log: leave it where it is and never write over it."""
        self._save_blocked = True
        _LOGGER.warning(
            "HAGHS: The panel action log could not be read; it is kept as it is and panel actions are paused"
            " until it can be read again: %s",
            self._store.path,
            exc_info=err,
        )

    async def _async_set_aside(self, err: Exception) -> None:
        """Keep the unreadable file under a new name, warn, raise the repair; or stop saving when it cannot move."""
        path = self._store.path
        stamp = dt_util.utcnow().strftime("%Y%m%d-%H%M%S")
        try:
            moved = await self._hass.async_add_executor_job(_move_aside, path, stamp)
        except OSError as move_err:
            self._save_blocked = True
            _LOGGER.warning(
                "HAGHS: The panel action log could not be read and could not be moved aside (%s); it is kept"
                " as it is and panel actions are paused until it can be read again: %s",
                move_err,
                path,
                exc_info=err,
            )
            self._async_raise_issue(ACTION_LOG_UNREADABLE_NOT_MOVED, {"store_path": path})
            return
        if moved is None:  # nothing on disk to keep (the read failed without a file)
            _LOGGER.warning(
                "HAGHS: The panel action log could not be read; it starts empty", exc_info=err
            )
            return
        _LOGGER.warning(
            "HAGHS: The panel action log could not be read; it was moved aside to %s and a new log starts",
            moved,
            exc_info=err,
        )
        self._async_raise_issue(ACTION_LOG_UNREADABLE, {"aside_path": moved})

    def _async_raise_issue(self, translation_key: str, placeholders: dict[str, str]) -> None:
        issue_id = (
            action_log_pause_issue_id(self._entry_id)
            if translation_key in _PAUSE_REPAIRS
            else action_log_issue_id(self._entry_id, placeholders["aside_path"])
        )
        try:
            ir.async_create_issue(
                self._hass,
                DOMAIN,
                issue_id,
                is_fixable=True,
                is_persistent=True,
                severity=ir.IssueSeverity.WARNING,
                translation_key=translation_key,
                translation_placeholders=placeholders,
            )
        except Exception:  # the repair is a notice only; the panel keeps working
            _LOGGER.warning(
                "HAGHS: Could not raise the repair for the unreadable panel action log",
                exc_info=True,
            )

    def _prune(self, now: datetime) -> None:
        cutoff = now - ACTION_LOG_MAX_AGE
        kept = []
        for entry in self._entries:
            when = dt_util.parse_datetime(str(entry.get("ts", "")))
            # Unparsable or without a time zone (never written by HAGHS): dropped like an expired entry.
            if when is not None and when.tzinfo is not None and when >= cutoff:
                kept.append(entry)
        self._entries = kept[-ACTION_LOG_MAX_ENTRIES:]

    async def async_remove(self) -> None:
        self._entries = []
        if (
            not self._save_blocked
        ):  # a file kept for the user (not moved, newer version) stays on disk
            await self._store.async_remove()
        # "Actions are paused" no longer applies to a deleted entry; the "moved aside" notice stays with its file in
        # .storage until the user confirms it.
        self._delete_pause_repair()

    def entries(self) -> list[dict[str, Any]]:
        """Oldest first."""
        return list(self._entries)

    def payload(self) -> dict[str, Any]:
        """The log as the panel reads it (`haghs-actions/1`), oldest first."""
        return {"format": ACTION_LOG_FORMAT, "entries": self.entries()}

    def append(self, entry: dict[str, Any]) -> None:
        now = dt_util.utcnow()
        self._entries.append(entry)
        self._prune(now)
        self._note_written(entry.get("id"), now)
        self._delay_save()

    def _note_written(self, log_id: Any, now: datetime) -> None:
        if isinstance(log_id, str):
            self.written_at[log_id] = now
        kept = {entry.get("id") for entry in self._entries}
        self.written_at = {key: when for key, when in self.written_at.items() if key in kept}

    def _delay_save(self) -> None:
        """Save soon, unless the log cannot be read in place: a blocked file is never written over."""
        if not self._save_blocked:
            self._store.async_delay_save(lambda: {"entries": self._entries}, 1)

    def resolve(
        self, log_id: str, result: Result, *, after: Any = None, error_code: str | None = None
    ) -> bool:
        """Finish a ``pending`` entry (an update install or a backup that runs on after the action returned).

        Only a pending entry changes; returns whether one did. The entry keeps its id, time and ``before``. It ends
        as ``ok``, ``error`` or ``unknown``, nothing else.
        """
        if result not in RESOLVED_RESULTS:
            raise ValueError(f"A pending entry cannot end as {result!r}")
        for entry in self._entries:
            if entry.get("id") == log_id and entry.get("result") == "pending":
                entry.update(result=result, after=after, error_code=error_code)
                self._note_written(log_id, dt_util.utcnow())
                self._delay_save()
                return True
        return False

    def confirm_install(self, log_id: str, *, after: Any) -> bool:
        """Turn an update install that ended ``unknown`` into ``ok``: its entity reports the target version later
        (a later cycle, or after a restart). The only change a finished entry can get; a backup, an ``ok``, an
        ``error`` or any other entry stays as it is. Returns whether the entry changed.
        """
        for entry in self._entries:
            if (
                entry.get("id") == log_id
                and entry.get("action") == "install_update"
                and entry.get("result") == "unknown"
            ):
                entry.update(result="ok", after=after, error_code=None)
                self._delay_save()
                return True
        return False

    def active_targets(self) -> set[str]:
        """Targets whose last successful lasting action (ignore, disable) was not undone afterwards. An unignore
        undoes only the ignore of its own label (`after.label_id`), as `undo_of` matches it."""
        state: dict[tuple[str, str, str | None], bool] = {}
        undone_by = {undo: lasting for lasting, undo in _LASTING.items()}
        for entry in self._entries:
            if entry.get("result") != "ok":
                continue
            action = entry.get("action")
            target = entry.get("target")
            if not isinstance(target, str) or not isinstance(action, str):
                continue
            lasting = action if action in _LASTING else undone_by.get(action)
            if lasting is None:
                continue
            label = record_label(entry) if lasting == "ignore" else None
            state[(target, lasting, label)] = action in _LASTING
        return {target for (target, _lasting, _label), active in state.items() if active}

    def ignored_restarts(self) -> set[tuple[str, str]]:
        """The restart repairs (domain, issue_id) ignored in the panel and not counted again there since (v2.6.1)."""
        found: set[tuple[str, str]] = set()
        for entry in self._entries:
            if entry.get("result") != "ok":
                continue
            if entry.get("action") == "ignore_restart":
                found |= _repairs(entry.get("after"))
            elif entry.get("action") == "count_restart":
                found -= _repairs(entry.get("before"))
        return found


def _repairs(side: Any) -> set[tuple[str, str]]:
    """The repairs of a log entry's `before` or `after`."""
    listed = side.get("repairs") if isinstance(side, dict) else None
    return {
        (str(item.get("domain")), str(item.get("issue_id")))
        for item in (listed if isinstance(listed, list) else [])
        if isinstance(item, dict)
    }


def record_label(record: Mapping[str, Any]) -> str | None:
    """The label an ignore or unignore log entry wrote (its `after.label_id`), None without one."""
    after = record.get("after")
    return after.get("label_id") if isinstance(after, dict) else None


@dataclass
class _EntryWrites:
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    last_recalculate: datetime | None = None


DATA_ACTION_LOGS: HassKey[dict[str, ActionLog]] = HassKey(f"{DOMAIN}_panel_action_logs")
DATA_WRITES: HassKey[dict[str, _EntryWrites]] = HassKey(f"{DOMAIN}_panel_writes")


def writes_of(hass: HomeAssistant, entry_id: str) -> _EntryWrites:
    return hass.data.setdefault(DATA_WRITES, {}).setdefault(entry_id, _EntryWrites())


async def async_get_action_log(hass: HomeAssistant, entry_id: str) -> ActionLog:
    """The entry's action log, loaded once per process (it outlives entry reloads)."""
    logs = hass.data.setdefault(DATA_ACTION_LOGS, {})
    log = logs.get(entry_id)
    if log is None:
        log = logs[entry_id] = ActionLog(hass, entry_id)
    await log.async_load()
    return log


async def async_remove_action_log(hass: HomeAssistant, entry_id: str) -> None:
    """A deleted entry takes its action log with it, but never a file kept for the user.

    A log no panel command loaded in this run is loaded first, so a file of a newer HAGHS or one that could not be
    read or renamed is recognised and stays (an unusable one is renamed aside and stays under that name).
    """
    hass.data.get(DATA_WRITES, {}).pop(entry_id, None)
    log = hass.data.get(DATA_ACTION_LOGS, {}).pop(entry_id, None) or ActionLog(hass, entry_id)
    await log.async_load()
    await log.async_remove()
