"""Where a device belongs when its name does not say which one is meant (#360), from plain values."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest

from custom_components.haghs.device_names import device_label
from custom_components.haghs.system import System


def device(key: str, name: str | None, **more: Any) -> Any:
    values = {
        "name_by_user": None,
        "area_id": None,
        "via_device_id": None,
        "config_entry_id": "omada",
        "disabled_by": None,
    }
    return SimpleNamespace(id=key, name=name, **{**values, **more})


def system(*devices: Any, children: tuple[Any, ...] = ()) -> System:
    return System(
        datetime(2026, 12, 1, tzinfo=UTC),
        devices=devices,
        child_devices=children,
        areas=[
            SimpleNamespace(id="kitchen", name="Kitchen"),
            SimpleNamespace(id="office", name="Office"),
        ],
        config_entries=[SimpleNamespace(entry_id="omada", title="Omada controller")],
    )


SWITCH = device("switch", "Core switch", area_id="office")
STICK = device("stick", "Zigbee stick", area_id="office")


@pytest.mark.parametrize(
    ("port", "label"),
    [
        (device("port", "Port 1", via_device_id="switch"), "Port 1 · Core switch"),
        (
            device("port", "Port 1", via_device_id="switch", area_id="office"),
            "Port 1 · Core switch",
        ),
        (device("port", "CH2", area_id="kitchen"), "CH2 · Kitchen"),
        (device("port", "4"), "4 · Omada controller"),
        (device("lamp", "Lamp 1", via_device_id="stick", area_id="kitchen"), "Lamp 1 · Kitchen"),
        # The name is enough, or says its place already.
        (device("lamp", "Hallway lamp", via_device_id="stick"), "Hallway lamp"),
        (device("tv", "Shelly Plus 2PM", area_id="kitchen"), "Shelly Plus 2PM"),
        (device("port", "4", config_entry_id=None), "4"),
        (device("port", None), None),
        # What the user calls it counts.
        (device("port", "Port 1", name_by_user="Printer", via_device_id="switch"), "Printer"),
    ],
)
def test_a_name_that_does_not_say_which_one_gets_its_place(port: Any, label: str | None) -> None:
    assert device_label(system(SWITCH, STICK, port), port) == label


def test_two_devices_of_one_name_get_their_place() -> None:
    one = device("a", "Motion sensor", area_id="kitchen")
    two = device("b", "Motion sensor", area_id="office")
    assert device_label(system(one), one) == "Motion sensor"
    assert [device_label(system(one, two), item) for item in (one, two)] == [
        "Motion sensor · Kitchen",
        "Motion sensor · Office",
    ]


def test_a_child_device_names_its_parent() -> None:
    """Without asking for its `via_device_id`: Home Assistant logs a warning then (#214)."""
    child = SimpleNamespace(
        id="port", name="Port 1", name_by_user=None, area_id=None, parent_device_id="switch"
    )
    assert device_label(system(SWITCH, children=(child,)), child) == "Port 1 · Core switch"
