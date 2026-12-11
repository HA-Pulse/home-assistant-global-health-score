"""An unreadable panel action log is never overwritten (must item of P4, Deniz 2026-12-10).

It is renamed aside with the date (`haghs.actions.<entry_id>.unreadable-YYYYMMDD-HHMMSS`), a WARNING and a repair
say so, and a new log starts. When the file cannot be moved, nothing is written over it until Home Assistant
restarts. The repair is HAGHS's own, so it never counts in the repairs penalty of the score.
"""

from __future__ import annotations

import json
import logging
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.haghs import repairs
from custom_components.haghs.const import DOMAIN
from custom_components.haghs.panel import actions
from custom_components.haghs.panel.actions import ActionLog
from tests.factories import make_coordinator

ENTRY = "entry_1"
NOW = "2026-12-10T12:00:00+00:00"
KEY = actions.action_log_key(ENTRY)
ROOT = Path(__file__).resolve().parents[1]
UNREADABLE = b'{"version": 1, "data": ["not", "a", "log"]}'


@pytest.fixture
def storage_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    """The config directory in a temporary folder; the file the store would read is really on disk."""
    hass.config.config_dir = str(tmp_path)
    folder = tmp_path / ".storage"
    folder.mkdir()
    return folder


def _unreadable(hass_storage: dict[str, Any], folder: Path, data: Any = None) -> Path:
    """The log as Home Assistant reads it (mocked storage) and the same file on disk."""
    hass_storage[KEY] = {
        "version": 1,
        "key": KEY,
        "data": ["not", "a", "log"] if data is None else data,
    }
    path = folder / KEY
    path.write_bytes(UNREADABLE)
    return path


def _set_aside(folder: Path) -> list[Path]:
    return sorted(folder.glob("*.unreadable-*"))


async def _load(hass: HomeAssistant) -> ActionLog:
    log = ActionLog(hass, ENTRY)
    await log.async_load()
    return log


def _issue(hass: HomeAssistant) -> ir.IssueEntry | None:
    return ir.async_get(hass).async_get_issue(DOMAIN, actions.action_log_issue_id(ENTRY))


async def _saved(hass: HomeAssistant) -> None:
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
    await hass.async_block_till_done()


async def test_an_unreadable_log_is_moved_aside_with_the_date_and_a_new_one_starts(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, freezer, caplog
) -> None:
    freezer.move_to(NOW)
    path = _unreadable(hass_storage, storage_dir)
    with caplog.at_level(logging.WARNING):
        log = await _load(hass)
    aside = storage_dir / f"{KEY}.unreadable-20261210-120000"
    assert not path.exists()
    assert aside.read_bytes() == UNREADABLE  # kept as it was
    assert log.entries() == []
    record = next(r for r in caplog.records if "action log could not be read" in r.getMessage())
    assert record.levelname == "WARNING"
    assert str(aside) in record.getMessage()
    assert record.exc_info is not None
    issue = _issue(hass)
    assert issue is not None
    assert (issue.translation_key, issue.translation_placeholders) == (
        "action_log_unreadable",
        {"aside_path": str(aside)},
    )
    assert (issue.severity, issue.is_fixable, issue.is_persistent) == (
        ir.IssueSeverity.WARNING,
        True,
        True,
    )
    # The new log is saved; the file moved aside stays untouched.
    log.append({"id": "1", "ts": NOW, "action": "recalculate", "result": "ok"})
    await _saved(hass)
    assert hass_storage[KEY]["data"] == {"entries": log.entries()}
    assert aside.read_bytes() == UNREADABLE


async def test_a_second_unreadable_log_in_the_same_second_gets_its_own_name(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, freezer
) -> None:
    freezer.move_to(NOW)
    earlier = storage_dir / f"{KEY}.unreadable-20261210-120000"
    earlier.write_bytes(b"earlier")
    _unreadable(hass_storage, storage_dir)
    await _load(hass)
    assert earlier.read_bytes() == b"earlier"  # never overwritten either
    assert (storage_dir / f"{KEY}.unreadable-20261210-120000-2").read_bytes() == UNREADABLE


@pytest.mark.parametrize(
    "data",
    [
        pytest.param({"entries": "nothing"}, id="entries-not-a-list"),
        pytest.param({}, id="no-entries"),
        pytest.param("text", id="not-an-object"),
    ],
)
async def test_content_this_version_did_not_write_is_unreadable(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, freezer, data: Any
) -> None:
    freezer.move_to(NOW)
    _unreadable(hass_storage, storage_dir, data)
    log = await _load(hass)
    assert log.entries() == []
    assert (storage_dir / f"{KEY}.unreadable-20261210-120000").exists()
    assert _issue(hass) is not None


async def test_a_log_of_a_newer_version_stays_in_place_and_is_never_written_over(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, freezer, caplog
) -> None:
    """A downgrade: the store of a newer HAGHS stays where it is for that version (review round 1, 3c)."""
    freezer.move_to(NOW)
    path = _unreadable(hass_storage, storage_dir)
    hass_storage[KEY] = {"version": 9, "key": KEY, "data": {"entries": [{"id": "newer"}]}}
    stored = json.loads(json.dumps(hass_storage[KEY]))
    with caplog.at_level(logging.WARNING):
        log = await _load(hass)
    assert log.entries() == []
    assert path.read_bytes() == UNREADABLE
    assert _set_aside(storage_dir) == []
    record = next(r for r in caplog.records if "written by a newer HAGHS version" in r.getMessage())
    assert record.levelname == "WARNING"
    issue = _issue(hass)
    assert (issue.translation_key, issue.translation_placeholders) == (
        "action_log_newer_version",
        {"store_path": str(path)},
    )
    assert (issue.severity, issue.is_fixable, issue.is_persistent) == (
        ir.IssueSeverity.WARNING,
        True,
        True,
    )
    log.append({"id": "1", "ts": NOW, "action": "recalculate", "result": "ok"})
    await _saved(hass)
    assert [e["id"] for e in log.entries()] == ["1"]
    assert hass_storage[KEY] == stored


async def test_a_log_that_cannot_be_moved_is_never_written_over(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, freezer, caplog
) -> None:
    freezer.move_to(NOW)
    path = _unreadable(hass_storage, storage_dir)
    stored = json.loads(json.dumps(hass_storage[KEY]))
    with (
        patch.object(actions.os, "rename", side_effect=PermissionError("read-only")),
        caplog.at_level(logging.WARNING),
    ):
        log = await _load(hass)
    assert path.read_bytes() == UNREADABLE
    record = next(r for r in caplog.records if "could not be moved aside" in r.getMessage())
    assert record.levelname == "WARNING"
    issue = _issue(hass)
    assert (issue.translation_key, issue.translation_placeholders) == (
        "action_log_unreadable_not_moved",
        {"store_path": str(path)},
    )
    # Actions still run and are listed in this run, but nothing is saved over the file.
    log.append({"id": "1", "ts": NOW, "action": "recalculate", "result": "ok"})
    await _saved(hass)
    assert [e["id"] for e in log.entries()] == ["1"]
    assert hass_storage[KEY] == stored
    assert path.read_bytes() == UNREADABLE


async def test_a_failing_repair_never_stops_the_log(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, caplog
) -> None:
    _unreadable(hass_storage, storage_dir)
    with patch.object(ir, "async_create_issue", side_effect=RuntimeError("registry")):
        log = await _load(hass)
    assert log.entries() == []
    assert "Could not raise the repair for the unreadable panel action log" in caplog.text


async def test_a_readable_log_raises_no_repair(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path
) -> None:
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": {"entries": []}}
    (storage_dir / KEY).write_text("{}")
    await _load(hass)
    assert _issue(hass) is None
    assert (storage_dir / KEY).exists()
    assert _set_aside(storage_dir) == []


@pytest.mark.parametrize(
    "translation_key",
    [actions.ACTION_LOG_NEWER_VERSION, actions.ACTION_LOG_UNREADABLE_NOT_MOVED],
)
async def test_a_clean_load_after_a_restart_removes_a_repair_left_from_before(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, translation_key: str
) -> None:
    """The repair is persistent: when the log reads cleanly after a restart, "actions are paused" goes away."""
    ir.async_create_issue(
        hass,
        DOMAIN,
        actions.action_log_issue_id(ENTRY),
        is_fixable=True,
        is_persistent=True,
        severity=ir.IssueSeverity.WARNING,
        translation_key=translation_key,
        translation_placeholders={"store_path": str(storage_dir / KEY)},
    )
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": {"entries": []}}
    (storage_dir / KEY).write_text("{}")
    log = await _load(hass)
    assert log.blocked is False
    assert _issue(hass) is None


async def test_the_moved_aside_repair_stays_after_a_restart_with_no_new_file_yet(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path
) -> None:
    """The kept file is still there: a restart whose new log has no file yet never takes the notice away."""
    _unreadable(hass_storage, storage_dir)
    await _load(hass)
    assert _issue(hass).translation_key == actions.ACTION_LOG_UNREADABLE
    hass_storage.pop(
        KEY, None
    )  # the restart: the new log has not been saved yet, so there is no file
    assert not (storage_dir / KEY).exists()
    log = await _load(hass)
    assert log.blocked is False
    assert _issue(hass).translation_key == actions.ACTION_LOG_UNREADABLE
    assert len(_set_aside(storage_dir)) == 1


async def test_removing_the_log_removes_its_repair(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path
) -> None:
    _unreadable(hass_storage, storage_dir)
    await actions.async_get_action_log(hass, ENTRY)
    assert _issue(hass) is not None
    await actions.async_remove_action_log(hass, ENTRY)
    assert _issue(hass) is None


async def test_the_repair_does_not_count_in_the_score(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path
) -> None:
    """HAGHS's own repairs are left out of the repairs penalty (`_calc_repairs`): the score stays as it was."""
    coord = make_coordinator(hass)
    before = coord._calc_repairs()
    _unreadable(hass_storage, storage_dir)
    await _load(hass)
    assert _issue(hass) is not None
    assert coord._calc_repairs() == before == (0, 0, [])


async def test_the_repair_can_be_confirmed(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path
) -> None:
    from homeassistant.components.repairs import ConfirmRepairFlow

    flow = await repairs.async_create_fix_flow(hass, actions.action_log_issue_id(ENTRY), None)
    assert isinstance(flow, ConfirmRepairFlow)


def test_the_repair_texts_are_translated() -> None:
    """English and German; pt-BR and ja carry the English text until v2.6.x."""
    folder = ROOT / "custom_components" / "haghs"
    strings = json.loads((folder / "strings.json").read_text("utf-8"))["issues"]
    english = json.loads((folder / "translations" / "en.json").read_text("utf-8"))["issues"]
    german = json.loads((folder / "translations" / "de.json").read_text("utf-8"))["issues"]
    for key, placeholder in (
        (actions.ACTION_LOG_UNREADABLE, "{aside_path}"),
        (actions.ACTION_LOG_UNREADABLE_NOT_MOVED, "{store_path}"),
        (actions.ACTION_LOG_NEWER_VERSION, "{store_path}"),
    ):
        assert english[key] == strings[key]
        description = english[key]["fix_flow"]["step"]["confirm"]["description"]
        assert placeholder in description
        assert placeholder in german[key]["fix_flow"]["step"]["confirm"]["description"]
        assert german[key] != english[key]
        for language in ("pt-BR", "ja"):
            other = json.loads((folder / "translations" / f"{language}.json").read_text("utf-8"))
            assert other["issues"][key] == english[key], language


# --- Review round 1 (P4 code review, 2026-12-10) ----------------------------------------------------------------


async def test_a_corrupt_log_home_assistant_set_aside_starts_empty_without_a_rename(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, caplog
) -> None:
    """Invalid JSON is Home Assistant's case: its Store moves the file to `.corrupt.<time>`, raises its own repair
    and loads None. HAGHS then starts an empty log and renames nothing (the file below stands for anything left)."""
    path = storage_dir / KEY
    path.write_bytes(
        b'{"version": 1, "data": {"entr'
    )  # what HA's Store finds unreadable; it loads None
    assert KEY not in hass_storage
    with caplog.at_level(logging.WARNING):
        log = await _load(hass)
    assert log.entries() == []
    assert path.read_bytes() == b'{"version": 1, "data": {"entr'
    assert _set_aside(storage_dir) == []
    assert _issue(hass) is None
    assert "action log" not in caplog.text
    log.append({"id": "1", "ts": NOW, "action": "recalculate", "result": "ok"})
    await _saved(hass)
    assert hass_storage[KEY]["data"] == {"entries": log.entries()}


@pytest.mark.parametrize("case", ["not-moved", "newer-version"])
async def test_removing_the_entry_keeps_a_log_file_that_was_kept_for_the_user(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, case: str
) -> None:
    """The repair asked the user to keep the file: deleting the entry does not delete it (review round 1, 3d)."""
    path = _unreadable(hass_storage, storage_dir)
    if case == "newer-version":
        hass_storage[KEY] = {"version": 9, "key": KEY, "data": {"entries": []}}
    stored = json.loads(json.dumps(hass_storage[KEY]))
    with patch.object(actions.os, "rename", side_effect=PermissionError("read-only")):
        await actions.async_get_action_log(hass, ENTRY)
    assert _issue(hass) is not None
    await actions.async_remove_action_log(hass, ENTRY)
    assert hass_storage[KEY] == stored
    assert path.read_bytes() == UNREADABLE


# --- Review round 2 (PR #281) -----------------------------------------------------------------------------------


@pytest.mark.parametrize("case", ["not-moved", "newer-version"])
async def test_removing_the_entry_keeps_a_kept_log_file_also_when_no_panel_command_loaded_it(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, case: str
) -> None:
    """No panel command since the start: the log is loaded at removal, so a kept file still stays (round 2, 1)."""
    path = _unreadable(hass_storage, storage_dir)
    if case == "newer-version":
        hass_storage[KEY] = {"version": 9, "key": KEY, "data": {"entries": []}}
    stored = json.loads(json.dumps(hass_storage[KEY]))
    assert ENTRY not in hass.data.get(actions.DATA_ACTION_LOGS, {})
    with patch.object(actions.os, "rename", side_effect=PermissionError("read-only")):
        await actions.async_remove_action_log(hass, ENTRY)
    assert hass_storage[KEY] == stored
    assert path.read_bytes() == UNREADABLE
    assert _set_aside(storage_dir) == []
    assert _issue(hass) is None  # the entry is gone, and its repair with it


async def test_content_this_version_did_not_write_without_a_file_only_warns(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, caplog
) -> None:
    """Nothing on disk to keep (the store had it in memory only): a warning, no repair, a new log starts."""
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": ["not", "a", "log"]}
    with caplog.at_level(logging.WARNING):
        log = await _load(hass)
    assert log.entries() == []
    assert _set_aside(storage_dir) == []
    assert _issue(hass) is None
    record = next(
        r for r in caplog.records if "could not be read; it starts empty" in r.getMessage()
    )
    assert record.levelname == "WARNING"
    log.append({"id": "1", "ts": NOW, "action": "recalculate", "result": "ok"})
    await _saved(hass)
    assert hass_storage[KEY]["data"] == {"entries": log.entries()}


async def test_removing_the_entry_without_a_panel_command_still_removes_a_readable_log(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": {"entries": []}}
    await actions.async_remove_action_log(hass, ENTRY)
    assert KEY not in hass_storage


@pytest.mark.parametrize(
    "error",
    [OSError("I/O error"), HomeAssistantError("Error while loading")],
    ids=["os", "home-assistant"],
)
async def test_a_log_that_fails_to_read_stays_in_place_without_a_rename(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    storage_dir: Path,
    caplog,
    error: Exception,
) -> None:
    """A failed read may hit a good log: it is not renamed, not written, a WARNING with the cause (round 2, 4b)."""
    good = {"entries": [{"id": "0", "ts": NOW, "action": "recalculate", "result": "ok"}]}
    hass_storage[KEY] = {"version": 1, "key": KEY, "data": good}
    path = storage_dir / KEY
    path.write_text(json.dumps(hass_storage[KEY]))
    stored = json.loads(json.dumps(hass_storage[KEY]))
    on_disk = path.read_bytes()
    with (
        patch.object(Store, "async_load", side_effect=error),
        caplog.at_level(logging.WARNING),
    ):
        log = await _load(hass)
    assert log.entries() == []
    assert path.read_bytes() == on_disk
    assert _set_aside(storage_dir) == []
    assert _issue(hass) is None
    record = next(r for r in caplog.records if "action log could not be read" in r.getMessage())
    assert record.levelname == "WARNING"
    assert record.exc_info is not None
    assert record.exc_info[1] is error
    assert str(path) in record.getMessage()
    log.append({"id": "1", "ts": NOW, "action": "recalculate", "result": "ok"})
    await _saved(hass)
    assert hass_storage[KEY] == stored
    await log.async_remove()
    assert hass_storage[KEY] == stored  # and removing the entry keeps it too
