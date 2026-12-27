"""Ignore the repairs that only ask for a restart, and take that back (v2.6.1).

`haghs/action/ignore_restart` ignores every open restart repair (`restarts.py`) the way Home Assistant's own repairs
page does; `haghs/action/count_restart` shows them again. HAGHS keeps no list of its own: an ignored repair is
Home Assistant's, stays visible on its repairs page and under Excluded, and goes with the next restart.

Home Assistant remembers an ignored repair by its ID, also after the restart it asked for, and HACS uses the same ID
again for a repository without versions. `async_forget_done` ends what the panel ignored once Home Assistant has
restarted, so the next change counts again.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from .action_log import async_get_action_log
from .actions import ActionContext, ActionError, require_complete_cycle
from .actions_pause import async_handle
from .restarts import is_restart_repair, restart_name, restart_repairs

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

ACTIONS: tuple[str, ...] = ("ignore_restart", "count_restart")
REPAIRS_CAP = 500


async def async_forget_done(hass: HomeAssistant, entry_id: str) -> None:
    """Take back the panel's Ignore of restart repairs that a restart has solved since.

    Such a repair is in the registry without being active: only a start of Home Assistant leaves it so. What somebody
    ignored in Home Assistant itself stays as it is. The action log is read only when there is such a repair."""
    registry = ir.async_get(hass)
    done = {
        key
        for key, issue in registry.issues.items()
        if not issue.active and issue.dismissed_version is not None and is_restart_repair(*key)
    }
    if not done:
        return
    log = await async_get_action_log(hass, entry_id)
    for domain, issue_id in done & log.ignored_restarts():
        if (domain, issue_id) in registry.issues:
            ir.async_ignore_issue(hass, domain, issue_id, False)


def _items(issues: list[ir.IssueEntry]) -> list[dict[str, str]]:
    return [{"domain": issue.domain, "issue_id": issue.issue_id} for issue in issues]


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/ignore_restart",
        vol.Required("entry_id"): str,
        vol.Optional("confirm", default=False): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_ignore_restart(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Ignore every open restart repair, also those beyond the list of the last calculation."""

    def build(coord: HaghsDataUpdateCoordinator) -> Any:
        async def check(context: ActionContext) -> None:
            require_complete_cycle(coord)
            issues = restart_repairs(hass, ignored=False)
            if not issues:  # restarted, or ignored in Home Assistant meanwhile
                raise ActionError("changed")
            context.extra["issues"] = issues

        def preview(context: ActionContext) -> dict[str, Any]:
            return {"names": [restart_name(issue) for issue in context.extra["issues"]]}

        async def execute(context: ActionContext) -> None:
            issues = context.extra["issues"]
            for issue in issues:
                ir.async_ignore_issue(hass, issue.domain, issue.issue_id, True)
            context.after = {"repairs": _items(issues)}

        return check, preview, execute

    await async_handle(hass, connection, msg, "ignore_restart", "restart", build)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/action/count_restart",
        vol.Required("entry_id"): str,
        vol.Required("repairs"): vol.All(
            [{vol.Required("domain"): str, vol.Required("issue_id"): str}],
            vol.Length(min=1, max=REPAIRS_CAP),
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_count_restart(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Show ignored restart repairs again; only these repairs, never another one."""
    wanted = {(item["domain"], item["issue_id"]) for item in msg["repairs"]}

    def build(coord: HaghsDataUpdateCoordinator) -> Any:
        async def check(context: ActionContext) -> None:
            if not all(is_restart_repair(*key) for key in wanted):
                raise ActionError("ha_refused")
            issues = [
                issue
                for issue in restart_repairs(hass, ignored=True)
                if (issue.domain, issue.issue_id) in wanted
            ]
            if not issues:
                raise ActionError("not_excluded")
            context.before = {"repairs": _items(issues)}
            context.extra["issues"] = issues

        async def execute(context: ActionContext) -> None:
            for issue in context.extra["issues"]:
                ir.async_ignore_issue(hass, issue.domain, issue.issue_id, False)
            context.after = {"repairs": []}

        return check, lambda _context: {}, execute

    await async_handle(hass, connection, msg, "count_restart", "restart", build)


COMMANDS: tuple[Callable[..., Any], ...] = (ws_ignore_restart, ws_count_restart)
