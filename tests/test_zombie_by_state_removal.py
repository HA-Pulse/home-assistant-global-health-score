"""Zombie detection by state (Q1d, variant B): "Delete device" and the uncounted `unknown`.

Since variant B an `unknown` sensor, button or event is no zombie: `unknown` is a normal value there, also on a
device that still runs. Delete device keeps its rule (every enabled entity is a zombie of the last cycle and still
does not work), so such an entity keeps its device; a device of zombies only is still offered.
"""

from __future__ import annotations

from datetime import timedelta

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.haghs.panel import removal
from tests.test_panel_irreversible import (
    REMOVABLE,
    ask,
    cycle,
    device,
    measured,  # noqa: F401 - the fixture
    removable_integration,
    setup,
    zombie,
)


def _entity(hass: HomeAssistant, entity_id: str, state: str, device_id: str) -> None:
    """A registered entity of the removable integration with the given state for two hours."""
    domain, object_id = entity_id.split(".", 1)
    er.async_get(hass).async_get_or_create(
        domain,
        "removable_platform",
        f"uid_{entity_id}",
        suggested_object_id=object_id,
        device_id=device_id,
        config_entry=hass.config_entries.async_get_entry(REMOVABLE),
    )
    hass.states.async_set(entity_id, state)
    hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(hours=2)


def _dead_plug(hass: HomeAssistant) -> dr.DeviceEntry:
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    return plug


async def test_an_unknown_sensor_keeps_a_dead_device(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """The switch is a zombie, the power sensor is `unknown` (no zombie since variant B): Delete device needs every
    enabled entity to be a zombie, so it is not offered and the command refuses."""
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    plug = _dead_plug(hass)
    _entity(hass, "sensor.old_plug_power", STATE_UNKNOWN, plug.id)
    await cycle(entry)
    zombies = entry.runtime_data.cycle.zombies
    assert "switch.old_plug" in zombies
    assert "sensor.old_plug_power" not in zombies
    assert removal.device_removable(hass, plug.id, zombies) is False
    response = await ask(
        client, entry, "delete_device", device_id=plug.id, confirm="delete", expected="x"
    )
    assert response["error"] == {"code": "not_removable", "message": "working_entities"}
    remove.assert_not_awaited()
    assert dr.async_get(hass).async_get(plug.id) is not None


async def test_a_never_pressed_button_and_a_quiet_event_keep_a_working_device(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """A device that still runs: one sensor is a zombie (its probe is unplugged), the restart button was never
    pressed and the input event has had no event since the start, both `unknown`. Delete device is not offered.
    RED on the r2 head e691f09 (it was offered), GREEN with r3."""
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    node = _dead_plug_with(hass, "garden node", "sensor.garden_node_temperature")
    _entity(hass, "button.garden_node_restart", STATE_UNKNOWN, node.id)
    _entity(hass, "event.garden_node_input", STATE_UNKNOWN, node.id)
    await cycle(entry)
    zombies = entry.runtime_data.cycle.zombies
    assert "sensor.garden_node_temperature" in zombies
    assert removal.device_removable(hass, node.id, zombies) is False
    response = await ask(
        client, entry, "delete_device", device_id=node.id, confirm="delete", expected="x"
    )
    assert response["error"] == {"code": "not_removable", "message": "working_entities"}
    remove.assert_not_awaited()


async def test_a_device_of_zombies_only_is_still_offered_and_deleted(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """Switch and power sensor both unavailable past grace (both zombies under the new rule): offered and deleted."""
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    plug = _dead_plug(hass)
    zombie(
        hass,
        "sensor.old_plug_power",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    assert removal.device_removable(hass, plug.id, entry.runtime_data.cycle.zombies) is True
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    response = await ask(
        client,
        entry,
        "delete_device",
        device_id=plug.id,
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["success"] is True, response
    remove.assert_awaited_once()


async def test_uncounted_unknown_entities_alone_never_make_a_device_deletable(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """Only `unknown` sensors and buttons, no zombie: not offered, refused as not_a_zombie."""
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    plug = device(hass, "quiet plug")
    _entity(hass, "sensor.quiet_plug_power", STATE_UNKNOWN, plug.id)
    _entity(hass, "button.quiet_plug_identify", STATE_UNKNOWN, plug.id)
    await cycle(entry)
    assert removal.device_removable(hass, plug.id, entry.runtime_data.cycle.zombies) is False
    response = await ask(
        client, entry, "delete_device", device_id=plug.id, confirm="delete", expected="x"
    )
    assert response["error"]["code"] == "not_a_zombie"
    remove.assert_not_awaited()


async def test_a_working_entity_still_keeps_the_device(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """Zombie switch, `unknown` sensor and a sensor with a value: refused, working_entities."""
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    plug = _dead_plug(hass)
    _entity(hass, "sensor.old_plug_power", STATE_UNKNOWN, plug.id)
    _entity(hass, "sensor.old_plug_energy", "12.5", plug.id)
    await cycle(entry)
    assert removal.device_removable(hass, plug.id, entry.runtime_data.cycle.zombies) is False
    response = await ask(
        client, entry, "delete_device", device_id=plug.id, confirm="delete", expected="x"
    )
    assert response["error"] == {"code": "not_removable", "message": "working_entities"}
    remove.assert_not_awaited()


async def test_unknown_where_it_counts_or_in_an_excluded_domain_keeps_the_device(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """An `unknown` light that is no zombie of the last cycle (it became unknown after the cycle) and an `unknown`
    update entity (excluded domain) each keep the device: only the uncounted `unknown` is let through."""
    client, entry = await setup(hass, hass_ws_client)
    removable_integration(hass)
    plug = _dead_plug(hass)
    _entity(hass, "update.old_plug_firmware", STATE_UNKNOWN, plug.id)
    await cycle(entry)
    zombies = entry.runtime_data.cycle.zombies
    assert removal.device_removable(hass, plug.id, zombies) is False

    lamp = _dead_plug_with(hass, "old lamp", "switch.old_lamp")
    _entity(hass, "light.old_lamp", "on", lamp.id)
    await cycle(entry)
    hass.states.async_set(
        "light.old_lamp", STATE_UNKNOWN
    )  # after the cycle: not in its zombie list
    zombies = entry.runtime_data.cycle.zombies
    assert "light.old_lamp" not in zombies
    assert removal.device_removable(hass, lamp.id, zombies) is False
    response = await ask(
        client, entry, "delete_device", device_id=lamp.id, confirm="delete", expected="x"
    )
    assert response["error"] == {"code": "not_removable", "message": "working_entities"}


def _dead_plug_with(hass: HomeAssistant, name: str, entity_id: str) -> dr.DeviceEntry:
    dead = device(hass, name)
    zombie(
        hass,
        entity_id,
        device_id=dead.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    return dead


async def test_a_group_on_a_dead_device_does_not_keep_it(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """The group is no zombie next to its members, and it works no more than they do."""
    _client, entry = await setup(hass, hass_ws_client)
    removable_integration(hass)
    plug = _dead_plug(hass)
    _entity(hass, "switch.old_group", STATE_UNAVAILABLE, plug.id)
    hass.states.async_set(
        "switch.old_group", STATE_UNAVAILABLE, {"group_entities": ["switch.old_plug"]}
    )
    await cycle(entry)
    zombies = entry.runtime_data.cycle.zombies
    assert "switch.old_group" not in zombies
    assert removal.device_removable(hass, plug.id, zombies) is True
    hass.states.async_set("switch.old_group", "on", {"group_entities": ["switch.old_plug"]})
    assert removal.device_removable(hass, plug.id, zombies) is False
