"""P7 install and backup commands (SPEC items 12, 13) and the snapshot hook `actions_enabled`.

Updates run against a real update entity in the test instance (HA's own `update.install` service with its checks);
a Core update is only ever this test entity, never a real install. Backups use a stand-in `backup.create_automatic`
service. Installs and backups answer once HA started them; the log entry stays `pending` until HA's call ends.
"""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, get_args
from unittest.mock import AsyncMock, Mock, patch

import pytest
from freezegun import freeze_time
from homeassistant.components.update import UpdateEntity, UpdateEntityFeature
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util

from custom_components.haghs.checks.updates import UpdatesCheck
from custom_components.haghs.panel import action_log, actions, api, followers
from custom_components.haghs.panel import actions_irreversible as irr
from tests.one_check import FirstSeen, changed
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
    FirstSeen(hass, coord.entry_id).set(
        update.entity_id, dt_util.utcnow() - timedelta(days=30), update.latest_version
    )
    await cycle(entry)
    assert update.entity_id in coord.cycle.updates
    return update


@pytest.fixture
def quick() -> Any:
    """Short waits: start, version grace, backup evidence grace."""
    with (
        patch.object(irr, "INSTALL_START_WAIT", 0.5),
        patch.object(irr, "BACKUP_START_WAIT", 0.05),
        patch.object(followers, "VERSION_GRACE", 0.2),
        patch.object(followers, "BACKUP_EVIDENCE_GRACE", 0.2),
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


async def test_install_unknown_when_the_version_does_not_arrive(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """HA's call returned without an error, but the new version did not show within VERSION_GRACE: unknown, not an
    error (Deniz, 2026-12-11: an error only when HA reports a failure, like a backup)."""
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
        "unknown",
        None,
        {"version": "1.3.0", "installed": "1.2.0"},
    )


async def test_install_is_followed_for_as_long_as_it_runs(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """A firmware update of a large network takes hours: the entry waits for its real end, also for a late error."""
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware", gate=gate))
    await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    hass.states.async_set(  # an entity without a progress says nothing while it runs
        update.entity_id, "on", {"installed_version": "1.2.0", "in_progress": False}
    )
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    with freeze_time(dt_util.utcnow() + timedelta(hours=5), real_asyncio=True):
        assert followers.resolve_lost(hass, entry.entry_id, log) is False
    assert (await log_entries(hass, entry))[0]["result"] == "pending"
    update._fail = HomeAssistantError("Flash failed")
    gate.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["after"]["message"]) == ("error", "Flash failed")
    assert followers._followers(hass) == {}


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
    coord = entry.runtime_data
    coord.cycle = changed(
        coord, UpdatesCheck, pending=()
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
    follower = followers._followers(hass)[log_id]
    follower.cancel()  # HA stops for the restart
    await asyncio.wait({follower})
    assert log_id not in followers._followers(hass)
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


async def test_lost_install_with_another_version_is_unknown(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """Back after the restart with another version and no install running: HA reported no failure, so unknown."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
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
    followers.resolve_lost(hass, entry.entry_id, log)
    assert log.entries()[0]["result"] == "pending"  # still installing
    hass.states.async_set(
        CORE, "on", {"installed_version": "1.0", "latest_version": "2.0", "in_progress": False}
    )
    followers.resolve_lost(hass, entry.entry_id, log)
    assert (log.entries()[0]["result"], log.entries()[0]["error_code"]) == ("unknown", None)
    assert log.entries()[0]["after"] == {"version": "2.0", "installed": "1.0"}


# --- start_backup ------------------------------------------------------------------------------------------------


def backup_service(hass: HomeAssistant, handler: Any) -> list[ServiceCall]:
    calls: list[ServiceCall] = []

    async def create_automatic(call: ServiceCall) -> None:
        calls.append(call)
        await handler()

    hass.services.async_register("backup", "create_automatic", create_automatic)
    return calls


def ha_backup(hass: HomeAssistant, done: asyncio.Event, *, succeeds: bool) -> Any:
    """`backup.create_automatic` as HA runs it: the attempt time at the start; at the end the success time and a
    `completed` event, or only a `failed` event. HA's call returns either way (backup/manager.py: an upload that
    failed ends with the event, not with an exception)."""
    before = dt_util.utcnow() - timedelta(days=1)

    async def run() -> None:
        backup_sensors(hass, attempt=dt_util.utcnow(), success=before)
        await done.wait()
        now = dt_util.utcnow()
        if succeeds:
            hass.states.async_set("sensor.backup_last_successful_automatic_backup", now.isoformat())
        backup_event(hass, "completed" if succeeds else "failed", now)

    return run


async def test_backup_ok(
    hass: HomeAssistant, hass_ws_client, hass_admin_user, measured, quick
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    done = asyncio.Event()
    calls = backup_service(hass, ha_backup(hass, done, succeeds=True))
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
    log = await action_log.async_get_action_log(hass, entry.entry_id)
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
    # HA is starting: its backup sensors are registered but not back yet.
    followers.resolve_lost(hass, entry.entry_id, log)
    assert [e["result"] for e in log.entries()] == ["pending", "pending"]
    hass.states.async_set("sensor.backup_last_attempted_automatic_backup", STATE_UNAVAILABLE)
    followers.resolve_lost(hass, entry.entry_id, log)
    assert [e["result"] for e in log.entries()] == ["pending", "pending"]
    # Back: the last attempt came three minutes after the start (another automatic backup), no success since and
    # no failure HA reported for the panel's run: unknown, not an error.
    hass.states.async_set(
        "sensor.backup_last_attempted_automatic_backup", (start + timedelta(minutes=3)).isoformat()
    )
    hass.states.async_set(
        "sensor.backup_last_successful_automatic_backup", (start - timedelta(hours=1)).isoformat()
    )
    followers.resolve_lost(hass, entry.entry_id, log)
    assert [(e["result"], e["error_code"]) for e in log.entries()] == [
        ("unknown", None),
        ("unknown", None),
    ]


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
    # P4's actions are on with its module (shipped before P7).
    assert (found["recalculate"], found["ignore"], found["disable"]) == (True, True, True)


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
    with (
        patch.object(api, "_loaded_package_modules", Mock(return_value=[module])),
        patch.object(
            api, "enabled_actions", Mock(return_value=frozenset({"recalculate", "ignore"}))
        ),
    ):
        enabled = api.actions_enabled(Mock(), Mock())
    assert (enabled("recalculate"), enabled("ignore")) == (True, False)


def test_an_offered_action_whose_command_did_not_register_stays_off() -> None:
    """P4's rule holds with the package hooks too: an action is on only once its own command registered."""
    module = Mock(spec=["ACTIONS", "enabled_actions"], ACTIONS=("start_backup", "delete_entity"))
    module.enabled_actions = Mock(return_value={"start_backup", "delete_entity"})
    with (
        patch.object(api, "_loaded_package_modules", Mock(return_value=[module])),
        patch.object(api, "enabled_actions", Mock(return_value=frozenset({"delete_entity"}))),
    ):
        enabled = api.actions_enabled(Mock(), Mock())
    assert (enabled("delete_entity"), enabled("start_backup")) == (True, False)


async def test_resolve_changes_only_pending_entries(hass: HomeAssistant) -> None:
    log = action_log.ActionLog(hass, "e")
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
    log = action_log.ActionLog(hass, "e")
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
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    coord = entry.runtime_data
    real_refresh = coord.async_refresh
    during: list[str] = []

    async def refresh_with_a_snapshot() -> None:
        followers.resolve_lost(hass, entry.entry_id, log)  # what serving a snapshot does first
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


def backup_event(hass: HomeAssistant, event_type: str, at: Any) -> None:
    """HA's automatic-backup event entity (components/backup/event.py) with its last event."""
    er.async_get(hass).async_get_or_create(
        "event", "backup", "automatic_backup_event", suggested_object_id="backup_automatic_backup"
    )
    hass.states.async_set(
        "event.backup_automatic_backup", at.isoformat(), {"event_type": event_type}
    )


async def test_a_lost_backup_after_a_nightly_success_is_unknown(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """HA restarted while the panel's backup ran; the nightly automatic backup succeeded before the panel was
    opened again. The nightly success says nothing about the panel's run, and HA reported no failure of it:
    unknown, never ok and never an error (Deniz, OK 2)."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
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
    backup_event(hass, "completed", nightly + timedelta(minutes=4))
    followers.resolve_lost(hass, entry.entry_id, log)
    (record,) = log.entries()
    assert (record["result"], record["error_code"]) == ("unknown", None)


async def test_a_lost_backup_ha_reported_as_failed_is_an_error(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """HA's own report: the panel's run is the last attempt and HA's backup event entity holds a `failed` event
    after it (restored over the restart)."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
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
    attempt = start + timedelta(seconds=1)
    backup_sensors(hass, attempt=attempt, success=start - timedelta(days=1))
    backup_event(hass, "failed", attempt + timedelta(minutes=2))
    followers.resolve_lost(hass, entry.entry_id, log)
    (record,) = log.entries()
    assert (record["result"], record["error_code"]) == ("error", "error")


@pytest.mark.parametrize(
    ("attempt", "success", "failed", "result"),
    [
        (None, None, None, "unknown"),  # no attempt ever
        (-60, -60, None, "unknown"),  # nothing since the start
        (0.1, None, None, "unknown"),  # the panel's attempt, no report either way
        (0.1, 5, None, "ok"),  # the panel's attempt, then its success
        (0.1, 5, 3, "ok"),  # a success after the attempt proves it
        (
            0.1,
            -60,
            None,
            "unknown",
        ),  # the attempt is newer than the last success, no failure reported
        (0.1, -60, 2, "error"),  # HA reported the failure of the panel's run
        (0.1, -60, -1, "unknown"),  # a failure before the panel's attempt is another run's
        (5, 2, 6, "unknown"),  # the last attempt is not the panel's (outside the window)
        (120, 125, None, "unknown"),  # a later automatic backup succeeded
        (120, 60, 121, "unknown"),  # a later one failed
    ],
)
def test_lost_backup_result_is_ok_only_with_proof(
    attempt: Any, success: Any, failed: Any, result: Any
) -> None:
    start = dt_util.utcnow()

    def at(minutes: float | None) -> Any:
        return None if minutes is None else start + timedelta(minutes=minutes)

    assert followers._lost_backup_result(start, at(attempt), at(success), at(failed)) == result


# --- OK 2 conditions (Deniz): an unfollowed backup is "unknown", backup before updates on ---------------------


async def test_a_backup_whose_upload_failed_is_an_error_although_ha_returned(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """HA's call returns also when the upload failed; HA reports it with a `failed` backup event: error."""
    client, entry = await setup(hass, hass_ws_client)
    done = asyncio.Event()
    backup_service(hass, ha_backup(hass, done, succeeds=False))
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["result"]["ok"] is True
    done.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("error", "error")


async def test_a_backup_ha_reports_nothing_about_is_unknown(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """HA's call returned, but neither a success nor a failure follows: unknown, not ok."""
    client, entry = await setup(hass, hass_ws_client)
    backup_sensors(hass, attempt=dt_util.utcnow() - timedelta(days=1), success=dt_util.utcnow())
    backup_service(hass, AsyncMock(return_value=None))
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["result"]["ok"] is True
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("unknown", None)


async def test_a_backup_is_followed_for_as_long_as_it_runs(
    hass: HomeAssistant, hass_ws_client, measured, quick
) -> None:
    """A large backup to a slow drive runs for hours and then succeeds."""
    client, entry = await setup(hass, hass_ws_client)
    done = asyncio.Event()
    backup_service(hass, done.wait)
    started = dt_util.utcnow()
    assert (await ask(client, entry, "start_backup", confirm=True))["result"]["ok"] is True
    with freeze_time(started + timedelta(hours=4), real_asyncio=True):
        assert (await log_entries(hass, entry))[0]["result"] == "pending"
        backup_sensors(hass, started, dt_util.utcnow())
        done.set()
        await settle(hass)
    assert (await log_entries(hass, entry))[0]["result"] == "ok"


def test_the_log_results_are_the_schema_results() -> None:
    schema = json.loads(
        (Path(__file__).parent / "fixtures/panel/schema/actions.schema.json").read_text("utf-8")
    )
    results = schema["properties"]["entries"]["items"]["properties"]["result"]["enum"]
    assert (
        list(get_args(action_log.Result))
        == results
        == [
            "ok",
            "refused",
            "error",
            "pending",
            "unknown",
        ]
    )
    assert action_log.RESOLVED_RESULTS == {"ok", "error", "unknown"}


@pytest.mark.parametrize("result", ["pending", "refused", "later"])
async def test_a_pending_entry_ends_only_as_ok_error_or_unknown(
    hass: HomeAssistant, result: str
) -> None:
    log = action_log.ActionLog(hass, "e")
    await log.async_load()
    log.append({"id": "p", "ts": dt_util.utcnow().isoformat(), "result": "pending"})
    with pytest.raises(ValueError, match="cannot end as"):
        log.resolve("p", result)  # type: ignore[arg-type]
    assert log.entries()[0]["result"] == "pending"
    assert log.resolve("p", "unknown") is True
    assert log.entries()[0]["result"] == "unknown"


@pytest.mark.parametrize(
    ("params", "sent"),
    [
        ({"backup": True}, True),  # the dialog's default
        ({"backup": False}, False),  # unticked
        ({}, False),  # not sent: no backup
    ],
)
async def test_install_sends_the_backup_only_as_ticked(
    hass: HomeAssistant, hass_ws_client, measured, quick, params: dict[str, Any], sent: bool
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware"))
    response = await ask(
        client,
        entry,
        "install_update",
        entity_id=update.entity_id,
        version="1.3.0",
        confirm=True,
        **params,
    )
    assert response["result"]["ok"] is True, response
    await settle(hass)
    assert [install[1] for install in update.installs] == [sent]
    (record,) = await log_entries(hass, entry)
    assert record["before"]["backup"] is sent


# --- review round 2: backup times in whole seconds, an install HA reported no failure for is unknown -----------


@pytest.mark.parametrize(
    ("success", "failed", "result"),
    [
        (0, None, "ok"),  # HA's success at the attempt time
        (2, None, "ok"),  # and after it
        (None, 0, "error"),  # HA's failed event at the attempt time
        (None, 2, "error"),  # and after it
    ],
)
def test_a_backup_attempt_in_the_start_second_is_the_panels(
    success: int | None, failed: int | None, result: str
) -> None:
    """HA writes the attempt time in whole seconds (`isoformat(timespec="seconds")`); the start has microseconds.
    An attempt in the same second is the panel's run."""
    started = datetime(2026, 12, 11, 10, 0, 0, 734512, tzinfo=UTC)
    attempt = started.replace(microsecond=0)

    def at(seconds: int | None) -> Any:
        return None if seconds is None else attempt + timedelta(seconds=seconds)

    assert followers._lost_backup_result(started, attempt, at(success), at(failed)) == result


@pytest.mark.parametrize(
    ("succeeds", "result", "error_code"), [(True, "ok", None), (False, "error", "error")]
)
async def test_a_lost_backup_whose_attempt_has_whole_seconds_is_finished(
    hass: HomeAssistant, hass_ws_client, measured, succeeds: bool, result: str, error_code: Any
) -> None:
    """The log entry's time has microseconds, HA's sensors only whole seconds, both in the same second."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    start = dt_util.utcnow().replace(microsecond=734512)
    log.append(
        {
            "id": "p",
            "ts": start.isoformat(),
            "action": "start_backup",
            "target": None,
            "result": "pending",
        }
    )
    attempt = start.replace(microsecond=0)
    done = attempt + timedelta(seconds=3)
    backup_sensors(hass, attempt=attempt, success=done if succeeds else start - timedelta(days=1))
    backup_event(hass, "completed" if succeeds else "failed", done)
    assert "." not in hass.states.get("sensor.backup_last_attempted_automatic_backup").state
    followers.resolve_lost(hass, entry.entry_id, log)
    (record,) = log.entries()
    assert (record["result"], record["error_code"]) == (result, error_code)


async def test_an_unknown_install_turns_ok_when_the_version_shows_later(
    hass: HomeAssistant, hass_ws_client, measured, quick, caplog
) -> None:
    """HA's call returned, the version did not show within VERSION_GRACE: unknown. It shows later: the next
    snapshot sets the entry to ok (Deniz, 2026-12-11)."""
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(
        hass, entry, LateUpdate("update.zigbee_firmware", features=UpdateEntityFeature.INSTALL)
    )
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    assert response["result"]["ok"] is True, response
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("unknown", None)

    caplog.set_level(logging.INFO)
    update._attr_installed_version = "1.3.0"
    update.async_write_ha_state()
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    assert (await client.receive_json())["success"] is True
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"], record["after"]) == (
        "ok",
        None,
        {"version": "1.3.0", "installed": "1.3.0"},
    )
    line = next(r for r in caplog.records if "showed later" in r.getMessage())
    assert (line.levelno, record["id"] in line.getMessage()) == (logging.INFO, True)


async def test_a_lost_install_turns_ok_when_the_version_shows_after_the_restart(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """No follower in this process (HA restarted): back with the old version it is unknown; once the entity
    reports the target version (a later cycle or the next restart) it is ok."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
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
        CORE, "on", {"installed_version": "1.0", "latest_version": "2.0", "in_progress": False}
    )
    followers.resolve_lost(hass, entry.entry_id, log)
    assert (log.entries()[0]["result"], log.entries()[0]["error_code"]) == ("unknown", None)
    followers.resolve_lost(hass, entry.entry_id, log)  # nothing new: stays unknown
    assert log.entries()[0]["result"] == "unknown"
    hass.states.async_set(CORE, STATE_UNAVAILABLE, {"restored": True})  # the next restart
    followers.resolve_lost(hass, entry.entry_id, log)
    assert log.entries()[0]["result"] == "unknown"
    hass.states.async_set(
        CORE, "off", {"installed_version": "2.0", "latest_version": "2.0", "in_progress": False}
    )
    followers.resolve_lost(hass, entry.entry_id, log)
    (record,) = log.entries()
    assert (record["result"], record["error_code"], record["after"]) == (
        "ok",
        None,
        {"version": "2.0", "installed": "2.0"},
    )


async def test_an_unknown_backup_is_never_turned_ok_later(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """Only an install turns from unknown to ok; a backup keeps its rule."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    start = dt_util.utcnow()
    log.append(
        {
            "id": "b",
            "ts": start.isoformat(),
            "action": "start_backup",
            "target": None,
            "result": "unknown",
            "after": None,
            "error_code": None,
        }
    )
    attempt = start + timedelta(seconds=1)
    backup_sensors(hass, attempt=attempt, success=attempt + timedelta(minutes=2))
    backup_event(hass, "completed", attempt + timedelta(minutes=2))
    assert followers.backup_outcome(hass, start) == "ok"  # it would count as ok if it were pending
    followers.resolve_lost(hass, entry.entry_id, log)
    (record,) = log.entries()
    assert (record["result"], record["error_code"]) == ("unknown", None)


@pytest.mark.parametrize(
    ("result", "error_code", "installed"),
    [
        ("ok", None, "1.0"),  # another version now: an ok stays ok
        ("error", "ha_refused", "2.0"),  # the target version now: an error stays an error
        ("error", "error", "2.0"),
        ("refused", "ha_refused", "2.0"),
    ],
)
async def test_a_finished_install_is_never_changed_later(
    hass: HomeAssistant,
    hass_ws_client,
    measured,
    result: str,
    error_code: Any,
    installed: str,
) -> None:
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    log.append(
        {
            "id": "f",
            "ts": dt_util.utcnow().isoformat(),
            "action": "install_update",
            "target": CORE,
            "result": result,
            "after": {"version": "2.0", "installed": "x"},
            "error_code": error_code,
        }
    )
    before = dict(log.entries()[0])
    hass.states.async_set(
        CORE, "off", {"installed_version": installed, "latest_version": "2.0", "in_progress": False}
    )
    followers.resolve_lost(hass, entry.entry_id, log)
    assert log.entries()[0] == before


async def test_confirm_install_changes_only_an_unknown_install(hass: HomeAssistant) -> None:
    log = action_log.ActionLog(hass, "e")
    await log.async_load()
    now = dt_util.utcnow().isoformat()
    for log_id, action, result, error_code in (
        ("u", "install_update", "unknown", None),
        ("b", "start_backup", "unknown", None),
        ("o", "install_update", "ok", None),
        ("x", "install_update", "error", "error"),
        ("p", "install_update", "pending", None),
    ):
        log.append(
            {
                "id": log_id,
                "ts": now,
                "action": action,
                "result": result,
                "after": None,
                "error_code": error_code,
            }
        )
    for log_id in ("b", "o", "x", "p", "missing"):
        assert log.confirm_install(log_id, after={"changed": True}) is False
    assert log.confirm_install("u", after={"version": "2", "installed": "2"}) is True
    assert log.confirm_install("u", after={"changed": True}) is False  # ok now: no further change
    assert [(e["id"], e["result"], e["error_code"], e["after"]) for e in log.entries()] == [
        ("u", "ok", None, {"version": "2", "installed": "2"}),
        ("b", "unknown", None, None),
        ("o", "ok", None, None),
        ("x", "error", "error", None),
        ("p", "pending", None, None),
    ]


async def test_a_backup_that_fails_unexpectedly_after_the_start_is_an_error(
    hass: HomeAssistant, hass_ws_client, measured, quick, caplog
) -> None:
    """HA's call raises something other than HA's own errors after the start: error/error and a warning with the
    traceback."""
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()

    async def fail_later() -> None:
        await gate.wait()
        raise RuntimeError("bug")

    backup_service(hass, fail_later)
    response = await ask(client, entry, "start_backup", confirm=True)
    assert response["result"]["ok"] is True
    assert (await log_entries(hass, entry))[0]["result"] == "pending"
    gate.set()
    await settle(hass)
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"], record["after"]) == (
        "error",
        "error",
        {"message": "bug"},
    )
    line = next(
        r for r in caplog.records if "The backup started from the panel failed" in r.getMessage()
    )
    assert (line.levelno, line.exc_info is not None) == (logging.WARNING, True)


async def test_a_follower_that_fails_is_logged_and_its_entry_stays_pending(
    hass: HomeAssistant, hass_ws_client, measured, quick, caplog
) -> None:
    """A bug in the follower itself: logged with the traceback, the follower is gone, the entry stays pending and
    the next snapshot finishes it from the entity like a lost one."""
    client, entry = await setup(hass, hass_ws_client)
    gate = asyncio.Event()
    update = await add_update(hass, entry, FakeUpdate("update.zigbee_firmware", gate=gate))
    with patch.object(followers, "_wait_version", AsyncMock(side_effect=RuntimeError("bug"))):
        response = await ask(
            client,
            entry,
            "install_update",
            entity_id=update.entity_id,
            version="1.3.0",
            confirm=True,
        )
        assert response["result"]["ok"] is True, response
        gate.set()
        await settle(hass)
    log_id = response["result"]["log_id"]
    (record,) = await log_entries(hass, entry)
    assert (record["id"], record["result"]) == (log_id, "pending")
    assert followers._followers(hass) == {}
    line = next(r for r in caplog.records if "Following the panel action" in r.getMessage())
    assert (line.levelno, line.exc_info is not None, log_id in line.getMessage()) == (
        logging.ERROR,
        True,
        True,
    )
    followers.resolve_lost(
        hass, entry.entry_id, await action_log.async_get_action_log(hass, entry.entry_id)
    )
    assert (await log_entries(hass, entry))[0]["result"] == "ok"


# --- round 3 (Deniz 2026-12-11): an entity that never comes back ends a lost action as unknown -------------------


def _pending(log: action_log.ActionLog, log_id: str, action: str, target: str | None) -> None:
    log.append(
        {
            "id": log_id,
            "ts": dt_util.utcnow().isoformat(),
            "action": action,
            "target": target,
            "result": "pending",
            "after": {"version": "2.0"} if action == "install_update" else None,
            "error_code": None,
        }
    )


@pytest.mark.parametrize("gone", ["removed", "disabled"])
async def test_a_lost_install_whose_entity_is_gone_is_unknown(
    hass: HomeAssistant, hass_ws_client, measured, gone: str
) -> None:
    """HA restarted during the install and the update entity does not come back (removed, or disabled: neither
    ever gets a state again): unknown, not pending for good. One still registered and enabled stays pending."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    ent_reg = er.async_get(hass)
    waiting = ent_reg.async_get_or_create(
        "update", "test_platform", "uid_waiting", suggested_object_id="waiting_firmware"
    )
    target = "update.gone_firmware"
    if gone == "disabled":
        ent_reg.async_get_or_create(
            "update",
            "test_platform",
            "uid_gone",
            suggested_object_id="gone_firmware",
            disabled_by=er.RegistryEntryDisabler.USER,
        )
    _pending(log, "gone", "install_update", target)
    _pending(log, "waiting", "install_update", waiting.entity_id)
    followers.resolve_lost(hass, entry.entry_id, log)
    assert [(e["id"], e["result"], e["error_code"], e["after"]) for e in log.entries()] == [
        ("gone", "unknown", None, {"version": "2.0"}),
        ("waiting", "pending", None, {"version": "2.0"}),  # registered and enabled: not back yet
    ]


async def test_a_lost_backup_whose_attempt_sensor_is_disabled_is_unknown(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """HA restarted during the panel's backup and its attempt sensor is disabled (it never gets a state): the
    result is unknown, not pending for good. With the sensor enabled but not back yet it stays pending."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    ent_reg = er.async_get(hass)
    attempt = ent_reg.async_get_or_create(
        "sensor",
        "backup",
        "last_attempted_automatic_backup",
        suggested_object_id="backup_last_attempted_automatic_backup",
    )
    _pending(log, "b", "start_backup", None)
    followers.resolve_lost(hass, entry.entry_id, log)
    assert log.entries()[0]["result"] == "pending"  # enabled, not back yet
    ent_reg.async_update_entity(attempt.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    followers.resolve_lost(hass, entry.entry_id, log)
    assert [(e["result"], e["error_code"]) for e in log.entries()] == [("unknown", None)]
