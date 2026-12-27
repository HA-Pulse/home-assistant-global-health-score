"""Unhealthy integration entries are listed by name (#134).

`integration_unhealthy_entries` names exactly the config entries that
`integration_unhealthy_count` counts, as sorted "domain: title" labels capped at
INTEGRATION_UNHEALTHY_LIST_CAP. Score, penalty, count and flag stay as before.
"""

from __future__ import annotations

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import DOMAIN
from custom_components.haghs.sensor import HaghsSensor
from tests.factories import make_coordinator, make_labels
from tests.one_check import _HardwareResult

CAP = 50  # INTEGRATION_UNHEALTHY_LIST_CAP, same size as REPAIR_LIST_CAP
COUNTED = (
    ConfigEntryState.SETUP_ERROR,
    ConfigEntryState.SETUP_RETRY,
    ConfigEntryState.FAILED_UNLOAD,
)


def _entry(hass, domain: str, title: str, state: ConfigEntryState) -> MockConfigEntry:
    entry = MockConfigEntry(domain=domain, title=title, data={})
    entry.add_to_hass(hass)
    object.__setattr__(entry, "state", state)
    return entry


@pytest.fixture(autouse=True)
def _reset_states(hass):
    """No actual integration was loaded: avoid fake states at teardown, also after a failure."""
    yield
    for entry in hass.config_entries.async_entries():
        if entry.domain != DOMAIN:
            object.__setattr__(entry, "state", ConfigEntryState.NOT_LOADED)


async def test_counted_entries_are_listed_sorted(hass) -> None:
    _entry(hass, "zwave_js", "Z-Wave", ConfigEntryState.LOADED)
    _entry(hass, "hue", "Bridge", ConfigEntryState.NOT_LOADED)
    _entry(hass, "sonos", "Sonos", ConfigEntryState.SETUP_IN_PROGRESS)
    _entry(hass, "shelly", "Garage", ConfigEntryState.FAILED_UNLOAD)
    _entry(hass, "mqtt", "Mosquitto broker", ConfigEntryState.SETUP_ERROR)
    _entry(hass, "esphome", "Kitchen", ConfigEntryState.SETUP_RETRY)
    coord = make_coordinator(hass)

    assert coord._list_unhealthy_integrations() == [
        "esphome: Kitchen",
        "mqtt: Mosquitto broker",
        "shelly: Garage",
    ]
    assert coord._count_unhealthy_integrations() == 3


async def test_same_integration_twice_and_empty_title(hass) -> None:
    _entry(hass, "mqtt", "Broker B", ConfigEntryState.SETUP_RETRY)
    _entry(hass, "mqtt", "Broker A", ConfigEntryState.SETUP_ERROR)
    _entry(hass, "tuya", "", ConfigEntryState.SETUP_ERROR)
    coord = make_coordinator(hass)

    assert coord._list_unhealthy_integrations() == ["mqtt: Broker A", "mqtt: Broker B", "tuya"]
    assert coord._count_unhealthy_integrations() == 3


async def test_ignored_entry_is_neither_listed_nor_counted(hass) -> None:
    ignored = _entry(hass, "androidtv", "Fire TV", ConfigEntryState.SETUP_RETRY)
    _entry(hass, "androidtv", "Shield", ConfigEntryState.SETUP_RETRY)
    coord = make_coordinator(hass, options={"ignored_integration_entries": [ignored.entry_id]})

    assert coord._list_unhealthy_integrations() == ["androidtv: Shield"]
    assert coord._count_unhealthy_integrations() == 1


async def test_list_is_capped_and_count_stays_full(hass) -> None:
    total = CAP + 5
    for index in range(total):
        _entry(hass, "demo", f"Entry {index:03d}", COUNTED[index % 3])
    coord = make_coordinator(hass)

    app = await coord._async_calc_application()
    result = coord._build_result(_HardwareResult(), app)
    assert result["integration_unhealthy_count"] == total
    assert result["integration_unhealthy_entries"] == [
        f"demo: Entry {index:03d}" for index in range(CAP)
    ]


@pytest.mark.parametrize("failing", [0, 1, 2])
async def test_result_list_matches_count_and_score(hass, failing: int) -> None:
    for index in range(failing):
        _entry(hass, "demo", f"Entry {index}", ConfigEntryState.SETUP_ERROR)
    coord = make_coordinator(hass)

    app = await coord._async_calc_application()
    result = coord._build_result(_HardwareResult(), app)
    assert result["integration_unhealthy_entries"] == [f"demo: Entry {i}" for i in range(failing)]
    assert len(result["integration_unhealthy_entries"]) == result["integration_unhealthy_count"]
    assert result["integration_unhealthy_count"] == failing
    assert result["rec_integration_health"] is (failing > 0)
    assert app.app_score == 100 - 5 * failing


async def test_sensor_attribute_unrecorded_and_neutral_default(hass) -> None:
    coord = make_coordinator(hass)
    assert coord._neutral_result()["integration_unhealthy_entries"] == []

    coord.data = {**coord._neutral_result(), "integration_unhealthy_entries": ["mqtt: Broker"]}
    sensor = HaghsSensor(coord, hass.config_entries.async_entries(DOMAIN)[0])
    assert sensor.extra_state_attributes["integration_unhealthy_entries"] == ["mqtt: Broker"]
    assert "integration_unhealthy_entries" in HaghsSensor._unrecorded_attributes


async def test_a_printer_somebody_ignores_does_not_cost_points_while_its_entry_waits(hass) -> None:
    """ "It only reports when I use it" is true after a restart too: the entry of a printer that is off tries again."""
    printer = _entry(hass, "ipp", "Printer", ConfigEntryState.SETUP_RETRY)
    make_labels(hass, "haghs_ignore")
    registry = er.async_get(hass)
    entities = [
        registry.async_get_or_create("sensor", "ipp", name, config_entry=printer)
        for name in ("toner", "state")
    ]
    registry.async_get_or_create(  # disabled: says nothing
        "sensor",
        "ipp",
        "uptime",
        config_entry=printer,
        disabled_by=er.RegistryEntryDisabler.INTEGRATION,
    )
    coord = make_coordinator(hass, options={"ignore_labels": ["haghs_ignore"]})
    assert coord._count_unhealthy_integrations() == 1

    registry.async_update_entity(entities[0].entity_id, labels={"haghs_ignore"})
    assert coord._count_unhealthy_integrations() == 1, "the other one still counts"
    registry.async_update_entity(entities[1].entity_id, labels={"haghs_ignore"})
    assert coord._count_unhealthy_integrations() == 0

    # Something is broken: that does not mend itself when the printer is switched on.
    object.__setattr__(printer, "state", ConfigEntryState.SETUP_ERROR)
    assert coord._count_unhealthy_integrations() == 1


async def test_a_waiting_entry_whose_entities_never_count_as_missing(hass) -> None:
    """One that has only such entities (a voice service) does not count once all are ignored; next to a sensor they do
    not matter, HAGHS offers no way to ignore them."""
    voice = _entry(hass, "wyoming", "Voice", ConfigEntryState.SETUP_RETRY)
    make_labels(hass, "haghs_ignore")
    registry = er.async_get(hass)
    speech, firmware = (
        registry.async_get_or_create(domain, "wyoming", domain, config_entry=voice)
        for domain in ("tts", "update")
    )
    coord = make_coordinator(hass, options={"ignore_labels": ["haghs_ignore"]})
    registry.async_update_entity(speech.entity_id, labels={"haghs_ignore"})
    assert coord._count_unhealthy_integrations() == 1
    registry.async_update_entity(firmware.entity_id, labels={"haghs_ignore"})
    assert coord._count_unhealthy_integrations() == 0

    registry.async_update_entity(firmware.entity_id, labels=set())
    sensor = registry.async_get_or_create("sensor", "wyoming", "s", config_entry=voice)
    assert coord._count_unhealthy_integrations() == 1
    registry.async_update_entity(sensor.entity_id, labels={"haghs_ignore"})
    assert coord._count_unhealthy_integrations() == 0


async def test_an_entry_without_entities_that_waits_still_counts(hass) -> None:
    _entry(hass, "ipp", "Printer", ConfigEntryState.SETUP_RETRY)
    assert make_coordinator(hass)._count_unhealthy_integrations() == 1
