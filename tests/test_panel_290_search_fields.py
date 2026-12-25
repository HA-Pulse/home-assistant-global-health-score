"""#290: every exclusion row carries the device name and the integration (domain) the Excluded page searches, like
the zombie rows' fields of the same name."""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant

from custom_components.haghs.panel import snapshot
from tests import panel_fixtures as pf


async def _rows(hass: HomeAssistant, freezer: Any) -> dict[str, dict[str, Any]]:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_exclusions(hass)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    found = snapshot.exclusions(hass, entry, coord, None)
    return {row["name"]: row for row in found["items"]}


async def test_every_exclusion_row_names_its_device_and_integration(
    hass: HomeAssistant, freezer: Any
) -> None:
    rows = await _rows(hass, freezer)
    assert {name: (row["device_name"], row["integration"]) for name, row in rows.items()} == {
        # One row per disabled device: its own name and its entities' integration.
        "Old Hub": ("Old Hub", "test_platform"),
        # One row per disabled integration entry and per ignored entry: the entry's domain, no device.
        "Disabled hub": (None, "test_platform"),
        "Old cloud": (None, "other_platform"),
        "update.home_assistant_core_update": (None, "hassio"),
        "sensor.away_sensor": (None, "test_platform"),
        "sensor.in_garage": (None, "test_platform"),
        "sensor.labelled_entity": (None, "test_platform"),
        # The ignored restarts: found by their name.
        "Old Card": (None, None),
        # A single entity on a device: the device's name.
        "sensor.on_labelled_device": ("Labelled Device", "test_platform"),
        "sensor.temp_kitchen": (None, "test_platform"),
        "sensor.user_disabled": (None, "test_platform"),
        "update.ignored_firmware": (None, "test_platform"),
    }


def test_the_schema_requires_both_fields() -> None:
    schema = pf.load_schema("snapshot")
    row = schema["properties"]["exclusions"]["properties"]["items"]["items"]
    assert {"device_name", "integration"} <= set(row["required"])
    assert row["properties"]["device_name"] == {"type": ["string", "null"]}
    assert row["properties"]["integration"] == {"type": ["string", "null"]}
