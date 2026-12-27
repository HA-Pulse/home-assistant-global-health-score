"""The panel's reversible actions (SPEC item 2, 3, 4; P4): recalculate, ignore, unignore, disable, enable.

Every command is for administrators only, takes the `entry_id` of a loaded HAGHS entry and runs through the one
write layer (`actions.async_run_action`: one write per entry at a time, rate limit for recalculate, target checked
against the current cycle, confirmation, one change through Home Assistant's own registry API, action log entry,
recalculation). Ignore and Disable work only on an entity of the current zombie set; Unignore and Enable only on
an entity whose single-entity exclusion row says so (label on the entity, disabled by the user). The writes are
the ones Home Assistant's own entity settings make (`config/entity_registry/update`): the entity's labels and its
`disabled_by`. Ignore without any ignore label creates the label `haghs_ignore` (the setup's own path) and adds it
to the ignore labels of this entry.

A call without `confirm: true` changes nothing and answers `{ok: false, code: "confirm_required", preview}` with
what the dialog shows. Refusals answer with the fixed error codes (SPEC D.2).
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

import attr
import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import RELOAD_AFTER_UPDATE_DELAY
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from ..config_flow import _ensure_default_label
from ..const import CONF_IGNORE_LABELS, DEFAULT_IGNORE_LABEL_NAME
from .action_parts import (
    LABEL_KINDS,
    Action,
    configured_labels,
    counts_after,
    current_zombie,
    default_label_id,
    excluded_entity,
    gain_of,
    label_in_use,
    label_info,
    last_lasting,
    place_of,
    preview_of,
    refusal,
    registry_entry_of,
)
from .actions import ActionContext, ActionError
from .api import async_entry_context

_LOGGER = logging.getLogger(__name__)
# The actions this module offers; the snapshot's `actions_enabled` turns them on while the module is registered.
ACTIONS: tuple[str, ...] = ("recalculate", "ignore", "unignore", "disable", "enable")


class _Recalculate(Action):
    async def check(self, context: ActionContext) -> None:
        return None

    async def execute(self, context: ActionContext) -> None:
        return None  # the recalculation is the refresh that follows


class IgnoreAction(Action):
    async def check(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        reg_entry = current_zombie(self.hass, self.coord, entity_id)
        configured = configured_labels(self.hass, self.entry)
        wanted = context.params.get("label_id")
        if wanted is not None and wanted not in configured:
            raise refusal("no_ignore_label")
        label_id = wanted or (configured[0] if configured else None)
        context.extra.update(
            where=place_of(self.hass, reg_entry),
            configured=configured,
            label_id=label_id,
            create=label_id is None,
        )
        context.before = {"labels": sorted(reg_entry.labels)}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        configured = context.extra["configured"]
        label_id = context.extra["label_id"]
        create_label = None
        if context.extra["create"]:
            # No ignore label yet: an existing label named haghs_ignore is reused, else it is created.
            label_id = default_label_id(self.hass)
            create_label = DEFAULT_IGNORE_LABEL_NAME if label_id is None else None
        return preview_of(
            context,
            gain=gain_of(self.coord, [str(context.target)]),
            label=label_info(self.hass, label_id),
            labels=[label_info(self.hass, label) for label in configured],
            create_label=create_label,
            adds_ignore_label=context.extra["create"],
        )

    def result(self, result: dict[str, Any]) -> dict[str, Any]:
        # True when the new ignore label reloads the entry: the panel updates after the reload, not now.
        return {**result, "reloading": self.options_changed}

    async def execute(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        registry = er.async_get(self.hass)
        label_id = context.extra["label_id"]
        created = False
        if context.extra["create"]:
            existed = default_label_id(self.hass)
            label_id = _ensure_default_label(self.hass)
            if label_id is None:
                raise refusal("no_ignore_label")
            created = existed is None
        # Set once the entity's labels are written: what the rollback gives back.
        previous: set[str] | None = None
        try:
            current = set(registry_entry_of(registry, entity_id).labels)
            labels = current | {label_id}
            registry.async_update_entity(entity_id, labels=labels)
            previous = current
            after: dict[str, Any] = {"labels": sorted(labels), "label_id": label_id}
            if context.extra["create"]:
                # Second step of the same action: the label becomes an ignore label of this entry (the entry
                # reloads).
                raw = list({**self.entry.data, **self.entry.options}.get(CONF_IGNORE_LABELS) or [])
                ignore_labels = raw if label_id in raw else [*raw, label_id]
                context.before = {**context.before, "ignore_labels": raw}
                # True only when the options changed (and so the entry reloads); a stale id of a deleted
                # haghs_ignore that came back under the same id changes nothing, so the panel recalculates now.
                changed = self.hass.config_entries.async_update_entry(
                    self.entry, options={**self.entry.options, CONF_IGNORE_LABELS: ignore_labels}
                )
                self.options_changed = changed is True
                after.update(ignore_labels=ignore_labels, label_created=created)
        except Exception:
            # Nothing would exclude the entity by that label: what this action wrote goes back, and the action is
            # logged as refused or failed with its own error, as any other (a failed rollback only adds a WARNING).
            self._roll_back(entity_id, label_id, previous, created)
            raise
        context.after = after

    def _roll_back(
        self, entity_id: str, label_id: str, previous: set[str] | None, created: bool
    ) -> None:
        """Undo a failed Ignore: the entity gets its labels from before back, and a label this action created goes
        again while nothing else uses it. Never raises: the original error is what the action log records."""
        if previous is not None:
            try:
                er.async_get(self.hass).async_update_entity(entity_id, labels=previous)
            except Exception:
                _LOGGER.warning(
                    "HAGHS: The failed panel action ignore could not give %s its labels back; remove the"
                    " label %s from it by hand",
                    entity_id,
                    label_id,
                    exc_info=True,
                )
        if not created:
            return
        try:
            if not label_in_use(self.hass, label_id):
                lr.async_get(self.hass).async_delete(label_id)
        except Exception:
            _LOGGER.warning(
                "HAGHS: The failed panel action ignore could not delete the label %s it created",
                label_id,
                exc_info=True,
            )


class UnignoreAction(Action):
    async def check(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        reg_entry, found = excluded_entity(self.hass, self.coord, entity_id)
        label_id = context.params["label_id"]
        if (
            found.kind not in LABEL_KINDS
            or found.via != "entity"
            or found.label_id != label_id
            or label_id not in reg_entry.labels
        ):
            raise refusal("not_excluded")
        # What still excludes the entity once this label is gone: another ignore label on it, its device, parent
        # device or area (a pattern or a disabled entity would have made this row a different kind).
        without = attr.evolve(reg_entry, labels=set(reg_entry.labels) - {label_id})
        context.extra.update(
            where=place_of(self.hass, reg_entry),
            label_id=label_id,
            remaining=self.coord.exclusions.find(entity_id, without),
        )
        context.before = {"labels": sorted(reg_entry.labels)}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        remaining = context.extra["remaining"]
        return preview_of(
            context,
            label=label_info(self.hass, context.extra["label_id"]),
            would_count=False
            if remaining is not None
            else counts_after(self.hass, self.coord, str(context.target)),
            still_excluded=None
            if remaining is None
            else {
                "kind": remaining.kind,
                "via": remaining.via,
                "label": label_info(self.hass, remaining.label_id),
            },
        )

    async def execute(self, context: ActionContext) -> None:
        entity_id = str(context.target)
        registry = er.async_get(self.hass)
        labels = set(registry_entry_of(registry, entity_id).labels) - {context.extra["label_id"]}
        registry.async_update_entity(entity_id, labels=labels)
        context.after = {"labels": sorted(labels), "label_id": context.extra["label_id"]}


class DisableAction(Action):
    async def check(self, context: ActionContext) -> None:
        reg_entry = current_zombie(self.hass, self.coord, str(context.target))
        context.extra["where"] = place_of(self.hass, reg_entry)
        context.before = {"disabled_by": None}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        return preview_of(context, gain=gain_of(self.coord, [str(context.target)]))

    async def execute(self, context: ActionContext) -> None:
        er.async_get(self.hass).async_update_entity(
            str(context.target), disabled_by=er.RegistryEntryDisabler.USER
        )
        context.after = {"disabled_by": er.RegistryEntryDisabler.USER.value}


class EnableAction(Action):
    async def check(self, context: ActionContext) -> None:
        reg_entry, found = excluded_entity(self.hass, self.coord, str(context.target))
        if found.kind != "disabled_entity" or found.disabled_by != "user":
            raise refusal("not_excluded")
        # As Home Assistant's own entity settings: an entity of a disabled device or entry cannot be enabled
        # (HA 2026.11 would quietly mark it disabled by the device instead).
        device = (
            dr.async_get(self.hass).async_get(reg_entry.device_id) if reg_entry.device_id else None
        )
        if device is not None and device.disabled:
            raise refusal("device_disabled")
        config_entry = (
            self.hass.config_entries.async_get_entry(reg_entry.config_entry_id)
            if reg_entry.config_entry_id
            else None
        )
        if config_entry is not None and config_entry.disabled_by is not None:
            # As Home Assistant: not while its integration entry is disabled.
            raise refusal("ha_refused")
        # Home Assistant reloads the entity's integration entry about 30 s after enabling; without an entry
        # (or one that cannot unload) it needs a restart, as its own entity settings say.
        reload_after = (
            RELOAD_AFTER_UPDATE_DELAY
            if config_entry is not None and config_entry.supports_unload
            else None
        )
        context.extra.update(where=place_of(self.hass, reg_entry), reload_after_s=reload_after)
        context.before = {"disabled_by": "user"}

    def preview(self, context: ActionContext) -> dict[str, Any]:
        return preview_of(context, reload_after_s=context.extra["reload_after_s"])

    async def execute(self, context: ActionContext) -> None:
        er.async_get(self.hass).async_update_entity(str(context.target), disabled_by=None)
        context.after = {"disabled_by": None}

    def result(self, result: dict[str, Any]) -> dict[str, Any]:
        return {**result, "reload_after_s": self.context.extra["reload_after_s"]}


UNDO_OF = {"unignore": "ignore", "enable": "disable"}


async def _async_handle(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    action: str,
    kind: type[Action],
) -> None:
    found = await async_entry_context(hass, connection, msg)
    if found is None:
        return
    target = msg.get("entity_id")
    params = {key: msg[key] for key in ("confirm", "label_id") if key in msg}
    if action == "recalculate":
        params["confirm"] = True  # changes no data: nothing to confirm
    undone = UNDO_OF.get(action)
    context = ActionContext(
        action=action,
        target=target,
        user_id=connection.user.id if connection.user is not None else None,
        params=params,
        # An Unignore undoes only the ignore of its own label on the same entity (Enable has no label).
        undo_of=last_lasting(found.log, undone, target, params.get("label_id"))
        if undone and target
        else None,
    )
    coordinator = found.coordinator
    if (
        coordinator is None
    ):  # async_entry_context requires a loaded entry; kept for the type checker
        connection.send_error(msg["id"], "not_loaded", "The HAGHS entry is not loaded")
        return
    runner = kind(hass, found.entry, coordinator, found.log, context)
    try:
        result = await runner.run()
    except ActionError as err:
        if err.code == "confirm_required":
            connection.send_result(
                msg["id"], {"ok": False, "code": "confirm_required", "preview": err.preview}
            )
            return
        connection.send_error(msg["id"], err.code, err.message or err.code)
        return
    connection.send_result(msg["id"], result)


def _command(action: str, kind: type[Action], schema: dict[Any, Any]) -> Callable[..., Any]:
    @websocket_api.websocket_command(
        {
            vol.Required("type"): "haghs/recalculate"
            if action == "recalculate"
            else f"haghs/action/{action}",
            vol.Required("entry_id"): str,
            **schema,
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def handler(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        await _async_handle(hass, connection, msg, action, kind)

    handler.__name__ = handler.__qualname__ = f"ws_{action}"
    return handler


_CONFIRM = {vol.Optional("confirm", default=False): bool}
_ENTITY = {vol.Required("entity_id"): cv.entity_id}

ws_recalculate = _command("recalculate", _Recalculate, {})
ws_ignore = _command(
    "ignore", IgnoreAction, {**_ENTITY, vol.Optional("label_id"): cv.string, **_CONFIRM}
)
ws_unignore = _command(
    "unignore", UnignoreAction, {**_ENTITY, vol.Required("label_id"): cv.string, **_CONFIRM}
)
ws_disable = _command("disable", DisableAction, {**_ENTITY, **_CONFIRM})
ws_enable = _command("enable", EnableAction, {**_ENTITY, **_CONFIRM})

COMMANDS: tuple[Callable[..., Any], ...] = (
    ws_recalculate,
    ws_ignore,
    ws_unignore,
    ws_disable,
    ws_enable,
)
