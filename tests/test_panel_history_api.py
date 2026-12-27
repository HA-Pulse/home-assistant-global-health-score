"""`haghs/history/list` and the history following a real entry (P3): admin only, days 7/30/365, readable while the
entry is not loaded, a move after a real cycle, a reload with other options marked as a setting, removed with its
entry; and the P3 must item (a) of the #278 review: a cancelled first registration is retried."""

from __future__ import annotations

import asyncio
import json
import logging
import sys
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, patch

import jsonschema
import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs import panel
from custom_components.haghs.panel import api, history, history_entry
from tests import panel_fixtures as pf
from tests.test_panel import _patches
from tests.test_panel_api import _client, _loaded_entry
from tests.test_panel_shell import _refresh
from tests.test_panel_shell_reload import _reload

SCHEMA = jsonschema.Draft202012Validator(
    json.loads((pf.SCHEMAS / "history" / "history.schema.json").read_text("utf-8"))
)


@pytest.fixture(autouse=True)
def _fixed_hardware() -> Any:
    """The same PSI and disk readings in every cycle of a test (setup, refreshes, reloads): a real CPU reading
    would move the score on a busy machine and record a move the test did not make; nor may a pillar time out
    there (an incomplete cycle is not recorded)."""
    from custom_components.haghs import coordinator as coordinator_module

    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk, patch.object(coordinator_module, "PILLAR_TIMEOUT", 3600.0):
        yield


async def _list(client: Any, entry_id: str, **params: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": "haghs/history/list", "entry_id": entry_id, **params})
    return await client.receive_json()


def _zombie(hass: HomeAssistant, entity_id: str) -> None:
    from homeassistant.helpers import entity_registry as er
    from homeassistant.util import dt as dt_util

    domain, object_id = entity_id.split(".", 1)
    er.async_get(hass).async_get_or_create(domain, "test", object_id, suggested_object_id=object_id)
    hass.states.async_set(entity_id, "unavailable")
    hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(hours=3)


def _started_hours_ago(hass: HomeAssistant, hours: float) -> None:
    """Home Assistant's start time as the coordinators read it (the history settles from there)."""
    from homeassistant.util import dt as dt_util

    from custom_components.haghs.const import DATA_BOOT_TIME, DOMAIN

    hass.data.setdefault(DOMAIN, {})[DATA_BOOT_TIME] = dt_util.utcnow() - timedelta(hours=hours)


async def test_the_entry_history_starts_with_the_setup_and_follows_every_cycle(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _started_hours_ago(hass, 5)  # an entry added long after the start: nothing settles any more
    client = await _client(hass, hass_ws_client)
    for index in range(5):
        hass.states.async_set(f"sensor.ok_{index}", "1")
    entry = await _loaded_entry(hass)
    response = await _list(client, entry.entry_id)
    assert response["success"] is True
    payload = response["result"]
    SCHEMA.validate(payload)
    assert (payload["days"], payload["moves"]) == (30, [])
    assert [point["global"] for point in payload["points"]] == [
        entry.runtime_data.data["global_score"]
    ]
    # A zombie appears; boot time is the setup here, so the grace window must pass first.
    entry.runtime_data.boot_time -= timedelta(hours=2)
    _zombie(hass, "sensor.garage_door")
    assert history_entry.DATA_HISTORY in hass.data
    await _refresh(hass, entry)
    payload = (await _list(client, entry.entry_id, days=7))["result"]
    SCHEMA.validate(payload)
    (move,) = payload["moves"]
    assert move["kind"] == "move"
    assert move["to"] < move["from"]
    assert "zombies" in [reason["source"] for reason in move["reasons"]]
    # A recalculation without a change is no move.
    await _refresh(hass, entry)
    assert len((await _list(client, entry.entry_id))["result"]["moves"]) == 1


async def test_reloads_with_other_options_mark_excluding_and_settings(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """Options saved reload the entry (no restart: Home Assistant's start time stays). A pattern that excludes a
    zombie is a rise by excluding; a longer zombie grace that lifts the score without excluding is a setting."""
    from homeassistant.util import dt as dt_util

    from custom_components.haghs.const import (
        CONF_IGNORE_PATTERNS,
        CONF_ZOMBIE_GRACE_MINUTES,
        DATA_BOOT_TIME,
        DOMAIN,
    )

    hass.data.setdefault(DOMAIN, {})[DATA_BOOT_TIME] = dt_util.utcnow() - timedelta(hours=5)
    client = await _client(hass, hass_ws_client)
    for index in range(5):
        hass.states.async_set(f"sensor.ok_{index}", "1")
    entry = await _loaded_entry(hass)
    _zombie(hass, "sensor.garage_door")
    await _refresh(hass, entry)
    hass.config_entries.async_update_entry(
        entry, options={CONF_IGNORE_PATTERNS: ["sensor.garage_*"]}
    )
    await _reload(hass, entry.entry_id)
    moves = (await _list(client, entry.entry_id))["result"]["moves"]
    assert [move["kind"] for move in moves] == ["move", "exclusion"]
    _zombie(hass, "sensor.porch_light")
    await _refresh(hass, entry)
    hass.config_entries.async_update_entry(
        entry,
        options={CONF_IGNORE_PATTERNS: ["sensor.garage_*"], CONF_ZOMBIE_GRACE_MINUTES: 600},
    )
    await _reload(hass, entry.entry_id)
    moves = (await _list(client, entry.entry_id))["result"]["moves"]
    assert [move["kind"] for move in moves] == ["move", "exclusion", "move", "setting"]
    assert moves[-1]["to"] > moves[-1]["from"]


async def test_the_list_works_while_the_entry_is_not_loaded(
    hass: HomeAssistant, hass_ws_client
) -> None:
    _started_hours_ago(hass, 5)
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)
    response = await _list(client, entry.entry_id, days=365)
    assert response["success"] is True
    assert len(response["result"]["points"]) == 1


@pytest.mark.parametrize("days", [1, 14, "30", None])
async def test_only_7_30_or_365_days(hass: HomeAssistant, hass_ws_client, days: Any) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    response = await _list(client, entry.entry_id, days=days)
    assert response["success"] is False
    assert response["error"]["code"] == "invalid_format"


async def test_admin_only_and_unknown_entries(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str
) -> None:
    reader = await _client(hass, hass_ws_client, hass_read_only_access_token)
    entry = await _loaded_entry(hass)
    assert (await _list(reader, entry.entry_id))["error"]["code"] == "unauthorized"
    admin = await _client(hass, hass_ws_client)
    assert (await _list(admin, "no_such_entry"))["error"]["code"] == "not_found"


async def test_the_history_goes_with_its_entry(
    hass: HomeAssistant, hass_ws_client, hass_storage
) -> None:
    await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    found = await history_entry.async_get_history(hass, entry.entry_id)
    await found.async_flush()
    assert history_entry.history_key(entry.entry_id) in hass_storage
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert history_entry.history_key(entry.entry_id) not in hass_storage
    assert entry.entry_id not in hass.data.get(history_entry.DATA_HISTORY, {})


async def test_a_deleted_entry_takes_its_history_file_even_without_the_module(
    hass: HomeAssistant, hass_storage
) -> None:
    """The entry never set up in this run (its setup failed), so the history module was never imported: deleting
    the entry still removes `haghs.history.<entry_id>` (RED: the hook was skipped and the file stayed; review
    round 1, finding 2)."""
    entry = pf_entry(hass)
    key = f"haghs.history.{entry.entry_id}"
    assert history_entry.history_key(entry.entry_id) == key
    hass_storage[key] = {
        "version": 1,
        "minor_version": 1,
        "key": key,
        "data": {"points": [], "moves": []},
    }
    with patch.dict(sys.modules):
        sys.modules.pop(history.__name__)
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()
        assert history.__name__ not in sys.modules
    assert key not in hass_storage


async def test_a_failing_remove_hook_is_logged_and_the_file_still_goes(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    """The broad except of `_async_package_hooks` on the remove path: the hook's error is logged with its
    traceback, and the direct removal still deletes `haghs.history.<entry_id>` (review round 2, item 5)."""
    entry = pf_entry(hass)
    key = history_entry.history_key(entry.entry_id)
    hass_storage[key] = {
        "version": 1,
        "minor_version": 1,
        "key": key,
        "data": {"points": [], "moves": []},
    }
    hook = AsyncMock(side_effect=RuntimeError("remove failed"))
    with patch.object(history, "async_remove_entry", hook):
        await panel.async_remove_entry_data(hass, entry)
    hook.assert_awaited_once_with(hass, entry.entry_id)
    (record,) = [
        r
        for r in caplog.records
        if "async_remove_entry of package module history failed" in r.getMessage()
    ]
    assert record.levelno == logging.ERROR
    assert record.exc_info is not None
    assert isinstance(record.exc_info[1], RuntimeError)
    assert key not in hass_storage


async def test_a_new_entry_right_after_the_start_waits_for_the_settling(
    hass: HomeAssistant, hass_ws_client, hass_storage
) -> None:
    """A new entry set up right after Home Assistant started: its first point waits until the settling windows
    are over (RED: the first result inside the grace became the first point; review round 2, item 1)."""
    _started_hours_ago(hass, 0)
    client = await _client(hass, hass_ws_client)
    for index in range(5):
        hass.states.async_set(f"sensor.ok_{index}", "1")
    entry = await _loaded_entry(hass)
    assert (await _list(client, entry.entry_id))["result"]["points"] == []
    entry.runtime_data.boot_time -= timedelta(hours=2)  # the windows are over
    await _refresh(hass, entry)
    payload = (await _list(client, entry.entry_id))["result"]
    assert [point["global"] for point in payload["points"]] == [
        entry.runtime_data.data["global_score"]
    ]
    assert payload["moves"] == []


async def test_a_failing_package_hook_never_stops_the_entry(
    hass: HomeAssistant, hass_ws_client, caplog: pytest.LogCaptureFixture
) -> None:
    await _client(hass, hass_ws_client)
    with patch.object(history, "async_setup_entry", AsyncMock(side_effect=RuntimeError("x"))):
        entry = await _loaded_entry(hass)
    assert entry.runtime_data is not None
    assert "async_setup_entry of package module history failed" in caplog.text


async def test_the_history_command_is_registered_by_the_package_list() -> None:
    assert history.COMMANDS == (history.ws_history_list,)
    assert history.ws_history_list in api.package_commands(("history",))


# --- Must item (a) of the #278 review --------------------------------------------------------------------------


async def test_a_cancelled_first_registration_is_retried_by_the_next_setup(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """A setup cancelled while the package modules import must not leave the package commands out until a
    restart: the next setup registers again."""
    await _client(hass, hass_ws_client)
    register = AsyncMock(side_effect=asyncio.CancelledError)
    with (
        patch.object(api, "async_register_commands", register),
        pytest.raises(asyncio.CancelledError),
    ):
        await panel.async_setup_panel(hass, pf_entry(hass))
    assert hass.data[panel.DATA_PANEL].commands_registered is False
    entry = await _loaded_entry(hass)
    assert hass.data[panel.DATA_PANEL].commands_registered is True
    client = await _client(hass, hass_ws_client)
    assert (await _list(client, entry.entry_id))["success"] is True


async def test_a_failing_registration_is_still_not_retried(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """Unchanged: an error (not a cancel) counts as done for this process."""
    await _client(hass, hass_ws_client)
    register = AsyncMock(side_effect=RuntimeError("broken"))
    with patch.object(api, "async_register_commands", register):
        with pytest.raises(RuntimeError):
            await panel.async_setup_panel(hass, pf_entry(hass))
        await _loaded_entry(hass)
    register.assert_awaited_once()


def pf_entry(hass: HomeAssistant) -> Any:
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.haghs.const import DOMAIN

    entry = MockConfigEntry(domain=DOMAIN, title="Cancelled", data={}, options={})
    entry.add_to_hass(hass)
    return entry


async def test_the_history_never_loads_the_action_log_itself(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """Setup, cycles and reloads leave the action log alone (a log of another shape or version is met by the panel's
    actions and their repairs, never by a setup); the list command loads it like every panel command does (RED with
    the log loaded by the history's setup: P4's and P5's tests found the log loaded before any action)."""
    from homeassistant.helpers import issue_registry as ir

    from custom_components.haghs.const import DOMAIN
    from custom_components.haghs.panel import action_log

    _started_hours_ago(hass, 5)
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    await _refresh(hass, entry)
    assert entry.entry_id in hass.data.get(history_entry.DATA_HISTORY, {})
    assert entry.entry_id not in hass.data.get(action_log.DATA_ACTION_LOGS, {})
    assert [
        key
        for (domain, key) in ir.async_get(hass).issues
        if domain == DOMAIN and key.startswith("action_log")
    ] == []
    assert (await _list(client, entry.entry_id))["success"] is True
    assert entry.entry_id in hass.data[action_log.DATA_ACTION_LOGS]
