"""An ignored Core update entity switches Core lag off and shows it without points (#256, v2.6.0).

The same ignore check as the pending updates (labels on the entity, its device or area, conditional labels,
patterns): the 20 points go, `rec_core_lag_ignored` and one recommendation line say so, `score_deductions` has no
`core_lag` entry. Everything else equals the same instance without the lag.
"""

from __future__ import annotations

from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import (
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    DOMAIN,
    REC_CORE_LAG,
)
from custom_components.haghs.sensor import HaghsSensor
from tests.factories import BACKUP_CONFIRMED_OPTIONS, make_coordinator, patch_disk, patch_psi
from tests.test_cards_v14_rendering import _render, cards  # noqa: F401 - fixture

CORE_UPDATE = "update.home_assistant_core_update"
# The English recommendation line, written out (const.REC_CORE_LAG_IGNORED must match it).
REC_CORE_LAG_IGNORED = (
    "Legacy: Core version is ≥3 months old; Core lag is ignored by label or pattern (no points)."
)
LAGGING = {"installed_version": "2026.6.0", "latest_version": "2026.12.0"}  # 6 months
CURRENT = {"installed_version": "2026.12.0", "latest_version": "2026.12.0"}
TWO_MONTHS = {"installed_version": "2026.10.0", "latest_version": "2026.12.0"}


def _core_entry(hass: HomeAssistant, device_id: str | None = None) -> er.RegistryEntry:
    entry = er.async_get(hass).async_get_or_create(
        "update",
        "hassio",
        "home_assistant_core_version_latest",
        suggested_object_id="home_assistant_core_update",
        device_id=device_id,
    )
    assert entry.entity_id == CORE_UPDATE
    return entry


def _core_state(hass: HomeAssistant, versions: dict[str, str]) -> None:
    state = "off" if versions["installed_version"] == versions["latest_version"] else "on"
    hass.states.async_set(
        CORE_UPDATE, state, {**versions, "friendly_name": "Home Assistant Core Update"}
    )


async def _refresh(hass: HomeAssistant, options: dict[str, Any]) -> dict[str, Any]:
    coord = make_coordinator(hass, options={**BACKUP_CONFIRMED_OPTIONS, **options})
    coord._rec_translations = await coord._async_load_rec_translations()
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
    return dict(coord.data)


def _labelled(hass: HomeAssistant) -> dict[str, Any]:
    label = lr.async_get(hass).async_create("Core update ignored")
    entry = _core_entry(hass)
    er.async_get(hass).async_update_entity(entry.entity_id, labels={label.label_id})
    return {CONF_IGNORE_LABELS: [label.label_id]}


def _sources(data: dict[str, Any]) -> list[str]:
    return [entry["source"] for entry in data["score_deductions"]]


async def test_an_ignored_core_lag_costs_no_points_and_is_shown(hass: HomeAssistant) -> None:
    options = _labelled(hass)
    _core_state(hass, CURRENT)
    without_lag = await _refresh(hass, options)
    _core_state(hass, LAGGING)
    ignored = await _refresh(hass, options)

    assert (ignored["rec_core_lag"], ignored["rec_core_lag_ignored"]) == (False, True)
    assert "core_lag" not in _sources(ignored)
    assert ignored["recommendations"].split("\n").count(REC_CORE_LAG_IGNORED) == 1
    assert REC_CORE_LAG not in ignored["recommendations"].split("\n")
    assert without_lag["rec_core_lag_ignored"] is False
    assert REC_CORE_LAG_IGNORED not in without_lag["recommendations"]
    # Only the flag and the recommendation line differ from the same instance without the lag.
    differs = {key for key in ignored if ignored[key] != without_lag[key]}
    assert differs == {"rec_core_lag_ignored", "recommendations", "recommendation_keys"}
    assert (ignored["global_score"], ignored["application_score"]) == (
        without_lag["global_score"],
        without_lag["application_score"],
    )


async def test_a_core_lag_that_is_not_ignored_still_costs_20_points(hass: HomeAssistant) -> None:
    _core_entry(hass)
    _core_state(hass, LAGGING)
    data = await _refresh(hass, {})

    assert (data["rec_core_lag"], data["rec_core_lag_ignored"]) == (True, False)
    assert {"source": "core_lag", "pillar": "application", "points": -20, "count": None} in data[
        "score_deductions"
    ]
    assert REC_CORE_LAG in data["recommendations"].split("\n")
    assert REC_CORE_LAG_IGNORED not in data["recommendations"]


async def test_an_ignore_pattern_shows_the_ignored_lag_too(hass: HomeAssistant) -> None:
    _core_entry(hass)
    _core_state(hass, LAGGING)
    data = await _refresh(hass, {CONF_IGNORE_PATTERNS: ["update.home_assistant_core*"]})

    assert (data["rec_core_lag"], data["rec_core_lag_ignored"]) == (False, True)
    assert "core_lag" not in _sources(data)


async def test_a_label_on_the_core_update_device_ignores_the_lag(hass: HomeAssistant) -> None:
    """Device labels count as for the pending updates (label id differs from the display name)."""
    label = lr.async_get(hass).async_create("Supervisor device ignored")
    assert label.label_id != label.name
    config_entry = MockConfigEntry(domain="hassio")
    config_entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=config_entry.entry_id,
        identifiers={("hassio", "core")},
        name="Home Assistant Core",
    )
    dr.async_get(hass).async_update_device(device.id, labels={label.label_id})
    _core_entry(hass, device_id=device.id)
    _core_state(hass, LAGGING)
    data = await _refresh(hass, {CONF_IGNORE_LABELS: [label.label_id]})

    assert (data["rec_core_lag"], data["rec_core_lag_ignored"]) == (False, True)


@pytest.mark.parametrize("versions", [CURRENT, TWO_MONTHS])
async def test_no_note_while_core_is_less_than_3_months_behind(
    hass: HomeAssistant, versions: dict[str, str]
) -> None:
    options = _labelled(hass)
    _core_state(hass, versions)
    data = await _refresh(hass, options)

    assert (data["rec_core_lag"], data["rec_core_lag_ignored"]) == (False, False)
    assert REC_CORE_LAG_IGNORED not in data["recommendations"]


async def test_the_flag_follows_the_label_at_the_next_cycle(hass: HomeAssistant) -> None:
    """Removing the label brings the 20 points back; the flag is recomputed every cycle."""
    options = _labelled(hass)
    _core_state(hass, LAGGING)
    coord = make_coordinator(hass, options={**BACKUP_CONFIRMED_OPTIONS, **options})
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
        assert (coord.data["rec_core_lag"], coord.data["rec_core_lag_ignored"]) == (False, True)
        er.async_get(hass).async_update_entity(CORE_UPDATE, labels=set())
        await coord.async_refresh()
    assert (coord.data["rec_core_lag"], coord.data["rec_core_lag_ignored"]) == (True, False)
    assert "core_lag" in _sources(coord.data)


async def test_the_recommendation_is_translated(hass: HomeAssistant) -> None:
    hass.config.language = "de"
    options = _labelled(hass)
    _core_state(hass, LAGGING)
    data = await _refresh(hass, options)

    assert (
        data["recommendations"]
        .split("\n")
        .count(
            "Veraltet: Die Core-Version ist ≥3 Monate alt; der Core-Rückstand wird per Label oder Muster "
            "ignoriert (keine Punkte)."
        )
        == 1
    )


async def test_both_cards_show_the_ignored_lag_line(hass: HomeAssistant, cards) -> None:  # noqa: F811
    """The cards render the recommendation line in their Advisor (no card change needed)."""
    options = _labelled(hass)
    _core_state(hass, LAGGING)
    coord = make_coordinator(hass, options={**BACKUP_CONFIRMED_OPTIONS, **options})
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        await coord.async_refresh()
    attrs = dict(
        HaghsSensor(coord, hass.config_entries.async_entries(DOMAIN)[0]).extra_state_attributes
    )
    assert attrs["rec_core_lag_ignored"] is True
    for name in ("Lite", "Pro"):
        rendered = _render(hass, cards[name], attrs)
        assert rendered.count(REC_CORE_LAG_IGNORED) == 1, name
        assert REC_CORE_LAG not in rendered.replace(REC_CORE_LAG_IGNORED, ""), name
