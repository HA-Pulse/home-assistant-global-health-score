"""The HAGHS panel (#267): registration, sidebar option, several entries, guarded setup, texts and fixtures.

The panel is read-only for administrators. Home Assistant always loads `frontend` and `http`; the test setup has
neither (no `hass_frontend` package), so these tests provide `hass.http` and mark `frontend` as loaded themselves.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.components import frontend
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

import custom_components.haghs as haghs_init
from custom_components.haghs import panel
from custom_components.haghs.checks.hardware.psi import Psi
from custom_components.haghs.const import (
    _CONFIG_VERSION,
    CONF_SHOW_PANEL_IN_SIDEBAR,
    CONF_STORAGE_TYPE,
    DOMAIN,
)
from custom_components.haghs.coordinator import HaghsDataUpdateCoordinator
from custom_components.haghs.sensor import HaghsSensor
from tests import test_score_deductions_unchanged as unchanged
from tests.factories import patch_disk

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).parent / "fixtures" / "panel"
FRONTEND = ROOT / "custom_components" / "haghs" / "panel" / "frontend"
_PSI = Psi(cpu=0.5, memory=0.5, io=0.5)


def _web(hass: HomeAssistant) -> MagicMock:
    http = MagicMock()
    http.async_register_static_paths = AsyncMock()
    hass.http = http
    hass.config.components.add("frontend")
    return http


def _entry(hass: HomeAssistant, title: str = "Home", **options: Any) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=title,
        data={},
        options=options,
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    return entry


def _patches():
    async def _fake_psi(_self: HaghsDataUpdateCoordinator) -> Psi:
        return _PSI

    return (
        patch("custom_components.haghs.checks.hardware.psi.read_psi", return_value=_PSI),
        patch("custom_components.haghs.checks.hardware.async_read_psi", _fake_psi),
        patch_disk(),
    )


async def _setup(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()


def _panel(hass: HomeAssistant) -> dict[str, Any] | None:
    registered = hass.data.get(frontend.DATA_PANELS, {}).get(panel.PANEL_URL_PATH)
    return registered.to_response() if registered is not None else None


async def test_setup_registers_an_admin_only_custom_panel(hass: HomeAssistant) -> None:
    http = _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)

    version = panel._files_hash(FRONTEND)
    assert _panel(hass) == {
        "component_name": "custom",
        "icon": "mdi:heart-pulse",
        "title": "HAGHS",
        "default_visible": True,
        "config": {
            "_panel_custom": {
                "name": "haghs-panel",
                "embed_iframe": False,
                "trust_external": False,
                "module_url": f"/api/haghs/static/{version}/haghs-panel.js",
            },
            "entries": [
                {
                    "entry_id": entry.entry_id,
                    "title": "Home",
                    "entity_id": "sensor.system_ha_global_health_score",
                }
            ],
        },
        "url_path": "haghs",
        "require_admin": True,
        "config_panel_domain": "haghs",
        "show_in_sidebar": True,
    }
    (configs,), _ = http.async_register_static_paths.call_args
    assert [(c.url_path, c.path, c.cache_headers) for c in configs] == [
        (f"/api/haghs/static/{version}", str(FRONTEND), True)
    ]


async def test_sidebar_option_off_keeps_the_panel_out_of_the_sidebar(hass: HomeAssistant) -> None:
    _web(hass)
    await _setup(hass, _entry(hass, **{CONF_SHOW_PANEL_IN_SIDEBAR: False}))
    registered = _panel(hass)
    assert registered is not None
    assert registered["show_in_sidebar"] is False
    assert registered["require_admin"] is True


async def test_unloading_the_last_entry_keeps_the_page_and_its_sidebar_item(
    hass: HomeAssistant,
) -> None:
    """Saving options reloads the entry: an open /haghs page is not sent away meanwhile, and the item does not blink."""
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.NOT_LOADED
    registered = _panel(hass)
    assert registered is not None
    assert registered["config"]["entries"] == []
    assert registered["show_in_sidebar"] is True
    assert hass.data[panel.DATA_PANEL].entries == {}


async def test_deleting_the_last_entry_removes_the_panel(hass: HomeAssistant) -> None:
    _web(hass)
    first = _entry(hass, title="Home")
    await _setup(hass, first)
    second = _entry(hass, title="Cabin")
    await _setup(hass, second)
    assert await hass.config_entries.async_remove(first.entry_id)
    await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert [e["title"] for e in registered["config"]["entries"]] == ["Cabin"]
    assert await hass.config_entries.async_remove(second.entry_id)
    await hass.async_block_till_done()
    assert _panel(hass) is None
    assert hass.data[panel.DATA_PANEL].registered is False


async def test_disabling_the_last_enabled_entry_removes_the_panel(hass: HomeAssistant) -> None:
    """Disabling is no reload: nothing comes back, so an empty /haghs page would stay (code review of #269)."""
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    assert await hass.config_entries.async_set_disabled_by(entry.entry_id, ConfigEntryDisabler.USER)
    await hass.async_block_till_done()
    assert _panel(hass) is None
    assert hass.data[panel.DATA_PANEL].registered is False
    # Enabling it again sets the panel up afresh.
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_set_disabled_by(entry.entry_id, None)
        await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert [e["title"] for e in registered["config"]["entries"]] == ["Home"]
    assert registered["show_in_sidebar"] is True


async def test_disabling_an_entry_that_did_not_reload_removes_the_panel(
    hass: HomeAssistant,
) -> None:
    """Options saved, the reload failed before the panel: disabling still removes it (code review of #270)."""
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    with patch.object(
        HaghsDataUpdateCoordinator,
        "async_config_entry_first_refresh",
        side_effect=ConfigEntryNotReady("test"),
    ):
        await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_RETRY
    registered = _panel(hass)
    assert registered is not None
    assert registered["config"]["entries"] == []
    assert await hass.config_entries.async_set_disabled_by(entry.entry_id, ConfigEntryDisabler.USER)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.NOT_LOADED
    assert _panel(hass) is None
    assert hass.data[panel.DATA_PANEL].registered is False


async def test_changes_of_other_entries_leave_the_panel_alone(hass: HomeAssistant) -> None:
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    other = MockConfigEntry(domain="other_domain", title="Other", data={})
    other.add_to_hass(hass)
    other.disabled_by = ConfigEntryDisabler.USER
    hass.config_entries.async_update_entry(other, title="Other renamed")
    hass.config_entries.async_update_entry(entry, title="Home renamed")
    await hass.async_block_till_done()
    assert _panel(hass) is not None
    assert hass.data[panel.DATA_PANEL].registered is True


async def test_disabling_one_of_two_entries_keeps_the_panel(hass: HomeAssistant) -> None:
    _web(hass)
    first = _entry(hass, title="Home")
    await _setup(hass, first)
    second = _entry(hass, title="Cabin")
    await _setup(hass, second)
    assert await hass.config_entries.async_set_disabled_by(first.entry_id, ConfigEntryDisabler.USER)
    await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert [e["title"] for e in registered["config"]["entries"]] == ["Cabin"]


async def test_deleting_the_last_enabled_entry_removes_the_panel_beside_a_disabled_one(
    hass: HomeAssistant,
) -> None:
    """A disabled entry shows nothing on the page, so it does not keep the panel (code review of #269)."""
    _web(hass)
    disabled = _entry(hass, title="Old")
    await hass.config_entries.async_set_disabled_by(disabled.entry_id, ConfigEntryDisabler.USER)
    entry = _entry(hass, title="Home")
    await _setup(hass, entry)
    assert _panel(hass) is not None
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert _panel(hass) is None
    assert hass.data[panel.DATA_PANEL].registered is False


async def test_several_entries_share_one_panel(hass: HomeAssistant) -> None:
    http = _web(hass)
    first = _entry(hass, "Home", **{CONF_SHOW_PANEL_IN_SIDEBAR: False})
    await _setup(hass, first)
    second = _entry(hass, "Cabin")
    await _setup(hass, second)

    registered = _panel(hass)
    assert registered is not None
    assert registered["show_in_sidebar"] is True  # one entry wants it
    assert [e["title"] for e in registered["config"]["entries"]] == ["Home", "Cabin"]
    assert http.async_register_static_paths.call_count == 1  # once per process

    assert await hass.config_entries.async_unload(second.entry_id)
    await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert registered["show_in_sidebar"] is True  # it may only reload: the item does not blink
    assert [e["entry_id"] for e in registered["config"]["entries"]] == [first.entry_id]

    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(second.entry_id)
        await hass.async_block_till_done()
    await hass.config_entries.async_set_disabled_by(second.entry_id, ConfigEntryDisabler.USER)
    await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert registered["show_in_sidebar"] is False
    assert [e["entry_id"] for e in registered["config"]["entries"]] == [first.entry_id]

    assert await hass.config_entries.async_unload(first.entry_id)
    await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert registered["config"]["entries"] == []
    assert registered["show_in_sidebar"] is False


async def test_entries_set_up_at_the_same_time_register_the_static_path_once(
    hass: HomeAssistant,
) -> None:
    """HA sets up the entries of a domain together; hashing the files awaits the executor."""
    http = _web(hass)
    first, second = _entry(hass, title="Home"), _entry(hass, title="Cabin")
    await asyncio.gather(
        panel.async_setup_panel(hass, first), panel.async_setup_panel(hass, second)
    )
    assert http.async_register_static_paths.call_count == 1
    registered = _panel(hass)
    assert registered is not None
    assert [e["title"] for e in registered["config"]["entries"]] == ["Home", "Cabin"]


async def test_a_reloaded_entry_keeps_its_place_in_the_panel(hass: HomeAssistant) -> None:
    """The first entry stays the one /haghs opens, whatever entry was reloaded last."""
    _web(hass)
    first = _entry(hass, title="Home")
    await _setup(hass, first)
    second = _entry(hass, title="Cabin")
    await _setup(hass, second)
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_reload(first.entry_id)
        await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert [e["title"] for e in registered["config"]["entries"]] == ["Home", "Cabin"]


async def test_unload_of_an_entry_the_panel_does_not_know_changes_nothing(
    hass: HomeAssistant,
) -> None:
    panel.async_unload_panel(hass, _entry(hass))
    assert panel.DATA_PANEL not in hass.data
    _web(hass)
    entry = _entry(hass, "Kept")
    await panel.async_setup_panel(hass, entry)
    panel.async_unload_panel(hass, _entry(hass, "Unknown"))
    assert list(hass.data[panel.DATA_PANEL].entries) == [entry.entry_id]


async def test_a_renamed_score_sensor_is_followed(hass: HomeAssistant) -> None:
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    registry = er.async_get(hass)
    # Another integration's entity with an entity ID change does not re-register the panel
    foreign = registry.async_get_or_create("sensor", "demo", f"{entry.entry_id}_score")
    registry.async_update_entity(foreign.entity_id, new_entity_id="sensor.demo_renamed")
    registry.async_update_entity(
        "sensor.system_ha_global_health_score", new_entity_id="sensor.haghs_home"
    )
    await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert registered["config"]["entries"][0]["entity_id"] == "sensor.haghs_home"

    # A change that is not an entity ID change leaves the panel alone
    with patch.object(panel, "_async_register") as register:
        registry.async_update_entity("sensor.haghs_home", name="Renamed")
        await hass.async_block_till_done()
    register.assert_not_called()


async def test_rename_after_the_entry_left_the_panel_is_ignored(hass: HomeAssistant) -> None:
    _web(hass)
    entry = _entry(hass)
    await panel.async_setup_panel(hass, entry)
    registry = er.async_get(hass)
    registry.async_get_or_create(
        "sensor", DOMAIN, f"{entry.entry_id}_score", suggested_object_id="haghs_score"
    )
    panel.async_unload_panel(hass, entry)
    hass.data[panel.DATA_PANEL].entries["keep"] = True  # another entry keeps the panel alive
    with patch.object(panel, "_async_register") as register:
        registry.async_update_entity("sensor.haghs_score", new_entity_id="sensor.haghs_new")
        await hass.async_block_till_done()
    register.assert_not_called()


async def test_without_frontend_or_http_the_panel_is_skipped(hass: HomeAssistant) -> None:
    entry = _entry(hass)
    await _setup(hass, entry)  # the plain test setup: no http, no frontend
    assert entry.state is ConfigEntryState.LOADED
    assert _panel(hass) is None
    assert panel.DATA_PANEL not in hass.data


async def test_a_panel_failure_never_blocks_the_score_sensor(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    http = _web(hass)
    http.async_register_static_paths.side_effect = RuntimeError("boom")
    entry = _entry(hass)
    await _setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
    assert hass.states.get("sensor.system_ha_global_health_score") is not None
    assert _panel(hass) is None
    warnings = [r for r in caplog.records if "HAGHS panel" in r.getMessage()]
    assert [r.levelname for r in warnings] == ["WARNING"]


async def test_a_setup_failing_halfway_leaves_no_entry_behind(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """The entry was added before the registration raised; its unload still takes it out."""
    _web(hass)
    entry = _entry(hass)
    with patch.object(
        frontend, "async_register_built_in_panel", side_effect=ValueError("frontend")
    ):
        await _setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
    assert hass.data[panel.DATA_PANEL].entries == {entry.entry_id: True}
    assert [r.levelname for r in caplog.records if "HAGHS panel" in r.getMessage()] == ["WARNING"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert hass.data[panel.DATA_PANEL].entries == {}


async def test_a_renamed_entry_reaches_the_entry_picker(hass: HomeAssistant) -> None:
    """A title change fires the update listener, which reloads the entry and registers the panel again."""
    _web(hass)
    entry = _entry(hass, title="Home")
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        hass.config_entries.async_update_entry(entry, title="Cabin")
        await hass.async_block_till_done()
    registered = _panel(hass)
    assert registered is not None
    assert [e["title"] for e in registered["config"]["entries"]] == ["Cabin"]


def test_a_removed_panel_package_loads_as_none_without_a_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.haghs")
    with patch.dict(sys.modules, {"custom_components.haghs.panel": None}):
        assert haghs_init._load_panel() is None
    assert [(r.levelname, r.getMessage()) for r in caplog.records] == [
        ("DEBUG", "HAGHS: The panel package is not installed")
    ]


def test_a_panel_that_cannot_import_logs_one_warning(caplog: pytest.LogCaptureFixture) -> None:
    """An HA API the panel imports moved: the panel is off, the log says why."""
    moved = ImportError(
        "cannot import name 'StaticPathConfig' from 'homeassistant.components.http'"
    )
    with patch.object(haghs_init.importlib, "import_module", side_effect=moved):
        assert haghs_init._load_panel() is None
    assert [(r.levelname, r.getMessage()) for r in caplog.records] == [
        ("WARNING", "HAGHS: Could not load the HAGHS panel")
    ]
    assert caplog.records[0].exc_info is not None
    assert caplog.records[0].exc_info[1] is moved


def test_any_other_error_while_importing_the_panel_logs_one_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Not only import errors: a changed HA helper can raise anything while the panel module loads."""
    broken = AttributeError("module 'homeassistant.util.hass_dict' has no attribute 'HassKey'")
    with patch.object(haghs_init.importlib, "import_module", side_effect=broken):
        assert haghs_init._load_panel() is None
    assert [(r.levelname, r.getMessage()) for r in caplog.records] == [
        ("WARNING", "HAGHS: Could not load the HAGHS panel")
    ]


def test_the_shipped_panel_package_loads() -> None:
    assert haghs_init._load_panel() is panel


async def test_a_panel_someone_else_put_at_haghs_is_left_alone(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    _web(hass)
    frontend.async_register_built_in_panel(
        hass, "iframe", "Other", "mdi:web", frontend_url_path="haghs", config={"url": "/x"}
    )
    entry = _entry(hass)
    await _setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
    assert [r.levelname for r in caplog.records if "HAGHS panel" in r.getMessage()] == ["WARNING"]
    assert (_panel(hass) or {}).get("component_name") == "iframe"
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert (_panel(hass) or {}).get("component_name") == "iframe"


async def test_without_the_panel_package_the_integration_works(hass: HomeAssistant) -> None:
    """Removability: the integration runs as before when the panel package is gone."""
    _web(hass)
    entry = _entry(hass)
    with patch.object(haghs_init, "panel", None):
        await _setup(hass, entry)
        assert entry.state is ConfigEntryState.LOADED
        assert await hass.config_entries.async_unload(entry.entry_id)
        assert await hass.config_entries.async_remove(entry.entry_id)
    assert _panel(hass) is None


def test_files_hash_changes_with_any_shipped_file(tmp_path: Path) -> None:
    (tmp_path / "a.js").write_text("one", encoding="utf-8")
    first = panel._files_hash(tmp_path)
    assert len(first) == 16
    (tmp_path / "b.js").write_text("two", encoding="utf-8")
    second = panel._files_hash(tmp_path)
    (tmp_path / "b.js").write_text("three", encoding="utf-8")
    assert len({first, second, panel._files_hash(tmp_path)}) == 3


def test_manifest_orders_after_frontend_and_http_without_hard_dependencies() -> None:
    manifest = json.loads((ROOT / "custom_components/haghs/manifest.json").read_text())
    assert manifest["after_dependencies"] == ["frontend", "http"]
    assert manifest["dependencies"] == []


# --- Texts ---------------------------------------------------------------------------------------------------


def _common(language: str) -> dict[str, str]:
    path = ROOT / "custom_components/haghs/translations" / f"{language}.json"
    return json.loads(path.read_text(encoding="utf-8"))["common"]


def _shipped_english() -> dict[str, str]:
    text = (FRONTEND / "texts.js").read_text(encoding="utf-8")
    body = text[text.index("{") : text.rindex("}") + 1]
    entries = [line.strip().rstrip(",") for line in body.strip("{}").splitlines() if line.strip()]
    return dict(
        (key.strip(), json.loads(value.strip()))
        for key, value in (entry.split(":", 1) for entry in entries)
    )


def test_shipped_english_texts_equal_strings_json() -> None:
    strings = json.loads(
        (ROOT / "custom_components/haghs/strings.json").read_text(encoding="utf-8")
    )["common"]
    wanted = {k: v for k, v in strings.items() if k.startswith("panel_")}
    wanted |= {"pillar_hardware": strings["pillar_hardware"]}
    wanted |= {"pillar_application": strings["pillar_application"]}
    assert _shipped_english() == wanted


def test_german_has_every_panel_text() -> None:
    english = {k: v for k, v in _common("en").items() if k.startswith("panel_")}
    german = {k: v for k, v in _common("de").items() if k.startswith("panel_")}
    assert german.keys() == english.keys()
    # Owner decision B-20261216-104400: "Updates" is the German page title too.
    # v2.6: words that are the same in German.
    assert {key for key in english if german[key] == english[key]} == {
        "panel_tab_tour",  # "Check-up" (v2.6.1)
        "panel_tab_updates",
        "panel_check_backup",
        "panel_updates_title",
        "panel_details_application",
        "panel_dialog_ignore_label",
        "panel_history_details",
        "panel_history_score",
        "panel_used_automation",
        "panel_used_dashboard",
        "panel_used_person",
    }


def test_every_text_key_the_view_model_builds_exists() -> None:
    """Row and note keys are built from source names; each one must have an English text."""
    english = _shipped_english()
    counted = {"zombies", "integrations", "updates", "repairs", "stale"}
    sources = set(unchanged_sources())
    for source in sources:
        assert f"panel_source_{source}" in english
        if source in counted:
            assert {f"panel_row_{source}_one", f"panel_row_{source}_other"} <= english.keys()
        else:
            assert f"panel_row_{source}" in english
    for note in ("dead_devices", "empty_devices", "stale_candidates", "unregistered"):
        assert {f"panel_note_{note}_one", f"panel_note_{note}_other"} <= english.keys()
    for note in ("cpu_ram_unmeasured", "backup_unverified"):
        assert f"panel_note_{note}" in english


def unchanged_sources() -> tuple[str, ...]:
    from tests.one_check import (
        SCORE_DEDUCTION_SOURCES_APPLICATION,
        SCORE_DEDUCTION_SOURCES_HARDWARE,
    )

    return SCORE_DEDUCTION_SOURCES_HARDWARE + SCORE_DEDUCTION_SOURCES_APPLICATION


# --- Fixtures shared with the JS tests and the browser harness ---------------------------------------------

# name -> scenario of tests/test_score_deductions_unchanged.py (or a new one with the same shape)
FIXTURE_SCENARIOS: dict[str, tuple[dict, float, bool, dict[str, Any]]] = {
    "mixed": unchanged.SCENARIOS["all_sources"],
    "sketch": (dict(cpu=0.0, memory=0.0, io=0.0), 500, False, dict(updates=1, repairs=1, bonus=5)),
    "clean": (dict(cpu=0.0, memory=0.0, io=0.0), 500, False, dict()),
    "critical": unchanged.SCENARIOS["floors"],
}


async def _state_object(hass: HomeAssistant, name: str) -> dict[str, Any]:
    """The score sensor's state object as the browser sees it, from a real coordinator result."""
    with patch.dict(unchanged.SCENARIOS, {name: FIXTURE_SCENARIOS[name]}):
        result = await unchanged.scenario_result(hass, name)
    coord = MagicMock()
    coord.data = result
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_STORAGE_TYPE: "ssd"})
    sensor = HaghsSensor(coord, entry)
    attributes = json.loads(json.dumps(sensor.extra_state_attributes, sort_keys=True))
    return {
        "entity_id": "sensor.system_ha_global_health_score",
        "state": str(sensor.native_value),
        "attributes": attributes,
    }


@pytest.mark.parametrize("name", sorted(FIXTURE_SCENARIOS))
async def test_panel_fixtures_match_the_current_sensor(
    hass: HomeAssistant, freezer, name: str
) -> None:
    """The fixtures the JS tests read are real sensor states of this code (refresh: HAGHS_WRITE_PANEL_FIXTURES=1)."""
    freezer.move_to(unchanged.FROZEN)
    state = await _state_object(hass, name)
    path = FIXTURES / f"{name}.json"
    if os.environ.get("HAGHS_WRITE_PANEL_FIXTURES") == "1":
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(state, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    assert json.loads(path.read_text(encoding="utf-8")) == state
