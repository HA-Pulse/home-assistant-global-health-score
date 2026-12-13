"""#290 review: a disabled device's exclusion row names every integration of its entities (sorted, separated by
spaces, the form the panel's search splits), not only the first entity's."""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from custom_components.haghs.panel import snapshot
from tests import panel_fixtures as pf


async def test_a_disabled_device_row_names_every_integration_of_its_entities(
    hass: HomeAssistant, freezer: Any
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    device = pf._device(hass, "mixed_hub")
    dr.async_get(hass).async_update_device(device.id, disabled_by=dr.DeviceEntryDisabler.USER)
    ent_reg = er.async_get(hass)
    for platform, object_id in (("zha", "a_power"), ("hue", "b_light_level"), ("zha", "c_rssi")):
        ent_reg.async_get_or_create(
            "sensor",
            platform,
            f"uid_{object_id}",
            suggested_object_id=object_id,
            device_id=device.id,
            disabled_by=er.RegistryEntryDisabler.DEVICE,
        )
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    rows = [
        row
        for row in snapshot.exclusions(hass, entry, coord, None)["items"]
        if row["kind"] == "disabled_device"
    ]
    assert [
        (row["name"], row["device_name"], row["integration"], row["entity_ids"]) for row in rows
    ] == [
        (
            "Mixed Hub",
            "Mixed Hub",
            "hue zha",
            ["sensor.a_power", "sensor.b_light_level", "sensor.c_rssi"],
        )
    ]
