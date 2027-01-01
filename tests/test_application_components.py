"""Application pillar components: integration health, DB, recorder, core lag.

Each test pins one component of _async_calc_application (or its helpers) with
a known input/output pair, mirroring the pilot pattern from
tests/test_hardware_power.py.
"""

from __future__ import annotations

import logging
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from homeassistant.config_entries import ConfigEntryState
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.checks.recorder import Recorder, RecorderCheck
from custom_components.haghs.checks.stale import StaleCheck
from custom_components.haghs.scoring import integration_points
from tests.factories import make_coordinator


@pytest.fixture
def clean_local_db(hass):
    """Keep the sqlite size tests independent of test order and leftovers."""
    path = Path(hass.config.path("home-assistant_v2.db"))
    path.unlink(missing_ok=True)
    yield
    path.unlink(missing_ok=True)


def _write_local_db(hass, size: int) -> None:
    """Write a fake sqlite file (sync helper, no blocking open in async code)."""
    with open(hass.config.path("home-assistant_v2.db"), "wb") as handle:
        handle.write(b"x" * size)


# ----------------------------------------------------------------------------
# Integration health
# ----------------------------------------------------------------------------


def _unhealthy_entry(hass, index: int, state: ConfigEntryState) -> None:
    entry = MockConfigEntry(domain=f"other_{index}", data={})
    entry.add_to_hass(hass)
    # ConfigEntry.__setattr__ freezes `state` in this HA version, so bypass it.
    object.__setattr__(entry, "state", state)


async def test_stale_failure_uses_visible_application_fallback(hass, monkeypatch):
    coord = make_coordinator(hass)

    def fail():
        raise RuntimeError("stale calculation failed")

    monkeypatch.setattr(StaleCheck, "look", Mock(side_effect=fail))
    result = await coord._async_update_data()
    assert result["application_score"] == 100
    assert result["pillar_fallbacks"] == ["application"]
    assert result["rec_pillar_fallback"] is True
    assert result["stale_candidate_count"] == result["stale_watch_count"] == 0
    assert result["stale_candidates"] == result["stale_watch_entities"] == []
    assert result["stale_penalty"] == 0
    assert result["rec_stale"] is False


def _integration_points(coord) -> int:
    """What the counted entries cost while none of them has a zombie."""
    return integration_points(coord._count_unhealthy_integrations(), (), 0, 0)


def test_integration_health_zero_without_entries(hass) -> None:
    coord = make_coordinator(hass)
    assert _integration_points(coord) == 0


def test_integration_health_five_per_entry(hass) -> None:
    _unhealthy_entry(hass, 0, ConfigEntryState.SETUP_ERROR)
    coord = make_coordinator(hass)
    assert _integration_points(coord) == 5


def test_integration_health_counts_all_three_states(hass) -> None:
    _unhealthy_entry(hass, 0, ConfigEntryState.SETUP_ERROR)
    _unhealthy_entry(hass, 1, ConfigEntryState.SETUP_RETRY)
    _unhealthy_entry(hass, 2, ConfigEntryState.FAILED_UNLOAD)
    coord = make_coordinator(hass)
    assert _integration_points(coord) == 15


def test_integration_health_is_capped_at_15(hass) -> None:
    for index in range(4):
        _unhealthy_entry(hass, index, ConfigEntryState.SETUP_ERROR)
    coord = make_coordinator(hass)
    assert _integration_points(coord) == 15


@pytest.mark.parametrize(
    "state",
    [ConfigEntryState.SETUP_ERROR, ConfigEntryState.SETUP_RETRY, ConfigEntryState.FAILED_UNLOAD],
)
@pytest.mark.parametrize("excluded_index", [0, 1])
def test_integration_health_excludes_only_selected_adb_entry(hass, state, excluded_index) -> None:
    """An entry without devices can be excluded without excluding its sibling."""
    entries = [MockConfigEntry(domain="androidtv", title="Fire TV", data={}) for _ in range(2)]
    for entry in entries:
        entry.add_to_hass(hass)
        object.__setattr__(entry, "state", state)
    coord = make_coordinator(
        hass,
        options={"ignored_integration_entries": [entries[excluded_index].entry_id]},
    )
    assert coord._count_unhealthy_integrations() == 1
    assert _integration_points(coord) == 5


@pytest.mark.parametrize("selection", [None, [], ["removed-entry"]])
def test_empty_or_stale_exclusions_preserve_integration_health(hass, selection) -> None:
    _unhealthy_entry(hass, 0, ConfigEntryState.SETUP_ERROR)
    coord = make_coordinator(hass, options={"ignored_integration_entries": selection})
    assert coord._count_unhealthy_integrations() == 1
    assert _integration_points(coord) == 5


def test_integration_health_exclusion_preserves_cap_and_full_count(hass) -> None:
    entries = [MockConfigEntry(domain="androidtv", title="Fire TV", data={}) for _ in range(5)]
    for entry in entries:
        entry.add_to_hass(hass)
        object.__setattr__(entry, "state", ConfigEntryState.SETUP_ERROR)
    coord = make_coordinator(hass, options={"ignored_integration_entries": [entries[0].entry_id]})
    assert coord._count_unhealthy_integrations() == 4
    assert _integration_points(coord) == 15


def test_excluding_all_failed_entries_leaves_healthy_states_unchanged(hass) -> None:
    excluded = MockConfigEntry(domain="androidtv", data={})
    excluded.add_to_hass(hass)
    object.__setattr__(excluded, "state", ConfigEntryState.SETUP_ERROR)
    for state in ConfigEntryState:
        if state not in {
            ConfigEntryState.SETUP_ERROR,
            ConfigEntryState.SETUP_RETRY,
            ConfigEntryState.FAILED_UNLOAD,
        }:
            other = MockConfigEntry(domain="androidtv", data={})
            other.add_to_hass(hass)
            object.__setattr__(other, "state", state)
            coord = make_coordinator(
                hass, options={"ignored_integration_entries": [excluded.entry_id]}
            )
            assert coord._count_unhealthy_integrations() == 0
            # No actual integration was loaded: avoid fake loaded/unloading states at teardown.
            object.__setattr__(other, "state", ConfigEntryState.NOT_LOADED)
    coord = make_coordinator(hass, options={"ignored_integration_entries": [excluded.entry_id]})
    assert coord._count_unhealthy_integrations() == 0
    assert _integration_points(coord) == 0


# ----------------------------------------------------------------------------
# Maintenance / database
# ----------------------------------------------------------------------------


async def test_db_limit_is_dynamic(hass) -> None:
    coord = make_coordinator(hass, data={"db_sensor": "sensor.db"})
    for index in range(10):
        hass.states.async_set(f"sensor.filler_{index}", "1")
    hass.states.async_set("sensor.db", "500")
    db_mb, p_db, limit = await coord._async_calc_maintenance()
    assert db_mb == 500.0
    assert limit == 1000 + len(hass.states.async_all()) * 2.5
    assert p_db == 0


async def test_db_above_limit_costs_ten(hass) -> None:
    coord = make_coordinator(hass, data={"db_sensor": "sensor.db"})
    hass.states.async_set("sensor.db", "1500")
    _, p_db, limit = await coord._async_calc_maintenance()
    assert 1500.0 < limit * 2.5
    assert p_db == 10


async def test_db_far_above_limit_costs_thirty(hass) -> None:
    coord = make_coordinator(hass, data={"db_sensor": "sensor.db"})
    hass.states.async_set("sensor.db", "3000")
    _, p_db, _limit = await coord._async_calc_maintenance()
    assert p_db == 30


async def test_external_db_sensor_reporting_zero_skips_the_penalty(hass) -> None:
    coord = make_coordinator(hass, data={"db_sensor": "sensor.db"})
    hass.states.async_set("sensor.db", "0")
    assert await coord._async_get_db_size_mb() == 0.0


async def test_without_a_recorder_an_old_file_does_not_count(hass, clean_local_db) -> None:
    _write_local_db(hass, 2_000_000)
    assert await make_coordinator(hass)._async_get_db_size_mb() == 0.0


async def test_missing_sqlite_file_returns_zero(hass, clean_local_db) -> None:
    _recorder_writes_to(hass, f"sqlite:///{hass.config.path('home-assistant_v2.db')}")
    coord = make_coordinator(hass)
    assert await coord._async_get_db_size_mb() == 0.0


def _recorder_writes_to(hass, db_url: str) -> None:
    hass.data["recorder_instance"] = SimpleNamespace(
        db_url=db_url, keep_days=10, entity_filter=None
    )


@pytest.mark.parametrize(
    "address", ["sqlite:///{}", "sqlite:///{}?timeout=30", "sqlite:///file:{}?uri=true"]
)
async def test_a_sqlite_file_somewhere_else_is_measured(
    hass, clean_local_db, tmp_path, address
) -> None:
    """simon42 98592: 3.4 GB in another folder showed as 0 MB and could never cost points."""
    elsewhere = tmp_path / "history" / "ha.db"
    elsewhere.parent.mkdir()
    elsewhere.write_bytes(b"x" * 3_000_000)
    _recorder_writes_to(hass, address.format(elsewhere))
    assert await make_coordinator(hass)._async_get_db_size_mb() == 3_000_000 / (1024 * 1024)


async def test_the_default_address_is_the_file_in_the_config_folder(hass, clean_local_db) -> None:
    _write_local_db(hass, 2_000_000)
    _recorder_writes_to(hass, f"sqlite:///{hass.config.path('home-assistant_v2.db')}")
    assert await make_coordinator(hass)._async_get_db_size_mb() == 2_000_000 / (1024 * 1024)


@pytest.mark.parametrize(
    "address",
    [
        "mysql://ha:s3cret@core-mariadb/homeassistant?charset=utf8mb4",
        "postgresql://ha:s3cret@192.168.1.2/homeassistant",
        "s3cret, not an address",
        None,
    ],
)
async def test_with_another_database_an_old_sqlite_file_does_not_count(
    hass, clean_local_db, caplog, address
) -> None:
    """The file is a leftover from before the switch. The address holds a password and stays out of the log."""
    _write_local_db(hass, 2_000_000)
    _recorder_writes_to(hass, address)
    with caplog.at_level(logging.DEBUG):
        assert await make_coordinator(hass)._async_get_db_size_mb() == 0.0
    assert "s3cret" not in caplog.text


# ----------------------------------------------------------------------------
# Config audit bonus
# ----------------------------------------------------------------------------


def _audit_coordinator(hass, **recorder_info):
    return Recorder(**recorder_info)


def test_config_audit_zero_without_recorder(hass) -> None:
    assert _audit_coordinator(hass).bonus == 0


def test_config_audit_five_for_keep_days(hass) -> None:
    coord = _audit_coordinator(hass, available=True, keep_days=10)
    assert coord.bonus == 5


def test_config_audit_five_for_entity_filter(hass) -> None:
    coord = _audit_coordinator(hass, available=True, filtered=True)
    assert coord.bonus == 5


def test_config_audit_ten_for_both(hass) -> None:
    coord = _audit_coordinator(hass, available=True, keep_days=10, filtered=True)
    assert coord.bonus == 10


# ----------------------------------------------------------------------------
# Recorder info reader
# ----------------------------------------------------------------------------


async def test_recorder_info_is_read_from_hass_data(hass) -> None:
    hass.data["recorder_instance"] = SimpleNamespace(
        keep_days=10,
        entity_filter=object(),
    )
    make_coordinator(hass)
    info = await RecorderCheck().async_measure(hass, {})
    assert info.available is True
    assert info.keep_days == 10
    assert info.filtered is True


async def test_recorder_info_missing_instance(hass) -> None:
    make_coordinator(hass)
    info = await RecorderCheck().async_measure(hass, {})
    assert info.available is False
    assert info.keep_days is None


async def test_recorder_info_failure_is_logged(hass, caplog) -> None:
    class _BrokenRecorder:
        @property
        def keep_days(self):
            raise RuntimeError("boom")

    hass.data["recorder_instance"] = _BrokenRecorder()
    make_coordinator(hass)
    with caplog.at_level(logging.WARNING):
        info = await RecorderCheck().async_measure(hass, {})
    assert info.available is False
    assert "Failed to read recorder info" in caplog.text


# ----------------------------------------------------------------------------
# Core lag detection
# ----------------------------------------------------------------------------


def _set_core_update(hass, installed: str, latest: str) -> None:
    hass.states.async_set(
        "update.home_assistant_core_update",
        "off",
        {"installed_version": installed, "latest_version": latest},
    )


def test_core_lag_applies_after_three_months(hass) -> None:
    _set_core_update(hass, "2026.1.0", "2026.9.0")
    coord = make_coordinator(hass)
    p_backup, update_count, p_updates, p_core_lag, _ = coord._calc_updates()
    assert p_backup == 0
    assert update_count == 0
    assert p_core_lag == 20
    assert p_updates == 20


def test_core_lag_ignores_recent_versions(hass) -> None:
    _set_core_update(hass, "2026.8.0", "2026.9.0")
    coord = make_coordinator(hass)
    _, _, p_updates, p_core_lag, _ = coord._calc_updates()
    assert p_core_lag == 0
    assert p_updates == 0


def test_core_lag_survives_malformed_versions(hass) -> None:
    _set_core_update(hass, "2026.x", "2026.9.0")
    coord = make_coordinator(hass)
    _, _, _, p_core_lag, _ = coord._calc_updates()
    assert p_core_lag == 0


def test_core_lag_ignores_entity_without_versions(hass) -> None:
    hass.states.async_set("update.home_assistant_core_update", "off")
    coord = make_coordinator(hass)
    _, _, _, p_core_lag, _ = coord._calc_updates()
    assert p_core_lag == 0


def test_core_update_entity_detected_by_id(hass) -> None:
    _set_core_update(hass, "2026.9.0", "2026.9.0")
    coord = make_coordinator(hass)
    assert coord._detect_core_update_entity() == "update.home_assistant_core_update"


def test_core_update_entity_detected_by_title(hass) -> None:
    hass.states.async_set("update.ha_core", "off", {"title": "Home Assistant Core"})
    coord = make_coordinator(hass)
    assert coord._detect_core_update_entity() == "update.ha_core"


def test_core_update_entity_absent(hass) -> None:
    coord = make_coordinator(hass)
    assert coord._detect_core_update_entity() is None
