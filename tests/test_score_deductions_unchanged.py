"""`score_deductions` adds one key and changes nothing else: score, every attribute and every rec_* flag stay.

The pins in tests/data/score_deductions_dev.json are the complete results of the same scenarios on dev c57f662
before this change, captured on a clean checkout of that commit without PR code, clock frozen at FROZEN.
Together the scenarios cover every source, the update cap, the cap at
100, the hard cap at 99 and the floors at 0. `scenario_result` uses only what dev already had, so the same
code produced the pins.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs.const import CONF_STORAGE_TYPE
from custom_components.haghs.coordinator import (
    HaghsDataUpdateCoordinator,
    _BackupResult,
    _StaleResult,
)
from tests.factories import (
    BACKUP_V26_UNSET,
    CORE_LAG_V26_UNSET,
    GB,
    make_coordinator,
    patch_disk,
    patch_psi,
)

FROZEN = "2026-12-09T12:00:00+00:00"
PINS = json.loads(
    (Path(__file__).parent / "data" / "score_deductions_dev.json").read_text(encoding="utf-8")
)

# name -> (PSI, free GB on a 100 GB SSD, RPi under-voltage, application sub-results)
SCENARIOS: dict[str, tuple[dict, float, bool, dict[str, Any]]] = {
    "all_sources": (
        dict(cpu=10.0, memory=20.0, io=40.0),
        8,
        True,
        dict(
            zombies=(4, 3),
            unhealthy=1,
            p_db=10,
            p_backup=30,
            updates=2,
            core_lag=True,
            bonus=5,
            repairs=1,
            stale_watch=1,
        ),
    ),
    "update_cap": (
        dict(cpu=0.0, memory=0.0, io=None),
        500,
        False,
        dict(updates=8, core_lag=True, bonus=10),
    ),
    "hard_cap_99": (dict(cpu=30.0, memory=0.0, io=0.0), 500, False, dict(zombies=(1, 1), bonus=5)),
    "floors": (
        dict(cpu=100.0, memory=100.0, io=None),
        1,
        True,
        dict(
            zombies=(50, 20), unhealthy=3, p_db=30, p_backup=30, updates=3, repairs=2, stale_watch=2
        ),
    ),
}


# recommendation_keys (Q9, added after the capture): the key of each pinned recommendation line, in order.
RECOMMENDATION_KEYS = {
    "all_sources": [
        "rec_stale",
        "rec_cpu_load_psi",
        "rec_ram_pressure_psi",
        "rec_io_pressure",
        "rec_disk_ssd_low",
        "rec_power_unstable",
        "rec_backup_stale",
        "rec_updates_pending",
        "rec_zombies",
        "rec_core_lag",
        "rec_integration_health",
        "rec_config_audit",
        "rec_repairs",
    ],
    "floors": [
        "rec_stale",
        "rec_cpu_load_psi",
        "rec_ram_pressure_psi",
        "rec_disk_ssd_low",
        "rec_power_unstable",
        "rec_backup_stale",
        "rec_updates_pending",
        "rec_zombies",
        "rec_integration_health",
        "rec_config_audit",
        "rec_repairs",
    ],
    "hard_cap_99": ["rec_cpu_load_psi", "rec_zombies", "rec_config_audit"],
    "update_cap": ["rec_updates_pending", "rec_core_lag"],
}


async def scenario_result(hass: HomeAssistant, name: str) -> dict[str, Any]:
    """The complete coordinator result of one scenario, JSON-normalised like the pins."""
    psi, free_gb, power, app = SCENARIOS[name]
    coord = make_coordinator(hass, data={CONF_STORAGE_TYPE: "ssd"})
    if power:
        hass.states.async_set("binary_sensor.rpi_power_status", "on")
    zombies = app.get("zombies", (0, 0))
    updates = app.get("updates", 0)
    p_core_lag = 20 if app.get("core_lag") else 0
    p_updates = min(35, updates * 5 + p_core_lag)
    repairs = app.get("repairs", 0)
    stale_watch = app.get("stale_watch", 0)
    stale = _StaleResult(watch_count=stale_watch, penalty=min(10, 5 * stale_watch))
    zombie_result = ([], zombies[1], zombies[0], {}, [], 0, {}, {}, {}, {}, {})

    async def maintenance(_self):
        return 0.0, app.get("p_db", 0), 1000.0

    cls = HaghsDataUpdateCoordinator
    with (
        patch_psi(**psi),
        patch_disk(total=100 * GB, free=free_gb * GB),
        patch.object(cls, "_calc_zombies", return_value=zombie_result),
        patch.object(cls, "_count_unhealthy_integrations", return_value=app.get("unhealthy", 0)),
        patch.object(cls, "_list_unhealthy_integrations", return_value=[]),
        patch.object(
            cls, "_calc_backup", return_value=_BackupResult(p_backup=app.get("p_backup", 0))
        ),
        patch.object(
            cls,
            "_calc_updates",
            return_value=(app.get("p_backup", 0), updates, p_updates, p_core_lag, []),
        ),
        patch.object(cls, "_calc_config_audit", return_value=app.get("bonus", 0)),
        patch.object(cls, "_calc_repairs", return_value=(min(10, 5 * repairs), repairs, [])),
        patch.object(cls, "_calc_stale_entities", return_value=stale),
        patch.object(cls, "_async_calc_maintenance", maintenance),
    ):
        hw_result = await coord._async_calc_hardware()
        app_result = await coord._async_calc_application()
    coord._rec_translations = await coord._async_load_rec_translations()
    return json.loads(json.dumps(coord._build_result(hw_result, app_result), sort_keys=True))


@pytest.mark.parametrize("name", sorted(SCENARIOS))
async def test_everything_but_the_new_key_equals_dev(
    hass: HomeAssistant, freezer, name: str
) -> None:
    freezer.move_to(FROZEN)
    result = await scenario_result(hass, name)
    assert "score_deductions" in result
    entries = result.pop("score_deductions")
    # The #254 keys added later: unset, as the backup calculation is replaced here.
    assert {key: result.pop(key) for key in BACKUP_V26_UNSET} == BACKUP_V26_UNSET
    # rec_core_lag_ignored added later (#256): no Core update entity, so False.
    assert {key: result.pop(key) for key in CORE_LAG_V26_UNSET} == CORE_LAG_V26_UNSET
    # recommendation_keys added later (Q9): one key per pinned recommendation line.
    assert result.pop("recommendation_keys") == RECOMMENDATION_KEYS[name]
    assert result == PINS[name]

    # The new key explains the pinned pillar scores: application exactly; hardware up to the truncation of the
    # pillar to an integer (below 1) plus the rounding of each entry to one decimal.
    def points(pillar: str) -> float:
        return sum(entry["points"] for entry in entries if entry["pillar"] == pillar)

    assert 100 + points("application") == PINS[name]["application_score"]
    hardware = 100 + points("hardware")
    assert PINS[name]["hardware_score"] - 0.2 <= hardware < PINS[name]["hardware_score"] + 1.2
