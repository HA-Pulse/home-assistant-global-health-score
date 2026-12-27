"""Pause and resume (v2.6): "it is off on purpose, count it again when it is back" for one cause of the panel.

`haghs/action/pause` takes the ID of a cause (`causes.py`), looks it up in the cycle the panel shows and pauses what
stands behind it: the failed integration entry, the devices that are gone, or the single entities. Without
``confirm: true`` it answers with the preview (what would be paused and the score after it). `haghs/action/resume` ends pauses.
Nothing in Home Assistant changes: a pause is HAGHS's own note (`pauses.py`), so both can be taken back at any time.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from ..checks import sources
from ..pauses import KINDS, Pause, covering
from ..scoring import Change, apply_change
from .actions import ActionContext, ActionError, async_run_action, require_complete_cycle
from .api import async_entry_context
from .cause_facts import current_cause
from .causes import without
from .excluded import EXCLUSION_ITEMS_CAP

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator
    from .causes import Cause

ACTIONS: tuple[str, ...] = ("pause", "resume")
PAUSE_FORMAT = "haghs-pause-preview/1"
# The causes that can come back by themselves. Leftovers cannot: they are deleted or ignored.
PAUSABLE = frozenset({"integration", "network", "device", "partial", "entity"})


def pauses_for(hass: HomeAssistant, cause: Cause) -> list[Pause]:
    """What to pause for a cause: the entry that failed, else whole devices, else the single entities."""
    now = dt_util.utcnow()
    if cause.kind == "integration" and cause.entry is not None:
        return [Pause("entry", cause.entry.entry_id, cause.entry.title, now)]
    if cause.kind in ("network", "device"):
        names = {item.device_id: item.device_name for item in cause.lost}
        return [
            Pause("device", device_id, names.get(device_id) or device_id, now)
            for device_id in cause.device_ids
        ]
    ent_reg = er.async_get(hass)
    entries = [(ent_reg.async_get(item.entity_id), item) for item in cause.lost]
    return [Pause("entity", entry.id, item.name, now) for entry, item in entries if entry]


def score_after(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, cause: Cause, pauses: list[Pause]
) -> int:
    """The score once the cause is paused. A repair in the cause keeps counting (only Home Assistant can take it back),
    a pending update, a watched sensor or an entity of another cause that belongs to what is paused no longer does."""
    ent_reg = er.async_get(hass)
    keyed = {pause.key: pause for pause in pauses}
    own = {item.entity_id for item in cause.lost}
    others = [
        entity_id
        for entity_id in coord.cycle.zombies
        if entity_id not in own and covering(keyed, ent_reg.async_get(entity_id)) is not None
    ]
    after = apply_change(
        without(coord.score_inputs, [replace(cause, repairs=[])]),
        Change.zombie_subset(len(others), coord.cycle.zombies_per_failed_entry(others)),
    )
    app = after.app
    for source in sources().values():
        if not source.grouped:  # the cause itself holds what the panel groups
            counted = coord.cycle.counted.get(source.name, ())
            paused = sum(covering(keyed, ent_reg.async_get(item)) is not None for item in counted)
            app = app.fewer(source.name, paused) if paused else app
    return replace(after, app=app).score


def _writable(coord: HaghsDataUpdateCoordinator) -> None:
    if coord.pauses.blocked:
        raise ActionError("ha_refused", Path(coord.pauses.path).name)


async def async_handle(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    action: str,
    target: str,
    build: Callable[[HaghsDataUpdateCoordinator], Any],
) -> None:
    """One write of a cause's answer through the write layer; `build` gives its check, preview and execution."""
    found = await async_entry_context(hass, connection, msg)
    if found is None or (coord := found.coordinator) is None:
        return
    check, preview, execute = build(coord)

    async def refresh() -> int:
        await coord.async_refresh()
        return coord.result_rev

    try:
        result = await async_run_action(
            hass,
            entry_id=found.entry.entry_id,
            log=found.log,
            context=ActionContext(
                action=action,
                target=target,
                user_id=connection.user.id if connection.user is not None else None,
                params={"confirm": msg.get("confirm", True)},
            ),
            check=check,
            confirmed=lambda context: context.params["confirm"] is True,
            preview=preview,
            execute=execute,
            refresh=refresh,
        )
    except ActionError as err:
        if err.code == "confirm_required":
            connection.send_result(
                msg["id"], {"ok": False, "code": "confirm_required", "preview": err.preview}
            )
            return
        connection.send_error(msg["id"], err.code, err.message or err.code)
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/pause",
        vol.Required("entry_id"): str,
        vol.Required("cause"): str,
        vol.Optional("confirm", default=False): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_pause(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Pause what stands behind one cause until it is back."""

    def build(coord: HaghsDataUpdateCoordinator) -> Any:
        async def check(context: ActionContext) -> None:
            require_complete_cycle(coord)
            _writable(coord)
            cause = current_cause(hass, coord, msg["cause"])
            if cause is None:
                raise ActionError("changed")
            if cause.kind not in PAUSABLE:
                raise ActionError("ha_refused")
            pauses = pauses_for(hass, cause)
            if not pauses:  # deleted since the calculation
                raise ActionError("changed")
            context.extra.update(cause=cause, pauses=pauses)

        def preview(context: ActionContext) -> dict[str, Any]:
            cause = context.extra["cause"]
            return {
                "format": PAUSE_FORMAT,
                "cause": cause.as_dict(),
                "names": [pause.name for pause in context.extra["pauses"]],
                "score_before": coord.score_inputs.score,
                "score_after": score_after(hass, coord, cause, context.extra["pauses"]),
            }

        async def execute(context: ActionContext) -> None:
            pauses = context.extra["pauses"]
            await coord.pauses.async_add(pauses)
            context.after = {"pauses": [pause.as_dict() for pause in pauses]}

        return check, preview, execute

    await async_handle(hass, connection, msg, "pause", msg["cause"], build)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/resume",
        vol.Required("entry_id"): str,
        vol.Required("pauses"): vol.All(
            [{vol.Required("kind"): vol.In(KINDS), vol.Required("target"): str}],
            vol.Length(min=1, max=EXCLUSION_ITEMS_CAP),  # Undo sends every pause it sees at once
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_resume(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """End pauses: their targets count again from now on. It changes nothing in Home Assistant and can be repeated,
    so it needs no confirmation."""
    keys = [(item["kind"], item["target"]) for item in msg["pauses"]]

    def build(coord: HaghsDataUpdateCoordinator) -> Any:
        async def check(context: ActionContext) -> None:
            _writable(coord)
            known = [pause for key in keys if (pause := coord.pauses.get(*key)) is not None]
            if not known:
                raise ActionError("not_excluded")
            context.before = {"pauses": [pause.as_dict() for pause in known]}

        async def execute(context: ActionContext) -> None:
            await coord.pauses.async_end(keys)
            context.after = {"pauses": []}

        return check, lambda _context: {}, execute

    await async_handle(hass, connection, msg, "resume", keys[0][1], build)


COMMANDS: tuple[Callable[..., Any], ...] = (ws_pause, ws_resume)
