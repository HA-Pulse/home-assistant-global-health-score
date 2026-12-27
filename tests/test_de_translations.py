"""Keep German aligned with the English translation schema."""

from __future__ import annotations

import json

import pytest

from tests.factories import make_coordinator
from tests.test_pt_br_translations import TRANSLATIONS, _assert_translation_matches

# Proper names that read the same in German, and (owner decision B-20261216-104400) the page title "Updates".
SAME_AS_ENGLISH = {
    "panel_tab_tour",  # "Check-up" (v2.6.1)
    "pillar_hardware",
    "panel_tab_updates",
    "panel_check_backup",
    "panel_updates_title",
    # v2.6: words that are the same in German.
    "panel_details_application",
    "panel_dialog_ignore_label",
    "panel_history_details",
    "panel_history_score",
    "panel_used_automation",
    "panel_used_dashboard",
    "panel_used_person",
}


def _load(name: str) -> dict:
    return json.loads((TRANSLATIONS / name).read_text(encoding="utf-8"))


def test_de_matches_complete_english_schema() -> None:
    """Every English key, leaf type and format field must also exist in German."""
    _assert_translation_matches(_load("en.json"), _load("de.json"))


def test_de_recommendations_are_translated() -> None:
    english = _load("en.json")["common"]
    german = _load("de.json")["common"]
    assert {key for key in english if german[key] == english[key]} == SAME_AS_ENGLISH


async def test_de_recommendation_resolves(hass) -> None:
    hass.config.language = "de"
    coord = make_coordinator(hass)
    loaded = await coord._async_load_rec_translations()
    assert loaded["rec_all_clear"] == "System optimiert"
    assert loaded["rec_integration_health"].format(count=2) == (
        "Integrationen: 2 Integrationseinträge konnten nicht eingerichtet werden."
    )


@pytest.mark.parametrize("key", ["rec_zombies", "rec_dead_devices", "rec_repairs"])
def test_de_texts_start_with_a_word_not_an_emoji(key: str) -> None:
    """The dashboard cards hide lines by their key (recommendation_keys, Q9), so no text carries an emoji prefix."""
    english = _load("en.json")["common"][key]
    german = _load("de.json")["common"][key]
    assert [text.split(" ")[0].rstrip(":").isalpha() for text in (english, german)] == [True, True]
