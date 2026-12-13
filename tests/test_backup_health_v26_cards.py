"""Lite and Pro cards name "no backup detected" (#254) once, with a link to the backup settings."""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant

from custom_components.haghs.const import DOMAIN, REC_BACKUP_MISSING
from tests.test_cards_v14_rendering import _attributes, _render

LINE = "No backup detected"
OTHER_LINES = (
    "No automatic backup schedule",
    "No successful automatic backup reported",
    "Backup is stale",
)


@pytest.fixture
def cards():
    """Both card configurations (docs/cards/), read outside the event loop."""
    folder = Path(__file__).resolve().parents[1] / "docs" / "cards"
    return {
        name: yaml.safe_load((folder / f"{name.lower()}.yaml").read_text())
        for name in ("Lite", "Pro")
    }


@pytest.fixture(autouse=True)
def _reset_states(hass):
    """No integration was really loaded: avoid fake loaded states at teardown."""
    yield
    for entry in hass.config_entries.async_entries():
        if entry.domain != DOMAIN:
            object.__setattr__(entry, "state", ConfigEntryState.NOT_LOADED)


@pytest.mark.parametrize("due", [False, True])
@pytest.mark.parametrize("name", ["Lite", "Pro"])
async def test_no_backup_detected_shows_once_with_the_backup_link(
    hass: HomeAssistant, cards, name, due
) -> None:
    attrs, _ = await _attributes(hass)
    # Before and after the 14 days: the flags are the same, only the points differ.
    attrs.update(
        rec_backup_unverified=True,
        rec_backup_stale=False,
        backup_status="no_source",
        recommendations=REC_BACKUP_MISSING,
        recommendation_keys=["rec_backup_missing"],
    )
    if due:
        attrs["application_score"] = attrs["application_score"] - 30
    rendered = _render(hass, cards[name], attrs)
    assert rendered.count(LINE) == 1
    assert not any(other in rendered for other in OTHER_LINES)
    line = next(line for line in rendered.splitlines() if LINE in line)
    assert "/config/backup" in line
    assert (
        REC_BACKUP_MISSING not in rendered
    )  # the advisor line is hidden, shown once as the linked line


@pytest.mark.parametrize("name", ["Lite", "Pro"])
async def test_a_silent_external_sensor_links_the_haghs_options(
    hass: HomeAssistant, cards, name
) -> None:
    attrs, _ = await _attributes(hass)
    attrs.update(
        rec_backup_unverified=True,
        rec_backup_stale=False,
        backup_status="unknown",
        backup_source="external",
        recommendations=REC_BACKUP_MISSING,
        recommendation_keys=["rec_backup_missing"],
    )
    rendered = _render(hass, cards[name], attrs)
    assert rendered.count("External backup sensor silent") == 1
    assert not any(other in rendered for other in (LINE, *OTHER_LINES))
    line = next(line for line in rendered.splitlines() if "External backup sensor silent" in line)
    assert "HAGHS options](/config/integrations/integration/haghs)" in line
    assert "/config/backup" not in line
