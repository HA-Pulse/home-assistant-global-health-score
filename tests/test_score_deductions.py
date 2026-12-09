"""`score_deductions`: what moved each pillar away from 100, from the values the score is calculated with.

The pillar scores themselves are pinned by the existing "unchanged" tests; here every source, the order, the
count, the adjustments of the formula and the invariant "100 + points = pillar score" are checked.
"""

from __future__ import annotations

import math
from pathlib import Path
from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs.const import (
    CONF_CPU_SENSOR,
    CONF_RAM_SENSOR,
    CONF_STORAGE_TYPE,
    DOMAIN,
    SCORE_DEDUCTION_SOURCES_APPLICATION,
    SCORE_DEDUCTION_SOURCES_HARDWARE,
)
from custom_components.haghs.coordinator import (
    HaghsDataUpdateCoordinator,
    _BackupResult,
    _StaleResult,
)
from custom_components.haghs.sensor import HaghsSensor
from tests.factories import GB, deduction, make_coordinator, patch_disk, patch_psi

ATTRIBUTES_DOC = Path(__file__).parent.parent / "docs" / "attributes.md"


def _sum(entries: list[dict], pillar: str) -> float:
    return sum(entry["points"] for entry in entries if entry["pillar"] == pillar)


async def _hardware(
    hass: HomeAssistant, *, psi: dict, free_gb: float = 500, power: bool = False, data=None
):
    coord = make_coordinator(hass, data=data or {CONF_STORAGE_TYPE: "ssd"})
    if power:
        hass.states.async_set("binary_sensor.rpi_power_status", "on")
    with patch_psi(**psi), patch_disk(total=100 * GB, free=free_gb * GB):
        return await coord._async_calc_hardware()


def _zombies(count: int, penalty: int) -> tuple:
    """A `_calc_zombies` result with `count` zombies costing `penalty` points."""
    return ([], penalty, count, {}, [], 0, {}, {}, {}, {}, {})


async def _application(
    hass: HomeAssistant,
    *,
    zombies: tuple[int, int] = (0, 0),
    unhealthy: int = 0,
    p_db: int = 0,
    p_backup: int = 0,
    updates: int = 0,
    core_lag: bool = False,
    bonus: int = 0,
    repairs: int = 0,
    stale_watch: int = 0,
):
    """The application pillar with each sub-calculation replaced by the given values."""
    coord = make_coordinator(hass)
    p_core_lag = 20 if core_lag else 0
    p_updates = min(35, updates * 5 + p_core_lag)
    stale = _StaleResult(watch_count=stale_watch, penalty=min(10, 5 * stale_watch))
    cls = HaghsDataUpdateCoordinator
    with (
        patch.object(cls, "_calc_zombies", lambda _self: _zombies(*zombies)),
        patch.object(cls, "_count_unhealthy_integrations", lambda _self: unhealthy),
        patch.object(cls, "_list_unhealthy_integrations", lambda _self: []),
        patch.object(cls, "_calc_backup", lambda _self: _BackupResult(p_backup=p_backup)),
        patch.object(
            cls,
            "_calc_updates",
            lambda _self, backup: (backup.p_backup, updates, p_updates, p_core_lag, []),
        ),
        patch.object(cls, "_calc_config_audit", lambda _self: bonus),
        patch.object(cls, "_calc_repairs", lambda _self: (min(10, 5 * repairs), repairs, [])),
        patch.object(cls, "_calc_stale_entities", lambda _self: stale),
    ):

        async def maintenance(_self):
            return 0.0, p_db, 1000.0

        with patch.object(cls, "_async_calc_maintenance", maintenance):
            return await coord._async_calc_application()


async def test_clean_instance_has_no_entries(hass: HomeAssistant) -> None:
    hw = await _hardware(hass, psi=dict(cpu=0.0, memory=0.0, io=0.0))
    app = await _application(hass)
    assert (hw.hardware_score, hw.deductions) == (100.0, [])
    assert (app.app_score, app.deductions) == (100, [])


@pytest.mark.parametrize(
    ("psi", "free_gb", "power", "expected"),
    [
        # (90 + 75 + 100 + 80) / 4 = 86.25; the I/O component scores 100 and has no entry
        (
            dict(cpu=10.0, memory=20.0, io=5.0),
            8,
            False,
            [
                deduction("cpu", "hardware", -2.5),
                deduction("ram", "hardware", -6.2),
                deduction("disk", "hardware", -5),
            ],
        ),
        # I/O measured and penalised: the RAM gap is divided by 4, power is flat
        (
            dict(cpu=0.0, memory=20.0, io=40.0),
            500,
            True,
            [
                deduction("ram", "hardware", -6.2),
                deduction("io", "hardware", -12.5),
                deduction("power", "hardware", -20),
            ],
        ),
    ],
)
async def test_hardware_entries(hass: HomeAssistant, psi, free_gb, power, expected) -> None:
    hw = await _hardware(hass, psi=psi, free_gb=free_gb, power=power)
    assert hw.deductions == expected
    assert all(entry["pillar"] == "hardware" and entry["count"] is None for entry in hw.deductions)
    # Invariant: 100 + points = the unrounded pillar score, up to the rounding of each entry to one decimal.
    assert math.isclose(
        100 + _sum(hw.deductions, "hardware"), hw.hardware_score, abs_tol=0.05 * len(hw.deductions)
    )


async def test_hardware_floor_entry_gives_back_what_the_clamp_kept(hass: HomeAssistant) -> None:
    """Power on a pillar already below 20 points: the floor at 0 appears with the points the clamp returned."""
    hw = await _hardware(hass, psi=dict(cpu=100.0, memory=100.0, io=None), free_gb=1, power=True)
    assert hw.hardware_score == 0.0
    sources = [entry["source"] for entry in hw.deductions]
    assert sources == ["cpu", "ram", "disk", "power", "floor_0"]
    floor = hw.deductions[-1]
    assert floor["points"] > 0
    assert math.isclose(
        100 + _sum(hw.deductions, "hardware"), 0.0, abs_tol=0.05 * len(hw.deductions)
    )


async def test_hardware_with_sensors_and_unmeasured_ram(hass: HomeAssistant) -> None:
    """Without PSI the classic sensors count; a component that is not measured has no entry and no divisor."""
    hass.states.async_set("sensor.cpu", "95")
    hw = await _hardware(
        hass, psi={}, free_gb=500, data={CONF_STORAGE_TYPE: "ssd", CONF_CPU_SENSOR: "sensor.cpu"}
    )
    # CPU and Disk averaged: the CPU gap (p_cpu) is divided by 2, RAM has no entry
    assert hw.cpu_ram_source == "partial"
    assert hw.deductions == [deduction("cpu", "hardware", -hw.p_cpu / 2)]
    assert hw.p_cpu > 0
    assert hw.hardware_score == 100 - hw.p_cpu / 2


async def test_hardware_with_both_sensors(hass: HomeAssistant) -> None:
    hass.states.async_set("sensor.cpu", "30")
    hass.states.async_set("sensor.ram", "75")
    data = {CONF_STORAGE_TYPE: "ssd", CONF_CPU_SENSOR: "sensor.cpu", CONF_RAM_SENSOR: "sensor.ram"}
    hw = await _hardware(hass, psi={}, free_gb=500, data=data)
    # (90 + 84 + 100) / 3: CPU at 30 % costs 10, RAM at 75 % costs 16, the disk nothing
    assert hw.deductions == [deduction("cpu", "hardware", -3.3), deduction("ram", "hardware", -5.3)]


async def test_every_application_source_in_order_with_count(hass: HomeAssistant) -> None:
    app = await _application(
        hass,
        zombies=(4, 3),
        unhealthy=1,
        p_db=10,
        p_backup=30,
        updates=2,
        core_lag=True,
        bonus=5,
        repairs=1,
        stale_watch=1,
    )
    # 100 - 3 - 5 - 30 - 10 - 20 - 10 - 5 - 5 + 5 = 17
    assert app.deductions == [
        deduction("zombies", "application", -3, 4),
        deduction("integrations", "application", -5, 1),
        deduction("backup", "application", -30),
        deduction("updates", "application", -10, 2),
        deduction("core_lag", "application", -20),
        deduction("database", "application", -10),
        deduction("repairs", "application", -5, 1),
        deduction("stale", "application", -5, 1),
        deduction("config_bonus", "application", 5),
    ]
    assert app.app_score == 17 == 100 + _sum(app.deductions, "application")


async def test_update_cap_stays_with_the_updates_entry(hass: HomeAssistant) -> None:
    """min(35, 5 x 8 + 20): Core lag keeps its 20, the updates entry carries the cap (15 instead of 40)."""
    app = await _application(hass, updates=8, core_lag=True)
    assert app.deductions == [
        deduction("updates", "application", -15, 8),
        deduction("core_lag", "application", -20),
    ]
    assert app.app_score == 65 == 100 + _sum(app.deductions, "application")


async def test_bonus_above_100_is_capped(hass: HomeAssistant) -> None:
    app = await _application(hass, bonus=10)
    assert app.deductions == [
        deduction("config_bonus", "application", 10),
        deduction("cap_100", "application", -10),
    ]
    assert app.app_score == 100 == 100 + _sum(app.deductions, "application")


async def test_hard_cap_at_99(hass: HomeAssistant) -> None:
    """A zombie costing 1 point with a bonus of 5: the clamp takes 4, the hard cap 1 more."""
    app = await _application(hass, zombies=(1, 1), bonus=5)
    assert app.deductions == [
        deduction("zombies", "application", -1, 1),
        deduction("config_bonus", "application", 5),
        deduction("cap_100", "application", -4),
        deduction("cap_99", "application", -1),
    ]
    assert app.app_score == 99 == 100 + _sum(app.deductions, "application")


async def test_floor_at_0(hass: HomeAssistant) -> None:
    app = await _application(
        hass,
        zombies=(50, 20),
        unhealthy=3,
        p_db=30,
        p_backup=30,
        updates=3,
        repairs=2,
        stale_watch=2,
    )
    # 100 - 20 - 15 - 30 - 15 - 30 - 10 - 10 = -30, floored at 0
    assert app.deductions[-1] == deduction("floor_0", "application", 30)
    assert app.app_score == 0 == 100 + _sum(app.deductions, "application")


async def test_order_follows_the_constants(hass: HomeAssistant) -> None:
    app = await _application(
        hass,
        zombies=(1, 1),
        unhealthy=1,
        p_db=10,
        p_backup=30,
        updates=1,
        core_lag=True,
        bonus=10,
        repairs=1,
        stale_watch=1,
    )
    sources = [entry["source"] for entry in app.deductions]
    assert sources == [
        source for source in SCORE_DEDUCTION_SOURCES_APPLICATION if source in sources
    ]
    hw = await _hardware(hass, psi=dict(cpu=100.0, memory=100.0, io=100.0), free_gb=1, power=True)
    sources = [entry["source"] for entry in hw.deductions]
    assert sources == list(SCORE_DEDUCTION_SOURCES_HARDWARE)


async def test_build_result_joins_both_pillars_and_the_neutral_result_is_empty(
    hass: HomeAssistant,
) -> None:
    coord = make_coordinator(hass)
    hw = await _hardware(hass, psi=dict(cpu=10.0, memory=0.0, io=0.0))
    app = await _application(hass, repairs=1)
    coord._rec_translations = await coord._async_load_rec_translations()
    result = coord._build_result(hw, app)
    assert result["score_deductions"] == hw.deductions + app.deductions
    assert [entry["pillar"] for entry in result["score_deductions"]] == ["hardware", "application"]
    assert coord._neutral_result()["score_deductions"] == []


async def test_failed_pillar_has_no_entries(hass: HomeAssistant) -> None:
    """A pillar that falls back to its neutral 100 has no entries, so the invariant still holds."""
    coord = make_coordinator(hass)

    async def broken(_self):
        raise RuntimeError("boom")

    with (
        patch.object(HaghsDataUpdateCoordinator, "_async_calc_hardware", broken),
        patch_psi(cpu=1.0, memory=1.0, io=1.0),
        patch_disk(),
    ):
        await coord.async_refresh()
    data = coord.data
    assert data["pillar_fallbacks"] == ["hardware"]
    assert [entry for entry in data["score_deductions"] if entry["pillar"] == "hardware"] == []
    assert 100 + _sum(data["score_deductions"], "application") == data["application_score"]


async def test_failed_cycle_keeps_the_entries_of_the_kept_scores(hass: HomeAssistant) -> None:
    coord = make_coordinator(hass)
    hass.states.async_set("binary_sensor.rpi_power_status", "on")
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
    before = coord.data["score_deductions"]
    assert before == [deduction("power", "hardware", -20)]

    def broken(_self):
        raise RuntimeError("boom")

    with patch.object(HaghsDataUpdateCoordinator, "_apply_conditional_labels", broken):
        await coord.async_refresh()
    assert coord.data["update_cycle_failed"] is True
    assert coord.data["score_deductions"] == before
    assert coord.data["hardware_score"] == 80


async def test_sensor_exposes_and_records_it(hass: HomeAssistant) -> None:
    coord = make_coordinator(hass)
    entries = [deduction("repairs", "application", -5, 1)]
    coord.data = dict(coord._neutral_result(), score_deductions=entries)
    sensor = HaghsSensor(coord, hass.config_entries.async_entries(DOMAIN)[0])
    assert sensor.extra_state_attributes["score_deductions"] == entries
    assert "score_deductions" not in HaghsSensor._unrecorded_attributes


def test_docs_row_names_every_source_in_order() -> None:
    row = next(
        line
        for line in ATTRIBUTES_DOC.read_text(encoding="utf-8").splitlines()
        if "`score_deductions`" in line
    )
    hardware, application = row.split("Application:")
    positions = [hardware.index(f"`{source}`") for source in SCORE_DEDUCTION_SOURCES_HARDWARE]
    assert positions == sorted(positions)
    positions = [application.index(f"`{source}`") for source in SCORE_DEDUCTION_SOURCES_APPLICATION]
    assert positions == sorted(positions)
