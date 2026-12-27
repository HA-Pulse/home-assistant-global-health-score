"""The panel's settings for a HAGHS entry that is not loaded (setup error, setup retry, unloaded).

The settings are how a user repairs such an entry, so `haghs/options/get` and `haghs/options/set` work for every
existing, enabled HAGHS entry (a disabled one is `not_loaded`, `test_panel_options.py`). A save stores the options as
the options flow does in the same state and starts no setup of its own: a setup retry takes them at its next attempt,
an unloaded entry at its next reload.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed

from custom_components.haghs import options_schema
from custom_components.haghs.const import (
    _CONFIG_VERSION,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STORAGE_TYPE,
    DOMAIN,
)
from custom_components.haghs.coordinator import HaghsDataUpdateCoordinator
from custom_components.haghs.panel import action_log
from tests.test_panel import _patches
from tests.test_panel_options import OPTIONS, _client, _get, _set

STATES = {
    "not_loaded": ConfigEntryState.NOT_LOADED,
    "setup_error": ConfigEntryState.SETUP_ERROR,
    "setup_retry": ConfigEntryState.SETUP_RETRY,
}


@pytest.fixture(autouse=True)
def _measured() -> Iterator[None]:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


async def _entry_in(hass: HomeAssistant, state: str) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Home",
        data={CONF_STORAGE_TYPE: "ssd"},
        options={},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    if state == "not_loaded":
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        assert await hass.config_entries.async_unload(entry.entry_id)
    else:
        failure = RuntimeError("test") if state == "setup_error" else ConfigEntryNotReady("test")
        with patch.object(
            HaghsDataUpdateCoordinator, "async_config_entry_first_refresh", side_effect=failure
        ):
            await hass.config_entries.async_setup(entry.entry_id)
            await hass.async_block_till_done()
    assert entry.state is STATES[state]
    return entry


async def _retry(hass: HomeAssistant) -> None:
    """Let a pending setup retry run (it succeeds now)."""
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=5))
    await hass.async_block_till_done(wait_background_tasks=True)


@pytest.mark.parametrize("state", list(STATES))
async def test_settings_of_an_entry_that_is_not_loaded(
    hass: HomeAssistant, hass_ws_client, state: str
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _entry_in(hass, state)

    response = await _get(client, entry.entry_id)
    assert response["success"] is True
    OPTIONS.validate(response["result"])
    assert response["result"] == options_schema.options_payload(
        entry, options_schema.sorted_entries(hass.config_entries.async_entries())
    )

    response = await _set(client, entry.entry_id, {CONF_STALE_THRESHOLD_HOURS: 48})
    await hass.async_block_till_done()
    assert response["success"] is True
    OPTIONS.validate(response["result"])
    assert response["result"]["ok"] is True
    assert response["result"]["values"][CONF_STALE_THRESHOLD_HOURS] == 48
    assert entry.options[CONF_STALE_THRESHOLD_HOURS] == 48
    assert entry.state is STATES[state]  # no setup forced by the save
    (logged,) = hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id].entries()
    assert (logged["action"], logged["result"]) == ("options", "ok")
    assert logged["after"] == {CONF_STALE_THRESHOLD_HOURS: 48}

    # Refused input saves nothing in these states either.
    response = await _set(client, entry.entry_id, {CONF_CONDITIONAL_IGNORE_LABELS: ["away"]})
    assert response["result"]["ok"] is False
    assert response["result"]["errors"] == {
        CONF_CONDITIONAL_IGNORE_ENTITY: "conditional_ignore_incomplete"
    }
    assert entry.options[CONF_CONDITIONAL_IGNORE_LABELS] == []

    # The next setup takes the saved options: the retry of a setup retry, the user's reload otherwise.
    if state == "setup_retry":
        await _retry(hass)
    else:
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.settings["stale_threshold_hours"] == 48


@pytest.mark.parametrize("state", list(STATES))
@pytest.mark.parametrize(
    "changes",
    [{CONF_STALE_THRESHOLD_HOURS: 48}, {CONF_STALE_THRESHOLD_HOURS: 1.5}],
)
async def test_flow_and_panel_store_the_same_in_every_state(
    hass: HomeAssistant, hass_ws_client, state: str, changes: dict[str, Any]
) -> None:
    client = await _client(hass, hass_ws_client)
    by_flow = await _entry_in(hass, state)
    by_panel = await _entry_in(hass, state)
    entry_ids = [entry.entry_id for entry in hass.config_entries.async_entries()]
    shown = options_schema.panel_values(by_flow, entry_ids)
    submitted = {key: value for key, value in {**shown, **changes}.items() if value is not None}

    form = await hass.config_entries.options.async_init(by_flow.entry_id)
    flow_result = await hass.config_entries.options.async_configure(form["flow_id"], submitted)
    response = await _set(client, by_panel.entry_id, changes)
    await hass.async_block_till_done()

    if flow_result["type"] == FlowResultType.FORM:
        assert response["result"]["errors"] == flow_result["errors"]
    else:
        assert response["result"]["ok"] is True
    assert dict(by_panel.options) == dict(by_flow.options)
    assert by_panel.state is by_flow.state is STATES[state]
    if state == "setup_retry":
        await _retry(hass)
