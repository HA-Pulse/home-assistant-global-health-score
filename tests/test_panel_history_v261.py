"""v2.6.1 list, panel history and registration (plan HAGHS-20261214-005): 3-2 each removal step of a deleted entry
on its own, 3-3 a failing panel registration still records the history, 3-10 a repeating recording failure logs one
error, 3-11 a history file this version cannot read stays when its entry is deleted. The score, the coordinator, the
sensor and its attributes are not touched (the history only reads the cycle)."""

from __future__ import annotations

import logging
import sys
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.components import frontend
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import panel
from custom_components.haghs.const import _CONFIG_VERSION, DOMAIN
from custom_components.haghs.panel import history
from tests.test_panel import _panel, _patches
from tests.test_panel_api import _client, _loaded_entry
from tests.test_panel_history import BOOT, SETTLED, cycle, fresh
from tests.test_panel_history_api import (  # noqa: F401 (_fixed_hardware: the autouse PSI/disk fixture)
    _fixed_hardware,
    _started_hours_ago,
    _zombie,
)
from tests.test_panel_shell import _refresh

ENTRY_ID = "v261_entry"
KEY = history.history_key(ENTRY_ID)
READABLE = {"version": 1, "minor_version": 1, "data": {"points": [], "moves": []}}
NEWER = {"version": 2, "minor_version": 1, "data": {"points": ["kept"], "moves": []}}
NOT_A_DICT = {"version": 1, "minor_version": 1, "data": "damaged"}
RECORD_FAILED = "could not record a result"


def _entry(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id=ENTRY_ID,
        title="Home",
        data={},
        options={},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    return entry


async def _set_up(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()


async def _remove(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()


def _messages(caplog: pytest.LogCaptureFixture, text: str) -> list[tuple[str, str]]:
    return [(r.levelname, r.getMessage()) for r in caplog.records if text in r.getMessage()]


# --- 3-2: each removal step on its own -------------------------------------------------------------------------


async def test_a_failing_action_log_removal_still_takes_the_history_file(
    hass: HomeAssistant, hass_ws_client, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    """The action log's removal raises: the history hook and its file still go, and one warning names the action
    log (RED on 1eb9d8b: the error left `async_remove_entry_data` before the history, its file stayed)."""
    await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    found = await history.async_get_history(hass, entry.entry_id)
    await found.async_flush()
    key = history.history_key(entry.entry_id)
    assert key in hass_storage
    failing = AsyncMock(side_effect=RuntimeError("action log"))
    with patch.object(panel, "async_remove_action_log", failing):
        await _remove(hass, entry)
    failing.assert_awaited_once_with(hass, entry.entry_id)
    assert key not in hass_storage
    assert entry.entry_id not in hass.data.get(history.DATA_HISTORY, {})
    assert found.runtime.detach is None
    (record,) = [r for r in caplog.records if "action log of the deleted entry" in r.getMessage()]
    assert record.levelno == logging.WARNING
    assert record.exc_info is not None
    assert isinstance(record.exc_info[1], RuntimeError)


async def test_a_failing_action_log_removal_still_takes_the_file_without_the_module(
    hass: HomeAssistant, hass_storage
) -> None:
    """The same without the history module in this run (the entry never set up): the direct removal still runs
    (RED on 1eb9d8b: the error came before it)."""
    entry = _entry(hass)
    hass_storage[KEY] = {**READABLE, "key": KEY}
    failing = AsyncMock(side_effect=RuntimeError("action log"))
    with patch.dict(sys.modules), patch.object(panel, "async_remove_action_log", failing):
        sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    failing.assert_awaited_once_with(hass, ENTRY_ID)
    assert KEY not in hass_storage


async def test_a_failing_history_file_removal_is_logged_and_the_entry_goes(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """The direct removal of the history file raises: one warning, the action log was removed before, the entry is
    deleted (the new except branch; no RED case, 1eb9d8b had no such step of its own)."""
    entry = _entry(hass)
    action_log = AsyncMock(return_value=None)
    failing = AsyncMock(side_effect=OSError("read-only file system"))
    with (
        patch.dict(sys.modules),
        patch.object(panel, "async_remove_action_log", action_log),
        patch.object(panel, "_async_remove_history_file", failing),
    ):
        sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    action_log.assert_awaited_once_with(hass, ENTRY_ID)
    failing.assert_awaited_once_with(hass, ENTRY_ID)
    assert hass.config_entries.async_get_entry(ENTRY_ID) is None
    assert _messages(caplog, "history of the deleted entry could not be removed") == [
        ("WARNING", "HAGHS panel: The history of the deleted entry could not be removed")
    ]


# --- 3-3: a failing registration still records the history -----------------------------------------------------


async def test_a_foreign_panel_at_haghs_still_lets_the_history_record(
    hass: HomeAssistant, hass_ws_client, caplog: pytest.LogCaptureFixture
) -> None:
    """Another panel owns /haghs: HAGHS leaves it alone with one warning, and the history hook still follows the
    coordinator and records every cycle (RED on 1eb9d8b: the registration raised before the package hooks, no
    history was attached)."""
    _started_hours_ago(hass, 5)  # long after the start: nothing settles any more
    await _client(hass, hass_ws_client)
    frontend.async_register_built_in_panel(
        hass, "iframe", "Other", "mdi:web", frontend_url_path="haghs", config={"url": "/x"}
    )
    entry = await _loaded_entry(hass)
    assert (_panel(hass) or {}).get("component_name") == "iframe"
    assert hass.data[panel.DATA_PANEL].registered is False
    assert [r.levelname for r in caplog.records if "HAGHS panel" in r.getMessage()] == ["WARNING"]
    found = hass.data.get(history.DATA_HISTORY, {}).get(entry.entry_id)
    assert found is not None
    assert found.runtime.detach is not None
    assert [point["global"] for point in found.points] == [entry.runtime_data.data["global_score"]]
    entry.runtime_data._boot_time -= timedelta(hours=2)  # the zombie grace is over
    _zombie(hass, "sensor.garage_door")
    await _refresh(hass, entry)
    (move,) = found.moves
    assert move["kind"] == "move"
    assert move["to"] < move["from"]
    assert (_panel(hass) or {}).get("component_name") == "iframe"


# --- 3-10: a repeating recording failure logs one error --------------------------------------------------------


async def test_a_repeating_record_failure_logs_one_error_until_a_result_is_recorded(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """The same error every cycle: ERROR once (with its traceback), then DEBUG; an incomplete cycle records nothing
    and is no success; a recorded result ends it, so the next failure is an ERROR again (RED on 1eb9d8b: one ERROR
    per cycle)."""
    found = await fresh(hass)
    coord = Mock(result_rev=0)
    results = [
        RuntimeError("one"),
        RuntimeError("two"),
        None,  # incomplete: neither a failure nor a recorded result
        RuntimeError("three"),
        cycle(5, 90),
        RuntimeError("four"),
        RuntimeError("five"),
    ]
    with (
        patch.object(history, "cycle_of", Mock(side_effect=results)),
        patch.object(history, "settling_of", Mock(return_value=SETTLED)),
        caplog.at_level(logging.DEBUG, logger=history.__name__),
    ):
        for rev in range(1, len(results) + 1):
            coord.result_rev = rev
            history._async_observe(hass, found, coord)
    records = [r for r in caplog.records if RECORD_FAILED in r.getMessage()]
    assert [r.levelname for r in records] == [
        "ERROR",
        "DEBUG",
        "DEBUG",
        "ERROR",
        "DEBUG",
    ]
    assert [str(r.exc_info[1]) for r in records if r.exc_info] == [
        "one",
        "two",
        "three",
        "four",
        "five",
    ]
    assert [point["global"] for point in found.points] == [90]
    assert found.runtime.record_failing is True


async def test_the_failure_flag_outlives_a_reload_of_the_entry(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """The flag lives in the history's runtime, which outlives entry reloads: a failure that persists through a
    reload stays at DEBUG (RED on 1eb9d8b: an ERROR again after the reload)."""
    found = await fresh(hass)
    with (
        patch.object(history, "cycle_of", Mock(side_effect=RuntimeError("boom"))),
        caplog.at_level(logging.DEBUG, logger=history.__name__),
    ):
        history._async_observe(hass, found, Mock(result_rev=1))
        found.start(boot=BOOT, options="o1")  # a reload: a new coordinator counts from 1 again
        history._async_observe(hass, found, Mock(result_rev=1))
    records = [r for r in caplog.records if RECORD_FAILED in r.getMessage()]
    assert [r.levelname for r in records] == ["ERROR", "DEBUG"]


# --- 3-11: a history file this version cannot read stays with its entry deleted -------------------------------


@pytest.mark.parametrize(
    ("stored", "kept"),
    [
        pytest.param(NEWER, True, id="newer-major"),
        pytest.param(NOT_A_DICT, True, id="not-a-dict"),
        pytest.param(READABLE, False, id="readable"),
    ],
)
@pytest.mark.parametrize("path", ["followed", "not-set-up", "without-module"])
async def test_a_history_file_this_version_cannot_read_stays_with_its_entry_deleted(
    hass: HomeAssistant,
    hass_ws_client,
    hass_storage,
    caplog: pytest.LogCaptureFixture,
    stored: dict[str, Any],
    kept: bool,
    path: str,
) -> None:
    """Deleting the entry keeps a history file written by a newer HAGHS (or with no JSON object) as it is, like the
    action log, with one warning naming the file; a readable one is removed. The same on all three paths: the entry
    was followed in this run, it never set up, or the history module was never imported (RED on 1eb9d8b for the
    unreadable files: the direct Store removal took them)."""
    hass_storage[KEY] = {**stored, "key": KEY}
    original = {**hass_storage[KEY]}
    entry = _entry(hass)
    if path == "followed":
        await _client(hass, hass_ws_client)
        await _set_up(hass, entry)
        assert ENTRY_ID in hass.data[history.DATA_HISTORY]
    with patch.dict(sys.modules):
        if path == "without-module":
            sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    assert hass.config_entries.async_get_entry(ENTRY_ID) is None
    assert ENTRY_ID not in hass.data.get(history.DATA_HISTORY, {})
    naming = [
        r
        for r in caplog.records
        if r.name.startswith("custom_components.haghs") and KEY in r.getMessage()
    ]
    if kept:
        assert hass_storage[KEY] == original
        (record,) = naming
        assert record.levelno == logging.WARNING
        assert record.getMessage().startswith(
            "HAGHS: The panel history of the deleted entry could not be read, so it is kept: "
        )
        assert record.getMessage().endswith(f".storage/{KEY}")
    else:
        assert KEY not in hass_storage
        assert naming == []


async def test_the_fallback_reads_the_history_with_its_current_version(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    """The removal without the history module reads the file with the history's own Store version (one definition in
    the panel package): after a version move to 2.1, a readable 2.1 file is removed, not kept as unreadable (RED on
    2a5fd04: `Store(hass, 1, ...)` hardcoded, the 2.1 file was kept with the warning)."""
    assert history.HISTORY_VERSION is panel.HISTORY_VERSION
    assert history.HISTORY_MINOR_VERSION is panel.HISTORY_MINOR_VERSION
    hass_storage[KEY] = {**READABLE, "version": 2, "minor_version": 1, "key": KEY}
    entry = _entry(hass)
    with (
        patch.dict(sys.modules),
        patch.object(panel, "HISTORY_VERSION", 2),
        patch.object(panel, "HISTORY_MINOR_VERSION", 1),
    ):
        sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    assert KEY not in hass_storage
    assert [
        r
        for r in caplog.records
        if r.name.startswith("custom_components.haghs") and KEY in r.getMessage()
    ] == []
