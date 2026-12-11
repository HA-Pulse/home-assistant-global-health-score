"""P7 while the action log cannot be read (Deniz 2026-12-11, condition of the P4 plan r2: "gilt auch für P7").

The four irreversible commands are refused with `log_unreadable` before their check, for every cause that leaves the
log unreadable in place: nothing is deleted, installed or backed up, nothing is logged and the file stays as it is.
The paths that finish a logged action later (`resolve_lost` on a snapshot, `ActionLog.resolve`,
`ActionLog.confirm_install`) never write into a blocked log either.
"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed

from custom_components.haghs.panel import actions
from custom_components.haghs.panel import actions_irreversible as irr
from tests.test_panel import _patches
from tests.test_panel_actions_api import ZOMBIE, _call, _setup
from tests.test_panel_actions_api_log_blocked import CAUSES, ON_DISK, REFUSED, _blocked, _files
from tests.test_panel_api import _client

COMMANDS = (
    ("delete_entity", {"entity_id": ZOMBIE, "confirm": "delete", "expected": "any"}),
    ("delete_entity", {"entity_id": ZOMBIE}),  # the preview too: the dialog says why at once
    ("delete_device", {"device_id": "any_device", "confirm": "delete", "expected": "any"}),
    (
        "install_update",
        {"entity_id": "update.zigbee_firmware", "version": "1.3.0", "confirm": True},
    ),
    ("install_update", {"entity_id": "update.home_assistant_core_update", "version": "2027.1.0"}),
    ("start_backup", {"confirm": True}),
    ("start_backup", {}),
)


@pytest.fixture
def storage_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    """The config directory in a temporary folder, so the file the log would read is really on disk."""
    hass.config.config_dir = str(tmp_path)
    folder = tmp_path / ".storage"
    folder.mkdir()
    return folder


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client, storage_dir: Path) -> Any:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield await _client(hass, hass_ws_client)


@pytest.mark.parametrize("cause", CAUSES)
async def test_the_irreversible_commands_are_refused_while_the_log_cannot_be_read(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    storage_dir: Path,
    client: Any,
    cause: str,
) -> None:
    entry = await _setup(hass)
    key = actions.action_log_key(entry.entry_id)
    started = Mock()
    hass.services.async_register("update", "install", started)
    hass.services.async_register("backup", "create_automatic", started)
    with _blocked(hass_storage, storage_dir, key, cause):
        stored = json.loads(json.dumps(hass_storage[key]))
        for command, params in COMMANDS:
            response = await _call(client, command, entry, **params)
            assert response["success"] is False, (command, params)
            assert response["error"] == REFUSED, (command, params)
        # A snapshot still answers; it finishes no logged action (resolve_lost) and writes nothing.
        await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
        assert (await client.receive_json())["success"] is True
        async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
        await hass.async_block_till_done()
    log = hass.data[actions.DATA_ACTION_LOGS][entry.entry_id]
    assert log.blocked is True
    assert log.entries() == []  # nothing logged
    assert er.async_get(hass).async_get(ZOMBIE) is not None  # nothing deleted
    started.assert_not_called()  # nothing installed, no backup started
    assert hass_storage[key] == stored  # the file is never written over
    assert (storage_dir / key).read_bytes() == ON_DISK
    assert _files(storage_dir, key) == [key]  # nor renamed


def _blocked_log(hass: HomeAssistant) -> actions.ActionLog:
    """A log that cannot be read in place, holding one entry of each kind the later paths would change."""
    log = actions.ActionLog(hass, "e")
    log._loaded = True
    log._save_blocked = True
    ts = (dt_util.utcnow() - timedelta(hours=1)).isoformat()
    log._entries = [
        {
            "id": "p",
            "ts": ts,
            "action": "install_update",
            "target": "update.gone",
            "result": "pending",
        },
        {"id": "b", "ts": ts, "action": "start_backup", "target": None, "result": "pending"},
        {
            "id": "u",
            "ts": ts,
            "action": "install_update",
            "target": "update.gone",
            "result": "unknown",
        },
    ]
    for record in log._entries:
        record.update(after=None, error_code=None)
    return log


async def test_a_blocked_log_is_never_saved_by_the_paths_that_finish_an_action(
    hass: HomeAssistant,
) -> None:
    log = _blocked_log(hass)
    before = json.loads(json.dumps(log.entries()))
    with patch.object(Store, "async_delay_save") as save:
        irr.resolve_lost(hass, "e", log)  # the snapshot path: changes nothing while blocked
        assert log.entries() == before
        log.resolve("p", "ok")
        log.confirm_install("u", after={"version": "2"})
        log.append({"id": "n", "ts": dt_util.utcnow().isoformat(), "result": "ok"})
    save.assert_not_called()
