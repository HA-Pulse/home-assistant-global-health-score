"""`haghs/options/set` after the review of the P5 prototype: a save during a reload that does not end is `busy`,
``null`` / ``""`` never resets a field to its default, and resending what the panel shows saves nothing."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import options_schema
from custom_components.haghs.const import (
    _CONFIG_VERSION,
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_BACKUP_OUTSIDE_HA,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_DB_SENSOR,
    CONF_IGNORE_PATTERNS,
    CONF_SHOW_PANEL_IN_SIDEBAR,
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STALE_WATCH_LABELS,
    CONF_STORAGE_TYPE,
    CONF_UPDATE_INTERVAL,
    DOMAIN,
)
from custom_components.haghs.panel import options_api
from tests.test_panel import _patches
from tests.test_panel_options import ERROR, OPTIONS, _client, _entry, _log, _set


@pytest.fixture(autouse=True)
def _measured() -> Iterator[None]:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


async def test_a_save_while_a_reload_does_not_end_is_busy(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    options = dict(entry.options)
    await entry.setup_lock.acquire()  # a setup or reload that does not end
    try:
        with patch.object(options_api, "RELOAD_WAIT_S", 0.01):
            response = await _set(client, entry.entry_id, {CONF_STALE_THRESHOLD_HOURS: 48})
    finally:
        entry.setup_lock.release()
    await hass.async_block_till_done()
    assert response["success"] is False
    assert response["error"] == {"code": "busy", "message": "busy"}
    ERROR.validate(response["error"])
    assert dict(entry.options) == options
    (logged,) = _log(hass, entry)
    assert (logged["action"], logged["result"], logged["error_code"]) == (
        "options",
        "refused",
        "busy",
    )


async def test_an_unchanged_value_during_a_reload_that_does_not_end_is_busy_too(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """Whether a save would change something is only known once the reload is done."""
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    await entry.setup_lock.acquire()
    try:
        with patch.object(options_api, "RELOAD_WAIT_S", 0.01):
            response = await _set(client, entry.entry_id, {CONF_STORAGE_TYPE: "ssd"})
    finally:
        entry.setup_lock.release()
    assert response["error"]["code"] == "busy"


@pytest.mark.parametrize(
    ("key", "empty"),
    [
        (CONF_STALE_THRESHOLD_HOURS, None),
        (CONF_UPDATE_INTERVAL, None),
        (CONF_UPDATE_INTERVAL, ""),
        (CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS, None),
        (CONF_STORAGE_TYPE, ""),
        (CONF_STORAGE_TYPE, None),
        (CONF_BACKUP_OUTSIDE_HA, None),
        (CONF_SHOW_PANEL_IN_SIDEBAR, None),
    ],
)
async def test_null_never_resets_a_field_to_its_default(
    hass: HomeAssistant, hass_ws_client, key: str, empty: Any
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry(
        hass,
        **{
            CONF_STALE_THRESHOLD_HOURS: 12,
            CONF_UPDATE_INTERVAL: 120,
            CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 3,
            CONF_BACKUP_OUTSIDE_HA: True,
            CONF_SHOW_PANEL_IN_SIDEBAR: False,
        },
    )
    options = dict(entry.options)
    stored = options_schema.panel_values(
        entry, [other.entry_id for other in hass.config_entries.async_entries()]
    )
    response = await _set(client, entry.entry_id, {key: empty, CONF_STALE_WATCH_LABELS: ["w"]})
    await hass.async_block_till_done()
    OPTIONS.validate(response["result"])
    assert response["result"] == {
        "format": "haghs-options/1",
        "ok": False,
        "values": stored,
        "errors": {key: "invalid_format"},
    }
    assert dict(entry.options) == options


@pytest.mark.parametrize(
    ("changes", "cleared"),
    [
        ({CONF_DB_SENSOR: ""}, {CONF_DB_SENSOR: None}),
        ({CONF_BACKUP_EXTERNAL_SENSOR: None}, {CONF_BACKUP_EXTERNAL_SENSOR: None}),
        ({CONF_IGNORE_PATTERNS: None}, {CONF_IGNORE_PATTERNS: []}),
        ({CONF_STALE_WATCH_LABELS: None}, {CONF_STALE_WATCH_LABELS: []}),
        (
            {CONF_CONDITIONAL_IGNORE_LABELS: None, CONF_CONDITIONAL_IGNORE_ENTITY: ""},
            {CONF_CONDITIONAL_IGNORE_LABELS: [], CONF_CONDITIONAL_IGNORE_ENTITY: None},
        ),
    ],
)
async def test_fields_that_can_be_empty_keep_clearing(
    hass: HomeAssistant, hass_ws_client, changes: dict[str, Any], cleared: dict[str, Any]
) -> None:
    """Nullable fields, and fields without a default (the conditional pair, the watch labels)."""
    client = await _client(hass, hass_ws_client)
    entry = await _entry(
        hass,
        **{
            CONF_DB_SENSOR: "sensor.db_size",
            CONF_BACKUP_EXTERNAL_SENSOR: "sensor.nas_last_backup",
            CONF_IGNORE_PATTERNS: ["sensor.temp_*"],
            CONF_STALE_WATCH_LABELS: ["watch"],
            CONF_CONDITIONAL_IGNORE_LABELS: ["away"],
            CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.vacation",
        },
    )
    response = await _set(client, entry.entry_id, changes)
    await hass.async_block_till_done()
    assert response["result"]["ok"] is True
    assert {key: entry.options[key] for key in cleared} == cleared


async def test_resending_what_the_panel_shows_saves_nothing_on_an_entry_without_options(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """The entry never went through the flow (options empty, values from data and defaults)."""
    client = await _client(hass, hass_ws_client)
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Home",
        data={CONF_STORAGE_TYPE: "emmc", CONF_DB_SENSOR: "sensor.db_size"},
        options={},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coordinator = entry.runtime_data

    for changes in (
        {CONF_STORAGE_TYPE: "emmc"},
        {CONF_DB_SENSOR: "sensor.db_size", CONF_STALE_THRESHOLD_HOURS: 24},
        {CONF_UPDATE_INTERVAL: 60.0},
    ):
        response = await _set(client, entry.entry_id, changes)
        await hass.async_block_till_done()
        assert response["result"]["ok"] is True
        assert response["result"]["errors"] == {}

    assert dict(entry.options) == {}
    assert entry.runtime_data is coordinator  # no reload
    assert _log(hass, entry) == []

    # A real change still saves everything, as the options flow does.
    response = await _set(client, entry.entry_id, {CONF_STORAGE_TYPE: "ssd"})
    await hass.async_block_till_done()
    assert response["result"]["ok"] is True
    assert entry.options[CONF_STORAGE_TYPE] == "ssd"
    assert entry.options[CONF_DB_SENSOR] == "sensor.db_size"
    assert entry.runtime_data is not coordinator
    assert len(_log(hass, entry)) == 1


def test_the_fields_that_cannot_be_emptied() -> None:
    """The fields `null` / `""` cannot empty: exactly those with a default that are not nullable."""
    assert {spec.key for spec in options_schema.options() if not options_api._clearable(spec)} == {
        CONF_STORAGE_TYPE,
        CONF_STALE_THRESHOLD_HOURS,
        CONF_UPDATE_INTERVAL,
        "zombie_grace_minutes",
        "battery_grace_minutes",
        CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
        CONF_BACKUP_OUTSIDE_HA,
        CONF_SHOW_PANEL_IN_SIDEBAR,
    }


@pytest.mark.parametrize("value", [None, "", 1, ["x"]])
async def test_a_key_that_is_no_option_is_base_whatever_its_value(
    hass: HomeAssistant, hass_ws_client, value: Any
) -> None:
    """An unknown key is refused before empty fields are dropped: also with null or "" it never passes unnoticed,
    and the valid change next to it is not saved either."""
    client = await _client(hass, hass_ws_client)
    entry = await _entry(hass)
    options = dict(entry.options)
    stored = options_schema.panel_values(
        entry, [other.entry_id for other in hass.config_entries.async_entries()]
    )
    response = await _set(
        client, entry.entry_id, {"no_such_option": value, CONF_STALE_THRESHOLD_HOURS: 48}
    )
    await hass.async_block_till_done()
    OPTIONS.validate(response["result"])
    assert response["result"] == {
        "format": "haghs-options/1",
        "ok": False,
        "values": stored,
        "errors": {"base": "invalid_format"},
    }
    assert dict(entry.options) == options
    (logged,) = _log(hass, entry)
    assert (logged["result"], logged["error_code"]) == ("refused", "invalid_format")


def test_check_changes_refuses_an_unknown_key_before_the_form() -> None:
    """Without a config entry or schema: the unknown key alone decides."""
    assert options_api.check_changes(None, {"no_such_option": None}, []) == (  # type: ignore[arg-type]
        None,
        {"base": "invalid_format"},
    )
