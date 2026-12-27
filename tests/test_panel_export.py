"""Panel export (SPEC item 9): the AI report `haghs-report/1` and the zombie CSV, built from real coordinator runs."""

from __future__ import annotations

import copy
import csv
import io
import json
import logging
import sys
import types
from datetime import datetime
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import jsonschema
import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import panel as panel_package
from custom_components.haghs.const import (
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    CONF_IGNORED_INTEGRATION_ENTRIES,
)
from custom_components.haghs.panel import (
    actions,
    api,
    export,
    export_markdown,
    export_names,
    history,
)
from tests import panel_fixtures as pf

VERSIONS = {"haghs": pf.FIXTURE_HAGHS_VERSION, "home_assistant": pf.FIXTURE_HA_VERSION}
HEADINGS_WITHOUT_HISTORY = [
    "# HAGHS report",
    "## Summary",
    "## What moves the score",
    "## What helps most",
    "## Zombies",
    "## Excluded",
    "## Coverage",
    "## Notes for AI",
    "## Data",
]


def headings(markdown: str) -> list[str]:
    return [line for line in markdown.splitlines() if line.startswith("#")]


def data_block(markdown: str) -> dict[str, Any]:
    """The one fenced JSON block under ``## Data``, which ends the report."""
    head = "## Data\n\n```json\n"
    assert markdown.count("```json") == 1
    start = markdown.index(head) + len(head)
    end = markdown.index("\n```\n", start)
    assert markdown[end:] == "\n```\n"
    return json.loads(markdown[start:end])


def validate(report: dict[str, Any]) -> None:
    jsonschema.Draft202012Validator(pf.load_schema("export/report")).validate(report)


def csv_rows(text: str) -> list[list[str]]:
    return list(csv.reader(io.StringIO(text, newline="")))


async def build(
    hass: HomeAssistant, coord: Any, anonymize: bool = True, **kwargs: Any
) -> dict[str, str]:
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    notes = kwargs.pop("notes", None)
    if notes is None:
        notes = await export.async_notes(hass)
    return export.build_report(
        hass, entry, coord, None, anonymize=anonymize, notes=notes, versions=VERSIONS, **kwargs
    )


# --- A scenario with names that must not leak and that break naive CSV/markdown ------------------------------

ODD_NAME = 'Bob\'s "heater", hall\nline two'
FENCE_NAME = "Fence ``` breaker\n## Data"


async def scenario_private(hass: HomeAssistant) -> tuple[Any, dict[str, list[str]]]:
    """Zombies on named devices in named areas, and an exclusion row of every kind that carries a name."""
    labels = lr.async_get(hass)
    hush = labels.async_create("Hush Quokka").label_id
    away = labels.async_create("Away Wombat").label_id
    MockConfigEntry(
        domain="other_platform", entry_id="ignored_entry", title="Old Cloud Sigma"
    ).add_to_hass(hass)
    from homeassistant.config_entries import ConfigEntryDisabler

    MockConfigEntry(
        domain="test_platform",
        entry_id="disabled_entry",
        title="Disabled Hub Omega",
        disabled_by=ConfigEntryDisabler.USER,
    ).add_to_hass(hass)
    hass.states.async_set("input_boolean.holiday_mode_xyz", "on")
    coord = await pf._instance(
        hass,
        healthy=30,
        options={
            CONF_IGNORE_LABELS: [hush],
            CONF_IGNORE_PATTERNS: ["sensor.private_*"],
            CONF_CONDITIONAL_IGNORE_LABELS: [away],
            CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.holiday_mode_xyz",
            CONF_IGNORED_INTEGRATION_ENTRIES: ["ignored_entry"],
        },
    )
    areas = ar.async_get(hass)
    lab = areas.async_create("Secret Laboratory")
    cellar = areas.async_create("Wine Cellar Gamma")
    areas.async_update(cellar.id, labels={hush})
    dev_reg = dr.async_get(hass)
    heater = pf._device(hass, "heater_delta")
    dev_reg.async_update_device(heater.id, area_id=lab.id, name_by_user="Heater Delta, Hall")
    gateway = pf._device(hass, "gateway_epsilon")
    dev_reg.async_update_device(gateway.id, labels={hush})
    hub = pf._device(hass, "old_hub_zeta")
    dev_reg.async_update_device(hub.id, disabled_by=dr.DeviceEntryDisabler.USER)

    pf.zombie(hass, "sensor.heater_delta_power", heater.id, name=ODD_NAME)
    pf.zombie(hass, "sensor.heater_delta_energy", heater.id, name="Heater Energy Eta")
    pf.zombie(hass, "binary_sensor.fence_theta", name=FENCE_NAME)
    pf.zombie(hass, "light.porch_iota", name="Porch Light Iota", area_id=lab.id)
    pf.zombie(hass, "sensor.hidden_alpha", name="Hidden Alpha", labels={hush})
    pf.zombie(hass, "sensor.on_gateway_lambda", gateway.id, name="Gateway Lambda")
    pf.zombie(hass, "sensor.in_cellar_mu", name="Cellar Mu", area_id=cellar.id)
    pf.zombie(hass, "sensor.away_nu", name="Away Nu", labels={away})
    pf.zombie(hass, "sensor.private_beta", name="Private Beta")
    pf.zombie(
        hass, "sensor.user_off_xi", name="User Off Xi", disabled_by=er.RegistryEntryDisabler.USER
    )
    pf.zombie(hass, "sensor.old_hub_zeta_one", hub.id, disabled_by=er.RegistryEntryDisabler.DEVICE)
    pf.zombie(
        hass,
        "sensor.on_disabled_entry_pi",
        config_entry_id="disabled_entry",
        disabled_by=er.RegistryEntryDisabler.CONFIG_ENTRY,
    )
    pf.pending_update(hass, "update.kappa_firmware", "1.0", "1.1", coord)
    await pf.cycle(coord)
    originals = {
        "entity ids": [
            entity_id
            for entity_id in [*er.async_get(hass).entities, "input_boolean.holiday_mode_xyz"]
            if not entity_id.startswith("sensor.healthy_")
        ],
        "names": [
            ODD_NAME,
            "Bob's",
            "heater",
            "Fence",
            "Heater Energy Eta",
            "Porch Light Iota",
            "Hidden Alpha",
            "Gateway Lambda",
            "Cellar Mu",
            "Away Nu",
            "Private Beta",
            "User Off Xi",
            "Kappa Firmware",
        ],
        "devices": ["Heater Delta", "Gateway Epsilon", "Old Hub Zeta"],
        "areas": ["Secret Laboratory", "Wine Cellar Gamma"],
        "integration titles": ["Old Cloud Sigma", "Disabled Hub Omega"],
        "labels": ["Hush Quokka", "Away Wombat"],
        "patterns": ["private_"],
    }
    return coord, originals


# --- Report: headings and data block -------------------------------------------------------------------------


@pytest.mark.parametrize("anonymize", [True, False])
async def test_report_headings_are_exact_and_in_order(
    hass: HomeAssistant, freezer, anonymize: bool
) -> None:
    freezer.move_to(pf.FROZEN)
    coord, _ = await scenario_private(hass)
    markdown = (await build(hass, coord, anonymize))["markdown"]
    assert headings(markdown) == HEADINGS_WITHOUT_HISTORY
    assert export_markdown.HEADINGS == (
        *HEADINGS_WITHOUT_HISTORY[:7],
        "## History (30 days)",
        *HEADINGS_WITHOUT_HISTORY[7:],
    )


@pytest.mark.parametrize("anonymize", [True, False])
async def test_report_data_block_parses_and_validates(
    hass: HomeAssistant, freezer, anonymize: bool
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    markdown = (await build(hass, coord, anonymize))["markdown"]
    report = data_block(markdown)
    validate(report)
    assert report["format"] == "haghs-report/1"
    assert report["anonymized"] is anonymize
    assert report["versions"] == VERSIONS
    assert report["scores"]["global"] == coord.data["global_score"]
    assert report["scores"]["application"] == coord.data["application_score"]
    assert report["score_deductions"] == coord.data["score_deductions"]
    assert [row["source"] for row in report["gains"]["rows"]] == [
        "zombies",
        "repairs",
        "updates",
        "cpu",
    ]
    assert report["zombies"]["total"] == 4
    assert report["zombies"]["truncated"] is False
    assert "history" not in report
    assert f"- global score: {coord.data['global_score']}/100" in markdown


async def test_report_schema_is_a_valid_draft_2020_12_schema() -> None:
    jsonschema.Draft202012Validator.check_schema(pf.load_schema("export/report"))


async def test_names_cannot_break_the_markdown_or_the_data_block(
    hass: HomeAssistant, freezer
) -> None:
    """Line breaks, pipes and backticks in names: the headings stay exact and the JSON block whole."""
    freezer.move_to(pf.FROZEN)
    coord, _ = await scenario_private(hass)
    markdown = (await build(hass, coord, anonymize=False))["markdown"]
    assert headings(markdown) == HEADINGS_WITHOUT_HISTORY
    report = data_block(markdown)
    validate(report)
    names = {item["name"] for item in report["zombies"]["items"]}
    assert {ODD_NAME, FENCE_NAME} <= names
    assert "Fence \\`\\`\\` breaker ## Data" in markdown


async def test_long_lists_are_capped_in_the_report_and_complete_in_the_csv(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_many_zombies(hass)
    markdown = (await build(hass, coord))["markdown"]
    report = data_block(markdown)
    validate(report)
    assert report["zombies"]["total"] == 1200
    assert len(report["zombies"]["items"]) == export.REPORT_LIST_CAP == 100
    assert report["zombies"]["truncated"] is True
    assert "- more: 1100 (zombie CSV)" in markdown
    rows = csv_rows(export.build_zombies_csv(hass, coord, anonymize=True)["csv"])
    assert len(rows) == 1201


# --- Anonymization -----------------------------------------------------------------------------------------


async def test_anonymized_exports_contain_no_original_name(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord, originals = await scenario_private(hass)
    markdown = (await build(hass, coord))["markdown"]
    table = export.build_zombies_csv(hass, coord, anonymize=True)["csv"]
    report = data_block(markdown)
    assert report["exclusions"]["counts"] == {
        "disabled_config_entry": 1,
        "disabled_device": 1,
        "disabled_entity": 1,
        "conditional_label": 1,
        "ignored_integration_entry": 1,
        "label": 3,
        "pattern": 1,
    }
    for kind, values in originals.items():
        for value in values:
            for text, where in ((markdown, "report"), (table, "csv")):
                assert value not in text, f"{kind}: {value!r} in the {where}"
            object_id = value.split(".", 1)[1] if kind == "entity ids" else None
            if object_id:
                assert object_id not in markdown
                assert object_id not in table
    # Domains, integration domains, reasons and numbers stay.
    assert "binary_sensor.entity_" in markdown
    assert "test_platform" in table
    assert "integration_not_loaded" in table or "unavailable" in table


async def test_pseudonyms_are_stable_within_one_export_and_between_report_and_csv(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord, _ = await scenario_private(hass)
    markdown = (await build(hass, coord))["markdown"]
    report = data_block(markdown)
    rows = csv_rows(export.build_zombies_csv(hass, coord, anonymize=True)["csv"])
    header, body = rows[0], rows[1:]
    by_csv = {row[header.index("entity_id")]: row for row in body}
    items = report["zombies"]["items"]
    assert [item["entity_id"] for item in items] == [row[0] for row in body]
    for item in items:
        number = item["entity_id"].split("_")[-1]
        assert item["name"] == f"Entity {number}"
        row = by_csv[item["entity_id"]]
        assert row[1:6] == [
            item["name"],
            item["domain"],
            item["integration"],
            item["device"] or "",
            item["area"] or "",
        ]
        assert f"`{item['entity_id']}` {item['name']} (" in markdown
    # The same device always gets the same pseudonym: both heater zombies, their group and the markdown agree.
    devices = {item["device"] for item in items if item["domain"] == "sensor" and item["device"]}
    groups = {group["name"]: group["count"] for group in report["zombies"]["groups"]["device"]}
    heater = next(name for name, count in groups.items() if count == 2)
    assert heater in devices
    assert sum(1 for item in items if item["device"] == heater) == 2
    assert f"- device {heater}: 2," in markdown
    # One original, one pseudonym: different originals never share one.
    entity_ids = [item["entity_id"] for item in items]
    assert len(set(entity_ids)) == len(entity_ids)
    # A second export of the same cycle numbers the same way.
    assert data_block((await build(hass, coord))["markdown"])["zombies"] == report["zombies"]


async def test_without_anonymize_the_real_names_stay(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord, _ = await scenario_private(hass)
    markdown = (await build(hass, coord, anonymize=False))["markdown"]
    report = data_block(markdown)
    assert report["anonymized"] is False
    assert "sensor.heater_delta_energy" in markdown
    assert "Heater Delta, Hall" in markdown
    assert "Secret Laboratory" in markdown
    assert "Old Cloud Sigma" in markdown
    assert "Hush Quokka" in markdown
    assert "sensor.private_*" in markdown
    notes = (await export.async_notes(hass))[export_markdown.NOTE_KEY_PSEUDONYMS]
    assert notes not in markdown


# --- CSV ---------------------------------------------------------------------------------------------------


async def test_csv_quotes_commas_quotes_and_line_breaks(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord, _ = await scenario_private(hass)
    text = export.build_zombies_csv(hass, coord, anonymize=False)["csv"]
    assert text.startswith(
        "entity_id,name,domain,integration,device,area,reason,since,group_gain\r\n"
    )
    assert '"Bob\'s ""heater"", hall\nline two"' in text
    assert '"Heater Delta, Hall"' in text
    rows = csv_rows(text)
    assert rows[0] == list(export.CSV_HEADER)
    assert all(len(row) == len(export.CSV_HEADER) for row in rows)
    by_id = {row[0]: row for row in rows[1:]}
    assert by_id["sensor.heater_delta_power"][1] == ODD_NAME
    assert by_id["binary_sensor.fence_theta"][1] == FENCE_NAME
    assert by_id["sensor.heater_delta_power"][4] == "Heater Delta, Hall"
    assert by_id["sensor.heater_delta_power"][5] == "Secret Laboratory"
    assert by_id["sensor.heater_delta_power"][8] == by_id["sensor.heater_delta_energy"][8]


async def test_csv_since_is_iso_8601_with_offset(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    rows = csv_rows(export.build_zombies_csv(hass, coord, anonymize=True)["csv"])
    since = [row[export.CSV_HEADER.index("since")] for row in rows[1:]]
    assert len(since) == 4
    for value in since:
        parsed = datetime.fromisoformat(value)
        assert parsed.utcoffset() is not None
        assert value == parsed.isoformat(timespec="seconds")
    lamp = next(row for row in rows[1:] if row[2] == "light")
    assert datetime.fromisoformat(lamp[7]) == datetime.fromisoformat(
        "2026-12-09T10:00:00+00:00"
    )  # floored at the boot


async def test_filenames_carry_the_local_date(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    await hass.config.async_set_time_zone("Pacific/Kiritimati")  # UTC+14: already the next day
    assert (await build(hass, coord))["filename"] == "haghs-report-2026-12-10.md"
    assert (
        export.build_zombies_csv(hass, coord, anonymize=True)["filename"]
        == "haghs-zombies-2026-12-10.csv"
    )


# --- History, notes, incomplete ----------------------------------------------------------------------------


async def test_history_section_is_left_out_without_the_history_module(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    assert export.HISTORY_MODULE is history  # shipped with P3; the case without it:
    with patch.object(export, "HISTORY_MODULE", None):
        assert await export.async_history(hass, pf.HAGHS_ENTRY) is None
    markdown = (await build(hass, coord, history=None))["markdown"]
    assert "## History (30 days)" not in markdown
    assert "history" not in data_block(markdown)


async def test_a_history_module_without_the_provider_is_ignored(hass: HomeAssistant) -> None:
    with patch.object(export, "HISTORY_MODULE", types.ModuleType("history")):
        assert await export.async_history(hass, pf.HAGHS_ENTRY) is None


@pytest.mark.parametrize(
    "broken",
    [
        ModuleNotFoundError("No module named 'somewhere'", name="somewhere"),
        ImportError("cannot import name 'gone' from 'somelib'"),
        SyntaxError("invalid syntax"),
    ],
)
def test_a_broken_history_module_is_not_mistaken_for_a_missing_one(
    caplog: pytest.LogCaptureFixture, broken: Exception
) -> None:
    """Only the history module itself may be missing quietly; any other import failure is a real error, logged
    with its traceback, and the export goes on without history (it never takes the export along)."""
    with patch.object(export.importlib, "import_module", Mock(side_effect=broken)):
        assert export._load_history_module() is None
    records = [record for record in caplog.records if record.name == export.__name__]
    assert [(record.levelno, record.exc_info[1]) for record in records] == [(logging.ERROR, broken)]
    caplog.clear()
    missing = ModuleNotFoundError(name="custom_components.haghs.panel.history")
    with patch.object(export.importlib, "import_module", Mock(side_effect=missing)):
        assert export._load_history_module() is None
    assert [record for record in caplog.records if record.name == export.__name__] == []


class _BrokenHistoryFinder:
    """A history module that is there but fails to import (a name gone from one of its imports)."""

    def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> None:
        if fullname == f"{export.__package__}.history":
            raise ImportError("cannot import name 'gone' from 'homeassistant.components.recorder'")
        return None


def test_a_broken_history_module_never_takes_the_export_along(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The real import path: export imported afresh next to a broken history module still loads, and the shell
    registers its two commands."""
    with (
        patch.dict(sys.modules),
        patch.object(sys, "meta_path", [_BrokenHistoryFinder(), *sys.meta_path]),
        patch.object(panel_package, "export", export),
    ):
        del sys.modules[export.__name__]
        sys.modules.pop(f"{export.__package__}.history", None)
        commands = api.package_commands(("export",))
        fresh = sys.modules[export.__name__]
    assert fresh is not export
    assert fresh.HISTORY_MODULE is None
    assert commands == [fresh.ws_report, fresh.ws_zombies_csv]
    errors = [record for record in caplog.records if record.levelno >= logging.ERROR]
    assert [(record.name, type(record.exc_info[1])) for record in errors] == [
        (export.__name__, ImportError)
    ]


def test_the_history_module_is_resolved_at_import() -> None:
    """Shipped (P3): the real history module; missing: None; present: the module itself, imported by its full name."""
    assert export._load_history_module() is history
    module = types.ModuleType("history")
    with patch.object(export.importlib, "import_module", Mock(return_value=module)) as load:
        assert export._load_history_module() is module
    load.assert_called_once_with("custom_components.haghs.panel.history")
    missing = ModuleNotFoundError(name="custom_components.haghs.panel.history")
    with patch.object(export.importlib, "import_module", Mock(side_effect=missing)):
        assert export._load_history_module() is None


async def test_a_request_does_not_import_anything(hass: HomeAssistant) -> None:
    """No import (blocking file access) in the event loop per request: the module was resolved at import."""
    module = types.ModuleType("history")
    module.async_report_history = AsyncMock(return_value={"points": [], "moves": []})
    load = Mock(side_effect=AssertionError("import in the event loop"))
    with (
        patch.object(export, "HISTORY_MODULE", module),
        patch.object(export.importlib, "import_module", load),
    ):
        assert await export.async_history(hass, pf.HAGHS_ENTRY) == {"points": [], "moves": []}
    load.assert_not_called()


async def test_a_history_without_moves_says_so(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    markdown = (await build(hass, coord, history={"points": [], "moves": []}))["markdown"]
    assert "## History (30 days)\n\n- no moves\n" in markdown


async def test_the_held_bonus_is_listed(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_cap99(hass)
    markdown = (await build(hass, coord))["markdown"]
    report = data_block(markdown)
    validate(report)
    assert [held["source"] for held in report["gains"]["held"]] == ["config_bonus"]
    assert "- held: config_bonus +" in markdown


async def test_history_section_comes_with_a_history_module(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    module = types.ModuleType("history")
    payload = {
        "points": [
            {"t": "2026-12-08T10:00:00+00:00", "global": 92, "hardware": 98, "application": 88}
        ],
        "moves": [
            {
                "t": "2026-12-09T10:00:00+00:00",
                "from": 92,
                "to": 89,
                "kind": "move",
                "reasons": [{"source": "zombies", "before": -10, "after": -20}],
            }
        ],
    }
    module.async_report_history = AsyncMock(return_value=payload)
    with patch.object(export, "HISTORY_MODULE", module):
        history = await export.async_history(hass, pf.HAGHS_ENTRY)
    module.async_report_history.assert_awaited_once_with(hass, pf.HAGHS_ENTRY, 30)
    markdown = (await build(hass, coord, history=history))["markdown"]
    assert headings(markdown) == [
        *HEADINGS_WITHOUT_HISTORY[:7],
        "## History (30 days)",
        *HEADINGS_WITHOUT_HISTORY[7:],
    ]
    assert "- 2026-12-09T10:00:00+00:00: 92 to 89 (move: zombies)" in markdown
    report = data_block(markdown)
    validate(report)
    assert report["history"] == {"days": 30, **payload}


async def test_notes_for_ai_follow_the_instance_language(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    english = await export.async_notes(hass)
    hass.config.language = "de"
    german = await export.async_notes(hass)
    hass.config.language = "ja"
    japanese = await export.async_notes(hass)
    keys = (*export_markdown.NOTE_KEYS, export_markdown.NOTE_KEY_PSEUDONYMS)
    for key in keys:
        assert english[key]
        assert german[key]
        assert german[key] != english[key]
        assert japanese[key] == english[key]
    hass.config.language = "de"
    markdown = (await build(hass, coord))["markdown"]
    notes = markdown.split("## Notes for AI\n\n", 1)[1].split("\n\n## Data", 1)[0]
    assert notes.splitlines() == [f"- {german[key]}" for key in keys]
    assert "## Notes for AI" in markdown  # the headings stay English


async def test_a_missing_note_text_shows_its_key(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    markdown = (await build(hass, coord, anonymize=False, notes={}))["markdown"]
    assert "- export_note_computed\n" in markdown


async def test_failing_translations_leave_the_notes_as_keys(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    failure = RuntimeError("x")
    with patch.object(export, "async_get_translations", AsyncMock(side_effect=failure)):
        assert await export.async_notes(hass) == {}
    records = [record for record in caplog.records if record.name == export.__name__]
    assert [(record.levelno, record.getMessage()) for record in records] == [
        (logging.WARNING, "HAGHS: Failed to load the export texts")
    ]
    assert records[0].exc_info[1] is failure


async def test_versions_name_haghs_and_home_assistant(hass: HomeAssistant) -> None:
    from homeassistant.const import __version__

    versions = await export.async_versions(hass)
    assert versions["home_assistant"] == __version__
    manifest = json.loads(
        (pf.FIXTURES.parents[2] / "custom_components/haghs/manifest.json").read_text("utf-8")
    )
    assert versions["haghs"] == manifest["version"]
    with patch.object(export, "async_get_integration", AsyncMock(side_effect=RuntimeError("x"))):
        assert (await export.async_versions(hass))["haghs"] is None


async def test_an_incomplete_cycle_is_refused(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_incomplete(hass)
    with pytest.raises(actions.ActionError) as report_error:
        await build(hass, coord)
    with pytest.raises(actions.ActionError) as csv_error:
        export.build_zombies_csv(hass, coord, anonymize=True)
    assert report_error.value.code == csv_error.value.code == "incomplete"


# --- WebSocket commands --------------------------------------------------------------------------------------


async def _client(hass: HomeAssistant, hass_ws_client, token: str | None = None) -> Any:
    from homeassistant.components import websocket_api

    from tests.test_panel_api import _client as panel_client

    client = await panel_client(hass, hass_ws_client, token)
    for command in export.COMMANDS:
        websocket_api.async_register_command(hass, command)
    return client


async def _ask(client: Any, kind: str, entry_id: str, **params: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": f"haghs/export/{kind}", "entry_id": entry_id, **params})
    return await client.receive_json()


def test_commands_are_the_two_exports() -> None:
    assert export.COMMANDS == (export.ws_report, export.ws_zombies_csv)


async def test_admin_gets_both_exports_anonymized_by_default(
    hass: HomeAssistant, hass_ws_client
) -> None:
    from tests.test_panel_api import _loaded_entry

    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    response = await _ask(client, "report", entry.entry_id)
    assert response["success"] is True
    assert set(response["result"]) == {"markdown", "filename"}
    report = data_block(response["result"]["markdown"])
    validate(report)
    assert report["anonymized"] is True
    assert response["result"]["filename"].startswith("haghs-report-")
    plain = await _ask(client, "report", entry.entry_id, anonymize=False)
    assert data_block(plain["result"]["markdown"])["anonymized"] is False
    table = await _ask(client, "zombies_csv", entry.entry_id)
    assert table["success"] is True
    assert set(table["result"]) == {"csv", "filename"}
    assert csv_rows(table["result"]["csv"])[0] == list(export.CSV_HEADER)


@pytest.mark.parametrize("kind", ["report", "zombies_csv"])
async def test_a_user_without_admin_rights_is_refused(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str, kind: str
) -> None:
    from tests.test_panel_api import _loaded_entry

    client = await _client(hass, hass_ws_client, hass_read_only_access_token)
    entry = await _loaded_entry(hass)
    response = await _ask(client, kind, entry.entry_id)
    assert response["success"] is False
    assert response["error"]["code"] == "unauthorized"


@pytest.mark.parametrize("kind", ["report", "zombies_csv"])
async def test_unknown_foreign_and_unloaded_entries(
    hass: HomeAssistant, hass_ws_client, kind: str
) -> None:
    from tests.test_panel_api import _loaded_entry

    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    other = MockConfigEntry(domain="test_platform")
    other.add_to_hass(hass)
    for entry_id in ("no_such_entry", other.entry_id):
        response = await _ask(client, kind, entry_id)
        assert response["error"] == {"code": "not_found", "message": "No HAGHS entry with this ID"}
    assert await hass.config_entries.async_unload(entry.entry_id)
    response = await _ask(client, kind, entry.entry_id)
    assert response["error"] == {"code": "not_loaded", "message": "The HAGHS entry is not loaded"}
    jsonschema.Draft202012Validator(pf.load_schema("error")).validate(response["error"])


@pytest.mark.parametrize("kind", ["report", "zombies_csv"])
async def test_an_incomplete_cycle_answers_incomplete(
    hass: HomeAssistant, hass_ws_client, kind: str
) -> None:
    from tests.test_panel_api import _loaded_entry

    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    coord = entry.runtime_data
    coord.data = {**coord.data, "update_cycle_failed": True}
    response = await _ask(client, kind, entry.entry_id)
    assert response["error"] == {"code": "incomplete", "message": "No complete HAGHS cycle yet"}
    jsonschema.Draft202012Validator(pf.load_schema("error")).validate(response["error"])


# --- Review fixes: CSV formulas, history fields, markdown in names -----------------------------------------

HYPERLINK = '=HYPERLINK("http://x","y")'


async def scenario_hostile(hass: HomeAssistant) -> Any:
    """Names a spreadsheet would run as formulas and names a markdown viewer would render."""
    coord = await pf._instance(hass, healthy=20)
    lab = ar.async_get(hass).async_create("<!-- comment area")
    dev_reg = dr.async_get(hass)
    formula = pf._device(hass, "formula_box")
    dev_reg.async_update_device(formula.id, name_by_user=HYPERLINK, area_id=lab.id)
    html = pf._device(hass, "html_box")
    dev_reg.async_update_device(html.id, name_by_user="<img src=x>")
    pf.zombie(hass, "sensor.formula_plus", formula.id, name="+1 sum")
    pf.zombie(hass, "sensor.formula_minus", formula.id, name="-minus")
    pf.zombie(hass, "sensor.formula_at", formula.id, name="@at")
    pf.zombie(hass, "sensor.formula_tab", formula.id, name="\tTab start")
    pf.zombie(hass, "sensor.click_link", html.id, name="[click](http://x)")
    pf.zombie(hass, "sensor.emphasis", html.id, name="*bold* _it_ snake_case")
    await pf.cycle(coord)
    return coord


@pytest.mark.parametrize("anonymize", [False, True])
async def test_csv_cells_that_start_a_formula_get_an_apostrophe(
    hass: HomeAssistant, freezer, anonymize: bool
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await scenario_hostile(hass)
    rows = csv_rows(export.build_zombies_csv(hass, coord, anonymize=anonymize)["csv"])
    header = rows[0]
    for row in rows[1:]:
        for column in ("entity_id", "name", "domain", "integration", "device", "area", "reason"):
            assert not row[header.index(column)].startswith(("=", "+", "-", "@", "\t", "\r"))
        int(row[header.index("group_gain")])
    if not anonymize:
        by_id = {row[0]: row for row in rows[1:]}
        plus = by_id["sensor.formula_plus"]
        assert plus[header.index("device")] == "'" + HYPERLINK
        assert plus[header.index("name")] == "'+1 sum"
        assert by_id["sensor.formula_minus"][1] == "'-minus"
        assert by_id["sensor.formula_at"][1] == "'@at"
        # HA trims the name's whitespace in the friendly name only; the registry name keeps the tab.
        assert by_id["sensor.formula_tab"][1] == "'\tTab start"
        assert by_id["sensor.click_link"][1] == "[click](http://x)"


def test_csv_numbers_and_timestamps_stay_as_they_are() -> None:
    row = {
        "entity_id": "sensor.x",
        "name": "-5 dB",
        "domain": "sensor",
        "integration": "=cmd",
        "device": None,
        "area": "@home",
        "reason": "unavailable",
        "since": "2026-12-09T02:00:00-08:00",
        "group_gain": -3,
    }
    assert export.csv_cells(row) == [
        "sensor.x",
        "'-5 dB",
        "sensor",
        "'=cmd",
        "",
        "'@home",
        "unavailable",
        "2026-12-09T02:00:00-08:00",
        -3,
    ]


async def test_history_keeps_only_the_spec_fields(hass: HomeAssistant, freezer) -> None:
    """A provider that returns more than `haghs-history/1` cannot bring names into an anonymized report."""
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    history = {
        "points": [
            {
                "t": "2026-12-08T10:00:00+00:00",
                "global": 92,
                "hardware": 98,
                "application": 88,
                "name": "Secret Room Rho",
            },
            "Secret String Rho",
        ],
        "moves": [
            {
                "t": "2026-12-09T10:00:00+00:00",
                "from": 92,
                "to": 89,
                "kind": "move",
                "entity_id": "sensor.secret_rho",
                "reasons": [
                    {
                        "source": "zombies",
                        "before": -10,
                        "after": -20,
                        "count_before": 2,
                        "count_after": 4,
                        "device": "Secret Device Rho",
                        "entities": ["sensor.secret_rho"],
                    }
                ],
                "extra": {"t": "Secret Nested Rho"},
            }
        ],
        "secret": "Secret Top Rho",
    }
    markdown = (await build(hass, coord, history=history))["markdown"]
    assert "Rho" not in markdown
    assert "secret_rho" not in markdown
    report = data_block(markdown)
    validate(report)
    assert report["history"] == {
        "days": 30,
        "points": [
            {"t": "2026-12-08T10:00:00+00:00", "global": 92, "hardware": 98, "application": 88},
            {},
        ],
        "moves": [
            {
                "t": "2026-12-09T10:00:00+00:00",
                "from": 92,
                "to": 89,
                "kind": "move",
                "reasons": [
                    {
                        "source": "zombies",
                        "before": -10,
                        "after": -20,
                        "count_before": 2,
                        "count_after": 4,
                    }
                ],
            }
        ],
    }


async def test_names_show_as_text_not_as_links_html_or_emphasis(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await scenario_hostile(hass)
    markdown = (await build(hass, coord, anonymize=False))["markdown"]
    body = markdown.split("## Data", 1)[0]
    assert "\\[click\\](http\\://x)" in body
    assert "[click]" not in body
    assert "device \\<img src=x\\>" in body
    assert "<img" not in body.replace("\\<img", "")
    assert "area \\<!-- comment area" in body
    assert "<!--" not in body.replace("\\<!--", "")
    assert "\\*bold\\* \\_it\\_ snake_case" in body
    # Entity IDs are code spans without backslash escapes.
    assert "- `sensor.click_link` \\[click\\]" in body
    assert "`sensor.formula_plus` +1 sum" in body
    assert headings(markdown) == HEADINGS_WITHOUT_HISTORY
    assert {item["name"] for item in data_block(markdown)["zombies"]["items"]} >= {
        "[click](http://x)",
        "*bold* _it_ snake_case",
    }


def test_code_spans_use_more_backticks_than_the_text_holds() -> None:
    assert export_markdown._code("sensor.plain_id") == "`sensor.plain_id`"
    assert export_markdown._code("a`b") == "``a`b``"
    assert export_markdown._code("``x") == "``` ``x ```"
    assert export_markdown._code("a\\_b") == "`a\\_b`"


# --- Review round 1 (local) -----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "provider",
    [
        AsyncMock(side_effect=RuntimeError("recorder gone")),
        AsyncMock(return_value=[]),
        AsyncMock(return_value=""),
        AsyncMock(return_value={"points": 5, "moves": []}),
    ],
    ids=["raises", "list", "empty-text", "points-not-a-list"],
)
async def test_a_failing_history_never_sinks_the_report(
    hass: HomeAssistant, hass_ws_client, caplog: pytest.LogCaptureFixture, provider: AsyncMock
) -> None:
    """A history provider that raises or answers in the wrong shape: the report goes out without history."""
    from tests.test_panel_api import _loaded_entry

    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    module = types.ModuleType("history")
    module.async_report_history = provider
    with patch.object(export, "HISTORY_MODULE", module):
        response = await _ask(client, "report", entry.entry_id)
    provider.assert_awaited_once_with(hass, entry.entry_id, 30)
    assert response["success"] is True
    markdown = response["result"]["markdown"]
    assert headings(markdown) == HEADINGS_WITHOUT_HISTORY
    report = data_block(markdown)
    validate(report)
    assert "history" not in report
    warnings = [record for record in caplog.records if record.name == export.__name__]
    assert [record.levelno for record in warnings] == [logging.WARNING]
    assert "the AI report goes without it" in warnings[0].getMessage()
    if provider.side_effect is not None:  # an unexpected failure keeps its traceback
        assert warnings[0].exc_info is not None
        assert warnings[0].exc_info[1] is provider.side_effect
    else:  # a wrong shape is named in the message, without a traceback
        assert warnings[0].exc_info is None
        assert "wrong shape" in warnings[0].getMessage()


async def test_a_valid_history_goes_through_the_report_command(
    hass: HomeAssistant, hass_ws_client, caplog: pytest.LogCaptureFixture
) -> None:
    """A `haghs-history/1` answer passes the shape check of the report command: the section and the data block
    carry it, and nothing is logged."""
    from tests.test_panel_api import _loaded_entry

    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    payload = {
        "points": [
            {"t": "2026-12-08T10:00:00+00:00", "global": 92, "hardware": 98, "application": 88},
            {"t": "2026-12-09T10:00:00+00:00", "global": 89, "hardware": 98, "application": 83},
        ],
        "moves": [
            {
                "t": "2026-12-09T10:00:00+00:00",
                "from": 92,
                "to": 89,
                "kind": "move",
                "reasons": [{"source": "zombies", "before": -10, "after": -20}],
            }
        ],
    }
    module = types.ModuleType("history")
    module.async_report_history = AsyncMock(return_value=payload)
    with patch.object(export, "HISTORY_MODULE", module):
        response = await _ask(client, "report", entry.entry_id)
    module.async_report_history.assert_awaited_once_with(hass, entry.entry_id, 30)
    assert response["success"] is True
    markdown = response["result"]["markdown"]
    assert headings(markdown) == [
        *HEADINGS_WITHOUT_HISTORY[:7],
        "## History (30 days)",
        *HEADINGS_WITHOUT_HISTORY[7:],
    ]
    assert "- 2026-12-09T10:00:00+00:00: 92 to 89 (move: zombies)" in markdown
    report = data_block(markdown)
    validate(report)
    assert report["history"] == {"days": 30, **payload}
    assert [record for record in caplog.records if record.name == export.__name__] == []


async def test_names_are_no_autolinks_and_no_strikethrough(hass: HomeAssistant, freezer) -> None:
    """GFM turns bare `www.` hosts, `scheme://` URLs and e-mail addresses into links and `~~` into strikethrough;
    in the report a name stays plain text."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=20)
    box = pf._device(hass, "link_box")
    dr.async_get(hass).async_update_device(box.id, name_by_user="see www.evil.example/x")
    pf.zombie(hass, "sensor.link_url", box.id, name="http://evil.example")
    pf.zombie(hass, "sensor.link_mail", box.id, name="~~gone~~ me@evil.example WWW.Evil.example")
    await pf.cycle(coord)
    markdown = (await build(hass, coord, anonymize=False))["markdown"]
    body = markdown.split("## Data", 1)[0]
    assert "- device see www\\.evil.example/x: 2," in body
    assert "- `sensor.link_url` http\\://evil.example (" in body
    assert "- `sensor.link_mail` \\~\\~gone\\~\\~ me\\@evil.example WWW\\.Evil.example (" in body
    for raw in ("www.evil", "WWW.Evil", "http://", "me@evil", "~~"):
        assert raw not in body
    assert export_markdown._name("see www.evil.example/x") == "see www\\.evil.example/x"
    assert export_markdown._name("http://evil.example") == "http\\://evil.example"
    items = data_block(markdown)["zombies"]["items"]
    assert {item["name"] for item in items} == {
        "http://evil.example",
        "~~gone~~ me@evil.example WWW.Evil.example",
    }


async def test_pseudonym_numbers_do_not_follow_the_alphabet_of_the_names(
    hass: HomeAssistant, freezer
) -> None:
    """Two zombies, their devices and their areas swap places in the alphabet: the anonymized exports stay the
    same (numbers, rows, groups), while the lists with names follow the new names. The exclusion and update
    rows, which the snapshot sorts by real ID, are numbered and listed in the same salted order, and one label
    or pattern keeps one pseudonym in every row."""
    freezer.move_to(pf.FROZEN)
    quiet = lr.async_get(hass).async_create("Quiet").label_id
    coord = await pf._instance(
        hass,
        healthy=20,
        options={CONF_IGNORE_LABELS: [quiet], CONF_IGNORE_PATTERNS: ["sensor.*_hidden"]},
    )
    for entity_id in ("sensor.alpha_quiet", "sensor.zeta_quiet"):
        pf.zombie(hass, entity_id, labels={quiet})
    for entity_id in ("sensor.alpha_hidden", "sensor.zeta_hidden"):
        pf.zombie(hass, entity_id)
    pf.pending_update(hass, "update.alpha_firmware", "1.0", "1.1", coord)
    pf.pending_update(hass, "update.zeta_firmware", "2.0", "2.1", coord)
    dev_reg = dr.async_get(hass)
    first = pf._device(hass, "first_box")
    second = pf._device(hass, "second_box")
    dev_reg.async_update_device(first.id, name_by_user="Alpha box")
    dev_reg.async_update_device(second.id, name_by_user="Beta box")
    areas = ar.async_get(hass)
    first_room = areas.async_create("Alpha room")
    second_room = areas.async_create("Beta room")
    pf.zombie(hass, "sensor.first", first.id, name="Alpha", area_id=first_room.id)
    pf.zombie(hass, "binary_sensor.second", second.id, name="Beta", area_id=second_room.id)
    await pf.cycle(coord)

    async def exports() -> tuple[list[str], list[str], str, dict[str, Any]]:
        plain_rows = csv_rows(export.build_zombies_csv(hass, coord, anonymize=False)["csv"])[1:]
        plain_groups = data_block((await build(hass, coord, anonymize=False))["markdown"])
        return (
            [row[0] for row in plain_rows],
            [group["name"] for group in plain_groups["zombies"]["groups"]["device"]],
            export.build_zombies_csv(hass, coord, anonymize=True)["csv"],
            data_block((await build(hass, coord))["markdown"])["zombies"],
        )

    rows, devices, anonymized_csv, anonymized_zombies = await exports()
    assert rows == ["sensor.first", "binary_sensor.second"]
    assert devices == ["Alpha box", "Beta box"]
    er.async_get(hass).async_update_entity("sensor.first", name="Zulu")
    dev_reg.async_update_device(first.id, name_by_user="Zeta box")
    areas.async_update(first_room.id, name="Zeta room")
    await pf.cycle(coord)
    rows, devices, anonymized_csv_after, anonymized_zombies_after = await exports()
    assert rows == ["binary_sensor.second", "sensor.first"], "the lists with names follow the names"
    assert devices == ["Beta box", "Zeta box"]
    assert anonymized_csv_after == anonymized_csv
    assert anonymized_zombies_after == anonymized_zombies
    assert len(anonymized_zombies["groups"]["device"]) == 2
    assert len(anonymized_zombies["groups"]["area"]) == 2

    # Exclusions and updates: the anonymized rows do not depend on the snapshot's (alphabetical) order.
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    snapshot = export.build_snapshot(hass, entry, coord, None)
    assert [row["entity_ids"] for row in snapshot["exclusions"]["items"]] == [
        ["sensor.alpha_hidden"],
        ["sensor.alpha_quiet"],
        ["sensor.zeta_hidden"],
        ["sensor.zeta_quiet"],
    ]
    assert [row["entity_id"] for row in snapshot["updates"]] == [
        "update.alpha_firmware",
        "update.zeta_firmware",
    ]
    reversed_snapshot = copy.deepcopy(snapshot)
    for rows in (
        reversed_snapshot["zombies"]["items"],
        reversed_snapshot["exclusions"]["items"],
        reversed_snapshot["updates"],
    ):
        rows.reverse()

    def anonymized(source: dict[str, Any]) -> dict[str, Any]:
        return export.report_data(
            hass,
            source,
            coord.data,
            export_names.Names(True, salt=pf.HAGHS_ENTRY),
            versions=VERSIONS,
            generated_at="2026-12-10T00:00:00+00:00",
            history=None,
        )

    report = anonymized(snapshot)
    assert anonymized(reversed_snapshot) == report
    assert report["zombies"] == anonymized_zombies_after
    exclusions = report["exclusions"]["items"]
    assert len(exclusions) == 4
    labels = {row["label"] for row in exclusions if row["kind"] == "label"}
    patterns = {row["pattern"] for row in exclusions if row["kind"] == "pattern"}
    assert labels == {"label_001"}, "one label, one pseudonym in both rows"
    assert patterns == {"pattern_001"}, "one pattern, one pseudonym in both rows"
    updates = [(row["installed"], row["entity_id"]) for row in report["updates"]]
    # Listed in pseudonym order and numbered after the zombies (001, 002), so the CSV numbers the zombies alike.
    numbers = [row["entity_ids"][0] for row in exclusions]
    assert numbers == sorted(numbers)
    assert set(numbers) == {f"sensor.entity_{n:03d}" for n in range(3, 7)}
    assert [entity_id for _, entity_id in updates] == ["update.entity_007", "update.entity_008"]
    assert {installed for installed, _ in updates} == {"1.0", "2.0"}


def test_zombies_without_a_device_get_no_group_gain() -> None:
    """The group with key None holds every zombie without a device; its gain is not a gain of their own device."""
    snapshot_zombies = {
        "groups": {
            "device": [
                {"key": "dev_hub", "name": "Hub", "gain": 3},
                {"key": None, "name": None, "gain": 7},
            ]
        }
    }
    gains = export._device_gains(snapshot_zombies)
    assert gains == {"dev_hub": 3}
    names = export_names.Names(False)
    item = {
        "entity_id": "sensor.loose",
        "name": "Loose",
        "domain": "sensor",
        "integration": "test_platform",
        "device_id": None,
        "device_name": None,
        "area_id": None,
        "area_name": None,
        "reason": "unavailable",
        "since": None,
    }
    assert export._zombie(item, names, gains.get(item["device_id"]))["group_gain"] is None
    hub_item = {**item, "entity_id": "sensor.hub", "device_id": "dev_hub", "device_name": "Hub"}
    assert export._zombie(hub_item, names, gains.get(hub_item["device_id"]))["group_gain"] == 3


@pytest.mark.parametrize("salt", ["entry_a", "entry_b", "entry_c", pf.HAGHS_ENTRY])
async def test_the_report_keeps_the_special_exclusion_rows_before_its_cap(
    hass: HomeAssistant, freezer, salt: str
) -> None:
    """Anonymized, the rows still come in hash order, but the special rows (disabled device or integration entry,
    ignored integration entry) stay first, as in the snapshot, so the report's cap only cuts single-entity rows."""
    freezer.move_to(pf.FROZEN)
    coord, _ = await scenario_private(hass)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    snapshot = export.build_snapshot(hass, entry, coord, None)
    rows = snapshot["exclusions"]["items"]
    special_kinds = {"disabled_device", "disabled_config_entry", "ignored_integration_entry"}
    special = [row for row in rows if row["kind"] in special_kinds]
    assert {row["kind"] for row in special} == special_kinds
    single = next(row for row in rows if row["kind"] == "label")
    rows.extend(
        {**copy.deepcopy(single), "entity_ids": [f"sensor.single_{n:03d}"]} for n in range(150)
    )
    snapshot["exclusions"]["counts"]["label"] += 150
    total = sum(snapshot["exclusions"]["counts"].values())
    assert total == len(rows) > export.REPORT_LIST_CAP

    def report(names: Any) -> dict[str, Any]:
        return export.report_data(
            hass,
            snapshot,
            coord.data,
            names,
            versions=VERSIONS,
            generated_at="2026-12-10T00:00:00+00:00",
            history=None,
        )["exclusions"]

    anonymized = report(export_names.Names(True, salt=salt))
    assert len(anonymized["items"]) == export.REPORT_LIST_CAP
    assert anonymized["truncated"] is True
    assert [row["kind"] for row in anonymized["items"][: len(special)]].count("label") == 0
    assert {row["kind"] for row in anonymized["items"][: len(special)]} == special_kinds
    lines = export_markdown._section_excluded({"exclusions": anonymized})
    assert lines[-1] == f"- more: {total - export.REPORT_LIST_CAP}"
    assert len(lines) == 1 + export.REPORT_LIST_CAP + 1  # counts, the capped rows, "more"
    with_names = report(export_names.Names(False))
    assert [row["kind"] for row in with_names["items"][: len(special)]] == [
        row["kind"] for row in rows[: len(special)]
    ]


def test_fixed_tokens_in_zombie_groups_and_exclusions_cannot_break_a_line() -> None:
    """`blocked_by`, the row kind and `set_by` go through the same escaping as every other token."""
    report = {
        "zombies": {
            "total": 0,
            "denominator": 1,
            "groups": {
                "device": [{"name": "Hub", "count": 1, "gain": 2, "blocked_by": "cap\n## Data `x`"}]
            },
            "items": [],
            "truncated": False,
        },
        "exclusions": {
            "counts": {"label": 1},
            "truncated": False,
            "items": [
                {
                    "kind": "label\n# heading",
                    "name": "Quiet",
                    "set_by": "user `tick`\nnext",
                    "via": None,
                    "label": None,
                    "pattern": None,
                    "target": None,
                    "helper": None,
                    "entity_ids": [],
                }
            ],
        },
    }
    assert export_markdown._section_zombies(report) == [
        "- total: 0 of 1 entities",
        "- device Hub: 1, gain +2 (blocked by cap ## Data \\`x\\`)",
    ]
    assert export_markdown._section_excluded(report) == [
        "- counts: label 1",
        "- label # heading: Quiet; set by user \\`tick\\` next",
    ]


# --- Review round 2 (PR #282) ---------------------------------------------------------------------------------


async def test_a_device_without_a_name_is_not_shown_as_no_device(
    hass: HomeAssistant, freezer
) -> None:
    """With names, a real device that has no name shows as "unnamed device" with the start of its ID, so it is
    never mistaken for the zombies without any device."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=20)
    dev_reg = dr.async_get(hass)
    nameless = dev_reg.async_get_or_create(
        config_entry_id=pf.SOURCE_ENTRY, identifiers={("t", "nameless")}
    )
    nameless = dev_reg.async_update_device(
        nameless.id, name=None
    )  # HA names it after the entry first
    assert nameless.name is None
    assert nameless.name_by_user is None
    pf.zombie(hass, "sensor.on_nameless", nameless.id)
    pf.zombie(hass, "sensor.without_device")
    await pf.cycle(coord)
    label = f"unnamed device {nameless.id[: export_names.UNNAMED_DEVICE_ID_CHARS]}"
    markdown = (await build(hass, coord, anonymize=False))["markdown"]
    assert f"- device {label}: 1," in markdown
    assert markdown.count("- no device: 1,") == 1
    groups = data_block(markdown)["zombies"]["groups"]["device"]
    assert sorted(str(group["name"]) for group in groups) == sorted([label, "None"])
    rows = csv_rows(export.build_zombies_csv(hass, coord, anonymize=False)["csv"])
    devices = {row[0]: row[4] for row in rows[1:]}
    assert devices == {"sensor.on_nameless": label, "sensor.without_device": ""}
    anonymized = data_block((await build(hass, coord))["markdown"])["zombies"]["groups"]["device"]
    assert sorted(str(group["name"]) for group in anonymized) == ["None", "device_001"]


def test_a_since_that_is_no_time_gets_the_formula_guard_too() -> None:
    row = {
        "entity_id": "sensor.x",
        "name": "x",
        "domain": "sensor",
        "integration": "test_platform",
        "device": None,
        "area": None,
        "reason": "unavailable",
        "since": '=HYPERLINK("http://evil.example")',
        "group_gain": 0,
    }
    assert export.csv_cells(row)[export.CSV_HEADER.index("since")] == (
        '\'=HYPERLINK("http://evil.example")'
    )
    row["since"] = "2026-12-09T02:00:00-08:00"
    assert export.csv_cells(row)[export.CSV_HEADER.index("since")] == "2026-12-09T02:00:00-08:00"


async def test_a_failing_version_lookup_warns_once_with_its_traceback(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    failure = RuntimeError("integration lookup failed")
    with (
        patch.object(export, "_VERSION_WARNED", False),
        patch.object(export, "async_get_integration", AsyncMock(side_effect=failure)),
    ):
        assert (await export.async_versions(hass))["haghs"] is None
        assert (await export.async_versions(hass))["haghs"] is None
    records = [record for record in caplog.records if record.name == export.__name__]
    assert [(record.levelno, record.exc_info[1]) for record in records] == [
        (logging.WARNING, failure)
    ]
    assert records[0].getMessage() == (
        "HAGHS export: the HAGHS version could not be read, the AI report shows none"
    )
