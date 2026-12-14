"""v2.6.1 list, panel history and registration (plan HAGHS-20261214-005): 3-2 each removal step of a deleted entry
on its own, 3-3 a failing panel registration still records the history, 3-10 a repeating recording failure logs one
error, 3-11 a history file this version cannot read stays when its entry is deleted. The score, the coordinator, the
sensor and its attributes are not touched (the history only reads the cycle)."""

from __future__ import annotations

import json
import logging
import sys
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.components import frontend
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import storage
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
NEWER_MINOR = {"version": 1, "minor_version": 2, "data": {"points": [], "moves": [], "added": True}}
RECORD_FAILED = "could not record a result"
KEPT = "HAGHS: The panel history of the deleted entry could not be read, so it is kept: "
# The storage mock of the test helper reads no file: the older helper replaces `Store._async_load` and
# `Store.async_remove`, the newer one the file IO class. They are taken here, before a test starts the mock, so a test
# can read and remove a real file.
_REAL_STORE_LOAD = storage.Store._async_load
_REAL_STORE_REMOVE = storage.Store.async_remove
_REAL_STORE_IO = getattr(storage, "_FileStoreIO", None)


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


def _haghs_warnings(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [
        r
        for r in caplog.records
        if r.name.startswith("custom_components.haghs") and r.levelno == logging.WARNING
    ]


@contextmanager
def _real_files(hass: HomeAssistant, config_dir: Path) -> Iterator[None]:
    """Stores created inside read and remove real files under `config_dir`, as Home Assistant does (no storage
    mock)."""
    storage.get_internal_store_manager(hass).async_invalidate(
        KEY
    )  # no cached "the file does not exist"
    with ExitStack() as stack:
        stack.enter_context(patch.object(hass.config, "config_dir", str(config_dir)))
        stack.enter_context(patch.object(storage.Store, "_async_load", _REAL_STORE_LOAD))
        stack.enter_context(patch.object(storage.Store, "async_remove", _REAL_STORE_REMOVE))
        if _REAL_STORE_IO is not None:
            stack.enter_context(patch.object(storage, "_FileStoreIO", _REAL_STORE_IO))
        yield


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


# --- round 2 of the review: the fallback reads like the history, a read error has its traceback, no valid JSON ---


async def test_the_fallback_removes_a_history_of_a_newer_minor_version(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    """A file of a later minor version of the same major (a newer HAGHS only added fields) is readable, as the history
    module reads it, so the removal without the module takes it (a guard, green on bfc48ba too: Home Assistant's
    Store reads a same-major file whose migration raises NotImplementedError; the shared Store keeps that)."""
    hass_storage[KEY] = {**NEWER_MINOR, "key": KEY}
    entry = _entry(hass)
    with patch.dict(sys.modules):
        sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    assert KEY not in hass_storage
    assert _haghs_warnings(caplog) == []


async def test_the_fallback_removes_a_history_of_an_older_major_version(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    """After a move of the history to version 2, a version 1 file is converted, not unreadable, so the removal without
    the module takes it (RED on bfc48ba: the plain Store raised on the older major, the file was kept)."""
    hass_storage[KEY] = {**READABLE, "key": KEY}
    entry = _entry(hass)
    with patch.dict(sys.modules), patch.object(panel, "HISTORY_VERSION", 2):
        sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    assert KEY not in hass_storage
    assert _haghs_warnings(caplog) == []


async def test_a_read_error_of_the_fallback_is_logged_with_its_traceback(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    """The history file cannot be read (an OSError): it stays, and the one warning naming it carries the error
    (RED on bfc48ba: the warning had no exc_info)."""
    hass_storage[KEY] = {**READABLE, "key": KEY}
    original = {**hass_storage[KEY]}
    entry = _entry(hass)
    failing = AsyncMock(side_effect=OSError("permission denied"))
    with (
        patch.dict(sys.modules),
        patch.object(panel, "async_remove_action_log", AsyncMock(return_value=None)),
        patch.object(storage.Store, "async_load", failing),
    ):
        sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    failing.assert_awaited_once_with()
    assert hass_storage[KEY] == original
    (record,) = _haghs_warnings(caplog)
    assert record.getMessage() == f"{KEPT}{hass.config.path('.storage', KEY)}"
    assert record.exc_info is not None
    assert isinstance(record.exc_info[1], OSError)
    assert str(record.exc_info[1]) == "permission denied"


@pytest.mark.parametrize("path", ["not-set-up", "without-module"])
async def test_a_history_file_with_invalid_json_stays_untouched_with_its_entry_deleted(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture, path: str
) -> None:
    """A history file that is no valid JSON and was not read in this run stays byte for byte when its entry is
    deleted: no `.corrupt.<time>` rename, no storage repair, no error, and one warning names it; on both paths, the
    history module's removal and the one without the module (RED on bfc48ba: the Store's load renamed the file,
    logged an error and raised a critical repair)."""
    stored = tmp_path / ".storage"
    stored.mkdir()
    damaged = b'{"version": 1, "minor_version": 1, "key": "x", "data": {"points": ['
    (stored / KEY).write_bytes(damaged)
    entry = _entry(hass)
    with _real_files(hass, tmp_path), patch.dict(sys.modules):
        if path == "without-module":
            sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    assert hass.config_entries.async_get_entry(ENTRY_ID) is None
    assert sorted(f.name for f in stored.iterdir()) == [KEY]
    assert (stored / KEY).read_bytes() == damaged
    assert [
        issue_id for _, issue_id in ir.async_get(hass).issues if "storage_corruption" in issue_id
    ] == []
    assert [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR] == []
    (record,) = _haghs_warnings(caplog)
    assert record.getMessage() == f"{KEPT}{stored / KEY}"
    assert record.exc_info is None


@pytest.mark.parametrize("path", ["not-set-up", "without-module"])
async def test_a_readable_history_file_on_disk_goes_with_its_entry(
    hass: HomeAssistant, tmp_path: Path, caplog: pytest.LogCaptureFixture, path: str
) -> None:
    """The check of the raw file lets valid JSON through to the Store: a readable history file on disk is removed
    with its entry, without a warning (a guard, green on bfc48ba too)."""
    stored = tmp_path / ".storage"
    stored.mkdir()
    (stored / KEY).write_text(json.dumps({**READABLE, "key": KEY}))
    entry = _entry(hass)
    with _real_files(hass, tmp_path), patch.dict(sys.modules):
        if path == "without-module":
            sys.modules.pop(history.__name__)
        await _remove(hass, entry)
    assert hass.config_entries.async_get_entry(ENTRY_ID) is None
    assert list(stored.iterdir()) == []
    assert _haghs_warnings(caplog) == []


@pytest.mark.parametrize(
    "stored",
    [pytest.param(NEWER, id="newer-major"), pytest.param(NOT_A_DICT, id="not-a-dict")],
)
async def test_an_unreadable_history_not_read_in_this_run_logs_one_warning_on_removal(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture, stored: dict[str, Any]
) -> None:
    """The history module removes a file it did not read in this run and cannot read: exactly one HAGHS warning, the
    one naming the kept file, and not the load's "nothing is recorded until the next start" for a deleted entry
    (RED on bfc48ba: the load's warning came first, two warnings)."""
    hass_storage[KEY] = {**stored, "key": KEY}
    original = {**hass_storage[KEY]}
    entry = _entry(hass)
    await _remove(hass, entry)
    assert hass_storage[KEY] == original
    assert [r.getMessage() for r in _haghs_warnings(caplog)] == [
        f"{KEPT}{hass.config.path('.storage', KEY)}"
    ]


# --- round 3 of the review: no second removal, only a recorded result ends a failing run, one registration warning --


async def test_a_remove_hook_failing_in_its_removal_is_not_repeated_by_the_fallback(
    hass: HomeAssistant, hass_ws_client, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    """The history module's hook reached the removal of the file and that failed (a read-only file system): one
    ERROR from the hook, and the fallback does not try the same removal again (RED on 9867e8d: a second removal and
    a second log line, a WARNING from the fallback)."""
    hass_storage[KEY] = {**READABLE, "key": KEY}
    entry = _entry(hass)
    await _client(hass, hass_ws_client)
    await _set_up(hass, entry)
    assert ENTRY_ID in hass.data[history.DATA_HISTORY]
    caplog.clear()
    failing = AsyncMock(side_effect=OSError("read-only file system"))
    with patch.object(panel.HistoryStore, "async_remove", failing):
        await _remove(hass, entry)
    failing.assert_awaited_once_with()
    assert hass.config_entries.async_get_entry(ENTRY_ID) is None
    (record,) = [
        r
        for r in caplog.records
        if r.name.startswith("custom_components.haghs") and r.levelno >= logging.ERROR
    ]
    assert record.getMessage() == "HAGHS panel: async_remove_entry of package module history failed"
    assert record.exc_info is not None
    assert isinstance(record.exc_info[1], OSError)
    assert _haghs_warnings(caplog) == []
    assert hass.data[panel.DATA_HISTORY_REMOVAL_REACHED] == set()


async def test_a_cycle_that_records_nothing_keeps_a_failure_at_debug(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """A failure, then a cycle taken without an error that records nothing (still settling after the start), then
    the failure again: DEBUG, not a second ERROR; only a recorded result ends the run (RED on 9867e8d: every cycle
    without an error reset the flag)."""
    found = await fresh(hass)
    settling = history.Settling(boot=cycle(0, 90).t, window=timedelta(hours=1))
    results = [RuntimeError("one"), cycle(5, 90), RuntimeError("two")]
    with (
        patch.object(history, "cycle_of", Mock(side_effect=results)),
        patch.object(history, "settling_of", Mock(return_value=settling)),
        caplog.at_level(logging.DEBUG, logger=history.__name__),
    ):
        for rev in range(1, len(results) + 1):
            history._async_observe(hass, found, Mock(result_rev=rev))
    records = [r for r in caplog.records if RECORD_FAILED in r.getMessage()]
    assert [r.levelname for r in records] == ["ERROR", "DEBUG"]
    assert [str(r.exc_info[1]) for r in records if r.exc_info] == ["one", "two"]
    assert found.points == []
    assert found.runtime.record_failing is True


async def test_a_failed_registration_warns_once_per_process(
    hass: HomeAssistant, hass_ws_client, caplog: pytest.LogCaptureFixture
) -> None:
    """Another panel owns /haghs: two entries and a reload meet the same failure three times; one WARNING, the
    repeats at debug level, each with its traceback (RED on 9867e8d: a WARNING for every setup and reload)."""
    await _client(hass, hass_ws_client)
    frontend.async_register_built_in_panel(
        hass, "iframe", "Other", "mdi:web", frontend_url_path="haghs", config={"url": "/x"}
    )
    with caplog.at_level(logging.DEBUG, logger=panel.__name__):
        first = await _loaded_entry(hass)
        await _loaded_entry(hass)
        psi_sync, psi_async, disk = _patches()
        with psi_sync, psi_async, disk:
            assert await hass.config_entries.async_reload(first.entry_id)
            await hass.async_block_till_done()
    assert (_panel(hass) or {}).get("component_name") == "iframe"
    records = [r for r in caplog.records if "could not be registered" in r.getMessage()]
    assert [r.levelname for r in records] == ["WARNING", "DEBUG", "DEBUG"]
    assert all(r.exc_info is not None for r in records)
    assert hass.data[panel.DATA_PANEL].registration_warned is True
