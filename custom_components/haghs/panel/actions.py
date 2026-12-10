"""The one write layer of the panel (SPEC C) and its action log.

Every write the panel can make goes through `async_run_action`: admin, parameters and target checked against the
current cycle, confirmation, one call to Home Assistant's own API, an entry in the action log (also for refusals and
errors), a fresh calculation, and the result. P1b provides the runner and the log; the commands that use it come
with P4 (reversible) and P7 (irreversible).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from ..const import DOMAIN

_LOGGER = logging.getLogger(__name__)

ACTION_LOG_FORMAT = "haghs-actions/1"
ACTION_LOG_VERSION = 1
ACTION_LOG_MAX_ENTRIES = 500
ACTION_LOG_MAX_AGE = timedelta(days=365)
# Actions whose effect stays until it is undone: the exclusion rows they created are "set in HAGHS".
_LASTING = {"ignore": "unignore", "disable": "enable"}

Result = Literal["ok", "refused", "error", "pending"]
# Fixed error codes (SPEC D.2); the panel shows a translated text per code.
ERROR_CODES: tuple[str, ...] = (
    "not_found",
    "not_loaded",
    "incomplete",
    "invalid_format",
    "confirm_required",
    "not_a_zombie",
    "not_excluded",
    "not_removable",
    "device_disabled",
    "no_ignore_label",
    "changed",
    "rate_limited",
    "busy",
    "ha_refused",
    "error",
)


def action_log_key(entry_id: str) -> str:
    return f"{DOMAIN}.actions.{entry_id}"


class ActionError(Exception):
    """A refusal with one of the fixed codes; ``preview`` goes with ``confirm_required``."""

    def __init__(
        self, code: str, message: str | None = None, preview: Mapping[str, Any] | None = None
    ) -> None:
        if code not in ERROR_CODES:
            raise ValueError(f"unknown error code {code!r}")
        super().__init__(message or code)
        self.code = code
        self.message = message
        self.preview = dict(preview) if preview is not None else None


class ActionLog:
    """The last 500 actions of one entry, nothing older than 365 days, kept in the entry's own Store."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._store: Store[dict[str, Any]] = Store(
            hass, ACTION_LOG_VERSION, action_log_key(entry_id)
        )
        self._entries: list[dict[str, Any]] = []
        self._loaded = False
        self._load_lock = asyncio.Lock()  # two first reads at once load once

    async def async_load(self) -> None:
        async with self._load_lock:
            if self._loaded:
                return
            try:
                stored = await self._store.async_load()
            except Exception:  # an unreadable log must never block the panel; it starts empty
                _LOGGER.warning(
                    "HAGHS: The panel action log could not be read; it starts empty", exc_info=True
                )
                stored = None
            entries = stored.get("entries") if isinstance(stored, dict) else None
            self._entries = [e for e in entries or [] if isinstance(e, dict)]
            self._prune(dt_util.utcnow())
            self._loaded = True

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
        await self._store.async_remove()

    def entries(self) -> list[dict[str, Any]]:
        """Oldest first."""
        return list(self._entries)

    def payload(self) -> dict[str, Any]:
        """The log as the panel reads it (`haghs-actions/1`), oldest first."""
        return {"format": ACTION_LOG_FORMAT, "entries": self.entries()}

    def append(self, entry: dict[str, Any]) -> None:
        self._entries.append(entry)
        self._prune(dt_util.utcnow())
        self._store.async_delay_save(lambda: {"entries": self._entries}, 1)

    def active_targets(self) -> set[str]:
        """Targets whose last successful lasting action (ignore, disable) was not undone afterwards."""
        state: dict[str, bool] = {}
        for entry in self._entries:
            if entry.get("result") != "ok":
                continue
            action = entry.get("action")
            target = entry.get("target")
            if not isinstance(target, str):
                continue
            if action in _LASTING:
                state[target] = True
            elif action in _LASTING.values():
                state[target] = False
        return {target for target, active in state.items() if active}


@dataclass
class ActionContext:
    """What a single action works with; ``execute`` makes the one call to Home Assistant."""

    action: str
    target: str | None
    user_id: str | None
    params: dict[str, Any]
    before: Any = None
    after: Any = None
    undo_of: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class _EntryWrites:
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    last_recalculate: datetime | None = None


RECALCULATE_INTERVAL = timedelta(seconds=10)
DATA_ACTION_LOGS: HassKey[dict[str, ActionLog]] = HassKey(f"{DOMAIN}_panel_action_logs")
DATA_WRITES: HassKey[dict[str, _EntryWrites]] = HassKey(f"{DOMAIN}_panel_writes")


def _writes(hass: HomeAssistant, entry_id: str) -> _EntryWrites:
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
    """A deleted entry takes its action log with it."""
    hass.data.get(DATA_WRITES, {}).pop(entry_id, None)
    log = hass.data.get(DATA_ACTION_LOGS, {}).pop(entry_id, None)
    await (log or ActionLog(hass, entry_id)).async_remove()


async def async_run_action(
    hass: HomeAssistant,
    *,
    entry_id: str,
    log: ActionLog,
    context: ActionContext,
    check: Callable[[ActionContext], Awaitable[None]],
    confirmed: Callable[[ActionContext], bool],
    preview: Callable[[ActionContext], Mapping[str, Any]],
    execute: Callable[[ActionContext], Awaitable[None]],
    refresh: Callable[[], Awaitable[int]],
) -> dict[str, Any]:
    """Run one write: check, confirm, execute once, log, recalculate. Returns ``{ok, log_id, rev}``.

    Raises `ActionError` for every refusal (also logged, except the ``confirm_required`` preview); an unexpected
    exception is logged with its traceback and becomes ``error``. Only one write per entry runs at a time (``busy``
    otherwise); ``recalculate`` at most every 10 seconds (``rate_limited``). A recalculation that fails after a
    successful write leaves the write ``ok`` and returns ``rev`` None.
    """
    writes = _writes(hass, entry_id)

    def new_record() -> dict[str, Any]:
        return {
            "id": uuid.uuid4().hex,
            "ts": dt_util.utcnow().isoformat(),
            "user_id": context.user_id,
            "action": context.action,
            "target": context.target,
            "before": None,
            "after": None,
            "result": "pending",
            "error_code": None,
            "undo_of": context.undo_of,
        }

    if writes.lock.locked():
        log.append({**new_record(), "result": "refused", "error_code": "busy"})
        _LOGGER.info("HAGHS: Panel action %s refused (busy)", context.action)
        raise ActionError("busy")
    async with writes.lock:
        now = dt_util.utcnow()
        record = new_record()
        log_id = record["id"]
        try:
            if context.action == "recalculate":
                last = writes.last_recalculate
                if last is not None and now - last < RECALCULATE_INTERVAL:
                    raise ActionError("rate_limited")
            await check(context)
            if not confirmed(context):
                raise ActionError("confirm_required", preview=preview(context))
            await execute(context)
        except ActionError as err:
            if err.code == "confirm_required":
                raise  # a preview, not an attempt: not logged
            record.update(result="refused", error_code=err.code, before=context.before)
            log.append(record)
            _LOGGER.info("HAGHS: Panel action %s refused (%s)", context.action, err.code)
            raise
        except (HomeAssistantError, ValueError, Unauthorized) as err:
            record.update(result="refused", error_code="ha_refused", before=context.before)
            log.append(record)
            _LOGGER.info(
                "HAGHS: Home Assistant refused the panel action %s: %s", context.action, err
            )
            raise ActionError("ha_refused", str(err)) from err
        except Exception as err:
            record.update(result="error", error_code="error", before=context.before)
            log.append(record)
            _LOGGER.exception("HAGHS: Panel action %s failed", context.action)
            raise ActionError("error") from err
        if context.action == "recalculate":
            writes.last_recalculate = now
        record.update(result="ok", before=context.before, after=context.after)
        log.append(record)
        _LOGGER.info("HAGHS: Panel action %s done", context.action)
        try:
            rev: int | None = await refresh()
        except Exception:  # the write is done; the next cycle recalculates anyway
            _LOGGER.exception(
                "HAGHS: Recalculation after the panel action %s failed", context.action
            )
            rev = None
        return {"ok": True, "log_id": log_id, "rev": rev}
