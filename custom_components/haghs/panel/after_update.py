"""After an update: what has been gone since (v2.7), as the panel shows it.

`update_watch.py` compares the system with the time before the update. Here its findings become causes, the same rows as
on the page Today, so each of them leads to its answers.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.hassio import is_hassio
from homeassistant.loader import IntegrationNotLoaded, async_get_loaded_integration
from homeassistant.util import dt as dt_util

from ..checks.updates import core_update_entity
from ..system import System
from ..update_watch import CORE, Comparison
from .restarts import is_restart_repair

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator
    from .action_log import ActionLog

# An install the panel started this long before the restart belongs to the update.
INSTALL_BEFORE = timedelta(hours=6)
_GITHUB = re.compile(r"https://github\.com/([^/]+/[^/#?]+)", re.IGNORECASE)


def after_update(
    hass: HomeAssistant,
    coord: HaghsDataUpdateCoordinator,
    causes: Mapping[str, Any],
    log: ActionLog | None,
) -> dict[str, Any] | None:
    """The last update and the causes that came with it; None without a recent one, or while no complete result says
    what counts. ``causes``: the snapshot's."""
    found = coord.memory.update_watch.comparison()
    if found is None or not causes["complete"]:
        return None
    ids = [cause["id"] for cause in causes["items"] if _came_with(hass, cause, found)]
    return {
        "at": found.at.isoformat(),
        "versions": [
            {
                "domain": None if name == CORE else name,
                "before": before,
                "now": now,
                "release_url": _release_url(hass, name),
            }
            for name, (before, now) in sorted(
                found.versions.items(), key=lambda item: (item[0] != CORE, item[0])
            )
        ],
        "status": "found" if ids else "ok" if found.settled else "checking",
        "settled": found.settled,
        "until": None if found.settled else found.settled_from.isoformat(),
        "causes": ids,
        "backup_at": found.backup_at.isoformat() if found.backup_at is not None else None,
        "backup_with_update": _backed_up(log, found.at),
        "restores_version": is_hassio(hass),
    }


def _release_url(hass: HomeAssistant, name: str) -> str | None:
    """The release notes of what runs now, from its update entity: that of Home Assistant itself, or the one whose notes
    lie in the repository the integration names as its own."""
    system = System.of(hass)
    if name == CORE:
        state = system.state(core_update_entity(system))
        return state.attributes.get("release_url") if state is not None else None
    try:
        integration = async_get_loaded_integration(hass, name)
    except IntegrationNotLoaded:
        return None
    own = {_repository(integration.documentation), _repository(integration.issue_tracker)} - {None}
    for state in system.states:
        url = state.attributes.get("release_url") if state.domain == "update" else None
        if url and _repository(url) in own:
            return str(url)
    return None


def _repository(url: str | None) -> str | None:
    """https://github.com/owner/name/issues as "owner/name"."""
    found = _GITHUB.match(url or "")
    return found.group(1).lower() if found else None


def _came_with(hass: HomeAssistant, cause: Mapping[str, Any], found: Comparison) -> bool:
    """The entry or the repair of the cause is new, or most of what is missing in it. A device that was half gone
    before did not go with the update."""
    if cause["kind"] == "integration" and cause["entry_id"] in found.entries:
        return True
    if any(
        f"{repair['domain']}/{repair['issue_id']}" in found.repairs
        and not is_restart_repair(repair["domain"], repair["issue_id"])
        for repair in cause["repairs"]
    ):
        return True
    registry = er.async_get(hass)
    entries = map(registry.async_get, cause["entity_ids"])
    new = sum(1 for entry in entries if entry is not None and entry.id in found.entities)
    return new * 2 > len(cause["entity_ids"])


def _backed_up(log: ActionLog | None, at: datetime) -> bool:
    """The panel installed an update right before the restart, with the backup ticked."""
    for record in log.entries() if log is not None else ():
        if record.get("action") != "install_update" or not (record.get("before") or {}).get(
            "backup"
        ):
            continue
        started = dt_util.parse_datetime(str(record.get("ts")))
        if started is not None and at - INSTALL_BEFORE <= started <= at:
            return True
    return False
