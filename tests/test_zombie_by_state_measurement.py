"""Zombie detection by state (Q1d, variant B): reproduction of a measured instance.

The measurement of 2026-12-12 gave the entity total of every domain and every unavailable or
unknown row with its ignore label (on the entity or on its device). The rows are rebuilt here
with neutral entity ids, grouped by domain, state and label. Result for variant B: denominator
958, 2 zombies (the two unlabelled unknown device trackers), penalty 2, the same as before.
"""

from __future__ import annotations

import math
from datetime import timedelta

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import CONF_IGNORE_LABELS
from tests.factories import make_coordinator

MINUTES_SINCE_START = 1519  # every row: unchanged since the last HA start

# TOTALS domain;all of template v1.
TOTALS = {
    "ai_task": 1,
    "alarm_control_panel": 1,
    "automation": 53,
    "binary_sensor": 103,
    "button": 25,
    "camera": 5,
    "climate": 1,
    "conversation": 2,
    "counter": 1,
    "cover": 8,
    "device_tracker": 5,
    "event": 102,
    "image": 8,
    "input_boolean": 4,
    "input_datetime": 9,
    "input_number": 3,
    "input_select": 2,
    "input_text": 4,
    "lawn_mower": 1,
    "light": 13,
    "media_player": 6,
    "notify": 6,
    "number": 42,
    "person": 2,
    "remote": 1,
    "script": 5,
    "select": 48,
    "sensor": 482,
    "stt": 2,
    "sun": 1,
    "switch": 100,
    "timer": 2,
    "tts": 4,
    "update": 64,
    "weather": 1,
    "zone": 1,
}

# ROWS of template v2: (entity_id, state, ignore label on the entity, ignore label on the device).
U, K = STATE_UNAVAILABLE, STATE_UNKNOWN
# (domain, state, ignore label on the entity, ignore label on its device, number of rows)
ROW_GROUPS: list[tuple[str, str, bool, bool, int]] = [
    ("button", K, False, False, 24),
    ("device_tracker", K, False, False, 2),
    ("device_tracker", K, False, True, 1),
    ("device_tracker", K, True, False, 1),
    ("event", K, False, False, 100),
    ("input_text", K, False, False, 1),
    ("media_player", U, True, False, 1),
    ("notify", K, False, False, 2),
    ("notify", K, False, True, 1),
    ("number", K, True, False, 1),
    ("person", K, False, False, 2),
    ("select", K, True, False, 10),
    ("sensor", U, False, True, 15),
    ("sensor", U, True, False, 1),
    ("sensor", K, True, False, 7),
    ("stt", K, False, False, 2),
    ("switch", U, False, True, 1),
    ("tts", K, False, False, 1),
]
ROWS: list[tuple[str, str, bool, bool]] = [
    (
        f"{domain}.{state}{'_entity_label' if entity_label else ''}"
        f"{'_device_label' if device_label else ''}_{index}",
        state,
        entity_label,
        device_label,
    )
    for domain, state, entity_label, device_label, count in ROW_GROUPS
    for index in range(count)
]


async def test_measured_instance_variant_b(hass: HomeAssistant) -> None:
    """2 zombies (the unlabelled device trackers, unknown) of 958 entities: penalty 2.

    The unknown buttons, events, notify entities and sensors no longer are candidates; the
    excluded domains (person, input_text, stt, tts, automation, update, ...) neither count nor
    dilute. Formula: ceil(2 / 958 * 100 * 7) = ceil(1.46) = 2, the 2 points of today.
    """
    label = lr.async_get(hass).async_create("haghs_ignore").label_id
    owner = MockConfigEntry(domain="test_platform", data={})
    owner.add_to_hass(hass)
    labelled_device = dr.async_get(hass).async_get_or_create(
        config_entry_id=owner.entry_id, identifiers={("t", "labelled")}, name="Labelled"
    )
    dr.async_get(hass).async_update_device(labelled_device.id, labels={label})
    registry = er.async_get(hass)
    since = dt_util.utcnow() - timedelta(minutes=MINUTES_SINCE_START)
    per_domain: dict[str, int] = {}
    for entity_id, state, entity_label, device_label in ROWS:
        domain, object_id = entity_id.split(".", 1)
        per_domain[domain] = per_domain.get(domain, 0) + 1
        registry.async_get_or_create(
            domain,
            "test_platform",
            f"uid_{entity_id}",
            suggested_object_id=object_id,
            device_id=labelled_device.id if device_label else None,
        )
        if entity_label:
            registry.async_update_entity(entity_id, labels={label})
        hass.states.async_set(entity_id, state)
        hass.states.get(entity_id).last_changed = since
    for domain, total in TOTALS.items():  # the rest of each domain works
        for index in range(total - per_domain.get(domain, 0)):
            hass.states.async_set(f"{domain}.working_{index}", "on")
    assert len(hass.states.async_all()) == sum(TOTALS.values())

    coord = make_coordinator(
        hass,
        options={CONF_IGNORE_LABELS: [label]},
        boot_age_minutes=MINUTES_SINCE_START,
    )
    coord._registries_ready = True
    zombie_list, penalty, count, zombie_per_domain, unregistered, *_ = coord._calc_zombies()

    assert zombie_list == ["device_tracker.unknown_0", "device_tracker.unknown_1"]
    assert (count, zombie_per_domain) == (2, {"device_tracker": 2})
    assert unregistered == []
    assert coord._zombie_denominator == 958
    assert penalty == math.ceil(2 / 958 * 100 * 7) == 2
