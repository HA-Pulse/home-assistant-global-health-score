"""The panel shell (P2): the subscription `haghs/panel/subscribe`, the public entry lookup, the command registration
list of the later packages, and two carried-over fixes of the cycle facts (start deferral, unrounded hardware)."""

from __future__ import annotations

import asyncio
import logging
import sys
from types import ModuleType
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
import voluptuous as vol
from homeassistant.components import frontend, websocket_api
from homeassistant.components.websocket_api.connection import ActiveConnection
from homeassistant.core import HomeAssistant, callback
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import panel
from custom_components.haghs.checks.base import Context
from custom_components.haghs.checks.hardware.psi import Psi
from custom_components.haghs.checks.zombies import ZombiesCheck
from custom_components.haghs.const import DOMAIN
from custom_components.haghs.panel import (
    actions_api,
    actions_bulk,
    actions_irreversible,
    actions_pause,
    actions_restart,
    api,
    card_api,
    export,
    history,
    options_api,
    snapshot,
)
from tests import panel_fixtures as pf
from tests.factories import CURRENT
from tests.one_check import HaghsDataUpdateCoordinator
from tests.test_panel import _patches
from tests.test_panel_api import _client, _loaded_entry


async def _subscribe(client: Any, entry_id: str) -> int:
    await client.send_json_auto_id({"type": "haghs/panel/subscribe", "entry_id": entry_id})
    response = await client.receive_json()
    assert response["success"] is True, response
    assert response["result"] is None
    return response["id"]


async def _event(client: Any, sub_id: int) -> dict[str, Any]:
    message = await client.receive_json()
    assert (message["type"], message["id"]) == ("event", sub_id), message
    return message["event"]


def _watches(coord: HaghsDataUpdateCoordinator) -> int:
    """The panel subscriptions listening to this coordinator."""
    return sum(
        isinstance(getattr(update, "__self__", None), api.RevWatch)
        for update, _context in coord._listeners.values()
    )


async def _refresh(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        await entry.runtime_data.async_refresh()
        await hass.async_block_till_done()


# --- haghs/panel/subscribe -----------------------------------------------------------------------------------


async def test_subscribe_sends_the_rev_at_once_and_after_every_result(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    sub_id = await _subscribe(client, entry.entry_id)
    coord = entry.runtime_data
    assert await _event(client, sub_id) == {"rev": coord.result_rev}
    before = coord.result_rev
    await _refresh(hass, entry)
    assert coord.result_rev == before + 1
    assert await _event(client, sub_id) == {"rev": before + 1}


async def test_unsubscribing_removes_the_listener(hass: HomeAssistant, hass_ws_client) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    coord = entry.runtime_data
    sub_id = await _subscribe(client, entry.entry_id)
    await _event(client, sub_id)
    assert _watches(coord) == 1
    await client.send_json_auto_id({"type": "unsubscribe_events", "subscription": sub_id})
    assert (await client.receive_json())["success"] is True
    assert _watches(coord) == 0
    await _refresh(hass, entry)
    # No event after the unsubscribe: the next message is the answer to the next command.
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    answer = await client.receive_json()
    assert answer["type"] == "result"
    assert answer["result"]["rev"] == coord.result_rev


async def test_subscribe_is_for_admins_only(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str
) -> None:
    client = await _client(hass, hass_ws_client, hass_read_only_access_token)
    entry = await _loaded_entry(hass)
    await client.send_json_auto_id({"type": "haghs/panel/subscribe", "entry_id": entry.entry_id})
    response = await client.receive_json()
    assert response["success"] is False
    assert response["error"]["code"] == "unauthorized"


async def test_subscribe_to_an_unknown_entry_is_not_found(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    await _loaded_entry(hass)
    await client.send_json_auto_id({"type": "haghs/panel/subscribe", "entry_id": "nope"})
    response = await client.receive_json()
    assert response["error"] == {"code": "not_found", "message": "No HAGHS entry with this ID"}


async def test_subscribe_to_an_unloaded_entry_waits_for_its_setup(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    sub_id = await _subscribe(client, entry.entry_id)
    assert await _event(client, sub_id) == {"rev": None}
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    assert await _event(client, sub_id) == {"rev": entry.runtime_data.result_rev}


async def test_a_subscription_survives_a_reload_of_its_entry(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """Saving options reloads the entry: the panel learns it (rev None) and then gets the new coordinator's rev,
    even when that number equals the old one."""
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    sub_id = await _subscribe(client, entry.entry_id)
    old = entry.runtime_data
    assert await _event(client, sub_id) == {"rev": old.result_rev}
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    new = entry.runtime_data
    assert new is not old
    assert new.result_rev == old.result_rev  # both made one result: the number repeats
    assert await _event(client, sub_id) == {"rev": None}
    assert await _event(client, sub_id) == {"rev": new.result_rev}
    assert (_watches(old), _watches(new)) == (0, 1)
    await _refresh(hass, entry)
    assert await _event(client, sub_id) == {"rev": new.result_rev}


async def test_closing_the_connection_ends_the_subscription(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    coord = entry.runtime_data
    sub_id = await _subscribe(client, entry.entry_id)
    await _event(client, sub_id)
    assert _watches(coord) == 1
    await client.close()
    await hass.async_block_till_done()
    assert _watches(coord) == 0


async def test_a_connection_closed_right_after_subscribing_leaves_no_watch(
    hass: HomeAssistant, hass_ws_client, hass_admin_user
) -> None:
    """HA closes the connection while the command would wait for the disk: the watch is already stoppable, so the
    close stops it (RED while the subscription awaited the action log and started its watch after the close)."""
    await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    coord = entry.runtime_data
    send = Mock(return_value=None)
    connection = ActiveConnection(
        logging.getLogger(__name__), hass, send, hass_admin_user, None, None
    )
    loaded = asyncio.Event()

    async def slow_log(*_args: Any) -> Mock:
        await loaded.wait()  # the first load of an action log reads the disk
        return Mock()

    msg = {"id": 7, "type": "haghs/panel/subscribe", "entry_id": entry.entry_id}
    with patch.object(api, "async_get_action_log", Mock(side_effect=slow_log)):
        api.ws_subscribe(hass, connection, msg)
        connection.async_handle_close()
        loaded.set()
        await hass.async_block_till_done()
    assert _watches(coord) == 0
    assert connection.subscriptions == {}
    await _refresh(hass, entry)
    assert _watches(coord) == 0


async def test_the_watch_drops_its_listener_when_the_entry_unloads(
    hass: HomeAssistant, hass_ws_client
) -> None:
    client = await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    coord = entry.runtime_data
    sub_id = await _subscribe(client, entry.entry_id)
    await _event(client, sub_id)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert await _event(client, sub_id) == {"rev": None}
    assert _watches(coord) == 0


# --- async_entry_context ---------------------------------------------------------------------------------------


async def test_entry_context_of_a_loaded_entry(hass: HomeAssistant, hass_ws_client) -> None:
    await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    connection = Mock()
    context = await api.async_entry_context(hass, connection, {"id": 1, "entry_id": entry.entry_id})
    assert context is not None
    assert (context.entry, context.coordinator) == (entry, entry.runtime_data)
    assert context.log is await api.async_get_action_log(hass, entry.entry_id)
    connection.send_error.assert_not_called()


async def test_entry_context_errors(hass: HomeAssistant, hass_ws_client) -> None:
    await _client(hass, hass_ws_client)
    entry = await _loaded_entry(hass)
    connection = Mock()
    assert await api.async_entry_context(hass, connection, {"id": 1, "entry_id": "nope"}) is None
    connection.send_error.assert_called_once_with(1, "not_found", "No HAGHS entry with this ID")
    assert await hass.config_entries.async_unload(entry.entry_id)
    connection = Mock()
    msg = {"id": 2, "entry_id": entry.entry_id}
    assert await api.async_entry_context(hass, connection, msg) is None
    connection.send_error.assert_called_once_with(2, "not_loaded", "The HAGHS entry is not loaded")
    connection = Mock()
    context = await api.async_entry_context(hass, connection, msg, require_loaded=False)
    assert context is not None
    assert (context.entry, context.coordinator) == (entry, None)
    connection.send_error.assert_not_called()


# --- Registration list of the packages -------------------------------------------------------------------------


def test_the_package_list_is_the_one_of_the_conventions() -> None:
    assert api.PACKAGE_MODULES == (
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


def test_missing_package_modules_are_skipped() -> None:
    assert api.package_commands(("no_such_package_module",)) == []


def test_an_installed_package_module_adds_its_commands() -> None:
    first, second = Mock(), Mock()
    module = ModuleType(f"{api.__package__}.history")
    module.COMMANDS = (first, second)
    with patch.dict(sys.modules, {module.__name__: module}):
        assert api.package_commands(("history", "no_such_package_module")) == [first, second]


def _package_errors(caplog: pytest.LogCaptureFixture) -> list[tuple[str, type | None]]:
    """The ERROR records of the package loop: (message, exception type of the logged traceback)."""
    return [
        (record.getMessage(), record.exc_info[0] if record.exc_info else None)
        for record in caplog.records
        if record.name == api.__name__ and record.levelno == logging.ERROR
    ]


def test_a_package_module_importing_something_missing_is_logged_and_skipped(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Not silent like a package that is not there: its own import failed, so it is an error with traceback."""
    first = Mock()
    working = ModuleType(f"{api.__package__}.actions_api")
    working.COMMANDS = (first,)
    missing = ModuleNotFoundError("No module named 'somelib'", name="somelib")

    def import_module(name: str, package: str | None = None) -> ModuleType:
        if name == ".history":
            raise missing
        return working

    with patch.object(api.importlib, "import_module", Mock(side_effect=import_module)):
        assert api.package_commands(("history", "actions_api")) == [first]
    assert _package_errors(caplog) == [
        (
            f"HAGHS panel: package module {api.__package__}.history failed to load; skipped",
            ModuleNotFoundError,
        )
    ]


@pytest.mark.parametrize("error", [SyntaxError("broken"), RuntimeError("broken"), ImportError("x")])
def test_any_other_import_error_of_a_package_module_is_logged_and_skipped(
    error: Exception, caplog: pytest.LogCaptureFixture
) -> None:
    with patch.object(api.importlib, "import_module", Mock(side_effect=error)):
        assert api.package_commands(("history",)) == []
    assert _package_errors(caplog) == [
        (
            f"HAGHS panel: package module {api.__package__}.history failed to load; skipped",
            type(error),
        )
    ]


def test_a_package_module_without_commands_is_logged_and_skipped(
    caplog: pytest.LogCaptureFixture,
) -> None:
    module = ModuleType(f"{api.__package__}.export")
    with patch.dict(sys.modules, {module.__name__: module}):
        assert api.package_commands(("export",)) == []
    assert _package_errors(caplog) == [
        (
            f"HAGHS panel: package module {api.__package__}.export failed to load; skipped",
            AttributeError,
        )
    ]


def test_a_package_module_that_is_not_there_is_skipped_without_a_log(
    caplog: pytest.LogCaptureFixture,
) -> None:
    assert api.package_commands(("no_such_package_module",)) == []
    assert _package_errors(caplog) == []


async def test_register_imports_the_packages_in_the_import_executor(hass: HomeAssistant) -> None:
    """Never in the event loop: HA reports an import of a module not loaded yet there as a blocking call."""
    package_command = Mock()
    register = Mock(return_value=None)
    importer = AsyncMock(return_value=[package_command])
    with (
        patch.object(hass, "async_add_import_executor_job", importer),
        patch.object(api.websocket_api, "async_register_command", register),
        patch.object(api.importlib, "import_module", Mock(side_effect=AssertionError("in loop"))),
    ):
        await api.async_register_commands(hass)
    importer.assert_awaited_once_with(api.package_commands)
    assert [call.args for call in register.call_args_list] == [
        (hass, api.ws_snapshot),
        (hass, api.ws_subscribe),
        (hass, package_command),
    ]


async def test_register_runs_the_real_imports_in_the_executor(hass: HomeAssistant) -> None:
    """With the real executor: the shell's commands, then the package modules shipped so far (P3 history, P4
    actions, P5 settings, P6 export, P7 delete, install, back up), in the order of `api.PACKAGE_MODULES`."""
    register = Mock(return_value=None)
    importer = Mock(wraps=hass.async_add_import_executor_job)
    with (
        patch.object(hass, "async_add_import_executor_job", importer),
        patch.object(api.websocket_api, "async_register_command", register),
    ):
        await api.async_register_commands(hass)
    importer.assert_called_once_with(api.package_commands)
    assert [call.args for call in register.call_args_list] == [
        (hass, api.ws_snapshot),
        (hass, api.ws_subscribe),
        (hass, history.ws_history_list),
        (hass, actions_api.ws_recalculate),
        (hass, actions_api.ws_ignore),
        (hass, actions_api.ws_unignore),
        (hass, actions_api.ws_disable),
        (hass, actions_api.ws_enable),
        (hass, options_api.ws_options_get),
        (hass, options_api.ws_options_set),
        (hass, export.ws_report),
        (hass, export.ws_zombies_csv),
        (hass, actions_irreversible.ws_delete_entity),
        (hass, actions_irreversible.ws_delete_device),
        (hass, actions_irreversible.ws_install_update),
        (hass, actions_irreversible.ws_start_backup),
        (hass, actions_bulk.ws_bulk_preview),
        (hass, actions_bulk.ws_bulk),
        (hass, actions_pause.ws_pause),
        (hass, actions_pause.ws_resume),
        (hass, actions_restart.ws_ignore_restart),
        (hass, actions_restart.ws_count_restart),
        (hass, card_api.ws_card_subscribe),
    ]


async def test_a_broken_package_module_is_skipped_and_the_rest_registers(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """One broken package never takes the shell or the other packages along."""
    register = Mock(return_value=None)
    working_command = Mock()
    working = ModuleType(f"{api.__package__}.actions_api")
    working.COMMANDS = (working_command,)

    def import_module(name: str, package: str | None = None) -> ModuleType:
        if name == ".history":
            raise ImportError("cannot import name 'x' from 'somelib'")
        if name == ".actions_api":
            return working
        raise ModuleNotFoundError(f"No module named {package}{name}", name=f"{package}{name}")

    with (
        patch.object(api.importlib, "import_module", Mock(side_effect=import_module)),
        patch.object(api.websocket_api, "async_register_command", register),
    ):
        await api.async_register_commands(hass)
    assert [call.args[1] for call in register.call_args_list] == [
        api.ws_snapshot,
        api.ws_subscribe,
        working_command,
    ]
    assert _package_errors(caplog) == [
        (
            f"HAGHS panel: package module {api.__package__}.history failed to load; skipped",
            ImportError,
        )
    ]


async def test_a_broken_package_module_keeps_the_panel_and_is_tried_once(
    hass: HomeAssistant, hass_ws_client, caplog: pytest.LogCaptureFixture
) -> None:
    """The panel, its static path and the shell's commands register; a second entry does not import again."""
    client = await _client(hass, hass_ws_client)
    seen: list[str] = []

    def import_module(name: str, package: str | None = None) -> ModuleType:
        seen.append(name)
        if name == ".history":
            raise SyntaxError("broken")
        raise ModuleNotFoundError(f"No module named {package}{name}", name=f"{package}{name}")

    with patch.object(api, "importlib", Mock(import_module=Mock(side_effect=import_module))):
        entry = await _loaded_entry(hass)
        await _loaded_entry(hass)
    state = hass.data[panel.DATA_PANEL]
    assert (state.registered, state.static_registered, state.commands_registered) == (
        True,
        True,
        True,
    )
    assert panel.PANEL_URL_PATH in hass.data[frontend.DATA_PANELS]
    assert seen == [f".{name}" for name in api.PACKAGE_MODULES]  # once, not per entry
    assert _package_errors(caplog) == [
        (
            f"HAGHS panel: package module {api.__package__}.history failed to load; skipped",
            SyntaxError,
        )
    ]
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    assert (await client.receive_json())["success"] is True
    sub_id = await _subscribe(client, entry.entry_id)
    assert await _event(client, sub_id) == {"rev": entry.runtime_data.result_rev}


def _unregistrable_handler(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    """A package handler that lacks `websocket_command`: HA cannot register it."""


@websocket_api.websocket_command({vol.Required("type"): "haghs/test/working"})
@callback
def _working_handler(hass: HomeAssistant, connection: Any, msg: dict[str, Any]) -> None:
    connection.send_result(msg["id"], "ok")


def _package_with(*commands: Any) -> Mock:
    """`importlib` for api: `history` holds these commands, every other package module is not there."""
    module = ModuleType(f"{api.__package__}.history")
    module.COMMANDS = commands

    def import_module(name: str, package: str | None = None) -> ModuleType:
        if name == ".history":
            return module
        raise ModuleNotFoundError(f"No module named {package}{name}", name=f"{package}{name}")

    return Mock(import_module=Mock(side_effect=import_module))


_UNREGISTRABLE = (
    f"HAGHS panel: command {_unregistrable_handler.__qualname__} of package module "
    f"{_unregistrable_handler.__module__} could not be registered; skipped"
)


async def test_a_package_command_that_cannot_register_is_logged_and_skipped(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """The commands before and after it still register (RED while one bad handler ended the loop)."""
    with patch.object(api, "importlib", _package_with(_unregistrable_handler, _working_handler)):
        await api.async_register_commands(hass)
    handlers = hass.data[websocket_api.DOMAIN]
    assert {"haghs/panel/snapshot", "haghs/panel/subscribe", "haghs/test/working"} <= set(handlers)
    assert _package_errors(caplog) == [(_UNREGISTRABLE, AttributeError)]


async def test_a_package_command_that_cannot_register_keeps_the_panel(
    hass: HomeAssistant, hass_ws_client, caplog: pytest.LogCaptureFixture
) -> None:
    client = await _client(hass, hass_ws_client)
    with patch.object(api, "importlib", _package_with(_unregistrable_handler, _working_handler)):
        entry = await _loaded_entry(hass)
    state = hass.data[panel.DATA_PANEL]
    assert (state.registered, state.static_registered) == (True, True)
    assert panel.PANEL_URL_PATH in hass.data[frontend.DATA_PANELS]
    assert _package_errors(caplog) == [(_UNREGISTRABLE, AttributeError)]
    await client.send_json_auto_id({"type": "haghs/test/working"})
    assert (await client.receive_json())["result"] == "ok"
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    assert (await client.receive_json())["success"] is True


def test_no_package_module_ships_yet() -> None:
    """The package modules shipped so far: P3 (history), P4 (actions), P5 (settings), P6 (export) and P7 (delete,
    install, back up): every package of the panel."""
    assert api.package_commands() == [
        history.ws_history_list,
        actions_api.ws_recalculate,
        actions_api.ws_ignore,
        actions_api.ws_unignore,
        actions_api.ws_disable,
        actions_api.ws_enable,
        options_api.ws_options_get,
        options_api.ws_options_set,
        export.ws_report,
        export.ws_zombies_csv,
        actions_irreversible.ws_delete_entity,
        actions_irreversible.ws_delete_device,
        actions_irreversible.ws_install_update,
        actions_irreversible.ws_start_backup,
        actions_bulk.ws_bulk_preview,
        actions_bulk.ws_bulk,
        actions_pause.ws_pause,
        actions_pause.ws_resume,
        actions_restart.ws_ignore_restart,
        actions_restart.ws_count_restart,
        card_api.ws_card_subscribe,
    ]


# --- Carried over from the P1b review --------------------------------------------------------------------------


async def test_registries_ready_during_an_attempt_still_defers_the_gains(
    hass: HomeAssistant, freezer
) -> None:
    """The zombie check ran while HA was starting; the registries became ready before the result was built: the
    result has no zombies, so its gains would leave them out (RED with `not self._registries_ready`)."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=60)
    pf.zombie(hass, "sensor.plug_power")
    coord._registries_ready = False
    original = ZombiesCheck.look

    def zombies_then_ready(self: ZombiesCheck, context: Context, measured: Any) -> Any:
        found = original(self, context, measured)
        coord._registries_ready = True  # EVENT_HOMEASSISTANT_STARTED arrives mid-attempt
        return found

    with patch.object(ZombiesCheck, "look", zombies_then_ready):
        await pf.cycle(coord)
    assert coord._registries_ready is True
    assert coord.cycle.zombies == {}
    assert coord.cycle.found(ZombiesCheck).deferred is True
    assert coord.score_inputs.complete is False
    await pf.cycle(coord)
    assert set(coord.cycle.zombies) == {"sensor.plug_power"}
    assert coord.score_inputs.complete is True


async def test_an_incomplete_snapshot_keeps_the_unrounded_hardware_pillar(
    hass: HomeAssistant, freezer
) -> None:
    """A fallback of the application pillar leaves no gains, but the formula line keeps 97.5, not the attribute's
    97 (RED while the snapshot read the integer attribute)."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=20)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    await pf.cycle(coord)
    complete = snapshot.build_snapshot(hass, entry, coord)
    assert complete["complete"] is True
    assert complete["scores"]["hardware"] == 97.5
    with patch.object(
        HaghsDataUpdateCoordinator, "_calc_config_audit", Mock(side_effect=RuntimeError("x"))
    ):
        await pf.cycle(coord)
    assert coord.data["hardware_score"] == 97
    found = snapshot.build_snapshot(hass, entry, coord)
    assert found["complete"] is False
    assert found["scores"]["hardware"] == 97.5
    assert found["formula"].startswith("(97.5 \N{MULTIPLICATION SIGN} 0.4)")


async def test_a_failed_cycle_keeps_the_unrounded_hardware_of_the_kept_result(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=20)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    await pf.cycle(coord)
    with patch.object(
        HaghsDataUpdateCoordinator, "_build_rec_flags", Mock(side_effect=RuntimeError("late"))
    ):
        result = await pf.cycle(coord, cpu=90.0)
    assert result["update_cycle_failed"] is True
    assert snapshot.build_snapshot(hass, entry, coord)["scores"]["hardware"] == 97.5


async def test_the_first_failed_cycle_shows_the_neutral_hardware(hass: HomeAssistant) -> None:
    coord = await pf._instance(hass, healthy=0)
    with patch.object(
        HaghsDataUpdateCoordinator,
        "_async_update_data_inner",
        AsyncMock(side_effect=RuntimeError("first")),
    ):
        await pf.cycle(coord)
    assert coord.cycle.inputs.hardware == 100.0


# --- Links into the panel --------------------------------------------------------------------------------------


async def test_the_options_dialog_links_the_panel_with_the_entry_param(hass: HomeAssistant) -> None:
    """`?entry=`: a bare `?config_entry=` is Home Assistant's gear link, which the panel opens as Settings."""
    entry = MockConfigEntry(domain=DOMAIN, **CURRENT, data={})
    entry.add_to_hass(hass)
    psi = Psi(cpu=0.5, memory=0.5, io=0.5)
    with patch("custom_components.haghs.checks.hardware.psi.read_psi", Mock(return_value=psi)):
        form = await hass.config_entries.options.async_init(entry.entry_id)
    assert form["description_placeholders"] == {"panel_url": f"/haghs?entry={entry.entry_id}"}
