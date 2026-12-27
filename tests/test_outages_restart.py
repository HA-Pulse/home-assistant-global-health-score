"""What was missing before a restart of Home Assistant counts again as soon as it has started (v2.6.1, outages.py).

A restart is simulated by dropping HAGHS's hass.data (a new run of Home Assistant) and writing every state anew, while
the storage stays: HAGHS runs its first cycle while Home Assistant is starting, then the start ends.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncGenerator
from datetime import datetime, timedelta
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED, EntityCategory
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed

from custom_components.haghs import async_remove_entry
from custom_components.haghs.const import DOMAIN
from custom_components.haghs.coordinator import HaghsDataUpdateCoordinator
from custom_components.haghs.outages import SAVE_DELAY, Outages, outages_store_key
from tests.factories import make_coordinator, make_labels

ENTRY = "haghs_outage_entry"
KEY = outages_store_key(ENTRY)
TABLET = [f"sensor.tablet_{index}" for index in range(4)]
BATTERY = "sensor.tablet_battery"
ONLINE = "binary_sensor.tablet_online"


class House:
    """A tablet with four sensors and a battery among 295 things that work, over several runs of Home Assistant."""

    def __init__(self, hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> None:
        self.hass, self.freezer = hass, freezer
        self.tablet = MockConfigEntry(domain="fully_kiosk", title="Wall tablet", data={})
        self.tablet.add_to_hass(hass)
        self.set_entry(ConfigEntryState.LOADED)
        self.device = dr.async_get(hass).async_get_or_create(
            config_entry_id=self.tablet.entry_id,
            identifiers={("fully_kiosk", "1")},
            name="Wall tablet",
        )
        self.registry = er.async_get(hass)
        for entity_id in (*TABLET, BATTERY):
            self.registry.async_get_or_create(
                "sensor",
                "fully_kiosk",
                entity_id,
                suggested_object_id=entity_id.split(".")[1],
                config_entry=self.tablet,
                device_id=self.device.id,
            )
        self.states = dict.fromkeys((*TABLET, BATTERY), "1")
        self.restored: set[str] = (
            set()
        )  # written by Home Assistant, the integration is not there yet
        self.coordinator: HaghsDataUpdateCoordinator | None = None

    def set_entry(self, state: ConfigEntryState) -> None:
        object.__setattr__(self.tablet, "state", state)

    async def start(self, *, started: bool = True, **options: Any) -> None:
        """A new run: nothing in memory, every state written anew; HAGHS starts with it."""
        self.hass.data.pop(DOMAIN, None)
        self.hass.set_state(CoreState.starting)
        for index in range(295):
            self.hass.states.async_set(f"sensor.fine_{index}", "1")
        for entity_id in self.states:
            self.hass.states.async_remove(entity_id)
        self.write()
        self.coordinator = make_coordinator(
            self.hass, entry_id=ENTRY, boot_age_minutes=0, options=options
        )
        await self.cycle()
        if started:
            await self.started()

    async def started(self) -> None:
        self.hass.set_state(CoreState.running)
        self.hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
        await self.hass.async_block_till_done()

    def add(self, domain: str, name: str, value: str, **registry: Any) -> str:
        """One more entity of the tablet."""
        entry = self.registry.async_get_or_create(
            domain,
            "fully_kiosk",
            name,
            suggested_object_id=f"tablet_{name}",
            config_entry=self.tablet,
            device_id=self.device.id,
            **registry,
        )
        self.set(value, entry.entity_id)
        return entry.entity_id

    def write(self) -> None:
        for entity_id, value in self.states.items():
            kind = {BATTERY: "battery", ONLINE: "connectivity"}.get(entity_id)
            attributes: dict[str, Any] = {"device_class": kind} if kind else {}
            if entity_id in self.restored:
                attributes["restored"] = True
            self.hass.states.async_set(entity_id, value, attributes)

    def set(self, value: str, *entity_ids: str) -> None:
        self.states.update(dict.fromkeys(entity_ids or (*TABLET, BATTERY), value))
        self.write()

    async def wait(self, **duration: float) -> None:
        self.freezer.tick(timedelta(**duration))
        async_fire_time_changed(self.hass)
        await self.hass.async_block_till_done()

    async def cycle(self) -> dict[str, Any]:
        await self.coordinator.async_refresh()
        return self.coordinator.data

    async def outage(self) -> datetime:
        """The tablet goes off and counts, its battery too; HAGHS had the time to write that down."""
        self.set("unavailable")
        since = dt_util.utcnow()
        await self.wait(minutes=61)
        assert (await self.cycle())["zombie_count"] == 5
        await self.wait(seconds=SAVE_DELAY + 1)
        return since


@pytest.fixture
async def house(
    hass: HomeAssistant, hass_storage: dict[str, Any], freezer: FrozenDateTimeFactory
) -> AsyncGenerator[House]:
    house = House(hass, freezer)
    await house.start()
    yield house
    await house.wait(
        seconds=SAVE_DELAY + 1
    )  # the refresh at the start has a cooldown, as has the store
    house.set_entry(
        ConfigEntryState.NOT_LOADED
    )  # or the end of the test would unload the real integration


async def test_a_device_that_stays_away_counts_at_once_with_its_real_time(house: House) -> None:
    since = await house.outage()
    before = house.coordinator.data
    await house.wait(hours=2)
    await house.start()
    house.set_entry(ConfigEntryState.SETUP_RETRY)  # its integration cannot load without the device
    after = await house.cycle()
    assert after["zombie_count"] == 5, "no new grace period"
    assert set(after["zombie_since"].values()) == {since.isoformat()}, "not the restart's time"
    assert after["application_score"] == before["application_score"], "one problem, one price"
    assert after["dead_device_count"] == before["dead_device_count"] == 1
    # And over a second restart as well.
    await house.wait(seconds=SAVE_DELAY + 1)
    await house.start()
    assert set((await house.cycle())["zombie_since"].values()) == {since.isoformat()}


async def test_a_device_that_is_back_is_forgotten(house: House, hass_storage: Any) -> None:
    await house.outage()
    house.set("1")
    await house.start()
    assert (await house.cycle())["zombie_count"] == 0
    await house.wait(seconds=SAVE_DELAY + 1)
    assert hass_storage[KEY]["data"] == {"counted": {}, "silent": {}}
    # A later outage is a new one, with the whole grace period.
    house.set("unavailable")
    later = dt_util.utcnow()
    await house.wait(minutes=4)
    assert (await house.cycle())["zombie_count"] == 0
    await house.wait(minutes=2)
    data = await house.cycle()
    assert data["zombie_count"] == 4, "the battery still has its own hour"
    assert set(data["zombie_since"].values()) == {later.isoformat()}


async def test_a_short_return_between_two_cycles_ends_the_outage(house: House) -> None:
    await house.outage()
    await house.start()
    assert (await house.cycle())["zombie_count"] == 5
    await house.wait(seconds=20)
    house.set("1")
    await house.wait(seconds=20)
    house.set("unavailable")
    assert (await house.cycle())["zombie_count"] == 0, "a new outage, as without a restart"


async def test_what_is_missing_only_since_the_restart_keeps_its_grace(house: House) -> None:
    house.set("unavailable", TABLET[0])
    await house.wait(minutes=10)
    assert (await house.cycle())["zombie_count"] == 1
    await house.wait(seconds=SAVE_DELAY + 1)
    house.set("unavailable")
    await house.start()
    assert list((await house.cycle())["zombie_since"]) == [TABLET[0]]
    await house.wait(minutes=6)
    assert (await house.cycle())["zombie_count"] == 4
    await house.wait(minutes=55)
    assert (await house.cycle())["zombie_count"] == 5, "the battery after its 60 minutes"


async def test_what_was_still_in_its_grace_starts_anew(house: House) -> None:
    house.set("unavailable")
    await house.wait(minutes=3)
    await house.cycle()
    await house.wait(seconds=SAVE_DELAY + 1)
    await house.start()
    await house.wait(minutes=4)
    assert (await house.cycle())["zombie_count"] == 0, "it did not count before the restart either"


async def test_a_crash_loses_nothing_that_was_written(house: House, hass_storage: Any) -> None:
    """Nothing is written at the stop: the file is there since the outage counted."""
    await house.outage()
    assert len(hass_storage[KEY]["data"]["counted"]) == 5
    written = hass_storage[KEY]
    await house.wait(minutes=5)
    await house.cycle()
    await house.wait(seconds=SAVE_DELAY + 1)
    assert hass_storage[KEY] is written, "and it is only written when something changed"


async def test_the_first_start_after_the_update_is_as_before(
    house: House, hass_storage: Any
) -> None:
    await house.outage()
    hass_storage.pop(KEY)
    await house.start()
    assert (await house.cycle())["zombie_count"] == 0
    await house.wait(minutes=6)
    assert (await house.cycle())["zombie_count"] == 4


@pytest.mark.parametrize(
    "data",
    [
        None,
        [],
        {"counted": []},
        {
            "counted": {
                "x": 5,
                "y": None,
                "z": "2026-99-99T00:00:00+00:00",
                "n": "2026-01-01T00:00:00",
            }
        },
    ],
)
async def test_a_file_without_sense_changes_nothing(
    house: House, hass_storage: Any, data: Any
) -> None:
    await house.outage()
    hass_storage[KEY]["data"] = data
    await house.start()
    result = await house.cycle()
    assert (result["zombie_count"], result["update_cycle_failed"]) == (0, False)


async def test_a_time_in_the_future_is_none(house: House, hass_storage: Any) -> None:
    await house.outage()
    since = hass_storage[KEY]["data"]["counted"]
    for key in since:
        since[key] = (dt_util.utcnow() + timedelta(days=1)).isoformat()
    await house.start()
    assert (await house.cycle())["zombie_count"] == 0
    await house.wait(minutes=6)
    assert (await house.cycle())["zombie_count"] == 4, (
        "it counts after its grace, not only in a day"
    )


async def test_an_unreadable_file_is_logged_and_never_stops_the_calculation(
    house: House, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    await house.outage()
    load = Store.async_load

    async def broken(self: Store[Any]) -> Any:
        if self.key == KEY:
            raise OSError("disk")
        return await load(self)

    monkeypatch.setattr(Store, "async_load", broken)
    await house.start()
    result = await house.cycle()
    assert (result["zombie_count"], result["update_cycle_failed"]) == (0, False)
    assert "counts again after its grace period" in caplog.text


async def test_a_failure_of_the_memory_is_logged_once_and_the_score_stays(
    house: House, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    house.set("unavailable")
    await house.wait(minutes=61)
    with monkeypatch.context() as patch:
        patch.setattr(Outages, "keep", lambda *_: 1 / 0)
        for _ in range(2):
            assert (await house.cycle())["zombie_count"] == 5
    warnings = [r for r in caplog.records if "for the next restart" in r.message]
    assert [r.levelno for r in warnings] == [logging.WARNING, logging.DEBUG]
    assert (await house.cycle())["zombie_count"] == 5


async def test_nothing_counts_before_home_assistant_has_started_and_then_at_once(
    house: House, hass_storage: Any
) -> None:
    await house.outage()
    written = hass_storage[KEY]["data"]
    await house.start(started=False)
    assert house.coordinator.data["zombie_count"] == 0
    await house.wait(seconds=SAVE_DELAY + 1)
    assert hass_storage[KEY]["data"] == written, "a cycle during the start forgets nothing"
    await house.started()
    assert house.coordinator.data["zombie_count"] == 5, "without waiting for the next interval"


async def test_a_reload_of_haghs_and_a_renamed_entity_change_nothing(house: House) -> None:
    since = await house.outage()
    await house.start()
    house.registry.async_update_entity(TABLET[0], new_entity_id="sensor.kitchen_tablet")
    house.states["sensor.kitchen_tablet"] = house.states.pop(TABLET[0])
    house.hass.states.async_remove(TABLET[0])
    house.write()
    assert (await house.cycle())["zombie_since"]["sensor.kitchen_tablet"] == since.isoformat()
    house.coordinator = HaghsDataUpdateCoordinator(
        house.hass, house.hass.config_entries.async_get_entry(ENTRY)
    )
    assert set((await house.cycle())["zombie_since"].values()) == {since.isoformat()}


async def test_an_excluded_entity_still_tells_that_its_device_is_dead(house: House) -> None:
    house.registry.async_update_entity(TABLET[0], labels=make_labels(house.hass, "ignore"))
    house.set("unavailable")
    await house.wait(minutes=61)
    assert (await house.cycle())["zombie_count"] == 5
    await house.wait(seconds=SAVE_DELAY + 1)
    entry = house.hass.config_entries.async_get_entry(ENTRY)
    house.hass.config_entries.async_update_entry(entry, options={"ignore_labels": ["ignore"]})
    await house.start()
    data = await house.cycle()
    assert (data["zombie_count"], data["dead_device_count"]) == (4, 1)


async def test_a_deleted_entry_takes_its_file_along(house: House, hass_storage: Any) -> None:
    await house.outage()
    assert KEY in hass_storage
    await async_remove_entry(house.hass, house.hass.config_entries.async_get_entry(ENTRY))
    await house.wait(seconds=SAVE_DELAY + 1)
    assert KEY not in hass_storage


# --- What did not count before does not count at once after ---------------------------------------------------------


async def test_a_button_of_a_working_device_gets_the_full_grace(house: House) -> None:
    """It did not count before (#316). While its integration is not set up yet it is only a restored state."""
    pause = house.add("button", "pause", "unavailable")
    setting = house.add("switch", "crossfade", "unknown", entity_category=EntityCategory.CONFIG)
    await house.wait(days=3)
    assert (await house.cycle())["zombie_count"] == 0
    await house.wait(seconds=SAVE_DELAY + 1)
    house.states.update(dict.fromkeys(house.states, "unavailable"))
    house.restored = {pause, setting, *TABLET, BATTERY}
    await house.start()
    assert house.coordinator.data["zombie_count"] == 0, "no false alarm"
    await house.wait(minutes=6)
    data = await house.cycle()
    assert data["zombie_count"] == 6
    assert len(set(data["zombie_since"].values())) == 1, "all since the restart"


@pytest.mark.parametrize("sibling", ["offline", "unknown", "battery"])
async def test_a_sibling_without_a_reading_does_not_vouch_again(house: House, sibling: str) -> None:
    """The button of a dead device counts; after the restart nothing that was silent before speaks for the device."""
    reboot = house.add("button", "reboot", "unavailable")
    house.set("unavailable", *TABLET)
    if sibling == "offline":
        house.add("binary_sensor", "online", "off")
        house.set("unavailable", BATTERY)
        await house.wait(minutes=61)
    else:
        house.set("unknown" if sibling == "unknown" else "unavailable", BATTERY)
        await house.wait(minutes=30)
    before = await house.cycle()
    assert reboot in before["zombie_entities"]
    await house.wait(seconds=SAVE_DELAY + 1)
    await house.start()
    after = house.coordinator.data
    assert sorted(after["zombie_entities"]) == sorted(before["zombie_entities"])
    assert after["application_score"] == before["application_score"]
    if sibling == "battery":
        await house.wait(minutes=45)
        assert BATTERY not in (await house.cycle())["zombie_entities"], "its own hour is untouched"


# --- Around the start -------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("first", "then"), [("unavailable", "unknown"), ("unknown", "unavailable")]
)
async def test_an_integration_set_up_after_the_start_makes_no_new_outage(
    house: House, first: str, then: str
) -> None:
    light = house.add("light", "screen", "unknown")
    since = dt_util.utcnow()
    await house.wait(minutes=10)
    assert light in (await house.cycle())["zombie_entities"]
    await house.wait(seconds=SAVE_DELAY + 1)
    house.states[light] = first
    await house.start()
    for value in (then, first, then):
        await house.wait(seconds=30)
        house.set(value, light)
        await house.hass.async_block_till_done()
        assert (await house.cycle())["zombie_since"][light] == since.isoformat()
    # Once the start has settled, the rule is the one of every day.
    await house.wait(minutes=11)
    assert light in (await house.cycle())["zombie_entities"]
    house.set(first, light)
    await house.hass.async_block_till_done()
    assert light not in (await house.cycle())["zombie_entities"]


async def test_a_sensor_that_reads_unknown_in_between_goes_on(house: House) -> None:
    since = await house.outage()
    await house.start()
    house.set("unknown", TABLET[0])
    await house.hass.async_block_till_done()
    assert (await house.cycle())["zombie_count"] == 4, "unknown is no outage for a sensor"
    house.set("unavailable", TABLET[0])
    await house.hass.async_block_till_done()
    assert (await house.cycle())["zombie_since"][TABLET[0]] == since.isoformat()


@pytest.mark.parametrize("before_started", [True, False])
async def test_a_moment_with_a_reading_ends_the_outage(house: House, before_started: bool) -> None:
    await house.outage()
    await house.start(started=not before_started)
    house.set("1")
    await house.hass.async_block_till_done()
    house.set("unavailable")
    await house.hass.async_block_till_done()
    if before_started:
        await house.started()
    assert (await house.cycle())["zombie_count"] == 0


async def test_an_old_file_proves_nothing_when_haghs_was_switched_off(
    house: House, hass_storage: Any
) -> None:
    """Home Assistant started without HAGHS; switched on again, it cannot know what was back in between."""
    await house.outage()
    house.hass.data.pop(DOMAIN)
    await house.wait(days=20)
    house.set("1")
    house.set("unavailable")
    house.coordinator = make_coordinator(house.hass, entry_id=ENTRY)
    assert (await house.cycle())["zombie_count"] == 0
    await house.wait(seconds=SAVE_DELAY + 1)
    assert hass_storage[KEY]["data"]["counted"] == {}, "and the old times are gone"


async def test_the_clock_may_be_wrong_until_the_start_is_over(
    house: House, freezer: FrozenDateTimeFactory
) -> None:
    """A system without a clock of its own: the time is set while Home Assistant is starting."""
    since = await house.outage()
    now = dt_util.utcnow()
    freezer.move_to(now - timedelta(days=30))
    await house.start(started=False)
    freezer.move_to(now + timedelta(minutes=1))
    await house.started()
    assert set((await house.cycle())["zombie_since"].values()) == {since.isoformat()}


async def test_the_start_ends_in_the_middle_of_a_cycle(
    house: House, monkeypatch: pytest.MonkeyPatch
) -> None:
    await house.outage()
    await house.start(started=False)
    hardware = HaghsDataUpdateCoordinator._async_calc_hardware

    async def slow(self: HaghsDataUpdateCoordinator) -> Any:
        self._registries_ready = True
        return await hardware(self)

    monkeypatch.setattr(HaghsDataUpdateCoordinator, "_async_calc_hardware", slow)
    assert (await house.cycle())["zombie_count"] == 5
