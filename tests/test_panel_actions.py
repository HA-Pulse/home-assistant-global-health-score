"""The panel's write layer (SPEC C): the runner every later write command uses, and the action log.

No write command is registered in P1b; these tests drive `async_run_action` directly with the parts a command
passes in (check, confirmation, preview, the one HA call, refresh).
"""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.haghs.panel import action_log, actions
from custom_components.haghs.panel.action_log import ActionLog
from custom_components.haghs.panel.actions import ActionContext, ActionError

ENTRY = "entry_1"
NOW = "2026-12-10T12:00:00+00:00"


def _context(
    action: str = "ignore", target: str | None = "sensor.plug", **kwargs: Any
) -> ActionContext:
    return ActionContext(action=action, target=target, user_id="admin", params={}, **kwargs)


async def _log(hass: HomeAssistant) -> ActionLog:
    log = ActionLog(hass, ENTRY)
    await log.async_load()
    return log


async def _run(
    hass: HomeAssistant,
    log: ActionLog,
    context: ActionContext,
    *,
    check: Any = None,
    confirmed: bool = True,
    execute: Any = None,
    refresh: Any = None,
) -> dict[str, Any]:
    return await actions.async_run_action(
        hass,
        entry_id=ENTRY,
        log=log,
        context=context,
        check=check or AsyncMock(return_value=None),
        confirmed=Mock(return_value=confirmed),
        preview=Mock(return_value={"gain": 3}),
        execute=execute or AsyncMock(return_value=None),
        refresh=refresh or AsyncMock(return_value=7),
    )


async def test_a_successful_action_runs_once_logs_and_refreshes(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(NOW)
    log = await _log(hass)
    execute = AsyncMock(return_value=None)
    refresh = AsyncMock(return_value=7)
    context = _context(before={"labels": []}, after={"labels": ["ignore"]})
    result = await _run(hass, log, context, execute=execute, refresh=refresh)
    execute.assert_awaited_once_with(context)
    refresh.assert_awaited_once_with()
    (entry,) = log.entries()
    assert result == {"ok": True, "log_id": entry["id"], "rev": 7}
    assert entry == {
        "id": entry["id"],
        "ts": NOW,
        "user_id": "admin",
        "action": "ignore",
        "target": "sensor.plug",
        "before": {"labels": []},
        "after": {"labels": ["ignore"]},
        "result": "ok",
        "error_code": None,
        "undo_of": None,
    }


async def test_without_confirmation_the_preview_comes_back_and_nothing_is_logged(
    hass: HomeAssistant,
) -> None:
    log = await _log(hass)
    execute = AsyncMock(return_value=None)
    with pytest.raises(ActionError) as err:
        await _run(hass, log, _context(), confirmed=False, execute=execute)
    assert err.value.code == "confirm_required"
    assert err.value.preview == {"gain": 3}
    execute.assert_not_awaited()
    assert log.entries() == []


async def test_a_refused_check_is_logged_and_raised(hass: HomeAssistant, caplog) -> None:
    caplog.set_level(logging.INFO)
    log = await _log(hass)
    execute = AsyncMock(return_value=None)
    refresh = AsyncMock(return_value=1)
    check = AsyncMock(side_effect=ActionError("not_a_zombie"))
    with pytest.raises(ActionError) as err:
        await _run(hass, log, _context(before="b"), check=check, execute=execute, refresh=refresh)
    assert err.value.code == "not_a_zombie"
    execute.assert_not_awaited()
    refresh.assert_not_awaited()
    (entry,) = log.entries()
    assert (entry["result"], entry["error_code"], entry["before"]) == (
        "refused",
        "not_a_zombie",
        "b",
    )
    assert "Panel action ignore refused (not_a_zombie)" in caplog.text
    assert "admin" not in caplog.text  # no user names in the log


@pytest.mark.parametrize(
    "raised",
    [HomeAssistantError("no"), ValueError("no"), Unauthorized()],
    ids=["ha", "value", "auth"],
)
async def test_home_assistant_refusing_the_call_is_ha_refused(
    hass: HomeAssistant, raised: Exception
) -> None:
    log = await _log(hass)
    with pytest.raises(ActionError) as err:
        await _run(hass, log, _context(), execute=AsyncMock(side_effect=raised))
    assert err.value.code == "ha_refused"
    assert err.value.message == str(raised)
    assert [(e["result"], e["error_code"]) for e in log.entries()] == [("refused", "ha_refused")]


async def test_an_unexpected_error_is_logged_with_its_traceback(
    hass: HomeAssistant, caplog
) -> None:
    log = await _log(hass)
    with pytest.raises(ActionError) as err:
        await _run(hass, log, _context(), execute=AsyncMock(side_effect=RuntimeError("bug")))
    assert err.value.code == "error"
    assert [(e["result"], e["error_code"]) for e in log.entries()] == [("error", "error")]
    record = next(r for r in caplog.records if "Panel action ignore failed" in r.getMessage())
    assert record.levelno == logging.ERROR
    assert record.exc_info is not None


async def test_one_write_per_entry_at_a_time(hass: HomeAssistant) -> None:
    log = await _log(hass)
    started = asyncio.Event()
    release = asyncio.Event()

    async def slow(_context: ActionContext) -> None:
        started.set()
        await release.wait()

    first = asyncio.ensure_future(_run(hass, log, _context(), execute=slow))
    await started.wait()
    with pytest.raises(ActionError) as err:
        await _run(hass, log, _context("disable", "sensor.other"))
    assert err.value.code == "busy"
    release.set()
    assert (await first)["ok"] is True
    # The refusal is in the log too, before the write that held the lock finished.
    assert [(e["action"], e["target"], e["result"], e["error_code"]) for e in log.entries()] == [
        ("disable", "sensor.other", "refused", "busy"),
        ("ignore", "sensor.plug", "ok", None),
    ]
    # Another entry has its own lock.
    other = action_log.writes_of(hass, "entry_2")
    assert other is not action_log.writes_of(hass, ENTRY)


async def test_recalculate_at_most_every_ten_seconds(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(NOW)
    log = await _log(hass)
    assert (await _run(hass, log, _context("recalculate", None)))["ok"] is True
    freezer.tick(timedelta(seconds=9))
    with pytest.raises(ActionError) as err:
        await _run(hass, log, _context("recalculate", None))
    assert err.value.code == "rate_limited"
    freezer.tick(timedelta(seconds=1))
    assert (await _run(hass, log, _context("recalculate", None)))["ok"] is True
    # Other actions are not rate limited.
    assert (await _run(hass, log, _context()))["ok"] is True
    assert [(e["action"], e["result"]) for e in log.entries()] == [
        ("recalculate", "ok"),
        ("recalculate", "refused"),
        ("recalculate", "ok"),
        ("ignore", "ok"),
    ]


async def test_a_failed_recalculation_leaves_the_write_ok(hass: HomeAssistant, caplog) -> None:
    log = await _log(hass)
    result = await _run(
        hass, log, _context(), refresh=AsyncMock(side_effect=RuntimeError("refresh"))
    )
    assert result == {"ok": True, "log_id": log.entries()[0]["id"], "rev": None}
    assert log.entries()[0]["result"] == "ok"
    assert "Recalculation after the panel action ignore failed" in caplog.text


def test_error_codes_are_fixed() -> None:
    with pytest.raises(ValueError, match="unknown error code"):
        ActionError("nope")
    err = ActionError("changed", "the list differs")
    assert (err.code, err.message, err.preview, str(err)) == (
        "changed",
        "the list differs",
        None,
        "the list differs",
    )


async def test_the_log_keeps_2000_entries_and_one_year(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(NOW)
    log = await _log(hass)
    old = (dt_util.utcnow() - timedelta(days=366)).isoformat()
    log.append({"id": "old", "ts": old, "action": "ignore", "result": "ok", "target": "a"})
    assert log.entries() == []
    for index in range(2001):
        log.append({"id": str(index), "ts": NOW, "action": "recalculate", "result": "ok"})
    assert [e["id"] for e in log.entries()][:1] == ["1"]
    assert len(log.entries()) == action_log.ACTION_LOG_MAX_ENTRIES


async def test_the_log_is_saved_and_read_back(hass: HomeAssistant, hass_storage, freezer) -> None:
    freezer.move_to(NOW)
    log = await _log(hass)
    log.append({"id": "1", "ts": NOW, "action": "disable", "result": "ok", "target": "light.x"})
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
    await hass.async_block_till_done()
    stored = hass_storage[action_log.action_log_key(ENTRY)]
    assert stored["data"] == {"entries": log.entries()}
    again = ActionLog(hass, ENTRY)
    await again.async_load()
    await again.async_load()  # loads once
    assert again.payload() == {"format": "haghs-actions/1", "entries": log.entries()}


async def test_an_unreadable_log_starts_empty(hass: HomeAssistant, caplog) -> None:
    with patch.object(Store, "async_load", side_effect=OSError("disk")):
        log = await _log(hass)
    assert log.entries() == []
    assert "action log could not be read" in caplog.text


async def test_stored_entries_that_are_not_records_are_dropped(
    hass: HomeAssistant, hass_storage
) -> None:
    hass_storage[action_log.action_log_key(ENTRY)] = {
        "version": 1,
        "key": action_log.action_log_key(ENTRY),
        "data": {
            "entries": [
                "junk",
                {"id": "1", "ts": "not a time"},
                {"id": "naive", "ts": "2026-12-10T10:00:00"},
                {"id": "2", "ts": NOW},
            ]
        },
    }
    with patch.object(dt_util, "utcnow", return_value=dt_util.parse_datetime(NOW)):
        log = await _log(hass)
    assert [e["id"] for e in log.entries()] == ["2"]


async def test_two_first_reads_load_the_log_once(hass: HomeAssistant) -> None:
    log = ActionLog(hass, ENTRY)
    with patch.object(Store, "async_load", AsyncMock(return_value=None)) as load:
        await asyncio.gather(log.async_load(), log.async_load())
    load.assert_awaited_once()


async def test_active_targets_follow_lasting_actions_and_their_undo(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(NOW)
    log = await _log(hass)
    for action, target, result in (
        ("ignore", "sensor.a", "ok"),
        ("disable", "sensor.b", "ok"),
        ("ignore", "sensor.c", "ok"),
        ("unignore", "sensor.c", "ok"),
        ("disable", "sensor.d", "refused"),
        ("enable", "sensor.b", "error"),
        ("recalculate", None, "ok"),
        ("ignore", None, "ok"),
    ):
        log.append({"id": action, "ts": NOW, "action": action, "target": target, "result": result})
    assert log.active_targets() == {"sensor.a", "sensor.b"}


async def test_removing_a_log_clears_the_entry_state(
    hass: HomeAssistant, hass_storage, freezer
) -> None:
    freezer.move_to(NOW)
    log = await action_log.async_get_action_log(hass, ENTRY)
    log.append({"id": "1", "ts": NOW, "action": "recalculate", "result": "ok"})
    action_log.writes_of(hass, ENTRY)
    await action_log.async_remove_action_log(hass, ENTRY)
    assert ENTRY not in hass.data[action_log.DATA_ACTION_LOGS]
    assert ENTRY not in hass.data[action_log.DATA_WRITES]
    assert action_log.action_log_key(ENTRY) not in hass_storage
    # Without a loaded log (the entry never opened the panel) the stored file goes too.
    await action_log.async_remove_action_log(hass, "never_loaded")
