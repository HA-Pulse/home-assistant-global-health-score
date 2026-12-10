"""Core lag and ignore rules, as the option texts describe them (v2.6.0, #256).

An ignore label or ignore pattern on the Home Assistant Core update entity removes it from the pending updates and,
since v2.6.0, from Core lag too: the lag costs no points and is flagged instead (`rec_core_lag_ignored`). A disabled
entity (no state) switches Core lag off without the flag. Until v2.5.0 the label and the pattern did not switch it
off; these tests pin the new behaviour so the texts and the code cannot drift apart unnoticed.
"""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from tests.factories import make_coordinator

CORE_UPDATE = "update.home_assistant_core_update"


def _core_entry(hass: HomeAssistant) -> er.RegistryEntry:
    entry = er.async_get(hass).async_get_or_create(
        "update",
        "hassio",
        "home_assistant_core_version_latest",
        suggested_object_id="home_assistant_core_update",
    )
    assert entry.entity_id == CORE_UPDATE
    return entry


def _core_lagging(hass: HomeAssistant) -> None:
    hass.states.async_set(
        CORE_UPDATE,
        "on",
        {
            "installed_version": "2026.6.0",
            "latest_version": "2026.12.0",
            "friendly_name": "Home Assistant Core Update",
        },
    )


async def test_an_ignore_label_on_the_core_update_entity_switches_core_lag_off(
    hass: HomeAssistant,
) -> None:
    label = lr.async_get(hass).async_create("Core update ignored")
    entry = _core_entry(hass)
    er.async_get(hass).async_update_entity(entry.entity_id, labels={label.label_id})
    coord = make_coordinator(hass, options={"ignore_labels": [label.label_id]})
    _core_lagging(hass)

    _p_backup, update_count, p_updates, p_core_lag, pending = coord._calc_updates()

    assert (update_count, pending) == (0, [])
    assert p_core_lag == 0
    assert p_updates == 0
    assert coord._core_lag_ignored is True


async def test_an_ignore_pattern_on_the_core_update_entity_switches_core_lag_off(
    hass: HomeAssistant,
) -> None:
    _core_entry(hass)
    coord = make_coordinator(hass, options={"ignore_patterns": ["update.home_assistant_core*"]})
    _core_lagging(hass)

    _p_backup, update_count, p_updates, p_core_lag, pending = coord._calc_updates()

    assert (update_count, pending) == (0, [])
    assert p_core_lag == 0
    assert p_updates == 0
    assert coord._core_lag_ignored is True


async def test_core_lag_off_when_the_core_update_entity_is_disabled(hass: HomeAssistant) -> None:
    entry = _core_entry(hass)
    coord = make_coordinator(hass)
    _core_lagging(hass)
    assert coord._calc_updates()[3] == 20  # lagging while enabled
    assert coord._core_lag_ignored is False

    er.async_get(hass).async_update_entity(
        entry.entity_id, disabled_by=er.RegistryEntryDisabler.USER
    )
    # Home Assistant removes the state of a disabled entity.
    hass.states.async_remove(CORE_UPDATE)

    _p_backup, update_count, p_updates, p_core_lag, pending = coord._calc_updates()

    assert (update_count, pending, p_core_lag, p_updates) == (0, [], 0, 0)
    assert coord._core_lag_ignored is False  # no state: nothing to show
