"""Exclusions nothing needed for 30 days are offered for tidying up on the page Excluded (v2.7, exclusion_days.py)."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import date, timedelta
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.exclusion_days import UNNEEDED_AFTER_DAYS, ExclusionDays
from custom_components.haghs.exclusions import entry_key, label_key, pattern_key
from custom_components.haghs.panel import excluded
from tests import panel_fixtures as pf
from tests.factories import make_labels

IGNORE = "haghs_ignore"
FIRST = date(2026, 12, 1)


@pytest.fixture(autouse=True)
async def _house(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> AsyncGenerator[None]:
    freezer.move_to(pf.FROZEN)
    make_labels(hass, IGNORE, "watch", "away")
    yield
    for entry in hass.config_entries.async_entries("shelly"):  # nothing to unload
        _state(entry, ConfigEntryState.NOT_LOADED)


def _state(entry: MockConfigEntry, state: ConfigEntryState) -> None:
    object.__setattr__(entry, "state", state)


def _entity(hass: HomeAssistant, name: str, value: str, *, labels: Any = (), **kwargs: Any) -> Any:
    registry = er.async_get(hass)
    entry = registry.async_get_or_create(
        "sensor", "shelly", name, suggested_object_id=name, **kwargs
    )
    if labels:
        entry = registry.async_update_entity(entry.entity_id, labels=set(labels))
    hass.states.async_set(entry.entity_id, value)
    return entry


class Days:
    """HAGHS over many days: one cycle per day, long enough after every change for the grace period."""

    def __init__(self, hass: HomeAssistant, freezer: FrozenDateTimeFactory, coord: Any) -> None:
        self.hass, self.freezer, self.coord = hass, freezer, coord

    async def go(self, days: int) -> None:
        for _day in range(days):
            self.freezer.tick(timedelta(days=1))
            await pf.cycle(self.coord)

    def page(self) -> tuple[int, list[str]]:
        entry = self.hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
        found = excluded.exclusions(self.hass, entry, self.coord, None)
        assert found["unneeded"]["days"] == UNNEEDED_AFTER_DAYS
        names = [row["entity_id"] or row["name"] for row in found["items"] if row["unneeded"]]
        return found["unneeded"]["count"], sorted(names)


async def _days(hass: HomeAssistant, freezer: FrozenDateTimeFactory, **options: Any) -> Days:
    coord = await pf._instance(hass, healthy=5, options={"ignore_labels": [IGNORE], **options})
    await pf.cycle(coord)
    return Days(hass, freezer, coord)


async def test_a_label_on_something_that_works_for_30_days_can_go(
    hass: HomeAssistant, freezer
) -> None:
    _entity(hass, "works", "21", labels=[IGNORE])
    _entity(hass, "gone", "unavailable", labels=[IGNORE])
    days = await _days(hass, freezer)
    await days.go(29)
    assert days.page() == (0, [])
    await days.go(1)
    assert days.page() == (1, ["sensor.works"])


async def test_one_failure_starts_the_days_again(hass: HomeAssistant, freezer) -> None:
    """A tablet that is off now and then is why its label exists: what works right now does not count."""
    _entity(hass, "tablet", "80", labels=[IGNORE])
    days = await _days(hass, freezer)
    await days.go(25)
    hass.states.async_set("sensor.tablet", "unavailable")
    await days.go(1)
    hass.states.async_set("sensor.tablet", "80")
    await days.go(29)
    assert days.page() == (0, [])
    await days.go(1)
    assert days.page() == (1, ["sensor.tablet"])


async def test_a_new_exclusion_starts_at_zero(hass: HomeAssistant, freezer) -> None:
    entry = _entity(hass, "later", "21")
    days = await _days(hass, freezer)
    await days.go(40)
    er.async_get(hass).async_update_entity(entry.entity_id, labels={IGNORE})
    await days.go(1)
    assert days.page() == (0, [])


async def test_a_device_or_an_area_is_one_exclusion(hass: HomeAssistant, freezer) -> None:
    """As long as one of its entities needs it, the label on the device or area stays."""
    source = MockConfigEntry(domain="shelly")
    source.add_to_hass(hass)
    _state(source, ConfigEntryState.LOADED)
    registry = dr.async_get(hass)
    area = ar.async_get(hass).async_create("Attic", labels={IGNORE})
    for name in ("fine", "half", "attic"):
        device = registry.async_get_or_create(
            config_entry_id=source.entry_id, identifiers={("shelly", name)}, name=name
        )
        if name == "attic":
            registry.async_update_device(device.id, area_id=area.id)
        else:
            registry.async_update_device(device.id, labels={IGNORE})
        for index in (1, 2):
            value = "unavailable" if (name, index) == ("half", 2) else "1"
            _entity(hass, f"{name}_{index}", value, device_id=device.id, config_entry=source)
    days = await _days(hass, freezer)
    await days.go(30)
    assert days.page() == (
        2,
        ["sensor.attic_1", "sensor.attic_2", "sensor.fine_1", "sensor.fine_2"],
    )


async def test_patterns_also_one_that_matches_nothing(hass: HomeAssistant, freezer) -> None:
    _entity(hass, "old_fine", "1")
    _entity(hass, "dead_one", "unavailable")
    hass.states.async_set("update.quiet", "off")
    patterns = ["sensor.old_*", "sensor.dead_*", "sensor.nobody_*", "update.quiet"]
    days = await _days(hass, freezer, ignore_patterns=patterns)
    await days.go(30)
    # The pattern for an update that is up to date is not offered: updates are rare.
    assert days.page() == (2, ["sensor.nobody_*", "sensor.old_fine"])


async def test_an_integration_left_out_that_has_not_failed(hass: HomeAssistant, freezer) -> None:
    entries = {}
    for name, state in (("ok", ConfigEntryState.LOADED), ("bad", ConfigEntryState.SETUP_RETRY)):
        entries[name] = MockConfigEntry(domain="shelly", title=name)
        entries[name].add_to_hass(hass)
        _state(entries[name], state)
    days = await _days(
        hass, freezer, ignored_integration_entries=[entry.entry_id for entry in entries.values()]
    )
    await days.go(30)
    assert days.page() == (1, ["ok"])
    assert days.coord.memory.exclusion_days.days[entry_key(entries["bad"].entry_id)] == 0


async def test_a_pending_update_and_a_watched_silent_sensor_need_theirs(
    hass: HomeAssistant, freezer
) -> None:
    _entity(hass, "silent", "1", labels=[IGNORE])
    _entity(hass, "watched", "1", labels=[IGNORE, "watch"])
    registry = er.async_get(hass)
    update = registry.async_get_or_create("update", "shelly", "u", suggested_object_id="plug")
    registry.async_update_entity(update.entity_id, labels={IGNORE})
    hass.states.async_set("update.plug", "on", {"latest_version": "2"})
    days = await _days(hass, freezer, stale_watch_labels=["watch"])
    await days.go(30)
    assert days.page() == (1, ["sensor.silent"])


async def test_a_label_hidden_behind_a_conditional_one_is_needed_too(
    hass: HomeAssistant, freezer
) -> None:
    source = MockConfigEntry(domain="shelly")
    source.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=source.entry_id, identifiers={("shelly", "guest")}
    )
    dr.async_get(hass).async_update_device(device.id, labels={IGNORE})
    _entity(hass, "guest", "unavailable", labels=["away"], device_id=device.id)
    hass.states.async_set("input_boolean.away", "on")
    days = await _days(
        hass,
        freezer,
        conditional_ignore_labels=["away"],
        conditional_ignore_entity="input_boolean.away",
    )
    await days.go(2)
    assert days.coord.memory.exclusion_days.days[label_key("device", device.id, IGNORE)] == 0


async def test_a_label_that_keeps_a_device_without_entities_quiet_is_needed(
    hass: HomeAssistant, freezer
) -> None:
    """The label of an area is the only reason why the empty device in it is not listed."""
    source = MockConfigEntry(domain="shelly")
    source.add_to_hass(hass)
    _state(source, ConfigEntryState.LOADED)
    areas = ar.async_get(hass)
    devices = dr.async_get(hass)
    empty_area, quiet_area = areas.async_create("cellar"), areas.async_create("attic")
    for area in (empty_area, quiet_area):
        areas.async_update(area.id, labels={IGNORE})
        _entity(hass, f"in_{area.id}", "21")
        er.async_get(hass).async_update_entity(f"sensor.in_{area.id}", area_id=area.id)
    device = devices.async_get_or_create(
        config_entry_id=source.entry_id, identifiers={("shelly", "empty")}
    )
    devices.async_update_device(device.id, area_id=empty_area.id)
    days = await _days(hass, freezer)
    await days.go(30)
    assert days.page() == (1, ["sensor.in_attic"])


async def test_what_can_go_is_sent_even_behind_a_long_list(
    hass: HomeAssistant, freezer, monkeypatch
) -> None:
    monkeypatch.setattr(excluded, "EXCLUSION_ITEMS_CAP", 2)
    for name in ("a_off", "b_off", "z_works"):
        _entity(hass, name, "21" if name == "z_works" else "unavailable", labels=[IGNORE])
    days = await _days(hass, freezer)
    await days.go(30)
    assert days.page() == (1, ["sensor.z_works"])


async def test_a_failed_cycle_proves_nothing(hass: HomeAssistant, freezer, monkeypatch) -> None:
    _entity(hass, "works", "21", labels=[IGNORE])
    days = await _days(hass, freezer)
    await days.go(3)
    before = dict(days.coord.memory.exclusion_days.days)
    zombies = next(check for check in days.coord.checks if check.name == "zombies")
    monkeypatch.setattr(zombies, "look", lambda *_args: 1 / 0)
    await days.go(3)
    assert days.coord.memory.exclusion_days.days == before


# --- The file -----------------------------------------------------------------------------------------------------


def test_only_days_on_which_haghs_ran_count(hass: HomeAssistant) -> None:
    kept = ExclusionDays(hass, "one")
    key = pattern_key("sensor.x")
    kept.follow(FIRST, {key}, set())
    kept.follow(FIRST, {key}, set())
    assert kept.days == {key: 0}
    kept.follow(FIRST + timedelta(days=90), {key}, set())
    assert kept.days == {key: 1}
    # A clock that jumped back adds nothing; an exclusion that is gone is forgotten.
    kept.follow(FIRST, {key}, set())
    assert (kept.day, kept.days) == (FIRST, {key: 1})
    kept.follow(FIRST, set(), set())
    assert kept.days == {}


async def test_the_days_outlast_a_restart(hass: HomeAssistant, hass_storage) -> None:
    kept = ExclusionDays(hass, "one")
    hass_storage[kept.store.key] = {
        "version": 1,
        "key": kept.store.key,
        "data": {"day": "2026-12-01", "days": {"pattern|sensor.x": 29}},
    }
    await kept.async_load()
    kept.follow(FIRST + timedelta(days=1), {"pattern|sensor.x"}, set())
    assert kept.unneeded("pattern|sensor.x")
    assert not kept.unneeded("pattern|sensor.y")
    assert not kept.unneeded(None)
    assert kept.data() == {"day": "2026-12-02", "days": {"pattern|sensor.x": 30}}


@pytest.mark.parametrize("data", [[], {"day": "never", "days": {}}, {"day": "2026-12-01"}, "x"])
async def test_a_damaged_file_starts_again(hass: HomeAssistant, hass_storage, data: Any) -> None:
    kept = ExclusionDays(hass, "one")
    hass_storage[kept.store.key] = {"version": 1, "key": kept.store.key, "data": data}
    await kept.async_load()
    assert (kept.day, kept.days) == (None, {})


async def test_an_unreadable_file_starts_again(
    hass: HomeAssistant, monkeypatch, caplog: pytest.LogCaptureFixture
) -> None:
    kept = ExclusionDays(hass, "one")

    async def _fails() -> None:
        raise OSError("disk")

    monkeypatch.setattr(kept.store, "async_load", _fails)
    await kept.async_load()
    assert (kept.days, kept.blocked) == ({}, False)
    assert "the days start again" in caplog.text
