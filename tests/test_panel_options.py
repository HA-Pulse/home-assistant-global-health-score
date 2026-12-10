"""The panel's settings commands `haghs/options/get` and `haghs/options/set` (SPEC D.1, item 8).

Admin only, entry lookup and error codes as the snapshot command; a save goes through the write runner (action log)
and is stored as the options flow stores it, and the options flow and the panel refuse the same input with the same
error keys (`test_panel_options_flow_parity.py`).
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from typing import Any
from unittest.mock import AsyncMock, patch

import jsonschema
import pytest
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from pytest_homeassistant.common import MockConfigEntry, MockUser

from custom_components.haghs import options_schema
from custom_components.haghs.const import (
    _CONFIG_VERSION,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_CPU_SENSOR,
    CONF_DB_SENSOR,
    CONF_IGNORE_LABELS,
    CONF_IGNORED_INTEGRATION_ENTRIES,
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STORAGE_TYPE,
    CONF_UPDATE_INTERVAL,
    DOMAIN,
)
from custom_components.haghs.panel import actions, options_api
from tests import panel_fixtures as pf
from tests.test_panel import _patches

OPTIONS = jsonschema.Draft202012Validator(pf.load_schema("options"))
ERROR = jsonschema.Draft202012Validator(pf.load_schema("error"))


@pytest.fixture(autouse=True)
def _measured() -> Iterator[None]:
    """PSI and disk patched for every setup and for the reloads a save starts."""
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


async def _client(hass: HomeAssistant, hass_ws_client, token: str | None = None) -> Any:
    client = await (hass_ws_client(hass) if token is None else hass_ws_client(hass, token))
    hass.config.components.add("frontend")
    hass.http.async_register_static_paths = AsyncMock()
    # P2 registers every package's COMMANDS; until then the tests register them.
    for command in options_api.COMMANDS:
        websocket_api.async_register_command(hass, command)
    return client


async def _entry(hass: HomeAssistant, **options: Any) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Home",
        data={CONF_STORAGE_TYPE: "ssd"},
        options=options,
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def _get(client: Any, entry_id: str) -> dict[str, Any]:
    await client.send_json_auto_id({"type": "haghs/options/get", "entry_id": entry_id})
    return await client.receive_json()


async def _set(client: Any, entry_id: str, changes: dict[str, Any]) -> dict[str, Any]:
    await client.send_json_auto_id(
        {"type": "haghs/options/set", "entry_id": entry_id, "changes": changes}
    )
    return await client.receive_json()


def _stored(hass: HomeAssistant, entry: MockConfigEntry) -> dict[str, Any]:
    return options_schema.panel_values(
        entry, [other.entry_id for other in hass.config_entries.async_entries()]
    )


def _log(hass: HomeAssistant, entry: MockConfigEntry) -> list[dict[str, Any]]:
    return hass.data[actions.DATA_ACTION_LOGS][entry.entry_id].entries()


async def test_get_returns_the_options_form(hass: HomeAssistant, hass_ws_client) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass, **{CONF_STALE_THRESHOLD_HOURS: 12})
    response = await _get(client, entry.entry_id)
    assert response["success"] is True
    payload = response["result"]
    OPTIONS.validate(payload)
    assert payload == options_schema.options_payload(
        entry, options_schema.sorted_entries(hass.config_entries.async_entries())
    )
    assert payload["format"] == "haghs-options/1"
    assert payload["values"][CONF_STALE_THRESHOLD_HOURS] == 12
    assert payload["values"][CONF_STORAGE_TYPE] == "ssd"
    assert [section["id"] for section in payload["sections"]] == list(options_schema.SECTIONS)


async def test_set_saves_reloads_and_logs(
    hass: HomeAssistant, hass_ws_client, hass_admin_user: MockUser
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    old_coordinator = entry.runtime_data
    stored = _stored(hass, entry)

    response = await _set(client, entry.entry_id, {CONF_STALE_THRESHOLD_HOURS: 48})
    await hass.async_block_till_done()

    assert response["success"] is True
    result = response["result"]
    OPTIONS.validate(result)
    assert result == {
        "format": "haghs-options/1",
        "ok": True,
        "values": {**stored, CONF_STALE_THRESHOLD_HOURS: 48},
        "errors": {},
    }
    # Stored as the options flow stores a submitted form: every field, empty ones as None / []
    # (test_panel_options_flow_parity.py compares the two paths case by case).
    assert dict(entry.options) == {
        "backup_external_max_age_days": 8,
        "backup_external_sensor": None,
        "backup_outside_ha": False,
        "battery_grace_minutes": 60,
        "conditional_ignore_entity": None,
        "conditional_ignore_labels": [],
        "cpu_sensor": None,
        "db_sensor": None,
        "ignore_labels": [],
        "ignore_patterns": [],
        "ignored_integration_entries": [],
        "ram_sensor": None,
        "show_panel_in_sidebar": True,
        "stale_threshold_hours": 48,
        "stale_watch_labels": [],
        "storage_type": "ssd",
        "update_interval": 60,
        "zombie_grace_minutes": 5,
    }
    # The update listener reloaded the entry: a new coordinator with the new option.
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data is not old_coordinator
    assert entry.runtime_data.stale_threshold_hours == 48
    (logged,) = _log(hass, entry)
    assert logged["action"] == "options"
    assert logged["target"] is None
    assert logged["user_id"] == hass_admin_user.id
    assert logged["result"] == "ok"
    assert logged["error_code"] is None
    assert logged["before"] == {CONF_STALE_THRESHOLD_HOURS: 24}
    assert logged["after"] == {CONF_STALE_THRESHOLD_HOURS: 48}


async def test_set_without_a_change_saves_and_logs_nothing(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    assert (await _set(client, entry.entry_id, {CONF_STALE_THRESHOLD_HOURS: 36}))["result"]["ok"]
    await hass.async_block_till_done()
    coordinator = entry.runtime_data
    options = dict(entry.options)

    response = await _set(client, entry.entry_id, {CONF_STALE_THRESHOLD_HOURS: 36})
    await hass.async_block_till_done()

    OPTIONS.validate(response["result"])
    assert response["result"] == {
        "format": "haghs-options/1",
        "ok": True,
        "values": _stored(hass, entry),
        "errors": {},
    }
    assert dict(entry.options) == options
    assert entry.runtime_data is coordinator  # no reload
    assert len(_log(hass, entry)) == 1


async def test_clearing_a_field_stores_it_as_cleared(hass: HomeAssistant, hass_ws_client) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass, **{CONF_DB_SENSOR: "sensor.db_size", CONF_IGNORE_LABELS: ["x"]})
    response = await _set(client, entry.entry_id, {CONF_DB_SENSOR: None, CONF_IGNORE_LABELS: []})
    await hass.async_block_till_done()
    assert response["result"]["ok"] is True
    assert entry.options[CONF_DB_SENSOR] is None
    assert entry.options[CONF_IGNORE_LABELS] == []
    # A field with a default goes back to it when cleared, as an empty field of the form does.
    response = await _set(client, entry.entry_id, {CONF_UPDATE_INTERVAL: None})
    await hass.async_block_till_done()
    assert response["result"]["values"][CONF_UPDATE_INTERVAL] == 60


@pytest.mark.parametrize(
    ("changes", "errors"),
    [
        ({CONF_STALE_THRESHOLD_HOURS: "many"}, {CONF_STALE_THRESHOLD_HOURS: "invalid_format"}),
        ({CONF_STALE_THRESHOLD_HOURS: [24]}, {CONF_STALE_THRESHOLD_HOURS: "invalid_format"}),
        ({CONF_UPDATE_INTERVAL: {"s": 60}}, {CONF_UPDATE_INTERVAL: "invalid_format"}),
        ({CONF_IGNORE_LABELS: "ignore"}, {CONF_IGNORE_LABELS: "invalid_format"}),
        ({CONF_CPU_SENSOR: 5}, {CONF_CPU_SENSOR: "invalid_format"}),
        ({CONF_CPU_SENSOR: ["sensor.cpu"]}, {CONF_CPU_SENSOR: "invalid_format"}),
        ({CONF_STORAGE_TYPE: "floppy"}, {CONF_STORAGE_TYPE: "invalid_format"}),
        (
            {CONF_IGNORED_INTEGRATION_ENTRIES: ["gone"]},
            {CONF_IGNORED_INTEGRATION_ENTRIES: "invalid_format"},
        ),
        ({"no_such_option": 1}, {"base": "invalid_format"}),
        (
            {CONF_STALE_THRESHOLD_HOURS: "many", CONF_CPU_SENSOR: 5},
            {CONF_STALE_THRESHOLD_HOURS: "invalid_format", CONF_CPU_SENSOR: "invalid_format"},
        ),
    ],
)
async def test_wrong_types_are_refused_and_nothing_is_saved(
    hass: HomeAssistant, hass_ws_client, changes: dict[str, Any], errors: dict[str, str]
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    options = dict(entry.options)
    coordinator = entry.runtime_data
    stored = _stored(hass, entry)

    response = await _set(client, entry.entry_id, changes)
    await hass.async_block_till_done()

    assert response["success"] is True
    OPTIONS.validate(response["result"])
    assert response["result"] == {
        "format": "haghs-options/1",
        "ok": False,
        "values": stored,
        "errors": errors,
    }
    assert dict(entry.options) == options
    assert entry.runtime_data is coordinator
    (logged,) = _log(hass, entry)
    assert (logged["action"], logged["result"], logged["error_code"]) == (
        "options",
        "refused",
        "invalid_format",
    )
    assert logged["after"] is None


async def test_changes_that_are_not_a_dict_are_an_invalid_message(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    await client.send_json_auto_id(
        {"type": "haghs/options/set", "entry_id": entry.entry_id, "changes": [1]}
    )
    response = await client.receive_json()
    assert response["success"] is False
    assert response["error"]["code"] == "invalid_format"
    ERROR.validate(response["error"])


async def test_the_conditional_pair_saves_only_together(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    incomplete = {CONF_CONDITIONAL_IGNORE_ENTITY: "conditional_ignore_incomplete"}

    for alone in (
        {CONF_CONDITIONAL_IGNORE_LABELS: ["away"]},
        {CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.vacation"},
    ):
        response = await _set(client, entry.entry_id, alone)
        await hass.async_block_till_done()
        assert response["result"]["ok"] is False
        assert response["result"]["errors"] == incomplete
        assert entry.options.get(CONF_CONDITIONAL_IGNORE_LABELS, []) == []
        assert entry.options.get(CONF_CONDITIONAL_IGNORE_ENTITY) is None

    both = {
        CONF_CONDITIONAL_IGNORE_LABELS: ["away"],
        CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.vacation",
    }
    response = await _set(client, entry.entry_id, both)
    await hass.async_block_till_done()
    assert response["result"]["ok"] is True
    assert {key: entry.options[key] for key in both} == both

    # Clearing one half alone is refused as well; clearing both saves.
    response = await _set(client, entry.entry_id, {CONF_CONDITIONAL_IGNORE_LABELS: []})
    await hass.async_block_till_done()
    assert response["result"]["errors"] == incomplete
    assert {key: entry.options[key] for key in both} == both
    response = await _set(
        client,
        entry.entry_id,
        {CONF_CONDITIONAL_IGNORE_LABELS: [], CONF_CONDITIONAL_IGNORE_ENTITY: None},
    )
    await hass.async_block_till_done()
    assert response["result"]["ok"] is True
    assert entry.options[CONF_CONDITIONAL_IGNORE_LABELS] == []
    assert entry.options[CONF_CONDITIONAL_IGNORE_ENTITY] is None
    assert [logged["result"] for logged in _log(hass, entry)] == [
        "refused",
        "refused",
        "ok",
        "refused",
        "ok",
    ]


@pytest.mark.parametrize(
    "message",
    [
        {"type": "haghs/options/get"},
        {"type": "haghs/options/set", "changes": {CONF_STALE_THRESHOLD_HOURS: 48}},
    ],
)
async def test_a_user_without_admin_rights_is_refused(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    message: dict[str, Any],
) -> None:
    client = await _client(hass, hass_ws_client, hass_read_only_access_token)
    entry = await _entry(hass)
    options = dict(entry.options)
    await client.send_json_auto_id({**message, "entry_id": entry.entry_id})
    response = await client.receive_json()
    assert response["success"] is False
    assert response["error"]["code"] == "unauthorized"
    ERROR.validate(response["error"])
    assert dict(entry.options) == options
    assert entry.entry_id not in hass.data.get(actions.DATA_ACTION_LOGS, {})  # nothing logged


@pytest.mark.parametrize(
    "message",
    [
        {"type": "haghs/options/get"},
        {"type": "haghs/options/set", "changes": {CONF_STALE_THRESHOLD_HOURS: 48}},
    ],
)
async def test_unknown_and_foreign_entries_are_not_found(
    hass: HomeAssistant, hass_ws_client, message: dict[str, Any]
) -> None:
    client = await _client(hass, hass_ws_client)
    await _entry(hass)
    other = MockConfigEntry(domain="test_platform")
    other.add_to_hass(hass)
    for entry_id in ("no_such_entry", other.entry_id):
        await client.send_json_auto_id({**message, "entry_id": entry_id})
        response = await client.receive_json()
        assert response["error"] == {"code": "not_found", "message": "No HAGHS entry with this ID"}
        ERROR.validate(response["error"])


@pytest.mark.parametrize(
    "message",
    [
        {"type": "haghs/options/get"},
        {"type": "haghs/options/set", "changes": {CONF_STALE_THRESHOLD_HOURS: 48}},
    ],
)
async def test_a_disabled_entry_is_not_loaded(
    hass: HomeAssistant, hass_ws_client, message: dict[str, Any]
) -> None:
    """Home Assistant offers no options for a disabled entry either (its row shows "Enable")."""
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    assert await hass.config_entries.async_set_disabled_by(entry.entry_id, ConfigEntryDisabler.USER)
    await hass.async_block_till_done()
    options = dict(entry.options)
    await client.send_json_auto_id({**message, "entry_id": entry.entry_id})
    response = await client.receive_json()
    assert response["error"] == {"code": "not_loaded", "message": "The HAGHS entry is disabled"}
    ERROR.validate(response["error"])
    assert dict(entry.options) == options
    assert entry.entry_id not in hass.data.get(actions.DATA_ACTION_LOGS, {})  # nothing logged


async def test_a_change_during_a_reload_waits_for_it(hass: HomeAssistant, hass_ws_client) -> None:
    """The next field the user changes while the last save still reloads the entry: saved after the reload."""
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    await entry.setup_lock.acquire()  # a reload in progress
    try:
        await client.send_json_auto_id(
            {
                "type": "haghs/options/set",
                "entry_id": entry.entry_id,
                "changes": {CONF_STALE_THRESHOLD_HOURS: 72},
            }
        )
        receiving = asyncio.ensure_future(client.receive_json())
        await asyncio.sleep(0.05)
        assert not receiving.done()
        assert CONF_STALE_THRESHOLD_HOURS not in entry.options
    finally:
        entry.setup_lock.release()
    response = await receiving
    await hass.async_block_till_done()
    assert response["result"]["ok"] is True
    assert entry.options[CONF_STALE_THRESHOLD_HOURS] == 72


async def test_a_reload_that_does_not_end_is_waited_for_only_so_long(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    await entry.setup_lock.acquire()
    try:
        with patch.object(options_api, "RELOAD_WAIT_S", 0.01):
            response = await _get(client, entry.entry_id)
    finally:
        entry.setup_lock.release()
    assert response["success"] is True  # still loaded: the command answers after the wait
    OPTIONS.validate(response["result"])


async def test_a_save_home_assistant_refuses_is_logged_and_reported(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    options = dict(entry.options)
    with patch.object(
        hass.config_entries, "async_update_entry", side_effect=HomeAssistantError("read only")
    ):
        response = await _set(client, entry.entry_id, {CONF_STALE_THRESHOLD_HOURS: 48})
    assert response["success"] is False
    assert response["error"] == {"code": "ha_refused", "message": "read only"}
    ERROR.validate(response["error"])
    assert dict(entry.options) == options
    (logged,) = _log(hass, entry)
    assert (logged["result"], logged["error_code"]) == ("refused", "ha_refused")


async def test_a_second_write_while_one_runs_is_busy(hass: HomeAssistant, hass_ws_client) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    writes = actions._writes(hass, entry.entry_id)
    async with writes.lock:
        response = await _set(client, entry.entry_id, {CONF_STALE_THRESHOLD_HOURS: 48})
    assert response["error"] == {"code": "busy", "message": "busy"}
    assert CONF_STALE_THRESHOLD_HOURS not in entry.options


async def test_backup_sensor_of_the_wrong_domain_keeps_the_flow_error_key(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    response = await _set(client, entry.entry_id, {CONF_BACKUP_EXTERNAL_SENSOR: "switch.nas"})
    assert response["result"]["errors"] == {CONF_BACKUP_EXTERNAL_SENSOR: "invalid_backup_sensor"}
