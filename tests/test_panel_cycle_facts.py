"""The panel's view of a result (score inputs, every zombie and pending update) belongs to the result shown:
taken over only by a complete result, kept when a cycle fails, empty when the application pillar fell back, and
no gains while zombie detection waits for the start."""

from __future__ import annotations

from unittest.mock import patch

from homeassistant.core import HomeAssistant

from tests import panel_fixtures as pf
from tests.one_check import HaghsDataUpdateCoordinator


async def _with_zombies(hass: HomeAssistant):
    coord = await pf._instance(hass, healthy=60)
    pf.zombie(hass, "sensor.plug_power")
    pf.zombie(hass, "light.lamp")
    pf.pending_update(hass, "update.firmware", "1.0", "1.1", coord)
    await pf.cycle(coord)
    return coord


async def test_a_full_cycle_takes_over_its_facts(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await _with_zombies(hass)
    assert set(coord.cycle.zombies) == {"sensor.plug_power", "light.lamp"}
    assert coord.cycle.missing.total == 62
    assert {key: update.counted for key, update in coord.cycle.updates.items()} == {
        "update.firmware": True
    }
    assert coord.score_inputs.complete is True
    assert coord.data["zombie_count"] == len(coord.cycle.zombies)


async def test_a_failed_cycle_keeps_the_facts_of_the_kept_result(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await _with_zombies(hass)
    kept = (dict(coord.cycle.zombies), coord.cycle.missing.total, dict(coord.cycle.updates))
    rev = coord.result_rev
    hass.states.async_set("sensor.plug_power", "1")  # the next attempt would see one zombie less
    with patch.object(
        HaghsDataUpdateCoordinator, "_build_rec_flags", side_effect=RuntimeError("late failure")
    ):
        result = await pf.cycle(coord)
    assert result["update_cycle_failed"] is True
    assert (coord.cycle.zombies, coord.cycle.missing.total, coord.cycle.updates) == kept
    assert result["zombie_count"] == len(coord.cycle.zombies)
    assert coord.score_inputs.complete is False  # no gains on a failed cycle
    assert coord.result_rev == rev + 1


async def test_an_application_fallback_shows_no_lists(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await _with_zombies(hass)
    with patch.object(
        HaghsDataUpdateCoordinator, "_calc_config_audit", side_effect=RuntimeError("pillar failure")
    ):
        result = await pf.cycle(coord)
    assert result["pillar_fallbacks"] == ["application"]
    assert (coord.cycle.zombies, coord.cycle.missing.total, coord.cycle.updates) == ({}, 0, {})
    assert result["zombie_count"] == 0
    assert coord.score_inputs.complete is False


async def test_no_gains_while_zombie_detection_waits_for_the_start(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=60)
    pf.zombie(hass, "sensor.plug_power")
    coord._registries_ready = False
    await pf.cycle(coord)
    assert coord.cycle.zombies == {}
    assert coord.score_inputs.complete is False
    coord._registries_ready = True
    await pf.cycle(coord)
    assert set(coord.cycle.zombies) == {"sensor.plug_power"}
    assert coord.score_inputs.complete is True
