"""Before and after an update on the page Updates (v2.7): what speaks against the next one, and what the last one left
behind (panel/update_check.py, panel/after_update.py, breaking_changes.py)."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.util import dt as dt_util

from custom_components.haghs import breaking_changes, update_watch
from custom_components.haghs.breaking_changes import changes_for, checked_changes, month_of
from custom_components.haghs.checks.backup import Backup, BackupCheck
from custom_components.haghs.cycle import Cycle
from custom_components.haghs.panel import after_update, update_check
from custom_components.haghs.panel.snapshot import build_snapshot
from tests import panel_fixtures as pf
from tests.one_check import changed

CORE = "update.home_assistant_core_update"


@pytest.fixture(autouse=True)
def _now(freezer: FrozenDateTimeFactory) -> None:
    freezer.move_to(pf.FROZEN)


def _snapshot(hass: HomeAssistant, coord: Any) -> dict[str, Any]:
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    return build_snapshot(hass, entry, coord)


async def _check(
    hass: HomeAssistant, *, installed: str = "2026.12.3", latest: str = "2026.12.4", **running: str
) -> tuple[Any, dict[str, Any]]:
    """The rows of the check by name, in a house with nothing wrong but the waiting update."""
    coord = await pf._instance(hass, healthy=10)
    coord.memory.update_watch._running = {"core": installed, **running}
    pf.pending_update(hass, CORE, installed, latest, coord, days=1)
    await pf.cycle(coord)
    return coord, _rows(hass, coord)


def _rows(hass: HomeAssistant, coord: Any) -> dict[str, Any]:
    found = update_check.update_check(hass, coord)
    assert found is not None
    return {row["check"]: row for row in found["rows"]} | {"whole": found["status"]}


async def test_a_patch_with_a_fresh_backup_has_nothing_against_it(hass: HomeAssistant) -> None:
    coord, _ = await _check(hass)
    with patch.object(Cycle, "last_backup", dt_util.utcnow() - timedelta(hours=25)):
        rows = _rows(hass, coord)
    assert {name: row["status"] for name, row in rows.items() if name != "whole"} == dict.fromkeys(
        ("backup", "repairs", "custom", "changes"), "ok"
    )
    assert rows["whole"] == "ok"


async def test_without_a_waiting_update_there_is_no_check(hass: HomeAssistant) -> None:
    coord = await pf._instance(hass, healthy=10)
    await pf.cycle(coord)
    assert update_check.update_check(hass, coord) is None
    pf.pending_update(hass, CORE, "2026.12.3", "unknown", coord, days=1)
    await pf.cycle(coord)
    assert update_check.update_check(hass, coord) is None


@pytest.mark.parametrize(
    ("hours", "features", "status"),
    [(27, 1 | 8, "attention"), (27, 1, "attention"), (None, 1 | 8, "attention"), (None, 1, "stop")],
)
async def test_the_backup(
    hass: HomeAssistant, hours: int | None, features: int, status: str
) -> None:
    coord, _ = await _check(hass)
    state = hass.states.get(CORE)
    hass.states.async_set(CORE, "on", {**state.attributes, "supported_features": features})
    last = dt_util.utcnow() - timedelta(hours=hours) if hours is not None else None
    coord.cycle = changed(coord, BackupCheck, source="core", status="not_configured")
    with patch.object(Cycle, "last_backup", last):
        row = _rows(hass, coord)["backup"]
    assert (row["status"], row["with_update"]) == (status, features > 1)


@pytest.mark.parametrize(
    ("source", "status", "elsewhere"),
    [
        ("addon", "ok", True),
        ("both", "ok", True),
        ("none", "user_confirmed", True),
        ("core", "ok", False),
        ("addon", "stale", False),
    ],
)
@pytest.mark.parametrize("last", [None, timedelta(days=5)])
async def test_a_backup_made_elsewhere(
    hass: HomeAssistant, source: str, status: str, elsewhere: bool, last: timedelta | None
) -> None:
    """The add-on says that it works, or the user that they take care: HAGHS does not know when, and claims nothing."""
    now = dt_util.utcnow()
    row = update_check._backup(
        now, None if last is None else now - last, Backup(source, status), True
    )
    assert (row["elsewhere"], row["status"]) == (elsewhere, "unknown" if elsewhere else "attention")
    fresh = update_check._backup(now, now - timedelta(hours=1), Backup(source, status), True)
    assert (fresh["elsewhere"], fresh["status"]) == (False, "ok")


async def test_the_repairs(hass: HomeAssistant) -> None:
    """One that names the version stops the update, also when the user ignored it. One that names a later version, or one
    you already have, is only open."""
    coord, _ = await _check(hass, latest="2027.1.0")

    def issue(name: str, breaks_in: str | None = None) -> None:
        ir.async_create_issue(
            hass,
            "mqtt",
            name,
            breaks_in_ha_version=breaks_in,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key=name,
        )

    issue("ignored", "2022.10.0")
    ir.async_ignore_issue(hass, "mqtt", "ignored", True)
    assert _rows(hass, coord)["repairs"]["status"] == "ok"
    issue("later", "2027.2.0")
    issue("past", "2026.12.0")
    row = _rows(hass, coord)["repairs"]
    assert (row["status"], row["breaks"], row["open"]) == ("attention", [], 2)
    pf.restart_repair(hass, "restart_required_1", "Browser Mod")
    row = _rows(hass, coord)["repairs"]
    assert (row["open"], row["restart"]) == (2, 1)
    with patch.object(update_check, "restart_notice", return_value=["browser_mod"]):
        assert _rows(hass, coord)["repairs"]["restart"] == 2
    issue("now", "2027.1")
    ir.async_ignore_issue(hass, "mqtt", "now", True)
    row = _rows(hass, coord)["repairs"]
    assert (row["status"], [item["issue_id"] for item in row["breaks"]]) == ("stop", ["now"])
    assert _rows(hass, coord)["whole"] == "stop"


async def test_custom_integrations(hass: HomeAssistant) -> None:
    coord, rows = await _check(hass, hacs="2.0")
    assert (rows["custom"]["status"], rows["custom"]["count"]) == ("unknown", 1)
    er.async_get(hass).async_get_or_create("update", "hacs", "card", suggested_object_id="card")
    pf.pending_update(hass, "update.card", "1", "2", coord, days=1)
    row = _rows(hass, coord)["custom"]
    assert (row["status"], [item["title"] for item in row["pending"]]) == ("attention", ["Card"])


async def test_changes_of_the_versions_in_between(hass: HomeAssistant, monkeypatch) -> None:
    def change(version: str, *domains: str) -> breaking_changes.BreakingChange:
        return breaking_changes.BreakingChange(
            version, frozenset(domains), {"en": version}, "https://example.invalid"
        )

    monkeypatch.setattr(
        breaking_changes,
        "checked_changes",
        lambda: {
            (2026, 11): (change("2026.11", "zwave_js"),),
            (2026, 12): (change("2026.12", "zwave_js", "mqtt"), change("2026.12", "hue")),
        },
    )
    hass.config.components.add("zwave_js")
    _coord, rows = await _check(hass, installed="2026.11.4", latest="2026.12.0")
    row = rows["changes"]
    assert (row["status"], row["unchecked"]) == ("attention", [])
    assert [(item["version"], item["domains"]) for item in row["items"]] == [
        ("2026.12", ["zwave_js"])
    ]
    hass.states.async_remove(CORE)
    pf.pending_update(hass, CORE, "2026.12.3", "2027.2.0", _coord, days=1)
    row = _rows(hass, _coord)["changes"]
    assert (row["status"], row["unchecked"]) == ("unknown", ["2027.1", "2027.2"])
    assert changes_for((2027, 1), (2027, 1), ["hue"]) == ([], [(2027, 1)]), "only a patch"
    assert changes_for((2026, 12), (2026, 12), ["hue"]) == ([], [])


def test_the_file_with_the_changes_is_complete() -> None:
    """Every version since the oldest supported one was checked, and each entry can be shown."""
    checked = checked_changes()
    assert list(checked) == sorted(checked)
    assert next(iter(checked)) == (2026, 7)
    changes, unchecked = changes_for((2026, 6), (2026, 12), ["hue"])
    assert ([change.version for change in changes], unchecked) == (["2026.11"], [])
    for change in (change for found in checked.values() for change in found):
        assert change.domains
        assert {"en", "de"} <= change.text.keys()
        assert all(text.endswith(".") and "`" not in text for text in change.text.values())
        assert change.link.startswith("https://www.home-assistant.io/blog/")
        assert month_of(change.version)


@pytest.mark.parametrize("content", ["{", "{}", '{"versions": {"soon": []}}'])
def test_a_damaged_file_means_nothing_was_checked(tmp_path, monkeypatch, content: str) -> None:
    file = tmp_path / "changes.json"
    file.write_text(content, encoding="utf-8")
    monkeypatch.setattr(breaking_changes, "FILE", file)
    checked_changes.cache_clear()
    try:
        assert changes_for((2026, 11), (2026, 12), ["hue"]) == ([], [(2026, 12)])
    finally:
        checked_changes.cache_clear()


# --- After an update --------------------------------------------------------------------------------------------------


async def test_what_came_with_the_update_leads_to_its_cause(hass: HomeAssistant) -> None:
    coord = await pf.scenario_update(hass)
    snapshot = _snapshot(hass, coord)
    found = snapshot["after_update"]
    causes = {cause["id"]: cause for cause in snapshot["causes"]["items"]}
    assert [sorted(causes[key]["entity_ids"]) for key in found["causes"]] == [
        ["sensor.robot_battery", "vacuum.robot"]
    ]
    assert (found["status"], found["settled"], found["until"]) == ("found", True, None)
    assert (found["backup_with_update"], found["restores_version"]) == (False, False)
    assert found["backup_at"] == (dt_util.utcnow() - timedelta(hours=9)).isoformat()


async def test_a_device_that_was_half_gone_before_did_not_go_with_the_update(
    hass: HomeAssistant,
) -> None:
    """HAGHS does not name it, and does not say either that nothing is missing."""
    coord = await pf._instance(hass, healthy=60)
    device = pf._device(hass, "robot")
    for name in ("one", "two"):
        pf.zombie(hass, f"sensor.{name}", device.id)
        pf.known_since(hass, f"sensor.{name}")
    old = er.async_get(hass).async_get("sensor.one").id
    pf.before_update(coord, {"core": "2026.11.4"}, [f"entity|{old}"])
    await pf.cycle(coord)
    assert len(coord.memory.update_watch.comparison().entities) == 1
    assert _snapshot(hass, coord)["after_update"] is None


async def test_a_repair_that_waits_for_a_restart_is_no_finding(hass: HomeAssistant) -> None:
    coord = await pf._instance(hass, healthy=60)
    pf.restart_repair(hass, "restart_required_1", "Browser Mod")
    pf.before_update(coord, {"core": "2026.11.4"})
    await pf.cycle(coord)
    assert _snapshot(hass, coord)["after_update"]["status"] == "ok"


@pytest.mark.parametrize(
    ("before", "supervisor", "restores"),
    [
        ({"core": "2026.11.4"}, True, True),
        ({"core": "2026.11.4"}, False, False),
        ({"hacs": "2.0.4"}, False, True),
    ],
)
async def test_whether_a_backup_brings_back_the_version(
    hass: HomeAssistant, before: dict[str, str], supervisor: bool, restores: bool
) -> None:
    coord = await pf._instance(hass, healthy=60)
    pf.before_update(coord, before)
    await pf.cycle(coord)
    with patch.object(after_update, "is_hassio", return_value=supervisor):
        assert _snapshot(hass, coord)["after_update"]["restores_version"] is restores


async def test_an_update_is_told_while_it_is_checked(hass: HomeAssistant) -> None:
    coord = await pf._instance(hass, healthy=60)
    coord.boot_time = dt_util.utcnow() - timedelta(minutes=20)
    pf.before_update(coord, {"hacs": "2.0.4"})
    await pf.cycle(coord)
    found = _snapshot(hass, coord)["after_update"]
    assert (found["status"], found["causes"]) == ("checking", [])
    assert found["until"] == (coord.boot_time + timedelta(minutes=70)).isoformat()
    assert [(row["domain"], row["before"], row["now"]) for row in found["versions"]] == [
        ("hacs", "2.0.4", "2.0.5")
    ]


async def test_the_backup_the_panel_had_made_with_the_update(hass: HomeAssistant) -> None:
    at = dt_util.utcnow()

    class Log:
        def __init__(self, *records: dict[str, Any]) -> None:
            self.records = records

        def entries(self) -> tuple[dict[str, Any], ...]:
            return self.records

    def record(minutes: int, **fields: Any) -> dict[str, Any]:
        ts = (at - timedelta(minutes=minutes)).isoformat()
        made = {"action": "install_update", "target": CORE, "ts": ts, "result": "ok"}
        return {**made, "before": {"backup": True}, **fields}

    def backed_up(*records: dict[str, Any]) -> bool:
        return after_update._backed_up(Log(*records), CORE, at)

    assert backed_up(record(20))
    assert backed_up(record(20, result="unknown"))
    assert not after_update._backed_up(None, CORE, at)
    for other in (
        record(20, before={"backup": False}),
        record(20, before=None),
        record(20, action="ignore"),
        record(20, target="update.some_app"),
        record(20, result="error"),
        record(-5),
        record(60 * 7),
    ):
        assert not backed_up(other)
    failed = record(30, result="error")
    without = record(20, before={"backup": False})
    assert not backed_up(failed, without), "the backup failed, then without one"
    assert not backed_up(without, record(25)), "the last try counts, whatever the order"
    assert backed_up(failed, record(20))


async def test_the_release_notes_of_what_runs_now(hass: HomeAssistant) -> None:
    class Integration:
        documentation = "https://github.com/Owner/Browser_Mod"
        issue_tracker = None

    hass.states.async_set(
        "update.browser_mod",
        "off",
        {"release_url": "https://github.com/owner/browser_mod/releases/2.5"},
    )
    hass.states.async_set(CORE, "off", {"release_url": "https://example.invalid/core"})
    assert after_update._release_url(hass, "core") == "https://example.invalid/core"
    assert after_update._release_url(hass, "not_loaded") is None
    with patch.object(after_update, "async_get_loaded_integration", return_value=Integration()):
        found = after_update._release_url(hass, "browser_mod")
        assert found == "https://github.com/owner/browser_mod/releases/2.5"
        hass.states.async_remove("update.browser_mod")
        assert after_update._release_url(hass, "browser_mod") is None


async def test_the_versions_of_this_run(hass: HomeAssistant) -> None:
    class Integration:
        version = "1.2"

    class NoVersion:
        version = None

    hass.config.components.add("in_use")
    hass.config.components.add("no_version")
    hass.config.components.add("haghs")
    found = {
        "in_use": Integration(),
        "installed": Integration(),
        "no_version": NoVersion(),
        "haghs": Integration(),
    }
    with patch.object(update_watch, "async_get_custom_components", return_value=found):
        assert await update_watch.async_versions(hass) == {
            "core": update_watch.CORE_VERSION,
            "in_use": "1.2",
        }
    watch = update_watch.UpdateWatch(hass, "entry")
    with patch.object(update_watch, "async_get_custom_components", side_effect=OSError):
        await watch.async_versions()
    before = json.dumps(watch.data())
    now = dt_util.utcnow()
    watch.follow(now, now, timedelta(), update_watch.Seen(frozenset(), {}, frozenset()), None)
    assert json.dumps(watch.data()) == before, "without the versions nothing is compared"


async def test_a_notice_alone_says_to_restart_first(hass: HomeAssistant) -> None:
    """From Home Assistant 2027.1 on the Marketplace asks for the restart without a repair."""
    coord, rows = await _check(hass)
    assert (rows["repairs"]["status"], rows["repairs"]["restart"]) == ("ok", 0)
    with patch.object(update_check, "restart_notice", return_value=["browser_mod"]):
        row = _rows(hass, coord)["repairs"]
    assert (row["status"], row["open"], row["restart"]) == ("attention", 0, 1)
