"""Zombie detection by state (Q1d, variant B, card H-20261213-02).

`unavailable` counts in every domain except ZOMBIE_EXCLUDED_DOMAINS, `unknown` only in
ZOMBIE_UNKNOWN_DOMAINS, and the denominator is every entity outside the excluded domains.
Every other filter (grace, boot floor, registry, ignore labels and patterns, disabled,
unregistered) and the dead-device check stay as they were.
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import coordinator as coordinator_module
from custom_components.haghs.const import CONF_IGNORE_LABELS, CONF_IGNORE_PATTERNS
from tests.factories import make_coordinator

# The sets of the measurement script (state/reports/zombie-messung-20261212/analyse.py).
EXCLUDED = {
    "automation",
    "script",
    "scene",
    "person",
    "zone",
    "sun",
    "input_boolean",
    "input_button",
    "input_datetime",
    "input_number",
    "input_select",
    "input_text",
    "counter",
    "timer",
    "schedule",
    "group",
    "conversation",
    "ai_task",
    "stt",
    "tts",
    "wake_word",
    "update",
}
UNKNOWN_COUNTS = {
    "alarm_control_panel",
    "climate",
    "cover",
    "fan",
    "humidifier",
    "lawn_mower",
    "light",
    "lock",
    "media_player",
    "remote",
    "siren",
    "switch",
    "vacuum",
    "valve",
    "water_heater",
    "device_tracker",
}
# The zombie domains before variant B; the dead-device check keeps them.
OLD_ZOMBIE_DOMAINS = {
    "alarm_control_panel",
    "binary_sensor",
    "camera",
    "climate",
    "cover",
    "device_tracker",
    "fan",
    "humidifier",
    "lawn_mower",
    "light",
    "lock",
    "media_player",
    "number",
    "remote",
    "select",
    "sensor",
    "siren",
    "switch",
    "text",
    "vacuum",
    "valve",
    "water_heater",
}


def _entity(
    hass: HomeAssistant,
    entity_id: str,
    state: str,
    *,
    minutes: float = 30,
    register: bool = True,
    platform: str = "test_platform",
    device_id: str | None = None,
    labels: set[str] | None = None,
    attributes: dict | None = None,
) -> None:
    """A state whose last change was ``minutes`` ago, registered unless ``register`` is False."""
    if register:
        domain, object_id = entity_id.split(".", 1)
        registry = er.async_get(hass)
        entry = registry.async_get_or_create(
            domain,
            platform,
            f"uid_{entity_id}",
            suggested_object_id=object_id,
            device_id=device_id,
        )
        assert entry.entity_id == entity_id
        if labels:
            registry.async_update_entity(entity_id, labels=labels)
    hass.states.async_set(entity_id, state, attributes or {})
    hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=minutes)


def _coordinator(hass: HomeAssistant, **kwargs):
    coord = make_coordinator(hass, **kwargs)
    coord._registries_ready = True
    return coord


def _zombies(coord) -> tuple[list[str], int, int, dict[str, int]]:
    """(zombie list, penalty, count, per domain) of one zombie pass."""
    zombie_list, penalty, count, per_domain, *_ = coord._calc_zombies()
    return zombie_list, penalty, count, per_domain


def test_the_sets_are_the_measured_ones() -> None:
    """The coordinator holds exactly the domain sets of the measurement (variant B)."""
    assert coordinator_module.ZOMBIE_EXCLUDED_DOMAINS == EXCLUDED
    assert coordinator_module.ZOMBIE_UNKNOWN_DOMAINS == UNKNOWN_COUNTS
    assert not EXCLUDED & UNKNOWN_COUNTS


@pytest.mark.parametrize("domain", ["event", "button", "image", "notify", "weather", "todo"])
async def test_unavailable_counts_in_formerly_uncounted_domains(
    hass: HomeAssistant, domain: str
) -> None:
    """An unavailable entity of a domain outside the old set is a zombie now."""
    assert domain not in OLD_ZOMBIE_DOMAINS
    _entity(hass, f"{domain}.gone", STATE_UNAVAILABLE)
    zombie_list, penalty, count, per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count, per_domain) == ([f"{domain}.gone"], 1, {domain: 1})
    assert penalty == 20  # 1 of 1: the cap


@pytest.mark.parametrize(
    "domain", ["sensor", "binary_sensor", "select", "number", "text", "camera"]
)
async def test_unknown_no_longer_counts_outside_the_device_domains(
    hass: HomeAssistant, domain: str
) -> None:
    """Unknown in sensor, binary_sensor and the other old domains outside ZOMBIE_UNKNOWN_DOMAINS
    is no zombie; unavailable in the same domain still is."""
    _entity(hass, f"{domain}.no_value_yet", STATE_UNKNOWN)
    _entity(hass, f"{domain}.gone", STATE_UNAVAILABLE)
    zombie_list, _penalty, count, per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count, per_domain) == ([f"{domain}.gone"], 1, {domain: 1})


@pytest.mark.parametrize("domain", sorted(UNKNOWN_COUNTS))
async def test_unknown_counts_in_the_device_domains(hass: HomeAssistant, domain: str) -> None:
    """Unknown counts in device_tracker, light and the other device domains, next to an unknown
    sensor that does not."""
    _entity(hass, f"{domain}.silent", STATE_UNKNOWN)
    _entity(hass, "sensor.no_value_yet", STATE_UNKNOWN)
    zombie_list, _penalty, count, per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count, per_domain) == ([f"{domain}.silent"], 1, {domain: 1})


async def test_excluded_domains_never_count_nor_dilute(hass: HomeAssistant) -> None:
    """No excluded domain counts, unavailable or unknown, and none is in the denominator; an
    unavailable image next to them is the only zombie, out of one entity."""
    for domain in sorted(EXCLUDED):
        _entity(hass, f"{domain}.gone", STATE_UNAVAILABLE)
        _entity(hass, f"{domain}.unknown", STATE_UNKNOWN)
        _entity(hass, f"{domain}.fine", "on")
    _entity(hass, "image.doorbell_snapshot", STATE_UNAVAILABLE)
    coord = _coordinator(hass)
    zombie_list, penalty, count, per_domain = _zombies(coord)
    assert (zombie_list, count, per_domain) == (["image.doorbell_snapshot"], 1, {"image": 1})
    assert coord._zombie_denominator == 1
    assert penalty == 20


async def test_the_denominator_follows_the_new_set(hass: HomeAssistant) -> None:
    """Denominator = every state outside the excluded domains: 90 sensors, 60 buttons, 40 events
    and the zombie (191); 300 automations and 20 updates stay out. 1 / 191 -> ceil(3.66) = 4."""
    for index in range(90):
        hass.states.async_set(f"sensor.ok_{index}", "1")
    for index in range(60):
        hass.states.async_set(f"button.press_{index}", STATE_UNKNOWN)  # unknown button: no zombie
    for index in range(40):
        hass.states.async_set(f"event.click_{index}", "2026-12-13T08:00:00+00:00")
    for index in range(300):
        hass.states.async_set(f"automation.rule_{index}", "on")
    for index in range(20):
        hass.states.async_set(f"update.fw_{index}", "off")
    _entity(hass, "sensor.gone", STATE_UNAVAILABLE)
    coord = _coordinator(hass)
    _zombie_list, penalty, count, _per_domain = _zombies(coord)
    assert count == 1
    assert coord._zombie_denominator == 191
    assert penalty == 4


async def test_grace_and_boot_floor_still_apply(hass: HomeAssistant) -> None:
    """New domains wait for the grace period (5 min) and the boot floor like every zombie."""
    _entity(hass, "event.fresh", STATE_UNAVAILABLE, minutes=2)  # inside the grace period
    _entity(hass, "event.old", STATE_UNAVAILABLE, minutes=30)
    _entity(hass, "light.fresh", STATE_UNKNOWN, minutes=2)
    _entity(hass, "sensor.battery_gone", STATE_UNAVAILABLE, attributes={"device_class": "battery"})
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count) == (["event.old"], 1)  # battery: 30 of 60 minutes

    # Boot floor: HA started 3 minutes ago, so a restored old last_changed waits too.
    _entity(hass, "button.restored", STATE_UNAVAILABLE, minutes=600)
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass, boot_age_minutes=3))
    assert (zombie_list, count) == ([], 0)
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass, boot_age_minutes=120))
    assert (zombie_list, count) == (["event.old", "button.restored"], 2)


async def test_ignore_labels_patterns_and_disabled_still_exclude(hass: HomeAssistant) -> None:
    label = lr.async_get(hass).async_create("Vacation").label_id
    _entity(hass, "event.labelled", STATE_UNAVAILABLE, labels={label})
    _entity(hass, "button.pattern_gone", STATE_UNAVAILABLE)
    _entity(hass, "device_tracker.labelled_phone", STATE_UNKNOWN, labels={label})
    _entity(hass, "event.counted", STATE_UNAVAILABLE)
    er.async_get(hass).async_get_or_create(
        "image", "test_platform", "uid_disabled", suggested_object_id="disabled"
    )
    er.async_get(hass).async_update_entity(
        "image.disabled", disabled_by=er.RegistryEntryDisabler.USER
    )
    coord = _coordinator(
        hass, options={CONF_IGNORE_LABELS: [label], CONF_IGNORE_PATTERNS: ["button.pattern_*"]}
    )
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (zombie_list, count, per_domain) == (["event.counted"], 1, {"event": 1})


async def test_unregistered_follow_the_same_state_rule(hass: HomeAssistant) -> None:
    """Unregistered entities stay informational and are listed only in a zombie state."""
    _entity(hass, "event.yaml_gone", STATE_UNAVAILABLE, register=False)
    _entity(hass, "sensor.yaml_no_value", STATE_UNKNOWN, register=False)
    _entity(hass, "light.yaml_silent", STATE_UNKNOWN, register=False)
    coord = _coordinator(hass)
    result = coord._calc_zombies()
    zombie_count, unregistered_list, unregistered_count, unregistered_per_domain = (
        result[2],
        result[4],
        result[5],
        result[6],
    )
    assert zombie_count == 0
    assert result[1] == 0  # unregistered never cost points
    assert unregistered_list == ["event.yaml_gone", "light.yaml_silent"]
    assert unregistered_count == 2
    assert unregistered_per_domain == {"event": 1, "light": 1}
    assert coord._zombie_denominator == 3


async def test_dead_devices_keep_their_domains(hass: HomeAssistant) -> None:
    """The dead-device check keeps the old domains: a device whose only entities are an
    unavailable event and button has two zombies now and is still no dead device; a device whose
    sensors are all unavailable is one, as before."""
    assert coordinator_module.DEAD_DEVICE_DOMAINS == OLD_ZOMBIE_DOMAINS
    owner = MockConfigEntry(domain="test_platform", data={})
    owner.add_to_hass(hass)
    devices = dr.async_get(hass)
    remote = devices.async_get_or_create(
        config_entry_id=owner.entry_id, identifiers={("t", "remote")}, name="Remote"
    )
    plug = devices.async_get_or_create(
        config_entry_id=owner.entry_id, identifiers={("t", "plug")}, name="Plug"
    )
    _entity(hass, "event.remote_press", STATE_UNAVAILABLE, device_id=remote.id)
    _entity(hass, "button.remote_identify", STATE_UNAVAILABLE, device_id=remote.id)
    _entity(hass, "sensor.plug_power", STATE_UNAVAILABLE, device_id=plug.id)
    _entity(hass, "button.plug_identify", STATE_UNKNOWN, device_id=plug.id)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == (
        ["button.remote_identify", "event.remote_press", "sensor.plug_power"],
        3,
    )
    dead = coord._calc_dead_devices()
    assert (dead.names, dead.count, dead.ids) == (["Plug"], 1, [plug.id])
