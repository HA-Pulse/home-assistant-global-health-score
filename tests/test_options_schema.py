"""One option table for the flows and the panel (SPEC C): every submission gives the same result through the options
flow and through `validate_options`, and the panel schema lists every option of the form."""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import options_schema
from custom_components.haghs.checks.hardware.psi import Psi
from custom_components.haghs.config_flow import HaghsOptionsFlowHandler
from custom_components.haghs.const import (
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_DB_SENSOR,
    CONF_IGNORED_INTEGRATION_ENTRIES,
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STORAGE_TYPE,
    DOMAIN,
)

_PSI = Psi(cpu=0.5, memory=0.5, io=0.5)

CASES: list[dict[str, Any]] = [
    {CONF_STORAGE_TYPE: "ssd"},
    {CONF_STORAGE_TYPE: "ssd", CONF_STALE_THRESHOLD_HOURS: 0},
    {CONF_STORAGE_TYPE: "ssd", CONF_STALE_THRESHOLD_HOURS: 1.5},
    {CONF_STORAGE_TYPE: "ssd", CONF_STALE_THRESHOLD_HOURS: True},
    {CONF_STORAGE_TYPE: "ssd", CONF_STALE_THRESHOLD_HOURS: 48.0},
    {CONF_STORAGE_TYPE: "ssd", CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 0},
    {CONF_STORAGE_TYPE: "ssd", CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 7.0},
    {CONF_STORAGE_TYPE: "ssd", CONF_BACKUP_EXTERNAL_SENSOR: "switch.nas"},
    {CONF_STORAGE_TYPE: "ssd", CONF_BACKUP_EXTERNAL_SENSOR: "sensor.nas_last_backup"},
    {CONF_STORAGE_TYPE: "ssd", CONF_CONDITIONAL_IGNORE_LABELS: ["vacation"]},
    {CONF_STORAGE_TYPE: "ssd", CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.away"},
    {
        CONF_STORAGE_TYPE: "ssd",
        CONF_CONDITIONAL_IGNORE_LABELS: ["vacation"],
        CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.away",
        CONF_DB_SENSOR: "",
        CONF_IGNORED_INTEGRATION_ENTRIES: ["gone", "KNOWN"],
    },
    {
        CONF_STORAGE_TYPE: "ssd",
        CONF_STALE_THRESHOLD_HOURS: 0,
        CONF_BACKUP_EXTERNAL_SENSOR: "light.x",
        CONF_CONDITIONAL_IGNORE_LABELS: ["vacation"],
    },
]


@pytest.mark.parametrize("case", CASES)
async def test_flow_and_validate_options_agree(hass: HomeAssistant, case: dict[str, Any]) -> None:
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)
    known = MockConfigEntry(domain="test_platform", title="Known")
    known.add_to_hass(hass)
    submitted = {
        key: (
            [known.entry_id if v == "KNOWN" else v for v in value]
            if isinstance(value, list)
            else value
        )
        for key, value in case.items()
    }
    entry_ids = [e.entry_id for e in hass.config_entries.async_entries()]
    values, errors = options_schema.validate_options(dict(submitted), entry_ids)

    with patch("custom_components.haghs.checks.hardware.psi.read_psi", return_value=_PSI):
        flow = HaghsOptionsFlowHandler(entry)
        flow.hass = hass
        result = await flow.async_step_init(dict(submitted))
    if values is None:
        assert result["type"] == FlowResultType.FORM
        assert result["errors"] == errors
        assert errors
    else:
        assert result["type"] == FlowResultType.CREATE_ENTRY
        assert result["data"] == values
        assert errors == {}


def test_validate_options_does_not_change_the_input() -> None:
    submitted = {CONF_STORAGE_TYPE: "ssd", CONF_STALE_THRESHOLD_HOURS: 12.0, CONF_DB_SENSOR: ""}
    values, errors = options_schema.validate_options(submitted, [])
    assert submitted == {
        CONF_STORAGE_TYPE: "ssd",
        CONF_STALE_THRESHOLD_HOURS: 12.0,
        CONF_DB_SENSOR: "",
    }
    assert errors == {}
    assert values is not None
    assert values[CONF_STALE_THRESHOLD_HOURS] == 12
    assert values[CONF_DB_SENSOR] is None


async def test_panel_schema_lists_every_option_of_the_form(hass: HomeAssistant) -> None:
    known = MockConfigEntry(domain="test_platform", title="Known")
    known.add_to_hass(hass)
    entries = options_schema.sorted_entries(hass.config_entries.async_entries())
    form = options_schema.build_schema(entries)
    panel = options_schema.panel_schema(entries)
    assert [field["name"] for field in panel["schema"]] == [str(marker) for marker in form.schema]
    assert [section["id"] for section in panel["sections"]] == list(options_schema.SECTIONS)
    in_sections = [key for section in panel["sections"] for key in section["keys"]]
    assert sorted(in_sections) == sorted(field["name"] for field in panel["schema"])
    by_name = {field["name"]: field for field in panel["schema"]}
    assert by_name["update_interval"]["selector"] == {
        "number": {
            "min": 10.0,
            "max": 3600.0,
            "step": 1.0,
            "unit_of_measurement": "s",
            "mode": "box",
        }
    }
    assert by_name["update_interval"]["default"] == 60
    assert "default" not in by_name[CONF_DB_SENSOR]
    assert by_name[CONF_IGNORED_INTEGRATION_ENTRIES]["selector"]["select"]["options"] == [
        {"value": known.entry_id, "label": f"Known (test_platform, {known.entry_id})"}
    ]
    assert by_name[CONF_STORAGE_TYPE]["required"] is True


async def test_panel_values_fill_defaults_and_drop_unknown_entries(hass: HomeAssistant) -> None:
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_STORAGE_TYPE: "ssd", CONF_DB_SENSOR: "sensor.db"},
        options={CONF_DB_SENSOR: None, CONF_IGNORED_INTEGRATION_ENTRIES: ["gone"]},
    )
    entry.add_to_hass(hass)
    values = options_schema.panel_values(entry, [entry.entry_id])
    form_keys = [str(m) for m in options_schema.build_schema().schema]
    assert list(values) == form_keys
    assert values[CONF_STORAGE_TYPE] == "ssd"
    assert values[CONF_DB_SENSOR] is None
    assert values[CONF_IGNORED_INTEGRATION_ENTRIES] == []
    assert values[CONF_STALE_THRESHOLD_HOURS] == 24
    assert values[CONF_CONDITIONAL_IGNORE_LABELS] == []
    assert values[CONF_CONDITIONAL_IGNORE_ENTITY] is None


def test_the_setup_asks_only_what_haghs_cannot_find_out() -> None:
    def fields(psi_available: bool) -> list[str]:
        return [str(marker) for marker in options_schema.setup_schema(psi_available).schema]

    assert fields(True) == ["storage_type"]
    assert fields(False) == ["cpu_sensor", "ram_sensor", "storage_type"]
    assert options_schema.option(CONF_DB_SENSOR).nullable is True
