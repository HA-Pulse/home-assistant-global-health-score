"""The options flow and the panel's `haghs/options/set` refuse and store the same (SPEC C, item 8).

Each case drives HA's real options flow (form schema, then the flow step with `validate_options`) on one entry and
the panel command on a second entry with the same stored options and the same change: the same errors per field
(a field the form schema refuses is ``invalid_format`` in the panel, one HA's flow manager names in
``InvalidData.schema_errors``), or the same stored options.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, InvalidData
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import options_schema
from custom_components.haghs.const import (
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_BACKUP_OUTSIDE_HA,
    CONF_BATTERY_GRACE_MINUTES,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_CPU_SENSOR,
    CONF_DB_SENSOR,
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    CONF_IGNORED_INTEGRATION_ENTRIES,
    CONF_RAM_SENSOR,
    CONF_SHOW_PANEL_IN_SIDEBAR,
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STALE_WATCH_LABELS,
    CONF_STORAGE_TYPE,
    CONF_UPDATE_INTERVAL,
    CONF_ZOMBIE_GRACE_MINUTES,
)
from tests.test_panel import _patches
from tests.test_panel_options import _client, _entry, _set

STORED: dict[str, Any] = {
    CONF_DB_SENSOR: "sensor.db_size",
    CONF_IGNORE_LABELS: ["ignore"],
    CONF_IGNORE_PATTERNS: ["sensor.temp_*"],
}
CASES: list[dict[str, Any]] = [
    # validate_options: stale threshold (whole hours)
    {CONF_STALE_THRESHOLD_HOURS: 1.5},
    {CONF_STALE_THRESHOLD_HOURS: 48.0},
    # form schema: out of range
    {CONF_STALE_THRESHOLD_HOURS: 0},
    {CONF_STALE_THRESHOLD_HOURS: 8761},
    # validate_options: backup age (whole days)
    {CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 7.5},
    {CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 61},
    {CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 14},
    # validate_options: backup sensor domain
    {CONF_BACKUP_EXTERNAL_SENSOR: "switch.nas"},
    {CONF_BACKUP_EXTERNAL_SENSOR: "sensor.nas_last_backup"},
    {CONF_BACKUP_EXTERNAL_SENSOR: "input_datetime.last_backup"},
    # validate_options: conditional pair
    {CONF_CONDITIONAL_IGNORE_LABELS: ["away"]},
    {CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.vacation"},
    {
        CONF_CONDITIONAL_IGNORE_LABELS: ["away"],
        CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.vacation",
    },
    # validate_options: integration entries that exist ("KNOWN" is replaced by a real entry ID)
    {CONF_IGNORED_INTEGRATION_ENTRIES: ["KNOWN"]},
    # form schema: types, choices and unknown keys
    {CONF_IGNORED_INTEGRATION_ENTRIES: ["gone"]},
    {CONF_UPDATE_INTERVAL: 5},
    {CONF_UPDATE_INTERVAL: "often"},
    {CONF_ZOMBIE_GRACE_MINUTES: 241},
    {CONF_BATTERY_GRACE_MINUTES: 30},
    {CONF_STORAGE_TYPE: "floppy"},
    {CONF_STORAGE_TYPE: "emmc"},
    {CONF_CPU_SENSOR: 5},
    {CONF_RAM_SENSOR: "sensor.memory_use"},
    {CONF_IGNORE_LABELS: "ignore"},
    {"no_such_option": 1},
    # clearing and plain changes
    {CONF_DB_SENSOR: None, CONF_IGNORE_LABELS: [], CONF_IGNORE_PATTERNS: []},
    {CONF_STALE_WATCH_LABELS: ["watch"], CONF_BACKUP_OUTSIDE_HA: True},
    {CONF_SHOW_PANEL_IN_SIDEBAR: False},
    # several rules at once
    {
        CONF_STALE_THRESHOLD_HOURS: 1.5,
        CONF_BACKUP_EXTERNAL_SENSOR: "light.x",
        CONF_CONDITIONAL_IGNORE_LABELS: ["away"],
    },
    {CONF_STALE_THRESHOLD_HOURS: 0, CONF_UPDATE_INTERVAL: 5, CONF_CPU_SENSOR: 5},
]


@pytest.fixture(autouse=True)
def _measured() -> Iterator[None]:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


async def _flow(hass: HomeAssistant, entry_id: str, submitted: dict[str, Any]) -> Any:
    """The options flow as the frontend drives it: open the form, submit it (the form schema applies)."""
    form = await hass.config_entries.options.async_init(entry_id)
    try:
        return await hass.config_entries.options.async_configure(form["flow_id"], submitted)
    except InvalidData as err:
        return err


@pytest.mark.parametrize("case", CASES)
async def test_options_flow_and_panel_agree(
    hass: HomeAssistant, hass_ws_client, case: dict[str, Any]
) -> None:
    client = await _client(hass, hass_ws_client)
    known = MockConfigEntry(domain="test_platform", title="Known")
    known.add_to_hass(hass)
    changes = {
        key: [known.entry_id if v == "KNOWN" else v for v in value]
        if isinstance(value, list)
        else value
        for key, value in case.items()
    }
    by_flow = await _entry(hass, **STORED)
    by_panel = await _entry(hass, **STORED)
    entry_ids = [entry.entry_id for entry in hass.config_entries.async_entries()]
    # The form as the frontend submits it: the shown values with the change, empty fields left out.
    shown = options_schema.panel_values(by_flow, entry_ids)
    assert shown == options_schema.panel_values(by_panel, entry_ids)
    submitted = {
        key: value
        for key, value in {**shown, **changes}.items()
        if value is not None and value != ""
    }

    flow_result = await _flow(hass, by_flow.entry_id, submitted)
    response = await _set(client, by_panel.entry_id, changes)
    await hass.async_block_till_done()
    panel = response["result"]

    if isinstance(flow_result, InvalidData):
        assert panel["ok"] is False
        assert panel["errors"] == dict.fromkeys(flow_result.schema_errors, "invalid_format")
        assert dict(by_panel.options) == STORED
    elif flow_result["type"] == FlowResultType.FORM:
        assert flow_result["errors"]
        assert panel["ok"] is False
        assert panel["errors"] == flow_result["errors"]
        assert dict(by_panel.options) == STORED
    else:
        assert flow_result["type"] == FlowResultType.CREATE_ENTRY
        assert panel["ok"] is True
        assert panel["errors"] == {}
        assert dict(by_panel.options) == dict(by_flow.options)
        assert dict(by_panel.options) != STORED
        assert panel["values"] == options_schema.panel_values(by_flow, entry_ids)


# Values other than the defaults, so the flow's reset is visible.
NOT_DEFAULT: dict[str, Any] = {
    CONF_STALE_THRESHOLD_HOURS: 12,
    CONF_UPDATE_INTERVAL: 120,
    CONF_ZOMBIE_GRACE_MINUTES: 10,
    CONF_BATTERY_GRACE_MINUTES: 30,
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 3,
    CONF_STORAGE_TYPE: "emmc",
    CONF_BACKUP_OUTSIDE_HA: True,
    CONF_SHOW_PANEL_IN_SIDEBAR: False,
}


@pytest.mark.parametrize(
    "key",
    [
        CONF_STALE_THRESHOLD_HOURS,
        CONF_UPDATE_INTERVAL,
        CONF_ZOMBIE_GRACE_MINUTES,
        CONF_BATTERY_GRACE_MINUTES,
        CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
        CONF_STORAGE_TYPE,
        CONF_BACKUP_OUTSIDE_HA,
        CONF_SHOW_PANEL_IN_SIDEBAR,
    ],
)
async def test_the_one_deliberate_difference_null_for_a_field_with_a_default(
    hass: HomeAssistant, hass_ws_client, key: str
) -> None:
    """The form fills an empty field with its default; the panel refuses ``null`` there (`invalid_format`) instead of
    resetting a value the user did not ask to reset. Fields that can be empty clear in both (CASES above)."""
    client = await _client(hass, hass_ws_client)
    stored = {**STORED, **NOT_DEFAULT}
    by_flow = await _entry(hass, **stored)
    by_panel = await _entry(hass, **stored)
    entry_ids = [entry.entry_id for entry in hass.config_entries.async_entries()]
    shown = options_schema.panel_values(by_flow, entry_ids)
    submitted = {k: v for k, v in shown.items() if v is not None and k != key}

    flow_result = await _flow(hass, by_flow.entry_id, submitted)
    response = await _set(client, by_panel.entry_id, {key: None})
    await hass.async_block_till_done()

    assert flow_result["type"] == FlowResultType.CREATE_ENTRY
    assert by_flow.options[key] == options_schema.option(key).default != stored[key]
    assert response["result"]["ok"] is False
    assert response["result"]["errors"] == {key: "invalid_format"}
    assert dict(by_panel.options) == stored


def test_every_option_and_every_flow_error_has_a_case() -> None:
    """A new option or a new error key of the options flow needs a case here."""
    covered = {key for case in CASES for key in case}
    assert {spec.key for spec in options_schema.options()} <= covered
    strings = json.loads((Path(options_schema.__file__).parent / "strings.json").read_text("utf-8"))
    raised = {
        error for case in CASES for error in options_schema.validate_options(case, [])[1].values()
    }
    assert set(strings["options"]["error"]) <= raised
