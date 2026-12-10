"""The panel's WebSocket commands (SPEC D.1): admin only, each with the `entry_id` of a HAGHS entry.

P1b registers the read command `haghs/panel/snapshot`; the write commands of later packages go through
`actions.async_run_action` and are added to `_COMMANDS` by their package.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback

from ..const import DOMAIN
from .actions import async_get_action_log
from .snapshot import build_snapshot


def _haghs_entry(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> ConfigEntry | None:
    """The HAGHS entry of the message, or None after sending `not_found`."""
    entry = hass.config_entries.async_get_entry(msg["entry_id"])
    if entry is None or entry.domain != DOMAIN:
        connection.send_error(msg["id"], "not_found", "No HAGHS entry with this ID")
        return None
    return entry


def _is_loaded(
    connection: websocket_api.ActiveConnection, msg: dict[str, Any], entry: ConfigEntry
) -> bool:
    """Whether the entry is loaded with its coordinator; sends `not_loaded` otherwise."""
    if entry.state is not ConfigEntryState.LOADED or getattr(entry, "runtime_data", None) is None:
        connection.send_error(msg["id"], "not_loaded", "The HAGHS entry is not loaded")
        return False
    return True


@websocket_api.websocket_command(
    {vol.Required("type"): "haghs/panel/snapshot", vol.Required("entry_id"): str}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_snapshot(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Everything the panel draws, from the entry's last cycle (`haghs-snapshot/1`)."""
    entry = _haghs_entry(hass, connection, msg)
    if entry is None:
        return
    # The log before the loaded check: its first load awaits the disk, and the entry could unload meanwhile.
    log = await async_get_action_log(hass, entry.entry_id)
    if not _is_loaded(connection, msg, entry):
        return
    connection.send_result(msg["id"], build_snapshot(hass, entry, entry.runtime_data, log))


_COMMANDS = (ws_snapshot,)


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Once per process: HA keeps a WebSocket command until it stops."""
    for command in _COMMANDS:
        websocket_api.async_register_command(hass, command)
