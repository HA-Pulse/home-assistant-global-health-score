"""A skipped Core version in the panel's Excluded list and in the AI export (C-2, review round 1).

The snapshot lists it as a special row `core_lag_skipped` (first, so the cap never cuts it), without an undo in
HAGHS: its undo is `more_info`, the Core update entity's dialog, where Home Assistant shows the skip and clears it.
The export keeps it among the special rows. An ignore label wins over the skip (only the `core_lag_ignored` row).
"""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import patch

import jsonschema
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from custom_components.haghs.const import CONF_IGNORE_LABELS, CONF_IGNORE_PATTERNS
from custom_components.haghs.panel import excluded, export
from tests import panel_fixtures as pf

CORE = "update.home_assistant_core_update"
TRANSLATIONS = pf.FIXTURES.parents[2] / "custom_components" / "haghs" / "translations"
VERSIONS = {"haghs": pf.FIXTURE_HAGHS_VERSION, "home_assistant": pf.FIXTURE_HA_VERSION}
SKIPPED_ROW = {
    "kind": "core_lag_skipped",
    "via": None,
    "entity_id": CORE,
    "entity_ids": [CORE],
    "name": "Home Assistant Core Update",
    "label_id": None,
    "label_name": None,
    "pattern": None,
    "helper": None,
    "target_id": None,
    "would_count": True,
    "set_by": "home_assistant",
    "undo": {"kind": "more_info", "entity_id": CORE},
    # The two search fields every exclusion row carries since #290 (none set for this row).
    "device_name": None,
    "device_place": None,
    "integration": None,
    # Only a pause (v2.6) has a date.
    "since": None,
    "unneeded": False,
}


def _core_state(hass: HomeAssistant, latest: str, skipped: str | None) -> None:
    """What Home Assistant reports for the Core update: "off" while the offered version is skipped."""
    hass.states.async_set(
        CORE,
        "off" if skipped == latest else "on",
        {
            "friendly_name": "Home Assistant Core Update",
            "title": "Home Assistant Core",
            "installed_version": "2026.6.0",
            "latest_version": latest,
            "skipped_version": skipped,
        },
    )


async def _instance(hass: HomeAssistant, options: dict[str, Any] | None = None) -> Any:
    coord = await pf._instance(hass, healthy=5, options=options)
    er.async_get(hass).async_get_or_create(
        "update", "hassio", "core", suggested_object_id="home_assistant_core_update"
    )
    _core_state(hass, "2026.12.0", "2026.12.0")
    await pf.cycle(coord)
    return coord


def _exclusions(hass: HomeAssistant, coord: Any) -> dict[str, Any]:
    return excluded.exclusions(
        hass, hass.config_entries.async_get_entry(pf.HAGHS_ENTRY), coord, None
    )


async def test_a_skipped_core_version_is_a_special_exclusion_row(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await _instance(hass)
    assert coord.data["rec_core_lag_skipped"] is True
    found = _exclusions(hass, coord)
    assert found == {
        "counts": {"core_lag_skipped": 1},
        "items": [SKIPPED_ROW],
        "truncated": False,
        "unneeded": {"count": 0, "days": 30},
    }
    payload = pf.normalise(
        export.build_snapshot(
            hass, hass.config_entries.async_get_entry(pf.HAGHS_ENTRY), coord, None
        ),
        hass,
    )
    jsonschema.Draft202012Validator(pf.schema_for("snapshot")).validate(payload)

    # A newer version than the skipped one: Home Assistant clears the skip, the row goes.
    _core_state(hass, "2027.1.0", None)
    await pf.cycle(coord)
    assert coord.data["rec_core_lag_skipped"] is False
    assert "core_lag_skipped" not in _exclusions(hass, coord)["counts"]


async def test_an_ignore_rule_wins_over_the_skip_in_the_list(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    label = lr.async_get(hass).async_create("Core update ignored")
    coord = await _instance(hass, {CONF_IGNORE_LABELS: [label.label_id]})
    er.async_get(hass).async_update_entity(CORE, labels={label.label_id})
    await pf.cycle(coord)
    assert (coord.data["rec_core_lag_ignored"], coord.data["rec_core_lag_skipped"]) == (True, False)
    found = _exclusions(hass, coord)
    assert [item["kind"] for item in found["items"]] == ["core_lag_ignored"]


async def test_the_cap_never_cuts_the_skipped_row(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await _instance(hass, {CONF_IGNORE_PATTERNS: ["sensor.legacy_*"]})
    for index in range(3):
        pf.zombie(hass, f"sensor.legacy_{index}")
    await pf.cycle(coord)
    with patch.object(excluded, "EXCLUSION_ITEMS_CAP", 1):
        capped = _exclusions(hass, coord)
    assert capped["items"] == [SKIPPED_ROW]
    assert (capped["counts"], capped["truncated"]) == ({"core_lag_skipped": 1, "pattern": 3}, True)


async def test_the_export_lists_the_skipped_row_first(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    assert "core_lag_skipped" in export._SPECIAL_EXCLUSION_KINDS
    coord = await _instance(hass, {CONF_IGNORE_PATTERNS: ["sensor.legacy_*"]})
    for index in range(3):
        pf.zombie(hass, f"sensor.legacy_{index}")
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    notes = await export.async_notes(hass)
    for anonymize in (False, True):
        markdown = export.build_report(
            hass, entry, coord, None, anonymize=anonymize, notes=notes, versions=VERSIONS
        )["markdown"]
        head = "## Data\n\n```json\n"
        start = markdown.index(head) + len(head)
        report = json.loads(markdown[start : markdown.index("\n```\n", start)])
        jsonschema.Draft202012Validator(pf.load_schema("export/report")).validate(report)
        rows = report["exclusions"]["items"]
        assert rows[0]["kind"] == "core_lag_skipped"
        assert (rows[0]["would_count"], rows[0]["set_by"]) == (True, "home_assistant")
        assert report["exclusions"]["counts"]["core_lag_skipped"] == 1
        if not anonymize:
            assert (
                "- core_lag_skipped: Home Assistant Core Update (`update.home_assistant_core_update`); "
                "set by home_assistant"
            ) in markdown


def test_the_row_texts_are_translated() -> None:
    """English and German are written; ja and pt-BR carry the English panel texts (as every panel text)."""
    common = {
        language: json.loads((TRANSLATIONS / f"{language}.json").read_text("utf-8"))["common"]
        for language in ("en", "de", "ja", "pt-BR")
    }
    keys = (
        "panel_kind_core_lag_skipped",
        "panel_origin_core_lag_skipped",
        "panel_undo_open_entity",
    )
    assert [common["en"][key] for key in keys] == [
        "Core lag skipped",
        "Update of Home Assistant that you skipped",
        "Open update",
    ]
    assert [common["de"][key] for key in keys] == [
        "Core-R\N{LATIN SMALL LETTER U WITH DIAERESIS}ckstand \N{LATIN SMALL LETTER U WITH DIAERESIS}bersprungen",
        "Update von Home Assistant, das du \N{LATIN SMALL LETTER U WITH DIAERESIS}bersprungen hast",
        "Update \N{LATIN SMALL LETTER O WITH DIAERESIS}ffnen",
    ]
    for language in ("ja", "pt-BR"):
        assert [common[language][key] for key in keys] == [common["en"][key] for key in keys]
