"""P7 install and backup commands (SPEC items 12, 13) and the snapshot hook `actions_enabled`.

Updates run against a real update entity in the test instance (HA's own `update.install` service with its checks);
a Core update is only ever this test entity, never a real install. Backups use a stand-in `backup.create_automatic`
service. Installs and backups answer once HA started them; the log entry stays `pending` until HA's call ends.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.components.update import UpdateEntity, UpdateEntityFeature
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util

from custom_components.haghs.panel import actions, api
from custom_components.haghs.panel import actions_irreversible as irr
from tests.test_panel import _patches
from tests.test_panel_irreversible import ask, cycle, log_entries, setup, zombie


@pytest.fixture
def measured() -> Any:
    """PSI and disk patched for the whole test: every action ends with a real recalculation."""
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


FULL = (
    UpdateEntityFeature.INSTALL
    | UpdateEntityFeature.PROGRESS
    | UpdateEntityFeature.BACKUP
    | UpdateEntityFeature.RELEASE_NOTES
)
CORE = "update.home_assistant_core_update"


class FakeUpdate(UpdateEntity):
    """An update entity like HA's demo one: install waits for ``gate`` (if any), then fails or installs."""

    _attr_should_poll = False

    def __init__(
        self,
        entity_id: str,
        *,
        features: UpdateEntityFeature = FULL,
        in_progress: bool = False,
        fail: Exception | None = None,
        gate: asyncio.Event | None = None,
    ) -> None:
        self.entity_id = entity_id
        self._attr_name = entity_id.split(".", 1)[1].replace("_", " ").title()
        self._attr_title = self._attr_name
        self._attr_installed_version = "1.2.0"
        self._attr_latest_version = "1.3.0"
        self._attr_supported_features = features
        self._attr_in_progress = in_progress
        self._fail = fail
        self._gate = gate
        self.installs: list[tuple[str | None, bool, str | None]] = []

    async def async_install(self, version: str | None, backup: bool, **kwargs: Any) -> None:
        self.installs.append((version, backup, self._context.user_id if self._context else None))
        if UpdateEntityFeature.PROGRESS in self.supported_features:
            self._attr_in_progress = True
            self._attr_update_percentage = 42
            self.async_write_ha_state()
        if self._gate is not None:
            await self._gate.wait()
        if self._fail is not None:
            raise self._fail
        self._attr_installed_version = version or self.latest_version


async def add_update(hass: HomeAssistant, entry: Any, update: FakeUpdate) -> FakeUpdate:
    """A pending update HAGHS lists (first seen 30 days ago, so it counts)."""
    assert await async_setup_component(hass, "update", {})
    await hass.data["update"].async_add_entities([update])
    await hass.async_block_till_done()
    coord = entry.runtime_data
    coord._update_first_seen[update.entity_id] = dt_util.utcnow() - timedelta(days=30)
    coord._update_seen_version[update.entity_id] = update.latest_version
    await cycle(entry)
    assert update.entity_id in coord.cycle_updates
    return update


@pytest.fixture
def quick() -> Any:
    """Short waits: start, version grace."""
    with (
        patch.object(irr, "INSTALL_START_WAIT", 0.5),
        patch.object(irr, "BACKUP_START_WAIT", 0.05),
        patch.object(irr, "VERSION_GRACE", 0.2),
    ):
        yield


async def settle(hass: HomeAssistant) -> None:
    await hass.async_block_till_done(wait_background_tasks=True)


# --- install_update ----------------------------------------------------------------------------------------------


async def test_install_ok_with_backup(
    hass: HomeAssistant, hass_ws_client, hass_admin_user, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware", gate=gate))

    shown = (
        await ask(
            client,
            entry,
            "install_update",
            entity_id=update.entity_id,
            version="1.3.0",
            backup=True,
        )
    )["result"]["preview"]
    assert shown == {
        "action": "install_update",
        "target": "update.zigbee_firmware",
        "title": "Zigbee Firmware",
        "installed": "1.2.0",
        "latest": "1.3.0",
        "core": False,
        "installable": True,
        "supports_backup": True,
        "supports_progress": True,
        "has_release_notes": True,
        "confirm": True,
        "backup": True,
    }
    assert update.installs == []

    response = await ask(
        client,
        entry,
        "install_update",
        entity_id=update.entity_id,
        version="1.3.0",
        backup=True,
        confirm=True,
    )
    assert response["result"]["ok"] is True, response
    # HA started it (in_progress); the command answered while it runs.
    assert hass.states.get(update.entity_id).attributes["in_progress"] is True
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["after"]) == ("pending", {"version": "1.3.0"})
    assert record["before"] == {
        "title": "Zigbee Firmware",
        "installed": "1.2.0",
        "latest": "1.3.0",
        "core": False,
        "backup": True,
    }
    # The entity has no SPECIFIC_VERSION: HA installs the latest version (the one the dialog showed); with the
    # admin's context.
    assert update.installs == [(None, True, hass_admin_user.id)]

    gate.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["after"], record["error_code"]) == (
        "ok",
        {"version": "1.3.0", "installed": "1.3.0"},
        None,
    )
    assert hass.states.get(update.entity_id).state == "off"


async def test_install_passes_the_version_where_the_entity_takes_one(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(
        hass,
        entry,
        FakeUpdate("update.zigbee_firmware", features=FULL | UpdateEntityFeature.SPECIFIC_VERSION),
    )
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    assert response["result"]["ok"] is True
    await settle(hass)
    assert update.installs[0][:2] == ("1.3.0", False)
    assert (await log_entries(hass, entry))[0]["result"] == "ok"


async def test_install_refused_in_progress(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware", in_progress=True))
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    assert response["error"]["code"] == "ha_refused"
    assert isinstance(response["error"]["message"], str)
    assert update.installs == []
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("refused", "ha_refused")


async def test_install_refused_backup_unsupported(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(
        hass, entry, FakeUpdate("update.zigbee_firmware", features=UpdateEntityFeature.INSTALL)
    )
    shown = (
        await ask(client, entry, "install_update", entity_id=update.entity_id, version="1.3.0")
    )["result"]["preview"]
    assert (shown["supports_backup"], shown["supports_progress"]) == (False, False)
    response = await ask(
        client,
        entry,
        "install_update",
        entity_id=update.entity_id,
        version="1.3.0",
        backup=True,
        confirm=True,
    )
    assert response["error"]["code"] == "ha_refused"
    assert update.installs == []


async def test_install_error_after_the_start(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()
    update = await add_update(
        hass,
        entry,
        FakeUpdate("update.zigbee_firmware", gate=gate, fail=HomeAssistantError("Download failed")),
    )
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    assert response["result"]["ok"] is True
    gate.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"], record["after"]) == (
        "error",
        "ha_refused",
        {"version": "1.3.0", "message": "Download failed"},
    )


async def test_install_unexpected_error_after_the_start(
    hass: HomeAssistant, hass_ws_client, measured, quick, caplog
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()
    update = await add_update(
        hass, entry, FakeUpdate("update.zigbee_firmware", gate=gate, fail=RuntimeError("bug"))
    )
    await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    gate.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("error", "error")


async def test_install_error_when_the_version_does_not_arrive(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware"))
    with patch.object(FakeUpdate, "async_install", AsyncMock(return_value=None)):
        await ask(
            client,
            entry,
            "install_update",
            entity_id=update.entity_id,
            version="1.3.0",
            confirm=True,
        )
        await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"], record["after"]) == (
        "error",
        "error",
        {"version": "1.3.0", "installed": "1.2.0"},
    )


async def test_install_stays_pending_after_the_timeout(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware", gate=gate))
    with patch.object(irr, "INSTALL_TIMEOUT", 0.05):
        await ask(
            client,
            entry,
            "install_update",
            entity_id=update.entity_id,
            version="1.3.0",
            confirm=True,
        )
        await asyncio.sleep(0.2)
    assert (await log_entries(hass, entry))[0]["result"] == "pending"
    assert irr._followers(hass) == {}
    gate.set()  # HA's install was never cancelled
    await settle(hass)
    assert update.installs
    assert hass.states.get(update.entity_id).attributes["installed_version"] == "1.3.0"


async def test_install_changed_version(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware"))
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.2.9", confirm=True
    )
    assert response["error"]["code"] == "changed"
    assert update.installs == []


async def test_install_only_for_updates_haghs_lists(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware"))
    entry.runtime_data.cycle_updates.pop(
        update.entity_id
    )  # e.g. ignored by label since the last cycle
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    assert response["error"]["code"] == "changed"
    assert update.installs == []


async def test_install_needs_an_admin(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client, hass_read_only_access_token)
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware"))
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    assert response["error"]["code"] == "unauthorized"
    assert update.installs == []


@pytest.mark.parametrize("confirm", [True, "yes", None])
async def test_core_install_needs_its_own_confirmation(
    hass: HomeAssistant, hass_ws_client, measured, quick, confirm: Any
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate(CORE))
    params: dict[str, Any] = {"entity_id": CORE, "version": "1.3.0", "backup": True}
    if confirm is not None:
        params["confirm"] = confirm
    response = await ask(client, entry, "install_update", **params)
    assert response["result"]["confirm_required"] is True
    assert (response["result"]["preview"]["core"], response["result"]["preview"]["confirm"]) == (
        True,
        "core",
    )
    assert update.installs == []
    assert await log_entries(hass, entry) == []


async def test_install_other_updates_refuse_the_core_token(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware"))
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm="core"
    )
    assert response["result"]["confirm_required"] is True
    assert update.installs == []


async def test_core_install_pending_after_restart(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """Mocked only: the test entity stands for Core. HA restarts during the install (the follower ends); the entry
    is finished from the stored pending entry when the panel reads the snapshot after the restart."""
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()
    update = await add_update(hass, entry, FakeUpdate(CORE, gate=gate))
    response = await ask(
        client,
        entry,
        "install_update",
        entity_id=CORE,
        version="1.3.0",
        backup=True,
        confirm="core",
    )
    log_id = response["result"]["log_id"]
    assert update.installs[0][1] is True
    irr._followers(hass)[log_id].cancel()  # HA stops for the restart
    await asyncio.sleep(0)
    assert log_id not in irr._followers(hass)
    assert (await log_entries(hass, entry))[0]["result"] == "pending"

    # Right after the start the entity is not back yet: stays pending.
    hass.states.async_set(CORE, "unavailable", {"restored": True})
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    assert (await client.receive_json())["success"] is True
    assert (await log_entries(hass, entry))[0]["result"] == "pending"

    hass.states.async_set(
        CORE, "off", {"installed_version": "1.3.0", "latest_version": "1.3.0", "in_progress": False}
    )
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    assert (await client.receive_json())["success"] is True
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["after"]) == ("ok", {"version": "1.3.0", "installed": "1.3.0"})
    assert record["before"]["core"] is True
    gate.set()
    await settle(hass)


async def test_lost_install_with_another_version_is_an_error(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    _client, entry = await setup(hass, hass_ws_client)
    log = await actions.async_get_action_log(hass, entry.entry_id)
    log.append(
        {
            "id": "a",
            "ts": dt_util.utcnow().isoformat(),
            "action": "install_update",
            "target": CORE,
            "result": "pending",
            "after": {"version": "2.0"},
            "error_code": None,
        }
    )
    hass.states.async_set(
        CORE, "on", {"installed_version": "1.0", "latest_version": "2.0", "in_progress": True}
    )
    irr.resolve_lost(hass, entry.entry_id, log)
    assert log.entries()[0]["result"] == "pending"  # still installing
    hass.states.async_set(
        CORE, "on", {"installed_version": "1.0", "latest_version": "2.0", "in_progress": False}
    )
    irr.resolve_lost(hass, entry.entry_id, log)
    assert (log.entries()[0]["result"], log.entries()[0]["error_code"]) == ("error", "error")


# --- start_backup ------------------------------------------------------------------------------------------------


def backup_service(hass: HomeAssistant, handler: Any) -> list[ServiceCall]:
    calls: list[ServiceCall] = []

    async def create_automatic(call: ServiceCall) -> None:
        calls.append(call)
        await handler()

    hass.services.async_register("backup", "create_automatic", create_automatic)
    return calls


async def test_backup_ok(
    hass: HomeAssistant, hass_ws_client, hass_admin_user, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    done = asyncio.Event()
    calls = backup_service(hass, done.wait)
    shown = (await ask(client, entry, "start_backup"))["result"]["preview"]
    assert shown == {
        "action": "start_backup",
        "settings": "/config/backup/settings",
        "confirm": True,
    }
    assert calls == []
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["result"]["ok"] is True
    assert [call.context.user_id for call in calls] == [hass_admin_user.id]
    assert (await log_entries(hass, entry))[0]["result"] == "pending"
    done.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["action"], record["target"], record["result"]) == ("start_backup", None, "ok")


async def test_backup_refused_no_location(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    backup_service(
        hass,
        AsyncMock(
            side_effect=HomeAssistantError("At least one available backup agent must be selected")
        ),
    )
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["error"] == {
        "code": "ha_refused",
        "message": "At least one available backup agent must be selected",
    }
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("refused", "ha_refused")


async def test_backup_refused_without_the_backup_integration(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["error"]["code"] == "ha_refused"


async def test_backup_failed_after_the_start(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()

    async def fail_later() -> None:
        await gate.wait()
        raise HomeAssistantError("Upload failed")

    backup_service(hass, fail_later)
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["result"]["ok"] is True
    gate.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"], record["after"]) == (
        "error",
        "ha_refused",
        {"message": "Upload failed"},
    )


async def test_backup_error(hass: HomeAssistant, hass_ws_client, measured, quick, caplog) -> None:
    client, entry = await setup(hass, hass_ws_client)
    backup_service(hass, AsyncMock(side_effect=RuntimeError("bug")))
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["error"]["code"] == "error"
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("error", "error")


@pytest.mark.parametrize("confirm", ["yes", "delete", None])
async def test_backup_wrong_confirm_only_previews(
    hass: HomeAssistant, hass_ws_client, measured, quick, confirm: Any
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    calls = backup_service(hass, AsyncMock(return_value=None))
    response = await ask(
        client, entry, "start_backup", **({} if confirm is None else {"confirm": confirm})
    )
    assert response["result"]["confirm_required"] is True
    assert calls == []


async def test_backup_needs_an_admin(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client, hass_read_only_access_token)
    calls = backup_service(hass, AsyncMock(return_value=None))
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["error"]["code"] == "unauthorized"
    assert calls == []


async def test_lost_backup_is_finished_from_the_backup_sensors(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    _client, entry = await setup(hass, hass_ws_client)
    log = await actions.async_get_action_log(hass, entry.entry_id)
    start = dt_util.utcnow()
    for log_id in ("a", "b"):
        log.append(
            {
                "id": log_id,
                "ts": start.isoformat(),
                "action": "start_backup",
                "target": None,
                "result": "pending",
            }
        )
    ent_reg = er.async_get(hass)
    for key in ("last_successful_automatic_backup", "last_attempted_automatic_backup"):
        ent_reg.async_get_or_create("sensor", "backup", key, suggested_object_id=f"backup_{key}")
    hass.states.async_set(
        "sensor.backup_last_attempted_automatic_backup", (start - timedelta(hours=1)).isoformat()
    )
    hass.states.async_set(
        "sensor.backup_last_successful_automatic_backup", (start - timedelta(hours=1)).isoformat()
    )
    irr.resolve_lost(hass, entry.entry_id, log)
    assert [e["result"] for e in log.entries()] == ["pending", "pending"]
    hass.states.async_set(
        "sensor.backup_last_attempted_automatic_backup", (start + timedelta(minutes=3)).isoformat()
    )
    irr.resolve_lost(hass, entry.entry_id, log)
    assert [e["result"] for e in log.entries()] == ["error", "error"]


# --- the snapshot hook and the log -------------------------------------------------------------------------------


async def snapshot_enabled(client: Any, entry: Any) -> dict[str, bool]:
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    return (await client.receive_json())["result"]["actions_enabled"]


async def test_actions_are_enabled_when_they_have_a_target(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    off = dict.fromkeys(irr.ACTIONS, False)
    assert {
        k: v for k, v in (await snapshot_enabled(client, entry)).items() if k in irr.ACTIONS
    } == off
    zombie(hass, "sensor.flaky", restored=False)  # still provided: no delete
    await cycle(entry)
    assert (await snapshot_enabled(client, entry))["delete_entity"] is False
    zombie(hass, "sensor.old", restored=True)
    await cycle(entry)
    found = await snapshot_enabled(client, entry)
    assert (found["delete_entity"], found["delete_device"]) == (True, False)
    await add_update(hass, entry, FakeUpdate("update.zigbee_firmware"))
    backup_service(hass, AsyncMock(return_value=None))
    found = await snapshot_enabled(client, entry)
    assert (found["install_update"], found["start_backup"]) == (True, True)
    # P4's actions stay off until its module is there.
    assert (found["recalculate"], found["ignore"], found["disable"]) == (False, False, False)


async def test_a_package_hook_that_fails_offers_none_of_its_actions(
    hass: HomeAssistant, hass_ws_client, measured, caplog
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    backup_service(hass, AsyncMock(return_value=None))
    with patch.object(irr, "enabled_actions", Mock(side_effect=RuntimeError("broken"))):
        found = await snapshot_enabled(client, entry)
    assert found["start_backup"] is False
    record = next(r for r in caplog.records if "could not tell its actions" in r.getMessage())
    assert (record.levelno, record.exc_info is not None) == (logging.ERROR, True)


def test_a_package_without_a_hook_offers_all_its_actions() -> None:
    module = Mock(spec=["ACTIONS"], ACTIONS=("recalculate",))
    with patch.object(api, "_loaded_package_modules", Mock(return_value=[module])):
        enabled = api.actions_enabled(Mock(), Mock())
    assert (enabled("recalculate"), enabled("ignore")) == (True, False)


async def test_resolve_changes_only_pending_entries(hass: HomeAssistant) -> None:
    log = actions.ActionLog(hass, "e")
    await log.async_load()
    now = dt_util.utcnow().isoformat()
    log.append({"id": "p", "ts": now, "action": "start_backup", "result": "pending"})
    log.append({"id": "o", "ts": now, "action": "start_backup", "result": "ok"})
    assert log.resolve("p", "ok", after={"x": 1}) is True
    assert log.resolve("p", "error") is False
    assert log.resolve("o", "error") is False
    assert log.resolve("missing", "error") is False
    assert [(e["id"], e["result"], e.get("after")) for e in log.entries()] == [
        ("p", "ok", {"x": 1}),
        ("o", "ok", None),
    ]


async def test_a_pending_action_logs_started_not_done(hass: HomeAssistant, caplog) -> None:
    log = actions.ActionLog(hass, "e")
    await log.async_load()
    context = actions.ActionContext(action="start_backup", target=None, user_id="u", params={})

    async def execute(ctx: actions.ActionContext) -> None:
        ctx.result = "pending"

    caplog.set_level(logging.INFO)
    result = await actions.async_run_action(
        hass,
        entry_id="e",
        log=log,
        context=context,
        check=AsyncMock(return_value=None),
        confirmed=Mock(return_value=True),
        preview=Mock(return_value={}),
        execute=execute,
        refresh=AsyncMock(return_value=3),
    )
    assert result["ok"] is True
    assert log.entries()[0]["result"] == "pending"
    assert "Panel action start_backup started" in caplog.text


# --- review round 1 ----------------------------------------------------------------------------------------------


class LateUpdate(FakeUpdate):
    """HA's install call returns at once; the entity reports the new version a moment later (firmware reboots)."""

    async def async_install(self, version: str | None, backup: bool, **kwargs: Any) -> None:
        self.installs.append((version, backup, self._context.user_id if self._context else None))


async def test_a_snapshot_during_the_refresh_never_takes_a_started_install_for_lost(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """The follower is registered before the recalculation is awaited: a snapshot served meanwhile (another tab, a
    rev push) leaves the entry pending, and the follower finishes it."""
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(
        hass, entry, LateUpdate("update.zigbee_firmware", features=UpdateEntityFeature.INSTALL)
    )
    log = await actions.async_get_action_log(hass, entry.entry_id)
    coord = entry.runtime_data
    real_refresh = coord.async_refresh
    during: list[str] = []

    async def refresh_with_a_snapshot() -> None:
        irr.resolve_lost(hass, entry.entry_id, log)  # what serving a snapshot does first
        during.extend(record["result"] for record in log.entries())
        await real_refresh()

    with patch.object(coord, "async_refresh", side_effect=refresh_with_a_snapshot):
        response = await ask(
            client,
            entry,
            "install_update",
            entity_id=update.entity_id,
            version="1.3.0",
            confirm=True,
        )
    assert response["result"]["ok"] is True, response
    assert during == ["pending"]
    update._attr_installed_version = "1.3.0"
    update.async_write_ha_state()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["after"], record["error_code"]) == (
        "ok",
        {"version": "1.3.0", "installed": "1.3.0"},
        None,
    )


async def test_an_install_ha_cancels_during_the_start_is_logged(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """HA stops and cancels its own call: the attempt is logged and the command answers."""
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(
        hass, entry, FakeUpdate("update.zigbee_firmware", fail=asyncio.CancelledError())
    )
    async with asyncio.timeout(10):
        response = await ask(
            client,
            entry,
            "install_update",
            entity_id=update.entity_id,
            version="1.3.0",
            confirm=True,
        )
    assert response["error"]["code"] == "error"
    (record,) = await log_entries(hass, entry)
    assert (record["action"], record["result"], record["error_code"]) == (
        "install_update",
        "refused",
        "error",
    )


async def test_a_backup_ha_cancels_during_the_start_is_logged(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    backup_service(hass, AsyncMock(side_effect=asyncio.CancelledError()))
    async with asyncio.timeout(10):
        response = await ask(client, entry, "start_backup", confirm=True)
    assert response["error"]["code"] == "error"
    (record,) = await log_entries(hass, entry)
    assert (record["action"], record["result"], record["error_code"]) == (
        "start_backup",
        "refused",
        "error",
    )


def backup_sensors(hass: HomeAssistant, attempt: Any, success: Any) -> None:
    ent_reg = er.async_get(hass)
    for key, value in (
        ("last_attempted_automatic_backup", attempt),
        ("last_successful_automatic_backup", success),
    ):
        ent_reg.async_get_or_create("sensor", "backup", key, suggested_object_id=f"backup_{key}")
        hass.states.async_set(f"sensor.backup_{key}", value.isoformat())


async def test_a_lost_backup_that_failed_stays_failed_after_a_nightly_success(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """HA restarted while the panel's backup ran and it failed; the nightly automatic backup succeeded before the
    panel was opened again. The nightly success says nothing about the panel's run: error, never ok."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await actions.async_get_action_log(hass, entry.entry_id)
    start = dt_util.utcnow()
    log.append(
        {
            "id": "p",
            "ts": start.isoformat(),
            "action": "start_backup",
            "target": None,
            "result": "pending",
        }
    )
    nightly = start + timedelta(hours=6)
    backup_sensors(hass, attempt=nightly, success=nightly + timedelta(minutes=4))
    irr.resolve_lost(hass, entry.entry_id, log)
    (record,) = log.entries()
    assert (record["result"], record["error_code"]) == ("error", "error")


@pytest.mark.parametrize(
    ("attempt", "success", "result"),
    [
        (None, None, None),  # no attempt yet
        (-60, -60, None),  # nothing since the start
        (0.1, None, "error"),
        (0.1, 5, "ok"),  # the panel's attempt, then its success
        (0.1, -60, "error"),  # the panel's attempt is newer than the last success: it failed
        (5, 2, "error"),  # both newer, the attempt newer than the success: that run failed
        (120, 125, "error"),  # a later automatic backup succeeded; the panel's result is unknown
        (
            120,
            60,
            "error",
        ),  # a later one failed; the success before it is not proven to be the panel's
    ],
)
def test_lost_backup_result_is_ok_only_with_proof(attempt: Any, success: Any, result: Any) -> None:
    start = dt_util.utcnow()

    def at(minutes: float | None) -> Any:
        return None if minutes is None else start + timedelta(minutes=minutes)

    assert irr._lost_backup_result(start, at(attempt), at(success)) == result
