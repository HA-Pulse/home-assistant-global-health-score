"""The device lists of the sensor: names and IDs in the same order, cut together, with the full count."""

from __future__ import annotations

from custom_components.haghs.checks.devices import (
    DEAD_DEVICE_LIST_CAP,
    Devices,
    DevicesCheck,
    Named,
)


def _shown(dead: Named) -> tuple[list[str], int, list[str]]:
    shown = DevicesCheck().report(Devices(dead, Named()), {}).attributes
    return shown["dead_devices"], shown["dead_device_count"], shown["dead_device_ids"]


def test_names_and_ids_stay_in_step() -> None:
    assert _shown(Named((("attic", "id-a"), ("kitchen", "id-k")))) == (
        ["attic", "kitchen"],
        2,
        ["id-a", "id-k"],
    )


def test_nothing_found() -> None:
    assert _shown(Named()) == ([], 0, [])


def test_both_lists_are_cut_at_the_same_place_and_the_count_is_complete() -> None:
    many = tuple((f"device {index:03d}", f"id-{index:03d}") for index in range(105))
    names, count, ids = _shown(Named(many))
    assert (len(names), count) == (DEAD_DEVICE_LIST_CAP, 105)
    assert list(zip(names, ids, strict=True)) == list(many[:DEAD_DEVICE_LIST_CAP])
