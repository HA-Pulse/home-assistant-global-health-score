"""The one write layer of the panel (SPEC C) and its action log.

Every write the panel can make goes through `async_run_action`: admin, parameters and target checked against the
current cycle, confirmation, one call to Home Assistant's own API, an entry in the action log (also for refusals and
errors), a fresh calculation, and the result. The commands that use it: `actions_api.py` (reversible: recalculate,
ignore, unignore, disable, enable) and, later, the irreversible ones.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.util import dt as dt_util

from ..checks.zombies import ZombiesCheck
from .action_log import ActionLog, Result, writes_of

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator


_LOGGER = logging.getLogger(__name__)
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
    # The action log cannot be read (read error, newer version, not renamed): every write waits until it can.
    "log_unreadable",
    "ha_refused",
    "error",
)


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


def require_complete_cycle(coord: HaghsDataUpdateCoordinator) -> None:
    """Ignore, Disable and Delete need a result whose zombie list is complete: `incomplete` without a result, when
    the cycle failed, its zombie check waited for the start or the application pillar fell back."""
    data = coord.data or {}
    if (
        not data
        or data.get("update_cycle_failed")
        or coord.cycle.found(ZombiesCheck).deferred
        or "application" in coord.cycle.fallbacks
    ):
        raise ActionError("incomplete")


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
    # What the log records after `execute` returned: "pending" for an action HA goes on with (an update install, a
    # backup); its command finishes the entry later with `ActionLog.resolve`.
    result: Result = "ok"
    # The ID of this attempt's log entry, set by the runner before `check`.
    log_id: str | None = None


RECALCULATE_INTERVAL = timedelta(seconds=10)


def _new_record(context: ActionContext, **more: Any) -> dict[str, Any]:
    """The log entry of one attempt, before it ran; the context knows its ID."""
    context.log_id = uuid.uuid4().hex
    return {
        "id": context.log_id,
        "ts": dt_util.utcnow().isoformat(),
        "user_id": context.user_id,
        "action": context.action,
        "target": context.target,
        "before": None,
        "after": None,
        "result": "pending",
        "error_code": None,
        "undo_of": context.undo_of,
        **more,
    }


class ActionFailed(ActionError):
    """Home Assistant began and it went wrong: an error, no refusal. ``message``: Home Assistant's own words."""

    def __init__(self, message: str | None = None) -> None:
        super().__init__("error", message)


async def _guarded(
    context: ActionContext, step: Callable[[ActionContext], Awaitable[None]]
) -> None:
    """Run one step; whatever goes wrong becomes an `ActionError` and is in Home Assistant's log."""
    try:
        await step(context)
    except ActionError as err:
        if err.code != "confirm_required":
            _LOGGER.info("HAGHS: Panel action %s refused (%s)", context.action, err.code)
        raise
    except (HomeAssistantError, ValueError, Unauthorized) as err:
        _LOGGER.info("HAGHS: Home Assistant refused the panel action %s: %s", context.action, err)
        raise ActionError("ha_refused", str(err)) from err
    except Exception as err:
        _LOGGER.exception("HAGHS: Panel action %s failed", context.action)
        raise ActionFailed from err


def _cut_short(context: ActionContext, err: BaseException) -> dict[str, Any] | None:
    """What the log says about an attempt that did not get to its end; None: nothing happened."""
    if isinstance(err, ActionError):
        result = "error" if isinstance(err, ActionFailed) else "refused"
        return {"result": result, "error_code": err.code}
    if context.result != "pending":
        return None
    # Home Assistant stops while it already installs or backs up: how that ended shows after the start.
    return {"result": "pending", "after": context.after}


async def _readable(log: ActionLog, what: str) -> None:
    """Nothing is checked, written or logged while the log cannot be read: it is never written over."""
    if log.blocked and not await log.async_try_unblock():
        _LOGGER.info("HAGHS: Panel %s refused (log_unreadable)", what)
        raise ActionError("log_unreadable")


async def _recalculated(refresh: Callable[[], Awaitable[int | None]], what: str) -> int | None:
    """The result's number after a write. The write is done: if this fails, the next cycle recalculates anyway."""
    try:
        return await refresh()
    except Exception:
        _LOGGER.exception("HAGHS: Recalculation after the panel %s failed", what)
        return None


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
    refresh: Callable[[], Awaitable[int | None]],
) -> dict[str, Any]:
    """Run one write: check, confirm, execute once, log, recalculate. Returns ``{ok, log_id, rev}``.

    Raises `ActionError` for every refusal (logged for confirmed calls only: a preview is no attempt); an unexpected
    exception is logged with its traceback and becomes ``error``. Only one write per entry runs at a time (``busy``
    otherwise); ``recalculate`` at most every 10 seconds (``rate_limited``). A recalculation that fails after a
    successful write leaves the write ``ok`` and returns ``rev`` None. While the log cannot be read in place
    (`ActionLog.blocked`), every action, recalculate included, is refused with ``log_unreadable`` before anything
    else, unless one more read finds the log readable again (Deniz 2026-12-11).
    """
    await _readable(log, f"action {context.action}")
    writes = writes_of(hass, entry_id)
    # Only a confirmed call is an attempt; a preview (the dialog opening) never writes to the action log.
    attempt = confirmed(context)

    if writes.lock.locked():
        if attempt:
            log.append({**_new_record(context), "result": "refused", "error_code": "busy"})
        _LOGGER.info("HAGHS: Panel action %s refused (busy)", context.action)
        raise ActionError("busy")
    async with writes.lock:
        now = dt_util.utcnow()
        record = _new_record(context)

        async def write(context: ActionContext) -> None:
            if context.action == "recalculate":
                last = writes.last_recalculate
                if last is not None and now - last < RECALCULATE_INTERVAL:
                    raise ActionError("rate_limited")
            await check(context)
            if not attempt:
                raise ActionError("confirm_required", preview=preview(context))
            await execute(context)

        try:
            await _guarded(context, write)
        except (ActionError, asyncio.CancelledError) as err:
            if attempt and (ended := _cut_short(context, err)):
                log.append({**record, "before": context.before, **ended})
            raise
        if context.action == "recalculate":
            writes.last_recalculate = now
        record.update(result=context.result, before=context.before, after=context.after)
        log.append(record)
        done = "started" if context.result == "pending" else "done"
        _LOGGER.info("HAGHS: Panel action %s %s", context.action, done)
        rev = await _recalculated(refresh, f"action {context.action}")
        return {"ok": True, "log_id": record["id"], "rev": rev}


# --- Bulk runs (Q8) ---------------------------------------------------------------------------------------------

# Refusals that skip one element of a bulk run; the run goes on (every executed element is still as shown). Every
# other code (`incomplete`, `not_loaded`, `log_unreadable`, `no_ignore_label`, `error`) stops the run after the
# element in hand: nothing runs on blindly.
BULK_ELEMENT_CODES = frozenset(
    {"not_a_zombie", "not_excluded", "not_removable", "device_disabled", "changed", "ha_refused"}
)


async def _run_element(
    context: ActionContext, step: Callable[[ActionContext], Awaitable[None]]
) -> tuple[Result, str | None]:
    """One element of a bulk run: its result and error code, exactly as a confirmed single action logs them."""
    try:
        await _guarded(context, step)
    except ActionError as err:
        return ("error" if isinstance(err, ActionFailed) else "refused"), err.code
    return "ok", None


async def async_run_items(
    hass: HomeAssistant,
    *,
    entry_id: str,
    log: ActionLog,
    targets: Sequence[str],
    prepare: Callable[[str], ActionContext],
    step: Callable[[ActionContext], Awaitable[None]],
    loaded: Callable[[], bool],
    refresh: Callable[[], Awaitable[int | None]],
    accept: Callable[[], None],
    send: Callable[[dict[str, Any]], None],
    cancelled: Callable[[], bool],
) -> dict[str, Any]:
    """Run one confirmed bulk run (Q8): the gate of `async_run_action`, then every element in the given order.

    Before anything: ``log_unreadable`` while the log cannot be read, ``busy`` while another write of the entry runs
    (both raised as `ActionError`, nothing checked, written or logged). Then the entry's write lock is held for the
    whole run, so singles, Recalculate and a second run answer ``busy`` meanwhile. `accept` confirms the run (the
    subscription's result), `send` gets the events ``started``, ``item`` per element and ``done``. Per element:
    `prepare` builds its context (action, target, ``undo_of``), `step` checks it against the live state, compares its
    hash and executes it; one log entry per attempted element with the run's ``bulk_id``. A code of
    `BULK_ELEMENT_CODES` skips the element, any other stops the run after it; a cancel (`cancelled`), an entry that is
    no longer loaded (`loaded`) or a log that became unreadable stops before the next element. Elements not attempted
    are ``not_run`` and not logged. An unexpected error (also in `prepare`) stops the run with ``error``. One
    `refresh` at the end (none when the entry was unloaded or nothing was attempted). `done` is always sent; returns
    it.
    """
    await _readable(log, "bulk run")
    writes = writes_of(hass, entry_id)
    if writes.lock.locked():
        _LOGGER.info("HAGHS: Panel bulk run refused (busy)")
        raise ActionError("busy")
    async with writes.lock:
        bulk_id = uuid.uuid4().hex
        accept()
        send({"type": "started", "bulk_id": bulk_id, "total": len(targets)})
        done = skipped = attempted = 0
        stopped: str | None = None

        def stops() -> str | None:
            """Why the next element must not run, if anything speaks against it."""
            if cancelled():
                return "cancelled"
            if not loaded():
                return "not_loaded"
            return "log_unreadable" if log.blocked else None

        try:
            for index, target in enumerate(targets):
                if (stopped := stops()) is not None:
                    break
                context = prepare(target)
                record = _new_record(context, bulk_id=bulk_id)
                result, code = await _run_element(context, step)
                attempted += 1
                record.update(
                    action=context.action,
                    result=result,
                    error_code=code,
                    before=context.before,
                    after=context.after if result == "ok" else None,
                )
                log.append(record)
                done += result == "ok"
                skipped += result != "ok"
                send(
                    {
                        "type": "item",
                        "index": index,
                        "target": target,
                        "result": result,
                        "code": code,
                        "log_id": record["id"],
                    }
                )
                if code is not None and code not in BULK_ELEMENT_CODES:
                    stopped = code
                    break
                await asyncio.sleep(
                    0
                )  # an unsubscribe or a closed connection gets its turn between elements
        except Exception:  # whatever broke, the run ends with its refresh and `done`
            # An element whose context could not be built (prepare) or a failure between the elements: nothing
            # more runs, the element is not logged (it has no context), the client still gets `done`.
            _LOGGER.exception("HAGHS: Panel bulk run %s stopped by an unexpected error", bulk_id)
            stopped = "error"
        rev: int | None = None
        if attempted and stopped != "not_loaded":
            rev = await _recalculated(refresh, "bulk run")
        _LOGGER.info(
            "HAGHS: Panel bulk run %s: %s ok, %s skipped, %s not run%s",
            bulk_id,
            done,
            skipped,
            len(targets) - attempted,
            f", stopped ({stopped})" if stopped else "",
        )
        finished = {
            "type": "done",
            "bulk_id": bulk_id,
            "ok": done,
            "skipped": skipped,
            "not_run": len(targets) - attempted,
            "stopped": stopped,
            "rev": rev,
        }
        send(finished)
        return finished
