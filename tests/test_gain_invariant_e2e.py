"""End-to-end gain invariant (SPEC A.3): the gain the engine shows for a source equals the change of the global score
the real coordinator computes once the cause of that source is gone."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.scoring import Change, ScoreInputs, gain
from tests.factories import BACKUP_CONFIRMED_OPTIONS, make_coordinator, patch_disk, patch_psi

# Sensors that stay available, so the zombie share is small enough for every gain to stay below the caps.
_HEALTHY = 60


async def _cycle(coord) -> tuple[int, ScoreInputs]:
    with patch_psi(cpu=12.0, memory=0.0, io=0.0), patch_disk():
        result = await coord._async_update_data()
    return result["global_score"], coord.score_inputs


def _zombie(hass: HomeAssistant, entity_id: str, device_id: str | None = None) -> None:
    domain, object_id = entity_id.split(".", 1)
    er.async_get(hass).async_get_or_create(
        domain,
        "test_platform",
        f"uid_{entity_id}",
        suggested_object_id=object_id,
        device_id=device_id,
    )
    hass.states.async_set(entity_id, STATE_UNAVAILABLE)
    state = hass.states.get(entity_id)
    assert state is not None
    state.last_changed = dt_util.utcnow() - timedelta(hours=2)


async def _instance(hass: HomeAssistant):
    for index in range(_HEALTHY):
        hass.states.async_set(f"sensor.healthy_{index}", "1")
    source = MockConfigEntry(domain="test_platform")
    source.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    plug = dev_reg.async_get_or_create(config_entry_id=source.entry_id, identifiers={("t", "plug")})
    lamp = dev_reg.async_get_or_create(config_entry_id=source.entry_id, identifiers={("t", "lamp")})
    for name in ("power", "energy", "voltage"):
        _zombie(hass, f"sensor.plug_{name}", plug.id)
    _zombie(hass, "light.lamp", lamp.id)
    ir.async_create_issue(
        hass,
        "test_platform",
        "broken",
        is_fixable=False,
        severity=ir.IssueSeverity.ERROR,
        translation_key="broken",
    )
    coord = make_coordinator(hass, options=BACKUP_CONFIRMED_OPTIONS)
    coord._registries_ready = True
    return coord, plug


def _revive(hass: HomeAssistant, *entity_ids: str) -> None:
    for entity_id in entity_ids:
        hass.states.async_set(entity_id, "1")


_PLUG = ("sensor.plug_power", "sensor.plug_energy", "sensor.plug_voltage")


async def test_gain_invariant_end_to_end_zombies(hass: HomeAssistant) -> None:
    coord, _ = await _instance(hass)
    before, inputs = await _cycle(coord)
    assert inputs.complete
    assert inputs.app.zombie_count == 4
    shown = gain(inputs, Change.source("zombies"))
    _revive(hass, *_PLUG, "light.lamp")
    after, _ = await _cycle(coord)
    assert shown.points == after - before
    assert shown.score_after == after
    assert (before, after, shown.points) == (84, 96, 12)


async def test_gain_invariant_end_to_end_one_group(hass: HomeAssistant) -> None:
    coord, _ = await _instance(hass)
    before, inputs = await _cycle(coord)
    shown = gain(inputs, Change.zombie_subset(len(_PLUG)))
    _revive(hass, *_PLUG)
    after, _ = await _cycle(coord)
    assert shown.points == after - before
    assert (before, after, shown.points) == (84, 89, 5)


async def test_gain_invariant_end_to_end_repairs(hass: HomeAssistant) -> None:
    coord, _ = await _instance(hass)
    before, inputs = await _cycle(coord)
    assert inputs.app.count("repairs") == 1
    shown = gain(inputs, Change.source("repairs"))
    ir.async_delete_issue(hass, "test_platform", "broken")
    after, _ = await _cycle(coord)
    assert shown.points == after - before
    assert (before, after, shown.points) == (84, 87, 3)


async def test_gain_invariant_end_to_end_together(hass: HomeAssistant) -> None:
    coord, _ = await _instance(hass)
    before, inputs = await _cycle(coord)
    shown = gain(inputs, Change.all_of(("zombies", "repairs", "cpu")))
    _revive(hass, *_PLUG, "light.lamp")
    ir.async_delete_issue(hass, "test_platform", "broken")
    with patch_psi(cpu=0.0, memory=0.0, io=0.0), patch_disk():
        after = (await coord._async_update_data())["global_score"]
    assert shown.points == after - before
    assert shown.points > 0


async def test_inputs_are_incomplete_without_a_full_cycle(hass: HomeAssistant) -> None:
    coord = make_coordinator(hass, options=BACKUP_CONFIRMED_OPTIONS)
    assert coord.score_inputs.complete is False
    coord._neutral_result()
    assert coord.score_inputs.complete is False
