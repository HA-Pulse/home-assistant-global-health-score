"""A Core version the user skipped in Home Assistant costs no Core lag points and is shown without points (C-2).

"Skip" on the Core update sets the update entity's `skipped_version` to its `latest_version` and turns it "off"
(Home Assistant clears `skipped_version` once a newer version is offered or the skipped one is installed). While
Core is 3 or more months behind such a skipped version, the 20 points go: `rec_core_lag_skipped` and one
recommendation line naming the version say so, `score_deductions` has no `core_lag` entry, and everything else
equals the same instance without the lag. A newer version than the skipped one counts again; an ignore label or
pattern (#256) wins over the skip, so only its note shows.
"""

from __future__ import annotations

from typing import Any

import pytest
from homeassistant.components.update import UpdateEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.setup import async_setup_component

from custom_components.haghs.const import (
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    DOMAIN,
    REC_CORE_LAG,
    REC_CORE_LAG_IGNORED,
)
from custom_components.haghs.sensor import HaghsSensor
from tests.factories import BACKUP_CONFIRMED_OPTIONS, make_coordinator, patch_disk, patch_psi
from tests.test_cards_v14_rendering import _render, cards  # noqa: F401 - fixture

CORE_UPDATE = "update.home_assistant_core_update"
# The English recommendation line for a skipped 2026.12.0, written out (const.REC_CORE_LAG_SKIPPED must match it;
# without an emoji, Deniz 2026-12-12).
REC_SKIPPED_2026_12 = (
    "Legacy: Core version is \N{GREATER-THAN OR EQUAL TO}3 months old; the update to 2026.12.0 is "
    "skipped (no points until a newer version is offered)."
)
# 6 months behind, the offered version skipped: what Home Assistant reports after "Skip" (state "off").
SKIPPED = {
    "installed_version": "2026.6.0",
    "latest_version": "2026.12.0",
    "skipped_version": "2026.12.0",
}
# The same lag, nothing skipped (state "on").
LAGGING = {"installed_version": "2026.6.0", "latest_version": "2026.12.0", "skipped_version": None}
# Up to date (state "off"): the instance without the lag.
CURRENT = {"installed_version": "2026.12.0", "latest_version": "2026.12.0", "skipped_version": None}


def _core_entry(hass: HomeAssistant) -> er.RegistryEntry:
    entry = er.async_get(hass).async_get_or_create(
        "update",
        "hassio",
        "home_assistant_core_version_latest",
        suggested_object_id="home_assistant_core_update",
    )
    assert entry.entity_id == CORE_UPDATE
    return entry


def _core_state(hass: HomeAssistant, versions: dict[str, Any]) -> None:
    """The Core update entity's state as Home Assistant's UpdateEntity.state computes it."""
    latest = versions["latest_version"]
    off = latest in (versions["installed_version"], versions.get("skipped_version"))
    hass.states.async_set(
        CORE_UPDATE,
        "off" if off else "on",
        {**versions, "friendly_name": "Home Assistant Core Update"},
    )


async def _refresh(hass: HomeAssistant, options: dict[str, Any] | None = None) -> dict[str, Any]:
    coord = make_coordinator(hass, options={**BACKUP_CONFIRMED_OPTIONS, **(options or {})})
    coord._rec_translations = await coord._async_load_rec_translations()
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
    return dict(coord.data)


def _sources(data: dict[str, Any]) -> list[str]:
    return [entry["source"] for entry in data["score_deductions"]]


def _lines(data: dict[str, Any]) -> list[str]:
    return data["recommendations"].split("\n")


async def test_a_skipped_core_version_costs_no_points_and_is_shown(hass: HomeAssistant) -> None:
    _core_entry(hass)
    _core_state(hass, CURRENT)
    without_lag = await _refresh(hass)
    _core_state(hass, SKIPPED)
    skipped = await _refresh(hass)

    assert (skipped["rec_core_lag"], skipped["rec_core_lag_skipped"]) == (False, True)
    assert skipped["rec_core_lag_ignored"] is False
    assert "core_lag" not in _sources(skipped)
    assert _lines(skipped).count(REC_SKIPPED_2026_12) == 1
    assert REC_CORE_LAG not in _lines(skipped)
    assert without_lag["rec_core_lag_skipped"] is False
    assert REC_SKIPPED_2026_12 not in without_lag["recommendations"]
    # Only the flag and the recommendation line differ from the same instance without the lag.
    differs = {key for key in skipped if skipped[key] != without_lag[key]}
    assert differs == {"rec_core_lag_skipped", "recommendations", "recommendation_keys"}
    assert (skipped["global_score"], skipped["application_score"]) == (
        without_lag["global_score"],
        without_lag["application_score"],
    )


async def test_a_newer_version_than_the_skipped_one_costs_20_points_again(
    hass: HomeAssistant,
) -> None:
    """A stale `skipped_version` below the offered version does not switch the lag off."""
    _core_entry(hass)
    _core_state(hass, {**LAGGING, "skipped_version": "2026.11.0"})
    data = await _refresh(hass)

    assert (data["rec_core_lag"], data["rec_core_lag_skipped"]) == (True, False)
    assert {"source": "core_lag", "pillar": "application", "points": -20, "count": None} in data[
        "score_deductions"
    ]
    assert REC_CORE_LAG in _lines(data)
    assert not [line for line in _lines(data) if "is skipped" in line]


@pytest.mark.parametrize(
    "versions",
    [
        LAGGING,
        {key: value for key, value in LAGGING.items() if key != "skipped_version"},
    ],
    ids=["skipped_version_none", "no_skipped_version_attribute"],
)
async def test_without_a_skipped_version_the_lag_costs_20_points_as_before(
    hass: HomeAssistant, versions: dict[str, Any]
) -> None:
    _core_entry(hass)
    _core_state(hass, versions)
    data = await _refresh(hass)

    assert (data["rec_core_lag"], data["rec_core_lag_ignored"], data["rec_core_lag_skipped"]) == (
        True,
        False,
        False,
    )
    assert {"source": "core_lag", "pillar": "application", "points": -20, "count": None} in data[
        "score_deductions"
    ]
    assert REC_CORE_LAG in _lines(data)


@pytest.mark.parametrize("by", ["label", "pattern"])
async def test_an_ignore_rule_wins_over_the_skip(hass: HomeAssistant, by: str) -> None:
    """Skipped and ignored: no points, only the #256 note (the standing rule outlives the skipped version)."""
    entry = _core_entry(hass)
    if by == "label":
        label = lr.async_get(hass).async_create("Core update ignored")
        er.async_get(hass).async_update_entity(entry.entity_id, labels={label.label_id})
        options: dict[str, Any] = {CONF_IGNORE_LABELS: [label.label_id]}
    else:
        options = {CONF_IGNORE_PATTERNS: ["update.home_assistant_core*"]}
    _core_state(hass, SKIPPED)
    data = await _refresh(hass, options)

    assert (data["rec_core_lag"], data["rec_core_lag_ignored"], data["rec_core_lag_skipped"]) == (
        False,
        True,
        False,
    )
    assert "core_lag" not in _sources(data)
    assert _lines(data).count(REC_CORE_LAG_IGNORED) == 1
    assert REC_SKIPPED_2026_12 not in _lines(data)


async def test_no_note_while_a_skipped_core_is_less_than_3_months_behind(
    hass: HomeAssistant,
) -> None:
    _core_entry(hass)
    _core_state(hass, {**SKIPPED, "installed_version": "2026.10.0"})
    data = await _refresh(hass)

    assert (data["rec_core_lag"], data["rec_core_lag_skipped"]) == (False, False)
    assert "core_lag" not in _sources(data)
    assert not [line for line in _lines(data) if "is skipped" in line]


async def test_the_flag_follows_the_offered_version_at_the_next_cycle(hass: HomeAssistant) -> None:
    """A newer offered version clears the skip in Home Assistant: the 20 points come back."""
    _core_entry(hass)
    _core_state(hass, SKIPPED)
    coord = make_coordinator(hass, options=BACKUP_CONFIRMED_OPTIONS)
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
        assert (coord.data["rec_core_lag"], coord.data["rec_core_lag_skipped"]) == (False, True)
        _core_state(
            hass,
            {
                "installed_version": "2026.6.0",
                "latest_version": "2027.1.0",
                "skipped_version": None,
            },
        )
        await coord.async_refresh()
    assert (coord.data["rec_core_lag"], coord.data["rec_core_lag_skipped"]) == (True, False)
    assert "core_lag" in _sources(coord.data)


async def test_the_recommendation_is_translated(hass: HomeAssistant) -> None:
    hass.config.language = "de"
    _core_entry(hass)
    _core_state(hass, SKIPPED)
    data = await _refresh(hass)

    assert (
        _lines(data).count(
            "Veraltet: Die Core-Version ist \N{GREATER-THAN OR EQUAL TO}3 Monate alt; das Update auf "
            "2026.12.0 wurde \N{LATIN SMALL LETTER U WITH DIAERESIS}bersprungen (keine Punkte, bis eine neuere "
            "Version angeboten wird)."
        )
        == 1
    )


async def test_the_sensor_and_both_cards_show_the_skipped_lag(hass: HomeAssistant, cards) -> None:  # noqa: F811
    """The flag is a sensor attribute; the cards render the recommendation line in their Advisor."""
    _core_entry(hass)
    _core_state(hass, SKIPPED)
    coord = make_coordinator(hass, options=BACKUP_CONFIRMED_OPTIONS)
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
    attrs = dict(
        HaghsSensor(coord, hass.config_entries.async_entries(DOMAIN)[0]).extra_state_attributes
    )
    assert (attrs["rec_core_lag_skipped"], attrs["rec_core_lag"]) == (True, False)
    for name in ("Lite", "Pro"):
        rendered = _render(hass, cards[name], attrs)
        assert rendered.count(REC_SKIPPED_2026_12) == 1, name
        assert REC_CORE_LAG not in rendered.replace(REC_SKIPPED_2026_12, ""), name


class _CoreUpdate(UpdateEntity):
    """A Core update entity on Home Assistant's own UpdateEntity: its skip service and state logic."""

    _attr_should_poll = False

    def __init__(self) -> None:
        self.entity_id = CORE_UPDATE
        self._attr_name = "Home Assistant Core Update"
        self._attr_title = "Home Assistant Core"
        self._attr_installed_version = "2026.6.0"
        self._attr_latest_version = "2026.12.0"


async def test_skip_on_a_real_update_entity_switches_the_lag_off_until_a_newer_version(
    hass: HomeAssistant,
) -> None:
    """Home Assistant's update.skip and its clearing of the skip drive the Core lag, end to end."""
    assert await async_setup_component(hass, "update", {})
    core = _CoreUpdate()
    await hass.data["update"].async_add_entities([core])
    await hass.async_block_till_done()
    coord = make_coordinator(hass, options=BACKUP_CONFIRMED_OPTIONS)
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
        assert (coord.data["rec_core_lag"], coord.data["rec_core_lag_skipped"]) == (True, False)

        await hass.services.async_call("update", "skip", {"entity_id": CORE_UPDATE}, blocking=True)
        state = hass.states.get(CORE_UPDATE)
        assert state is not None
        assert (state.state, state.attributes["skipped_version"]) == ("off", "2026.12.0")
        await coord.async_refresh()
        assert (coord.data["rec_core_lag"], coord.data["rec_core_lag_skipped"]) == (False, True)
        assert "core_lag" not in _sources(coord.data)
        assert _lines(coord.data).count(REC_SKIPPED_2026_12) == 1

        core._attr_latest_version = "2027.1.0"
        core.async_write_ha_state()
        state = hass.states.get(CORE_UPDATE)
        assert state is not None
        assert (state.state, state.attributes["skipped_version"]) == ("on", None)
        await coord.async_refresh()
    assert (coord.data["rec_core_lag"], coord.data["rec_core_lag_skipped"]) == (True, False)
    assert "core_lag" in _sources(coord.data)
