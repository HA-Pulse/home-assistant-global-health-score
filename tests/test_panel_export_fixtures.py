"""Export fixtures (SPEC D.3): the report and the zombie CSV of the sketch instance, anonymized and with names.

Written by `python tests/panel_fixtures.py --write`; this test fails while a fixture differs from what the code
produces (only on the pinned Home Assistant version, like the payload fixtures).
"""

from __future__ import annotations

import json

import jsonschema
import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs.panel import export
from tests import panel_fixtures as pf


@pytest.mark.parametrize("name", sorted(pf.EXPORT_FIXTURES))
async def test_export_fixture(hass: HomeAssistant, freezer, name: str) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    kind, anonymize = pf.EXPORT_FIXTURES[name]
    if kind == "report":
        text = export.build_report(
            hass,
            hass.config_entries.async_get_entry(pf.HAGHS_ENTRY),
            coord,
            None,
            anonymize=anonymize,
            notes=await export.async_notes(hass),
            versions={"haghs": pf.FIXTURE_HAGHS_VERSION, "home_assistant": pf.FIXTURE_HA_VERSION},
        )["markdown"]
        block = text.split("```json\n", 1)[1].rsplit("\n```\n", 1)[0]
        jsonschema.Draft202012Validator(pf.load_schema("export/report")).validate(json.loads(block))
    else:
        text = export.build_zombies_csv(hass, coord, anonymize=anonymize)["csv"]
    pf.check_text_fixture(name, text)


def test_every_export_fixture_has_a_writer() -> None:
    written = {path.name for path in pf.FIXTURES.iterdir() if path.suffix in (".md", ".csv")}
    assert written == set(pf.EXPORT_FIXTURES)
