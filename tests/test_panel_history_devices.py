"""The history tells a move in devices (v2.6, `panel/history_devices.py`): what is recorded, and that a move without
them, or with broken ones, stays a move."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.haghs.panel import history_entry, history_moves, history_results
from custom_components.haghs.panel.history_devices import (
    DEVICES_CAP,
    Place,
    add_devices,
    clean_devices,
    places_of,
)
from tests import panel_fixtures as pf
from tests.test_panel_actions_api import _setup, measured  # noqa: F401
from tests.test_panel_q5_history import SETTLED, cycle, fresh

TABLET = {f"sensor.t{index}": f"Tablet {index}" for index in range(4)}


def _groups(
    side: str, before: dict[str, str], after: dict[str, str], places: dict[str, Place]
) -> Any:
    reason = {"source": "zombies"}
    add_devices([reason], before, after, lambda keys: {key: places[key] for key in keys})
    return reason.get(f"{side}_devices"), reason.get(f"{side}_devices_count")


def _tablet(**fields: Any) -> dict[str, Place]:
    place = Place(device_id="d", device_name="Tablet", monitored=4, **fields)
    return dict.fromkeys(TABLET, place)


def test_a_device_that_went_is_one_group() -> None:
    assert _groups("added", {}, TABLET, _tablet(gone=True)) == (
        [{"name": "Tablet", "count": 4, "whole": True}],
        1,
    )


def test_a_late_entry_of_a_device_that_is_gone_is_not_the_device_again() -> None:
    """A battery value with its longer grace follows later: the device failed once, not twice."""
    before = dict(list(TABLET.items())[:3])
    assert _groups("added", before, TABLET, _tablet(gone=True)) == (
        [{"name": "Tablet 3", "count": 1, "whole": False}],
        1,
    )
    # The first three are most of it, so they are the device.
    assert _groups("added", {}, before, _tablet(gone=True))[0][0]["whole"] is True


def test_a_device_comes_back_as_a_whole_only_with_values_and_nothing_left() -> None:
    whole = {"name": "Tablet", "count": 4, "back": True, "whole": True}
    assert _groups("removed", TABLET, {}, _tablet(back=True)) == ([whole], 1)
    ignored = {"name": "Tablet", "count": 4, "back": False, "whole": False}
    assert _groups("removed", TABLET, {}, _tablet(back=False)) == ([ignored], 1)
    left = dict(list(TABLET.items())[:1])
    part = {"name": "Tablet", "count": 3, "back": True, "whole": False}
    assert _groups("removed", TABLET, left, _tablet(back=True)) == ([part], 1)


def test_groups_are_capped_and_an_entry_without_a_device_is_its_own() -> None:
    items = {f"light.l{index}": f"Lamp {index}" for index in range(5)}
    groups, count = _groups("added", {}, items, dict.fromkeys(items, Place()))
    assert count == 5
    assert [group["name"] for group in groups] == ["Lamp 0", "Lamp 1", "Lamp 2"]
    assert len(groups) == DEVICES_CAP


def test_an_unknown_side_and_other_sources_get_no_devices() -> None:
    def never(_keys: Any) -> Any:
        raise AssertionError("not asked")

    reason = {"source": "zombies"}
    add_devices([reason], None, TABLET, never)
    add_devices([{"source": "updates"}], {}, {}, never)
    assert reason == {"source": "zombies"}


@pytest.mark.parametrize(
    "broken",
    [
        {"added_devices": "x", "added_devices_count": 1},
        {"added_devices": [], "added_devices_count": 0},
        {"added_devices": [{"name": 1, "count": 1, "whole": True}], "added_devices_count": 1},
        {"added_devices": [{"name": "A", "count": 1, "whole": True}], "added_devices_count": 0},
        {"removed_devices": [{"name": "A", "count": 1, "whole": True}], "removed_devices_count": 1},
        {"added_devices_count": 2},
    ],
)
def test_malformed_devices_are_dropped_the_reason_stays(broken: dict[str, Any]) -> None:
    reason = {"source": "zombies", **broken}
    clean_devices(reason)
    assert reason == {"source": "zombies"}


def test_well_formed_devices_stay() -> None:
    reason = {
        "source": "zombies",
        "added_devices": [{"name": "A", "count": 1, "whole": True}],
        "added_devices_count": 4,
    }
    clean_devices(kept := dict(reason))
    assert kept == reason


async def test_a_failed_read_costs_the_devices_not_the_move(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(history_entry, "_DEVICES_FAILED", set())
    found = await fresh(hass)

    def broken(_keys: Any) -> Any:
        raise RuntimeError("registry")

    found.observe(
        replace(cycle(0, 95, {}), items={"zombies": {}}), SETTLED, excluded=False, places=broken
    )
    after = replace(cycle(5, 90, {"zombies": (-8, 4)}), items={"zombies": TABLET})
    assert found.observe(after, SETTLED, excluded=False, places=broken) is True
    assert found.moves[-1]["reasons"][0]["added_count"] == 4
    assert "added_devices" not in found.moves[-1]["reasons"][0]
    assert "could not read the devices of a move" in caplog.text
    # It fails at every move then: the log says so once.
    caplog.clear()
    found.observe(
        replace(cycle(10, 95, {}), items={"zombies": {}}), SETTLED, excluded=False, places=broken
    )
    assert not [record for record in caplog.records if record.levelname == "WARNING"]


async def test_a_tablet_that_goes_and_comes_back(hass: HomeAssistant) -> None:
    """Through a real cycle: Home Assistant's registries and states, the recorded move, the answer of the command."""
    entry = await _setup(hass, zombies=())
    coord = entry.runtime_data
    found = await history_entry.async_get_history(hass, entry.entry_id)
    device = pf._device(hass, "tablet")
    for entity_id in TABLET:
        pf.zombie(hass, entity_id, device.id)
    places = places_of(coord, TABLET)
    assert {place.device_id for place in places.values()} == {device.id}
    assert all(place.gone and not place.back and place.monitored == 4 for place in places.values())
    await coord.async_refresh()
    name = device.name_by_user or device.name
    before = {"zombies": {}}
    gone = history_results.items_of(coord)
    assert set(gone["zombies"]) == set(TABLET)
    found._baseline_items = before
    found._baseline = {}
    move = history_moves.reasons({}, {"zombies": (-10, 4)}, before, gone)
    add_devices(move, before["zombies"], gone["zombies"], lambda keys: places_of(coord, keys))
    assert move[0]["added_devices"] == [{"name": name, "count": 4, "whole": True}]
    for entity_id in TABLET:
        hass.states.async_set(entity_id, "1")
    back = history_moves.reasons({"zombies": (-10, 4)}, {}, gone, before)
    add_devices(back, gone["zombies"], {}, lambda keys: places_of(coord, keys))
    assert back[0]["removed_devices"] == [{"name": name, "count": 4, "back": True, "whole": True}]


async def test_an_entry_home_assistant_no_longer_knows_has_no_device(hass: HomeAssistant) -> None:
    entry = await _setup(hass, zombies=())
    assert er.async_get(hass).async_get("sensor.never") is None
    assert places_of(entry.runtime_data, ["sensor.never"]) == {"sensor.never": Place()}
