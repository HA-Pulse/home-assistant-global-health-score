"""Q9 (v2.6.0b3): real singular and plural in the recommendations, no emoji in the panel texts, translated texts.

Home Assistant's "common" translations are plain str.format() templates, so a text with a count has two keys:
`<key>` (plural) and `<key>_one` (singular); the coordinator picks `<key>_one` for exactly 1. Japanese has no
plural: both keys hold the same text. The panel already picks `_one` / `_other` keys by count in JavaScript.
"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from string import Formatter

import pytest

from custom_components.haghs.const import CONFIG_AUDIT_MAX_BONUS, REC_TEMPLATES
from custom_components.haghs.coordinator import _ApplicationResult, _HardwareResult, _StaleResult
from tests.factories import make_coordinator

ROOT = Path(__file__).resolve().parents[1] / "custom_components" / "haghs"
LANGUAGES = ("en", "de", "pt-BR", "ja")
COUNTED = (
    "rec_stale",
    "rec_dead_devices",
    "rec_empty_devices",
    "rec_integration_health",
    "rec_repairs",
    "rec_updates_pending",
    "rec_zombies",
)
# "zombie(s)", "entry(ies)", "Gerät(e)", "Meldung(en)", "envia(m)", "Integrationseintrag/-einträge",
# "entity/entities".
BRACKET_PLURAL = re.compile(
    r"[^\W\d_]\((?:s|es|ies|e|en|n|m|r|er)\)|[^\W\d_]/-[^\W\d_]|\bentity/entities\b"
)


def _file(language: str) -> dict:
    name = "strings.json" if language == "strings" else f"translations/{language}.json"
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def _texts(language: str) -> dict[str, str]:
    """The rec_* and panel_* texts of a language."""
    common = _file(language)["common"]
    return {key: text for key, text in common.items() if key.startswith(("rec_", "panel_"))}


def _fields(text: str) -> set[str]:
    return {field for _, field, _, _ in Formatter().parse(text) if field is not None}


def _is_emoji(char: str) -> bool:
    return (
        unicodedata.category(char) == "So"
        or char in "\N{VARIATION SELECTOR-16}\N{ZERO WIDTH JOINER}"
    )


def test_no_bracket_plural_in_recommendation_or_panel_texts() -> None:
    """No rec_* or panel_* text in strings.json, a translation or the English defaults says "(s)" and the like."""
    # The pattern catches each form the texts had before Q9 and leaves ordinary brackets alone.
    old = (
        "2 zombie(s) detected",
        "integration entry(ies) failed",
        "2 Ger\N{LATIN SMALL LETTER A WITH DIAERESIS}t(e) ohne",
        "Reparaturmeldung(en) erkannt",
        "Stunde(n)",
        "envia(m)",
        "Integrationseintrag/-eintr\N{LATIN SMALL LETTER A WITH DIAERESIS}ge",
        "watched entity/entities have",
    )
    assert [text for text in old if not BRACKET_PLURAL.search(text)] == []
    assert not BRACKET_PLURAL.search("Disk Space: Less than 10% free ({free_gb:.1f} GB)!")
    assert not BRACKET_PLURAL.search("I/O pressure (PSI) and/or RAM")
    found = {
        (language, key): text
        for language in ("strings", *LANGUAGES)
        for key, text in _texts(language).items()
        if BRACKET_PLURAL.search(text)
    }
    found |= {
        ("const", key): text for key, text in REC_TEMPLATES.items() if BRACKET_PLURAL.search(text)
    }
    assert found == {}


@pytest.mark.parametrize("language", ["strings", *LANGUAGES])
def test_no_emoji_or_check_mark_in_panel_texts(language: str) -> None:
    found = {
        key: text
        for key, text in _texts(language).items()
        if key.startswith("panel_") and any(_is_emoji(char) for char in text)
    }
    assert found == {}


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_counted_recommendation_has_a_singular_form(language: str) -> None:
    common = _file(language)["common"]
    for key in COUNTED:
        one, other = common[f"{key}_one"], common[key]
        assert _fields(one) == _fields(other), key
        if language == "ja":
            assert one == other, key  # no plural in Japanese
        else:
            assert one != other, key


@pytest.mark.parametrize(
    ("count", "expected"),
    [
        (
            1,
            [
                "Stale reporting: 1 watched entity has not reported for more than 24 h; application penalty 5 "
                "points before the configuration bonus.",
                "\N{PACKAGE} Maintenance: 1 update pending.",
                "\N{ZOMBIE} Hygiene: 1 zombie detected. Check before deleting: unavailable is not the same as "
                "unused.",
                "\N{JIGSAW PUZZLE PIECE} Integrations: 1 integration entry failed to set up.",
                "\N{HAMMER AND WRENCH}\N{VARIATION SELECTOR-16} Repairs: 1 open repair issue detected.",
                "\N{ELECTRIC PLUG} Devices: 1 device with all monitored entities unavailable past the grace period.",
                "\N{CARD INDEX DIVIDERS}\N{VARIATION SELECTOR-16} Devices: 1 device without any entity.",
            ],
        ),
        (
            2,
            [
                "Stale reporting: 2 watched entities have not reported for more than 24 h; application penalty 10 "
                "points before the configuration bonus.",
                "\N{PACKAGE} Maintenance: 2 updates pending.",
                "\N{ZOMBIE} Hygiene: 2 zombies detected. Check before deleting: unavailable is not the same as "
                "unused.",
                "\N{JIGSAW PUZZLE PIECE} Integrations: 2 integration entries failed to set up.",
                "\N{HAMMER AND WRENCH}\N{VARIATION SELECTOR-16} Repairs: 2 open repair issues detected.",
                "\N{ELECTRIC PLUG} Devices: 2 devices with all monitored entities unavailable past the grace "
                "period.",
                "\N{CARD INDEX DIVIDERS}\N{VARIATION SELECTOR-16} Devices: 2 devices without any entity.",
            ],
        ),
    ],
)
def test_the_coordinator_picks_singular_for_one_and_plural_otherwise(
    hass, count: int, expected: list[str]
) -> None:
    coord = make_coordinator(hass)
    app = _counted_app(count)
    assert coord._build_recommendations(_HardwareResult(), app) == expected


def _counted_app(count: int) -> _ApplicationResult:
    return _ApplicationResult(
        config_bonus=CONFIG_AUDIT_MAX_BONUS,
        stale=_StaleResult(watch_count=count, penalty=min(10, 5 * count)),
        update_count=count,
        p_zombie=5,
        zombie_count=count,
        integration_unhealthy_count=count,
        p_repairs=5,
        repair_count=count,
        dead_device_count=count,
        empty_device_count=count,
    )


async def test_german_singular_and_plural_come_from_the_translations(hass) -> None:
    hass.config.language = "de"
    coord = make_coordinator(hass)
    coord._rec_translations = await coord._async_load_rec_translations()
    one = coord._build_recommendations(_HardwareResult(), _counted_app(1))
    two = coord._build_recommendations(_HardwareResult(), _counted_app(2))
    assert one[1] == "\N{PACKAGE} Wartung: 1 Update ausstehend."
    assert two[1] == "\N{PACKAGE} Wartung: 2 Updates ausstehend."
    assert (
        one[3]
        == "\N{JIGSAW PUZZLE PIECE} Integrationen: 1 Integrationseintrag konnte nicht eingerichtet werden."
    )
    assert two[3] == (
        "\N{JIGSAW PUZZLE PIECE} Integrationen: 2 Integrationseintr\N{LATIN SMALL LETTER A WITH DIAERESIS}ge "
        "konnten nicht eingerichtet werden."
    )
    assert one[6] == (
        "\N{CARD INDEX DIVIDERS}\N{VARIATION SELECTOR-16} Ger\N{LATIN SMALL LETTER A WITH DIAERESIS}te: 1 "
        "Ger\N{LATIN SMALL LETTER A WITH DIAERESIS}t ohne jede Entit\N{LATIN SMALL LETTER A WITH DIAERESIS}t."
    )


def test_the_singular_falls_back_to_english_when_a_translation_lacks_it(hass) -> None:
    """A translation file without the `_one` key (an older or partial language) still gives a singular."""
    coord = make_coordinator(hass)
    coord._rec_translations = {"rec_updates_pending": "Wartung: {count} Updates ausstehend."}
    app = _ApplicationResult(config_bonus=CONFIG_AUDIT_MAX_BONUS, update_count=1)
    assert coord._build_recommendations(_HardwareResult(), app) == [
        "\N{PACKAGE} Maintenance: 1 update pending."
    ]


def test_german_dialog_titles_quote_the_name_with_german_quotes() -> None:
    """4-6: every German title that quotes a name uses \N{DOUBLE LOW-9 QUOTATION MARK}...\N{LEFT DOUBLE QUOTATION MARK}."""
    common = _file("de")["common"]
    titles = {
        key: text for key, text in common.items() if "{name}" in text and key.endswith("_title")
    }
    assert titles
    straight = {key: text for key, text in titles.items() if '"{name}"' in text}
    assert straight == {}
    for key in ("panel_dialog_unignore_title", "panel_dialog_enable_title"):
        assert "\N{DOUBLE LOW-9 QUOTATION MARK}{name}\N{LEFT DOUBLE QUOTATION MARK}" in common[key]


@pytest.mark.parametrize("language", ["pt-BR", "ja"])
def test_options_description_and_sidebar_help_are_translated(language: str) -> None:
    """86-1, 86-2: the options form's description and the sidebar switch's help are no longer English."""
    english = _file("en")["options"]["step"]["init"]
    translated = _file(language)["options"]["step"]["init"]
    assert translated["description"] != english["description"]
    assert "Open the HAGHS panel" not in translated["description"]
    assert "]({panel_url})" in translated["description"]
    help_en = english["data_description"]["show_panel_in_sidebar"]
    help_tr = translated["data_description"]["show_panel_in_sidebar"]
    assert help_tr != help_en
    assert "/haghs" in help_tr
