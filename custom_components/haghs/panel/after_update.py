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
    """The last update and the causes that came with it. None without a recent one, while no complete result says what
    counts, or when all that is missing since belongs to something that was mostly gone before: HAGHS can neither
    say that nothing is missing nor name what the update did. ``causes``: the snapshot's."""
    found = coord.memory.update_watch.comparison()
    if found is None or not causes["complete"]:
        return None
    ids = [cause["id"] for cause in causes["items"] if _came_with(hass, cause, found)]
    if not ids and (found.entities or found.entries or _own_repairs(found)):
        return None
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
        "backup_with_update": CORE in found.versions
        and _backed_up(log, core_update_entity(System.of(hass)), found.first_at),
        # Custom integrations are part of every backup, Home Assistant itself only where the Supervisor makes it.
        "restores_version": is_hassio(hass) or CORE not in found.versions,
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
    repairs = _own_repairs(found)
    if any(f"{repair['domain']}/{repair['issue_id']}" in repairs for repair in cause["repairs"]):
        return True
    registry = er.async_get(hass)
    entries = map(registry.async_get, cause["entity_ids"])
    new = sum(1 for entry in entries if entry is not None and entry.id in found.entities)
    return new * 2 > len(cause["entity_ids"])


def _own_repairs(found: Comparison) -> list[str]:
    """Without those that only wait for a restart."""
    return [name for name in found.repairs if not is_restart_repair(*name.split("/", 1))]


def _backed_up(log: ActionLog | None, entity_id: str | None, at: datetime) -> bool:
    """The panel installed the update of Home Assistant right before the restart, with the backup ticked. The last try
    counts: when Home Assistant cannot make the backup, it does not update either."""
    last: tuple[datetime, bool] | None = None
    for record in log.entries() if log is not None else ():
        if record.get("action") != "install_update" or record.get("target") != entity_id:
            continue
        started = dt_util.parse_datetime(str(record.get("ts")))
        if started is None or not at - INSTALL_BEFORE <= started <= at:
            continue
        if last is None or started >= last[0]:
            backup = bool((record.get("before") or {}).get("backup"))
            last = started, backup and record.get("result") != "error"
    return last is not None and last[1]
