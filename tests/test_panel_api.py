"""The panel's WebSocket command `haghs/panel/snapshot` (SPEC D.1): admin only, entry lookup, error codes, payload."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import jsonschema
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import panel
from custom_components.haghs.const import _CONFIG_VERSION, DOMAIN
from custom_components.haghs.panel import action_log, api
from tests import panel_fixtures as pf
from tests.test_panel import _patches


def _schema(kind: str):
    return jsonschema.Draft202012Validator(pf.load_schema(kind))


async def _client(hass: HomeAssistant, hass_ws_client, token: str | None = None) -> Any:
    client = await (hass_ws_client(hass) if token is None else hass_ws_client(hass, token))
    # http is real now (websocket_api needs it); frontend is not installable.
    hass.config.components.add("frontend")
    # The test client froze the router; the panel's static files are not what these tests are about.
    hass.http.async_register_static_paths = AsyncMock()
    return client


async def _loaded_entry(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Home",
        data={},
        options={},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    return entry


async def _ask(client: Any, entry_id: str) -> dict[str, Any]:
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry_id})
    return await client.receive_json()


async def test_admin_reads_the_snapshot_of_a_loaded_entry(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    response = await _ask(client, entry.entry_id)
    assert response["success"] is True
    snapshot = response["result"]
    _schema("snapshot").validate(snapshot)
    assert snapshot["format"] == "haghs-snapshot/1"
    assert snapshot["rev"] == entry.runtime_data.result_rev
    assert snapshot["scores"]["global"] == entry.runtime_data.data["global_score"]
    assert snapshot["actions_enabled"] == {
        **dict.fromkeys(("recalculate", "ignore", "unignore", "disable", "enable"), True),
        **dict.fromkeys(
            ("delete_entity", "delete_device", "install_update", "start_backup"), False
        ),
        **dict.fromkeys(("bulk", "pause", "resume", "ignore_restart", "count_restart"), True),
    }


async def test_a_user_without_admin_rights_is_refused(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str
) -> None:
    client = await _client(hass, hass_ws_client, hass_read_only_access_token)
    entry = await _loaded_entry(hass)
    response = await _ask(client, entry.entry_id)
    assert response["success"] is False
    assert response["error"]["code"] == "unauthorized"
    _schema("error").validate(
        {"code": response["error"]["code"], "message": response["error"]["message"]}
    )


async def test_unknown_and_foreign_entries_are_not_found(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    await _loaded_entry(hass)
    other = MockConfigEntry(domain="test_platform")
    other.add_to_hass(hass)
    for entry_id in ("no_such_entry", other.entry_id):
        response = await _ask(client, entry_id)
        assert response["success"] is False
        assert response["error"] == {"code": "not_found", "message": "No HAGHS entry with this ID"}
        _schema("error").validate(response["error"])


async def test_an_entry_that_is_not_loaded_says_so(hass: HomeAssistant, hass_ws_client) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert entry.state is ConfigEntryState.NOT_LOADED
    response = await _ask(client, entry.entry_id)
    assert response["error"] == {"code": "not_loaded", "message": "The HAGHS entry is not loaded"}
    _schema("error").validate(response["error"])


async def test_commands_survive_a_failing_static_path(hass: HomeAssistant, hass_ws_client) -> None:
    """The panel registration may fail (the score sensor still loads); the snapshot command is there anyway."""
    client = await _client(hass, hass_ws_client)
    hass.http.async_register_static_paths = AsyncMock(side_effect=RuntimeError("frozen router"))
    entry = await _loaded_entry(hass)
    response = await _ask(client, entry.entry_id)
    assert response["success"] is True


async def test_commands_are_registered_once_per_process(
    hass: HomeAssistant, hass_ws_client
) -> None:
    await _client(hass, hass_ws_client)
    with patch.object(panel.api, "async_register_commands") as register:
        await _loaded_entry(hass)
        await _loaded_entry(hass)
    register.assert_called_once_with(hass)
    assert hass.data[panel.DATA_PANEL].commands_registered is True
    assert api._COMMANDS == (api.ws_snapshot,)


async def test_the_action_log_is_one_per_entry_and_process(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """The snapshot reads the entry's action log, loaded once and kept across reads."""
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    assert (
        await action_log.async_get_action_log(hass, entry.entry_id) is log
    )  # one log per entry and process
    log.append(
        {
            "id": "1",
            "ts": dt_util.utcnow().isoformat(),
            "action": "ignore",
            "result": "ok",
            "target": "x",
        }
    )
    response = await _ask(client, entry.entry_id)
    assert response["success"] is True
    assert log.active_targets() == {"x"}


async def test_removing_the_entry_removes_its_action_log(
    hass: HomeAssistant, hass_ws_client
) -> None:
    await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    log.append(
        {"id": "1", "ts": dt_util.utcnow().isoformat(), "action": "recalculate", "result": "ok"}
    )
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.entry_id not in hass.data.get(action_log.DATA_ACTION_LOGS, {})
    fresh = action_log.ActionLog(hass, entry.entry_id)
    await fresh.async_load()
    assert fresh.entries() == []


async def test_a_removal_that_cannot_remove_the_log_still_removes_the_entry(
    hass: HomeAssistant, hass_ws_client, caplog
) -> None:
    from homeassistant.helpers import issue_registry as ir

    from custom_components.haghs.const import IssueIds, entry_issue_id

    await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    issue = entry_issue_id(IssueIds.BACKUP_MISSING, entry.entry_id)
    ir.async_create_issue(
        hass,
        DOMAIN,
        issue,
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="x",
    )
    with patch.object(panel, "async_remove_entry_data", AsyncMock(side_effect=OSError("disk"))):
        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()
    assert hass.config_entries.async_get_entry(entry.entry_id) is None
    assert ir.async_get(hass).async_get_issue(DOMAIN, issue) is None  # the rest of the removal ran
    record = next(
        r for r in caplog.records if "Could not remove the panel action log" in r.getMessage()
    )
    assert record.levelname == "WARNING"
    assert record.exc_info is not None


async def test_an_entry_unloading_while_the_log_loads_is_not_loaded(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)

    async def slow_load(hass_: HomeAssistant, entry_id: str) -> action_log.ActionLog:
        await hass_.config_entries.async_unload(entry_id)  # options saved meanwhile
        return action_log.ActionLog(hass_, entry_id)

    with patch.object(api, "async_get_action_log", side_effect=slow_load):
        response = await _ask(client, entry.entry_id)
    assert response["error"] == {"code": "not_loaded", "message": "The HAGHS entry is not loaded"}
