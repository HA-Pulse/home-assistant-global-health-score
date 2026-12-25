"""The panel's WebSocket commands (SPEC D.1): admin only, each with the `entry_id` of a HAGHS entry. The one exception
is the dashboard card's read-only subscription (`card_api.py`), which every user of the score sensor may open.

This module holds the read commands of the shell (`haghs/panel/snapshot`, `haghs/panel/subscribe`), the entry
lookup every command uses (`async_entry_context`) and the registration list: each later package keeps its commands
in its own module (`PACKAGE_MODULES`, each exposing `COMMANDS`), so no package edits this file. The settings are
`options_api.py` (`haghs/options/get`, `haghs/options/set`; writes go through `actions.async_run_action`). A package
module that is not installed is skipped silently; a module that fails to import or has no `COMMANDS` is logged as an
error and skipped, so one broken package never takes the panel down.
"""

from __future__ import annotations

import importlib
import logging
import sys
from collections.abc import Callable
from dataclasses import dataclass
from types import ModuleType
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntry,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util.hass_dict import HassKey

from ..const import DOMAIN
from .actions import ActionLog, async_get_action_log
from .snapshot import ACTIONS, build_snapshot

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

_LOGGER = logging.getLogger(__name__)

# The modules of the later packages, in merge order (P3 history, P4 reversible actions, P5 settings, P6 export,
# P7 irreversible actions, Q8 bulk actions, v2.6 pauses, v2.6.1 restarts and the dashboard card). Each exposes `COMMANDS: tuple[Callable, ...]`.
PACKAGE_MODULES: tuple[str, ...] = (
    "history",
    "actions_api",
    "options_api",
    "export",
    "actions_irreversible",
    "actions_bulk",
    "actions_pause",
    "actions_restart",
    "card_api",
)


# The actions whose own command is registered (the snapshot's `actions_enabled`).
DATA_ENABLED_ACTIONS: HassKey[frozenset[str]] = HassKey(f"{DOMAIN}_panel_enabled_actions")


def enabled_actions(hass: HomeAssistant) -> frozenset[str]:
    """The actions of the package modules whose commands are registered in this process (none before)."""
    return hass.data.get(DATA_ENABLED_ACTIONS, frozenset())


def _command_action(command: Callable[..., Any]) -> str | None:
    """The action a registered command runs: the last part of its type (`haghs/action/ignore` -> `ignore`,
    `haghs/recalculate` -> `recalculate`), if the snapshot knows it and the command's module offers it (`ACTIONS`)."""
    command_type = getattr(command, "_ws_command", None)
    if not isinstance(command_type, str):
        return None
    action = command_type.rsplit("/", 1)[-1]
    offered = getattr(sys.modules.get(str(getattr(command, "__module__", ""))), "ACTIONS", ())
    return (
        action if action in ACTIONS and isinstance(offered, tuple) and action in offered else None
    )


def _haghs_entry(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> ConfigEntry | None:
    """The HAGHS entry of the message, or None after sending `not_found`."""
    entry = hass.config_entries.async_get_entry(msg["entry_id"])
    if entry is None or entry.domain != DOMAIN:
        connection.send_error(msg["id"], "not_found", "No HAGHS entry with this ID")
        return None
    return entry


def _loaded_coordinator(entry: ConfigEntry) -> HaghsDataUpdateCoordinator | None:
    """The entry's coordinator while the entry is loaded, else None."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    return getattr(entry, "runtime_data", None)


def _is_loaded(
    connection: websocket_api.ActiveConnection, msg: dict[str, Any], entry: ConfigEntry
) -> bool:
    """Whether the entry is loaded with its coordinator; sends `not_loaded` otherwise."""
    if _loaded_coordinator(entry) is None:
        connection.send_error(msg["id"], "not_loaded", "The HAGHS entry is not loaded")
        return False
    return True


@dataclass(frozen=True)
class EntryContext:
    """What a command works with: the entry, its coordinator (None only when not required loaded) and its log."""

    entry: ConfigEntry
    coordinator: HaghsDataUpdateCoordinator | None
    log: ActionLog


async def async_entry_context(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    *,
    require_loaded: bool = True,
) -> EntryContext | None:
    """The entry of `msg["entry_id"]` with its coordinator and action log, or None after sending the error.

    `not_found` for an unknown or foreign entry, `not_loaded` when the entry is not loaded (unless
    `require_loaded` is False, as for the subscription, which outlives reloads).
    """
    entry = _haghs_entry(hass, connection, msg)
    if entry is None:
        return None
    # The log before the loaded check: its first load awaits the disk, and the entry could unload meanwhile.
    log = await async_get_action_log(hass, entry.entry_id)
    if require_loaded and not _is_loaded(connection, msg, entry):
        return None
    return EntryContext(entry, _loaded_coordinator(entry), log)


@websocket_api.websocket_command(
    {vol.Required("type"): "haghs/panel/snapshot", vol.Required("entry_id"): str}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_snapshot(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Everything the panel draws, from the entry's last cycle (`haghs-snapshot/1`)."""
    context = await async_entry_context(hass, connection, msg)
    if context is None:
        return
    connection.send_result(
        msg["id"],
        build_snapshot(
            hass,
            context.entry,
            context.coordinator,
            context.log,
            enabled=actions_enabled(hass, context),
        ),
    )


def _loaded_package_modules() -> list[ModuleType]:
    """The package modules the registration imported (this runs in the event loop, so it never imports)."""
    found = (sys.modules.get(f"{__package__}.{name}") for name in PACKAGE_MODULES)
    return [module for module in found if module is not None]


def actions_enabled(hass: HomeAssistant, context: EntryContext) -> Callable[[str], bool]:
    """The snapshot's `actions_enabled`: an action is on when its own command registered in this process
    (`enabled_actions`, P4) and a loaded package module lists it in its `ACTIONS`.

    A module may narrow that per cycle with `enabled_actions(hass, context) -> Iterable[str]` (e.g. nothing can be
    deleted right now); one that fails there is logged and offers none of its actions, the others stay as they are.
    """
    registered = enabled_actions(hass)
    enabled: set[str] = set()
    for module in _loaded_package_modules():
        offered = set(getattr(module, "ACTIONS", ())) & registered
        narrow = getattr(module, "enabled_actions", None)
        if offered and narrow is not None:
            try:
                offered &= set(narrow(hass, context))
            except Exception:  # one package must not take the snapshot down
                _LOGGER.exception(
                    "HAGHS panel: package module %s could not tell its actions; none offered",
                    module.__name__,
                )
                offered = set()
        enabled |= offered
    return enabled.__contains__


class RevWatch:
    """Sends `{"rev": n}` after every new result of one entry, `{"rev": None}` while the entry is not loaded.

    Follows the entry across reloads: a reload replaces the coordinator, so the watch listens for the entry's state
    changes and moves to the new coordinator, sending its rev at once (also when the number happens to repeat).
    """

    def __init__(
        self,
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg_id: int,
        entry_id: str,
    ) -> None:
        self._hass = hass
        self._connection = connection
        self._msg_id = msg_id
        self._entry_id = entry_id
        self._coordinator: HaghsDataUpdateCoordinator | None = None
        self._remove_listener: CALLBACK_TYPE | None = None
        self._stop_signal: CALLBACK_TYPE | None = None
        self._sent = False
        self._last: int | None = None

    @callback
    def async_start(self) -> None:
        self._stop_signal = async_dispatcher_connect(
            self._hass, SIGNAL_CONFIG_ENTRY_CHANGED, self._async_entry_changed
        )
        self._async_follow()

    @callback
    def async_stop(self) -> None:
        """The panel unsubscribed or the connection closed."""
        if self._stop_signal is not None:
            self._stop_signal()
            self._stop_signal = None
        self._async_drop_listener()

    @callback
    def _followed_entry(self) -> ConfigEntry | None:
        return self._hass.config_entries.async_get_entry(self._entry_id)

    @callback
    def _event(self, rev: int | None) -> dict[str, Any]:
        """What a subscriber gets for the result `rev` (None: the entry is not loaded)."""
        return {"rev": rev}

    @callback
    def _async_drop_listener(self) -> None:
        if self._remove_listener is not None:
            self._remove_listener()
            self._remove_listener = None

    @callback
    def _async_follow(self) -> None:
        """Listen to the coordinator the entry has now (None while it is unloaded or removed)."""
        entry = self._followed_entry()
        coordinator = _loaded_coordinator(entry) if entry is not None else None
        if self._sent and coordinator is self._coordinator:
            return
        self._async_drop_listener()
        self._coordinator = coordinator
        if coordinator is None:
            self._async_send(None)
            return
        self._remove_listener = coordinator.async_add_listener(self._async_updated)
        self._async_send(coordinator.result_rev, always=True)

    @callback
    def _async_updated(self) -> None:
        if self._coordinator is not None:
            self._async_send(self._coordinator.result_rev)

    @callback
    def _async_entry_changed(self, _change: ConfigEntryChange, entry: ConfigEntry) -> None:
        if (
            entry.domain == DOMAIN
        ):  # another entry changes nothing here, unless the watch may move to it
            self._async_follow()

    @callback
    def _async_send(self, rev: int | None, *, always: bool = False) -> None:
        if self._sent and not always and rev == self._last:
            return
        self._sent = True
        self._last = rev
        self._connection.send_message(websocket_api.event_message(self._msg_id, self._event(rev)))


@websocket_api.websocket_command(
    {vol.Required("type"): "haghs/panel/subscribe", vol.Required("entry_id"): str}
)
@websocket_api.require_admin
@callback
def ws_subscribe(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Events `{"rev": n}` after every new result of the entry (the panel then reads the snapshot again).

    The first event follows at once. `{"rev": null}` means the entry is not loaded right now (a reload of the
    entry, e.g. after its options were saved); the subscription stays and continues with the new result.

    A callback, not an async response: the watch is in `connection.subscriptions` before anything else runs, so a
    connection that closes is always able to stop it (an awaited lookup would let the close come first and leave
    the watch running). It needs only the entry, not the action log.
    """
    entry = _haghs_entry(hass, connection, msg)
    if entry is None:
        return
    watch = RevWatch(hass, connection, msg["id"], entry.entry_id)
    connection.subscriptions[msg["id"]] = watch.async_stop
    connection.send_result(msg["id"])
    watch.async_start()


# P1b's read command (pinned by its test) and the shell's subscription (P2).
_COMMANDS: tuple[Callable[..., Any], ...] = (ws_snapshot,)
_SHELL_COMMANDS: tuple[Callable[..., Any], ...] = (ws_subscribe,)


def package_commands(modules: tuple[str, ...] = PACKAGE_MODULES) -> list[Callable[..., Any]]:
    """The `COMMANDS` of every installed package module, in list order. Imports: run it in the executor.

    A package module that is not there is skipped silently (its package is not shipped yet). One that is there
    but fails to import (also when it imports something missing) or has no `COMMANDS` is logged as an error with
    its traceback and skipped: the shell and the other packages keep working.
    """
    commands: list[Callable[..., Any]] = []
    for name in modules:
        module_name = f"{__package__}.{name}"
        try:
            module = importlib.import_module(f".{name}", __package__)
            found = list(module.COMMANDS)
        except Exception as err:  # any error of one package must not take the panel down
            if not (isinstance(err, ModuleNotFoundError) and err.name == module_name):
                _LOGGER.exception(
                    "HAGHS panel: package module %s failed to load; skipped", module_name
                )
            continue
        commands.extend(found)
    return commands


async def async_register_commands(hass: HomeAssistant) -> None:
    """Once per process: HA keeps a WebSocket command until it stops.

    Afterwards the snapshot's `actions_enabled` turns on each action whose own command registered.

    The package modules are imported in HA's import executor, never in the event loop (HA reports an import of a
    module not yet loaded there as a blocking call). A package command that cannot be registered (e.g. a handler
    without `websocket_command`) is logged and skipped like a module that fails to import.
    """
    for command in (*_COMMANDS, *_SHELL_COMMANDS):
        websocket_api.async_register_command(hass, command)
    # A package module that fails to import is logged and skipped there; the shell's own commands are in place.
    enabled: set[str] = set()
    for command in await hass.async_add_import_executor_job(package_commands):
        try:
            websocket_api.async_register_command(hass, command)
        except Exception:  # any error of one package must not take the panel down
            _LOGGER.exception(
                "HAGHS panel: command %s of package module %s could not be registered; skipped",
                getattr(command, "__qualname__", repr(command)),
                getattr(command, "__module__", "?"),
            )
            continue
        if (action := _command_action(command)) is not None:
            enabled.add(action)
    # An action is on in the snapshot once its own command is registered (P4 onwards).
    hass.data[DATA_ENABLED_ACTIONS] = frozenset(enabled)
