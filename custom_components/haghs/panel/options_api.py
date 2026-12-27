"""The panel's settings commands (SPEC D.1, item 8): read the options form and save single changes.

`haghs/options/get` returns what the options flow shows (`haghs-options/1`). `haghs/options/set` takes a partial
``changes`` dict, merges it with the stored values and runs it through the options flow's own form schema (the type
and range checks of HA's data-entry flows) and then `options_schema.validate_options`, so the panel refuses exactly
what the options flow refuses, with the flow's error keys. A valid change is saved as the options flow saves it
(`async_update_entry(options=...)`, the update listener reloads a loaded entry) through the write runner, so it lands
in the action log like every other panel write. Both commands also work for an entry that is not loaded. Unlike the
flow, ``null`` never resets a field with a default (`check_changes`). `COMMANDS` is registered by the
`PACKAGE_MODULES` loop of `api.async_register_commands` (P2).
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from typing import Any, cast

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from ..options_schema import (
    OPTIONS_FORMAT,
    OptionSpec,
    build_schema,
    option,
    options,
    options_payload,
    panel_values,
    sorted_entries,
    validate_options,
)
from .action_log import ActionLog
from .actions import ActionContext, ActionError, async_run_action
from .api import async_entry_context

ACTION = "options"
# A field the form schema refuses (wrong type, out of range, unknown key): the fixed error code of SPEC D.2.
INVALID = "invalid_format"
# How long a command waits for a running setup or reload of the entry (saving options reloads it).
RELOAD_WAIT_S = 30


def option_keys() -> frozenset[str]:
    """The fields of the options form (the panel edits the same ones)."""
    return frozenset(spec.key for spec in options() if "options" in spec.flows)


def _clearable(spec: OptionSpec) -> bool:
    """Whether ``null`` / ``""`` empties the field (nullable, or no default to fall back to)."""
    return spec.nullable or not spec.has_default


async def _async_entry_context(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> tuple[ConfigEntry, ActionLog, bool] | None:
    """The HAGHS entry of the message, its action log and whether no setup or reload is still running; None after
    sending the error.

    Unlike the other panel commands, the settings work for an entry that is not loaded (setup error, setup retry,
    unloaded), as the options flow does: the settings are how a user repairs such an entry. A disabled entry is
    `not_loaded`: Home Assistant offers no options for it either (its row shows "Enable" instead of the gear).
    Saving reloads the entry in a task of its own; a command that arrives meanwhile (the next field the user changed)
    waits for that reload, so no change lands between the unload and the new setup. If the reload does not end within
    `RELOAD_WAIT_S`, the third value is False (`set` refuses with `busy`; `get` answers with the entry as it is).
    """
    context = await async_entry_context(hass, connection, msg, require_loaded=False)
    if context is None:
        return None
    entry = context.entry
    settled = True
    if entry.setup_lock.locked():
        try:
            async with asyncio.timeout(RELOAD_WAIT_S):
                await entry.setup_lock.acquire()
        except TimeoutError:
            settled = False
        else:
            entry.setup_lock.release()
    if entry.disabled_by is not None:
        connection.send_error(msg["id"], "not_loaded", "The HAGHS entry is disabled")
        return None
    return entry, context.log, settled


def _form_input(values: Mapping[str, Any]) -> dict[str, Any]:
    """The values as the options form submits them: an empty field is left out (the schema fills its default)."""
    return {key: value for key, value in values.items() if value is not None and value != ""}


def check_changes(
    entry: ConfigEntry, changes: Mapping[str, Any], entries: list[ConfigEntry]
) -> tuple[dict[str, Any] | None, dict[str, str]]:
    """(the options to store, {}) or (None, the errors per field) for ``changes`` on top of the stored values.

    First the options flow's form schema (as HA's data-entry flow applies it to every submitted form; a field it
    refuses gets ``invalid_format``, an unknown key ``base``), then `validate_options` with the flow's error keys.

    ``null`` or ``""`` clears a field that can be empty (nullable, or without a default: stored as None / []). For a
    field with a default that cannot be empty it is ``invalid_format``: the flow fills an empty field of that kind
    with its default, the panel does not reset a value the user did not ask to reset.

    A key that is not a field of the options form is ``base`` before anything else, whatever its value (an empty one
    would otherwise be dropped with the other empty fields and the change would pass unnoticed).
    """
    if any(key not in option_keys() for key in changes):
        return None, {"base": INVALID}
    entry_ids = [other.entry_id for other in entries]
    schema = build_schema("options", entries)
    errors: dict[str, str] = {
        key: INVALID
        for key, value in changes.items()
        if value is None or value == ""
        if key in option_keys() and not _clearable(option(key))
    }
    if errors:
        return None, errors
    submitted = _form_input({**panel_values(entry, entry_ids), **changes})
    try:
        checked = cast("dict[str, Any]", schema(submitted))
    except vol.Invalid as err:
        raised = err.errors if isinstance(err, vol.MultipleInvalid) else [err]
        for error in raised:
            # A form error belongs to the field its path starts with. HA's flow maps only a one-part path to its
            # field (`data_entry_flow._map_error_to_schema_errors`); the panel also maps a longer one (an item of a
            # list field: ``[key, index]``) to that field, so the page can name it. Without a field: ``base``.
            key = error.path[0] if error.path else None
            errors[str(key) if key is not None and key in schema.schema else "base"] = INVALID
        return None, errors
    return validate_options(checked, entry_ids)


def _changed(
    before: Mapping[str, Any], after: Mapping[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """The keys a save changes: their values before and after (for the action log)."""
    keys = [key for key in after if before.get(key) != after.get(key)]
    return {key: before.get(key) for key in keys}, {key: after[key] for key in keys}


@websocket_api.websocket_command(
    {vol.Required("type"): "haghs/options/get", vol.Required("entry_id"): str}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_options_get(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """The options form of the entry (`haghs-options/1`): values, fields and sections."""
    found = await _async_entry_context(hass, connection, msg)
    if found is None:
        return
    entry, _log, _settled = found
    entries = sorted_entries(hass.config_entries.async_entries())
    connection.send_result(msg["id"], options_payload(entry, entries))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/options/set",
        vol.Required("entry_id"): str,
        vol.Required("changes"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_options_set(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Save ``changes`` (a partial form) as the options flow would: ``{ok, values, errors}``.

    Refused input saves nothing and answers ``ok: false`` with the errors per field (also for the conditional pair:
    labels and helper are saved together or not at all, so the page sends both in one change).
    """
    found = await _async_entry_context(hass, connection, msg)
    if found is None:
        return
    entry, log, settled = found
    entries = sorted_entries(hass.config_entries.async_entries())
    entry_ids = [other.entry_id for other in entries]
    changes: dict[str, Any] = msg["changes"]
    stored = panel_values(entry, entry_ids)
    values, errors = check_changes(entry, changes, entries)
    if settled and values is not None and {key: values.get(key) for key in stored} == stored:
        # Nothing the panel shows changes (also for an entry whose options never went through the flow): nothing
        # to save, to reload or to log.
        connection.send_result(
            msg["id"], {"format": OPTIONS_FORMAT, "ok": True, "values": stored, "errors": {}}
        )
        return
    context = ActionContext(
        action=ACTION,
        target=None,
        user_id=connection.user.id,
        params={"changes": changes},
        before={key: stored.get(key) for key in changes},
    )

    async def check(ctx: ActionContext) -> None:
        if not settled:  # a setup or reload still runs after the wait: saving now could be lost
            raise ActionError("busy")
        if values is None:
            ctx.extra["errors"] = errors
            raise ActionError(INVALID)
        ctx.extra["values"] = values
        ctx.before, ctx.after = _changed(stored, values)

    async def execute(ctx: ActionContext) -> None:
        # As the options flow saves: a loaded entry's update listener reloads it; an entry that is not loaded has no
        # listener and takes the options at its next setup (a setup retry, or the user's reload), as after the flow.
        hass.config_entries.async_update_entry(entry, options=ctx.extra["values"])

    async def refresh() -> int:
        # The reload the save starts recalculates; nothing to do before it (and nothing to do without a coordinator).
        coordinator = getattr(entry, "runtime_data", None)
        return coordinator.result_rev if coordinator is not None else 0

    try:
        await async_run_action(
            hass,
            entry_id=entry.entry_id,
            log=log,
            context=context,
            check=check,
            confirmed=_always,
            preview=_no_preview,
            execute=execute,
            refresh=refresh,
        )
    except ActionError as err:
        if "errors" in context.extra:
            connection.send_result(
                msg["id"],
                {
                    "format": OPTIONS_FORMAT,
                    "ok": False,
                    "values": stored,
                    "errors": context.extra["errors"],
                },
            )
            return
        connection.send_error(msg["id"], err.code, err.message or err.code)
        return
    connection.send_result(
        msg["id"],
        {
            "format": OPTIONS_FORMAT,
            "ok": True,
            "values": panel_values(entry, entry_ids),
            "errors": {},
        },
    )


def _always(_ctx: ActionContext) -> bool:
    """Settings save on change (item 8): no confirmation step."""
    return True


def _no_preview(_ctx: ActionContext) -> dict[str, Any]:
    return {}


COMMANDS = (ws_options_get, ws_options_set)
