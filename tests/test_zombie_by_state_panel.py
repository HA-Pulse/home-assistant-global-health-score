"""Zombie detection by state (Q1d, variant B): the panel follows the sensor's rule.

The zombie page lists the zombies of the last cycle, the Excluded rows and their "would count"
chip, the actions' preview and the Unignore target check use the same domain and state rule
as the zombie check.
"""

from __future__ import annotations

from typing import Any

import pytest
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from custom_components.haghs.const import CONF_IGNORE_LABELS
from custom_components.haghs.panel import action_parts, excluded, snapshot
from custom_components.haghs.panel.actions import ActionError
from tests import panel_fixtures as pf
from tests.one_check import past_every_grace

# (entity_id, state, counts as a zombie in variant B)
MIXED = [
    ("event.doorbell_press", STATE_UNAVAILABLE, True),
    ("button.restart", STATE_UNAVAILABLE, True),
    ("device_tracker.phone", STATE_UNKNOWN, True),
    ("light.kitchen", STATE_UNKNOWN, True),
    ("sensor.gone", STATE_UNAVAILABLE, True),
    ("sensor.no_value_yet", STATE_UNKNOWN, False),
    ("binary_sensor.no_value_yet", STATE_UNKNOWN, False),
    ("button.never_pressed", STATE_UNKNOWN, False),
    ("automation.broken", STATE_UNAVAILABLE, False),
    ("update.firmware", STATE_UNAVAILABLE, False),
    ("person.someone", STATE_UNKNOWN, False),
]


def _set(hass: HomeAssistant, entity_id: str, state: str, **update: Any) -> None:
    """A registered entity in ``state`` for two hours (pf.zombie, then the state)."""
    pf.zombie(hass, entity_id, **update)
    since = hass.states.get(entity_id).last_changed
    hass.states.async_set(entity_id, state)
    hass.states.get(entity_id).last_changed = since


async def test_the_zombie_page_lists_exactly_the_sensor_zombies(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=60)
    for entity_id, state, _counts in MIXED:
        _set(hass, entity_id, state)
    data = await pf.cycle(coord)
    expected = {entity_id for entity_id, _state, counts in MIXED if counts}
    page = {item["entity_id"] for item in snapshot.zombies(hass, coord)["items"]}
    assert set(data["zombie_entities"]) == expected
    assert page == expected
    assert data["zombie_count"] == len(expected)


async def test_excluded_rows_and_would_count_follow_the_rule(hass: HomeAssistant, freezer) -> None:
    """Ignored entities of every counted domain are listed, and "would count" says whether their
    state counts; ignored entities of excluded domains are not listed."""
    freezer.move_to(pf.FROZEN)
    label = lr.async_get(hass).async_create("Ignore").label_id
    coord = await pf._instance(hass, healthy=5, options={CONF_IGNORE_LABELS: [label]})
    for entity_id, state, _counts in MIXED:
        _set(hass, entity_id, state, labels={label})
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    rows = {
        row["entity_id"]: row["would_count"]
        for row in excluded.exclusions(hass, entry, coord, None)["items"]
        if row["kind"] == "label"
    }
    assert rows == {
        entity_id: counts
        for entity_id, _state, counts in MIXED
        if entity_id.split(".", 1)[0] not in ("automation", "update", "person")
    }


async def test_the_action_preview_uses_the_same_rule(hass: HomeAssistant) -> None:
    """`would_count` of the Unignore and Enable previews, for every case at once."""
    coord = past_every_grace(hass)
    for entity_id, state, _counts in MIXED:
        hass.states.async_set(entity_id, state)
    assert {
        entity_id: action_parts.counts_after(hass, coord, entity_id) for entity_id, *_ in MIXED
    } == {entity_id: counts for entity_id, _state, counts in MIXED}


async def test_unignore_accepts_an_ignored_entity_of_a_new_domain(
    hass: HomeAssistant, freezer
) -> None:
    """An ignored event entity is an Excluded row, so Unignore may target it; an ignored
    automation is not."""
    freezer.move_to(pf.FROZEN)
    label = lr.async_get(hass).async_create("Ignore").label_id
    coord = await pf._instance(hass, healthy=5, options={CONF_IGNORE_LABELS: [label]})
    _set(hass, "event.doorbell_press", STATE_UNAVAILABLE, labels={label})
    _set(hass, "automation.broken", STATE_UNAVAILABLE, labels={label})
    reg_entry, found = action_parts.excluded_entity(hass, coord, "event.doorbell_press")
    assert reg_entry == er.async_get(hass).async_get("event.doorbell_press")
    assert (found.kind, found.label_id) == ("label", label)
    with pytest.raises(ActionError) as refused:
        action_parts.excluded_entity(hass, coord, "automation.broken")
    assert refused.value.code == "not_excluded"
