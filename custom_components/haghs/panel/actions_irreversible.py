"""Irreversible panel actions (SPEC items 11 to 13, package P7): delete entities and devices, install updates, back up.

Every command is admin only and runs through `actions.async_run_action`: the target is checked against the current
cycle and against Home Assistant's own rule for its UI; a call without the confirmation returns the preview the dialog
shows (`{ok: false, confirm_required: true, preview}`); the one call goes to Home Assistant's own API (the registries
as HA's config handlers use them, services with the admin's context so HA checks the admin itself); the action log
keeps what was done, for deletes everything that was removed.

Nothing here can be undone in Home Assistant: a deleted entity or device is gone (with its name, area, labels and
settings), an installed update has no downgrade (the backup made before is the way back), a backup stays until it is
deleted on HA's backup page. An update install and a backup run on after the command returned: their log entry stays
`pending` until HA's own call ends (an update until the entity reports the new version), and a Core update, which
restarts Home Assistant, is finished from the stored entry when the panel reads the snapshot after the restart.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Coroutine
from functools import partial
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant import loader
from homeassistant.components import websocket_api
from homeassistant.components.update import UpdateEntityFeature
from homeassistant.core import Context, Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util

from ..checks.updates import core_update_entity
from ..system import System
from . import api
from .actions import ActionContext, ActionError, ActionFailed, async_run_action
from .followers import follow_backup, follow_install, resolve_lost, start_follower
from .irreversible_plans import (
    CONFIRM_CORE,
    CONFIRM_DELETE,
    DeletePlan,
    UpdatePlan,
    device_plan,
    entity_plan,
    update_plan,
)

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator


_LOGGER = logging.getLogger(__name__)

ACTIONS: tuple[str, ...] = ("delete_entity", "delete_device", "install_update", "start_backup")
BACKUP_SETTINGS_PATH = "/config/backup/settings"
# How long a command waits for HA to start an install or a backup (a refusal comes at once), then answers `pending`.
INSTALL_START_WAIT = 30.0
BACKUP_START_WAIT = 5.0


# --- The snapshot hook -----------------------------------------------------------------------------------------


def enabled_actions(hass: HomeAssistant, context: api.EntryContext) -> set[str]:
    """Which of the four actions have a target in this cycle (the rows say which one). Also finishes the log entries
    of installs and backups whose follower a restart ended (a Core update always does)."""
    coord = context.coordinator
    if resolve_lost(hass, context.entry.entry_id, context.log) and coord is not None:
        # The open pages read the log again with the next result.
        hass.async_create_task(coord.async_request_refresh(), "haghs panel action finished")
    found: set[str] = set()
    if hass.services.has_service("backup", "create_automatic"):
        found.add("start_backup")
    if coord is None or not coord.data:
        return found
    if any(_offers(entity_plan, hass, coord, entity_id) for entity_id in coord.cycle.zombies):
        found.add("delete_entity")
    ent_reg = er.async_get(hass)
    devices = {
        entry.device_id
        for entity_id in coord.cycle.zombies
        if (entry := ent_reg.async_get(entity_id)) is not None and entry.device_id
    }
    if any(_offers(device_plan, hass, coord, device_id) for device_id in devices):
        found.add("delete_device")
    for entity_id in coord.cycle.updates:
        if _offers(update_plan, hass, coord, entity_id) and update_plan(
            hass, coord, entity_id
        ).supports(UpdateEntityFeature.INSTALL):
            found.add("install_update")
            break
    return found


def _offers(plan: Callable[..., Any], *args: Any) -> bool:
    try:
        plan(*args)
    except ActionError:
        return False
    return True


# --- Commands --------------------------------------------------------------------------------------------------


async def _command(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    action: str,
    target: str | None,
    parts: Callable[
        [HaghsDataUpdateCoordinator, ActionContext],
        tuple[
            Callable[[ActionContext], Awaitable[None]],
            Callable[[ActionContext], bool],
            Callable[[ActionContext], dict[str, Any]],
            Callable[[ActionContext], Awaitable[None]],
        ],
    ],
) -> None:
    """Look up the entry, run the action through the write layer, answer, and start a follower if one is needed."""
    entry_context = await api.async_entry_context(hass, connection, msg)
    if entry_context is None:
        return
    coord = entry_context.coordinator
    assert coord is not None  # required loaded
    params = {key: value for key, value in msg.items() if key not in ("id", "type", "entry_id")}
    context = ActionContext(action=action, target=target, user_id=connection.user.id, params=params)
    check, confirmed, preview, execute = parts(coord, context)

    async def refresh() -> int:
        # The runner calls this once the `pending` entry is in the log. The follower is registered before the
        # recalculation is awaited, so a snapshot served meanwhile never takes the entry for a lost one.
        follow = context.extra.get("follow")
        if follow is not None and context.log_id is not None:
            start_follower(
                hass,
                context.log_id,
                partial(
                    follow,
                    entry_id=entry_context.entry.entry_id,
                    log=entry_context.log,
                    log_id=context.log_id,
                ),
            )
        await coord.async_refresh()
        return coord.result_rev

    try:
        result = await async_run_action(
            hass,
            entry_id=entry_context.entry.entry_id,
            log=entry_context.log,
            context=context,
            check=check,
            confirmed=confirmed,
            preview=preview,
            execute=execute,
            refresh=refresh,
        )
    except ActionError as err:
        if err.code == "confirm_required":
            connection.send_result(
                msg["id"], {"ok": False, "confirm_required": True, "preview": err.preview}
            )
        else:
            connection.send_error(msg["id"], err.code, err.message or err.code)
        return
    connection.send_result(msg["id"], result)


def _delete_confirmed(context: ActionContext) -> bool:
    return context.params.get("confirm") == CONFIRM_DELETE and isinstance(
        context.params.get("expected"), str
    )


def _check_expected(context: ActionContext, plan: DeletePlan) -> None:
    """`changed` when a confirmed call names another list than the one the server finds now."""
    if _delete_confirmed(context) and context.params["expected"] != plan.expected:
        raise ActionError("changed")


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/delete_entity",
        vol.Required("entry_id"): str,
        vol.Required("entity_id"): str,
        vol.Optional("confirm"): vol.Any(bool, str),
        vol.Optional("expected"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_entity(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Remove one zombie entity from the entity registry (HA's `config/entity_registry/remove`)."""
    entity_id = msg["entity_id"]

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            plan = entity_plan(hass, coord, entity_id)
            _check_expected(ctx, plan)
            ctx.extra["plan"] = plan

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return ctx.extra["plan"].preview("delete_entity", entity_id)

        async def execute(ctx: ActionContext) -> None:
            plan: DeletePlan = ctx.extra["plan"]
            ctx.before = {"items": plan.items}
            er.async_get(hass).async_remove(entity_id)

        return check, _delete_confirmed, preview, execute

    await _command(hass, connection, msg, "delete_entity", entity_id, parts)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/delete_device",
        vol.Required("entry_id"): str,
        vol.Required("device_id"): str,
        vol.Optional("confirm"): vol.Any(bool, str),
        vol.Optional("expected"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_device(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Remove a device the way HA's device page does: the integration agrees, then the registry removes it."""
    device_id = msg["device_id"]

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            plan = device_plan(hass, coord, device_id)
            _check_expected(ctx, plan)
            ctx.extra["plan"] = plan

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return ctx.extra["plan"].preview("delete_device", device_id)

        async def execute(ctx: ActionContext) -> None:
            plan: DeletePlan = ctx.extra["plan"]
            config_entry = plan.config_entry
            assert config_entry is not None
            ctx.before = {"items": plan.items, "unlinked": plan.unlinked}
            try:
                integration = await loader.async_get_integration(hass, config_entry.domain)
                component = await integration.async_get_component()
            except (ImportError, loader.IntegrationNotFound) as err:
                # The panel's own translated reason, no English text from here.
                raise ActionError("not_removable", "integration_missing") from err
            if not await component.async_remove_config_entry_device(
                hass, config_entry, plan.device
            ):
                raise ActionError("not_removable", "integration_refused")
            dev_reg = dr.async_get(hass)
            if dev_reg.async_get(device_id) is None:
                return  # the integration removed it already, as HA allows
            if isinstance(getattr(plan.device, "config_entry_id", None), str):
                dev_reg.async_remove_device(device_id)  # HA 2026.11+: one config entry per device
            else:
                dev_reg.async_update_device(device_id, remove_config_entry_id=config_entry.entry_id)

        return check, _delete_confirmed, preview, execute

    await _command(hass, connection, msg, "delete_device", device_id, parts)


async def _start(
    hass: HomeAssistant,
    call: Coroutine[Any, Any, Any],
    name: str,
    wait: float,
    entity_id: str | None = None,
) -> asyncio.Task[Any]:
    """Start HA's call and wait until it ended, the update entity reports `in_progress`, or ``wait`` passed. Raises HA's
    refusal, and `ActionFailed` when the update had begun before it failed."""
    started = asyncio.Event()
    unsub: Callable[[], None] | None = None
    if entity_id is not None:

        @callback
        def changed(event: Event[Any]) -> None:
            new = event.data.get("new_state")
            if new is not None and new.attributes.get("in_progress") not in (None, False):
                started.set()

        # Before the call: it runs up to its first wait at once.
        unsub = async_track_state_change_event(hass, [entity_id], changed)
    task = hass.async_create_background_task(call, name)
    waiter = asyncio.ensure_future(started.wait())
    try:
        await asyncio.wait({task, waiter}, timeout=wait, return_when=asyncio.FIRST_COMPLETED)
    finally:
        waiter.cancel()
        if unsub is not None:
            unsub()
    if not task.done():
        return task
    if task.cancelled():
        # HA cancelled its own call (it stops): nothing runs. Not a CancelledError of this command, which would leave
        # the attempt unlogged and the command unanswered.
        raise ActionError("error")
    if (error := task.exception()) is not None:
        if started.is_set() and isinstance(error, HomeAssistantError):
            raise ActionFailed(str(error)) from error
        raise error
    return task


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/install_update",
        vol.Required("entry_id"): str,
        vol.Required("entity_id"): str,
        vol.Required("version"): str,
        vol.Optional("backup", default=False): bool,
        vol.Optional("confirm"): vol.Any(bool, str),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_install_update(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """`update.install` for a pending update HAGHS lists, with the admin's context; answers once HA started it."""
    entity_id = msg["entity_id"]
    version = msg["version"]
    backup = msg["backup"]
    user_id = connection.user.id

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            plan = update_plan(hass, coord, entity_id)
            if plan.latest != version and confirmed(ctx):
                raise ActionError("changed")  # HA offers another version than the dialog showed
            ctx.extra["plan"] = plan

        def confirmed(ctx: ActionContext) -> bool:
            # Asked before `check` (the write layer decides first whether this call is an attempt), so Core is
            # recognised here directly, the same way `update_plan` does.
            confirm = ctx.params.get("confirm")
            core = entity_id == core_update_entity(System.of(hass))
            return confirm == CONFIRM_CORE if core else confirm is True

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return {**ctx.extra["plan"].preview(), "backup": backup}

        async def execute(ctx: ActionContext) -> None:
            plan: UpdatePlan = ctx.extra["plan"]
            data: dict[str, Any] = {"entity_id": entity_id, "backup": backup}
            # HA refuses a version for entities without SPECIFIC_VERSION; without it HA installs the latest version,
            # which the check above compared with the one the dialog showed.
            if plan.supports(UpdateEntityFeature.SPECIFIC_VERSION):
                data["version"] = version
            ctx.before = {
                "title": plan.title,
                "installed": plan.installed,
                "latest": plan.latest,
                "core": plan.core,
                "backup": backup,
            }
            ctx.after = {"version": version}
            ctx.result = "pending"
            task = await _start(
                hass,
                hass.services.async_call(
                    "update", "install", data, blocking=True, context=Context(user_id=user_id)
                ),
                f"haghs panel install {entity_id}",
                INSTALL_START_WAIT,
                entity_id,
            )

            ctx.extra["follow"] = partial(
                follow_install, hass, task=task, entity_id=entity_id, version=version
            )

        return check, confirmed, preview, execute

    await _command(hass, connection, msg, "install_update", entity_id, parts)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/start_backup",
        vol.Required("entry_id"): str,
        vol.Optional("confirm"): vol.Any(bool, str),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_start_backup(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """`backup.create_automatic` (HA's admin service, automatic backup settings) with the admin's context."""
    user_id = connection.user.id

    def parts(coord: HaghsDataUpdateCoordinator, context: ActionContext) -> Any:
        async def check(ctx: ActionContext) -> None:
            return None  # HA refuses itself (no backup integration, no location, a backup running)

        def confirmed(ctx: ActionContext) -> bool:
            return ctx.params.get("confirm") is True

        def preview(ctx: ActionContext) -> dict[str, Any]:
            return {"action": "start_backup", "settings": BACKUP_SETTINGS_PATH, "confirm": True}

        async def execute(ctx: ActionContext) -> None:
            ctx.before = {"status": (coord.data or {}).get("backup_status")}
            started = dt_util.utcnow()  # HA records the attempt after this
            ctx.result = "pending"
            task = await _start(
                hass,
                hass.services.async_call(
                    "backup",
                    "create_automatic",
                    {},
                    blocking=True,
                    context=Context(user_id=user_id),
                ),
                "haghs panel backup",
                BACKUP_START_WAIT,
            )

            ctx.extra["follow"] = partial(follow_backup, hass, task=task, started=started)

        return check, confirmed, preview, execute

    await _command(hass, connection, msg, "start_backup", None, parts)


COMMANDS: tuple[Callable[..., Any], ...] = (
    ws_delete_entity,
    ws_delete_device,
    ws_install_update,
    ws_start_backup,
)
