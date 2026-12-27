"""Long updates and restarts in the middle of one (v2.7): the action log ends every attempt with what really happened."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from functools import partial
from typing import Any
from unittest.mock import AsyncMock

import pytest
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.haghs.const import DATA_BOOT_TIME, DOMAIN
from custom_components.haghs.panel import action_log, actions, followers
from tests.test_panel_irreversible import ask, log_entries, setup
from tests.test_panel_irreversible_updates import (  # noqa: F401 (fixtures)
    CORE,
    FakeUpdate,
    _pending,
    add_update,
    backup_event,
    backup_sensors,
    measured,
    quick,
    settle,
)


async def log_of(hass: HomeAssistant, entry: Any) -> action_log.ActionLog:
    return await action_log.async_get_action_log(hass, entry.entry_id)


@pytest.mark.parametrize("state", [None, STATE_UNAVAILABLE])
async def test_an_update_whose_integration_never_loads_again_does_not_run_forever(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
    freezer,
    state: str | None,
) -> None:
    _client, entry = await setup(hass, hass_ws_client)
    log = await log_of(hass, entry)
    target = er.async_get(hass).async_get_or_create("update", "zha", "firmware").entity_id
    if state is not None:
        hass.states.async_set(target, state, {"restored": True})
    _pending(log, "lost", "install_update", target)
    hass.data[DOMAIN][DATA_BOOT_TIME] = dt_util.utcnow()
    freezer.tick(followers.LOST_WAIT)
    assert followers.resolve_lost(hass, entry.entry_id, log) is False
    assert log.entries()[0]["result"] == "pending"  # it may still come back
    freezer.tick(timedelta(seconds=1))
    assert followers.resolve_lost(hass, entry.entry_id, log) is True
    assert log.entries()[0]["result"] == "unknown"
    # The integration loads after all: the version tells.
    hass.states.async_set(target, "off", {"installed_version": "2.0", "latest_version": "2.0"})
    assert followers.resolve_lost(hass, entry.entry_id, log) is True
    assert log.entries()[0]["result"] == "ok"


async def test_a_version_that_comes_days_later_came_some_other_way(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
    freezer,
) -> None:
    _client, entry = await setup(hass, hass_ws_client)
    log = await log_of(hass, entry)
    _pending(log, "a", "install_update", CORE)
    hass.states.async_set(CORE, "on", {"installed_version": "1.0", "latest_version": "2.0"})
    assert followers.resolve_lost(hass, entry.entry_id, log) is True
    assert log.entries()[0]["result"] == "unknown"
    freezer.tick(followers.CONFIRM_WINDOW + timedelta(seconds=1))
    hass.states.async_set(CORE, "off", {"installed_version": "2.0", "latest_version": "2.0"})
    assert followers.resolve_lost(hass, entry.entry_id, log) is False
    assert log.entries()[0]["result"] == "unknown"


async def test_a_lost_backup_waits_for_the_entity_that_tells_a_failure(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
    freezer,
) -> None:
    """After a restart the sensors are back before the event entity: only that one knows of a failure."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await log_of(hass, entry)
    started = dt_util.utcnow()
    _pending(log, "b", "start_backup", None)
    backup_sensors(hass, attempt=started, success=started - timedelta(days=1))
    er.async_get(hass).async_get_or_create(
        "event", "backup", "automatic_backup_event", suggested_object_id="backup_automatic_backup"
    )
    assert followers.resolve_lost(hass, entry.entry_id, log) is False
    backup_event(hass, "failed", started + timedelta(minutes=3))
    assert followers.resolve_lost(hass, entry.entry_id, log) is True
    assert (log.entries()[0]["result"], log.entries()[0]["error_code"]) == ("error", "error")

    # An event entity that never comes back ends the waiting too.
    _pending(log, "c", "start_backup", None)
    hass.states.async_set("event.backup_automatic_backup", STATE_UNAVAILABLE)
    hass.data[DOMAIN][DATA_BOOT_TIME] = dt_util.utcnow()
    assert followers.resolve_lost(hass, entry.entry_id, log) is False
    freezer.tick(followers.LOST_WAIT + timedelta(seconds=1))
    assert followers.resolve_lost(hass, entry.entry_id, log) is True
    assert log.entries()[1]["result"] == "unknown"


async def test_an_update_that_fails_at_once_is_an_error_no_refusal(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
    quick,  # noqa: F811
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(
        hass, entry, FakeUpdate("update.firmware", fail=HomeAssistantError("Download failed"))
    )
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.3.0", confirm=True
    )
    assert response["error"] == {"code": "error", "message": "Download failed"}
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("error", "error")


async def test_the_dialog_opens_with_the_version_offered_by_now(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
    quick,  # noqa: F811
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    update = await add_update(hass, entry, FakeUpdate("update.firmware"))
    response = await ask(
        client, entry, "install_update", entity_id=update.entity_id, version="1.2.9"
    )
    assert response["result"]["preview"]["latest"] == "1.3.0"
    assert await log_entries(hass, entry) == []


async def test_a_stop_during_the_first_seconds_leaves_a_trace(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """Home Assistant stops before the update said that it runs: the entry is there and is finished after the start."""
    _client, entry = await setup(hass, hass_ws_client)
    log = await log_of(hass, entry)
    begun = asyncio.Event()

    async def execute(context: actions.ActionContext) -> None:
        context.before, context.after, context.result = (
            {"title": "x"},
            {"version": "2.0"},
            "pending",
        )
        begun.set()
        await asyncio.Event().wait()

    context = actions.ActionContext(action="install_update", target=CORE, user_id=None, params={})
    run = partial(
        actions.async_run_action,
        hass,
        entry_id=entry.entry_id,
        log=log,
        context=context,
        check=AsyncMock(),
        confirmed=lambda _context: True,
        preview=lambda _context: {},
        execute=execute,
        refresh=AsyncMock(return_value=1),
    )
    task = hass.async_create_task(run())
    await begun.wait()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["before"], record["after"]) == (
        "pending",
        {"title": "x"},
        {"version": "2.0"},
    )
    hass.states.async_set(CORE, "off", {"installed_version": "2.0", "latest_version": "2.0"})
    assert followers.resolve_lost(hass, entry.entry_id, log) is True
    assert log.entries()[0]["result"] == "ok"


async def test_a_cancelled_check_leaves_no_trace(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    _client, entry = await setup(hass, hass_ws_client)
    log = await log_of(hass, entry)
    context = actions.ActionContext(action="install_update", target=CORE, user_id=None, params={})
    with pytest.raises(asyncio.CancelledError):
        await actions.async_run_action(
            hass,
            entry_id=entry.entry_id,
            log=log,
            context=context,
            check=AsyncMock(side_effect=asyncio.CancelledError),
            confirmed=lambda _context: True,
            preview=lambda _context: {},
            execute=AsyncMock(),
            refresh=AsyncMock(return_value=1),
        )
    assert log.entries() == []


async def test_a_finished_entry_reaches_the_open_panel(
    hass: HomeAssistant,
    hass_ws_client,
    measured,  # noqa: F811
) -> None:
    """A snapshot that finishes a lost update is followed by a new result, so every open page reads the log again."""
    client, entry = await setup(hass, hass_ws_client)
    _pending(await log_of(hass, entry), "a", "install_update", CORE)
    hass.states.async_set(CORE, "off", {"installed_version": "2.0", "latest_version": "2.0"})
    before = entry.runtime_data.result_rev
    for _ in range(2):  # once is enough
        await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
        assert (await client.receive_json())["success"] is True
        await settle(hass)
    assert entry.runtime_data.result_rev == before + 1


async def test_a_follower_that_is_over_at_once_is_not_kept(hass: HomeAssistant) -> None:
    async def nothing() -> None:
        return None

    followers.start_follower(hass, "a", nothing)
    await settle(hass)
    assert followers._followers(hass) == {}
