"""Before an update of Home Assistant: what speaks against it right now (v2.7).

Four rows, each `ok`, `attention`, `stop` or `unknown`: the last backup, the open repairs (one that names the version its
problem breaks in is a stop), the custom integrations, and the breaking changes HAGHS was shipped with. The whole is as
good as its worst row. Without data a row says `unknown`, so HAGHS never calls an update safe that it cannot judge.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal

from homeassistant.components.update import UpdateEntityFeature
from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant

from ..breaking_changes import Month, changes_for, month_of
from ..checks.backup import Backup, BackupCheck
from ..checks.updates import core_update_entity
from ..const import DOMAIN
from ..system import System
from .restarts import is_restart_repair, restart_notice

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

Status = Literal["ok", "unknown", "attention", "stop"]
# From good to bad.
ORDER: tuple[Status, ...] = ("ok", "unknown", "attention", "stop")
# A daily backup is never older than this, however long it takes.
BACKUP_FRESH = timedelta(hours=26)
# What installs custom integrations and offers their updates.
STORES = frozenset({"hacs", "marketplace"})


def update_check(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> dict[str, Any] | None:
    """The check for the pending update of Home Assistant Core, None without one (or when the user ignores it)."""
    system = System.of(hass)
    entity_id = core_update_entity(system)
    state = system.state(entity_id)
    if state is None or state.state != STATE_ON or entity_id not in coord.cycle.updates:
        return None
    installed, latest = (
        state.attributes.get(f"{name}_version") for name in ("installed", "latest")
    )
    before, after = month_of(installed), month_of(latest)
    if before is None or after is None:
        return None
    can_back_up = bool(
        int(state.attributes.get("supported_features") or 0) & UpdateEntityFeature.BACKUP
    )
    rows = [
        _backup(system.now, coord.cycle.last_backup, coord.cycle.found(BackupCheck), can_back_up),
        _repairs(system, before, after, len(restart_notice(hass, coord))),
        _custom(system, coord),
        _changes(hass, before, after),
    ]
    return {
        "entity_id": entity_id,
        "installed": installed,
        "latest": latest,
        "status": worst(row["status"] for row in rows),
        "rows": rows,
    }


def worst(found: Iterable[Status]) -> Status:
    return max(found, key=ORDER.index)


def _backup(
    now: datetime, last: datetime | None, found: Backup, can_back_up: bool
) -> dict[str, Any]:
    """Without a backup there is no way back; Home Assistant may offer one with the update. ``elsewhere``: another tool
    makes them and does not say when, or the user said so."""
    status: Status
    elsewhere = False
    if last is not None and now - last <= BACKUP_FRESH:
        status = "ok"
    elif found.status == "user_confirmed" or (
        found.status == "ok" and found.source in ("addon", "both")
    ):
        status, elsewhere = "unknown", True
    elif last is not None or can_back_up:
        status = "attention"
    else:
        status = "stop"
    return {
        "check": "backup",
        "status": status,
        "last": last.isoformat() if last is not None else None,
        "elsewhere": elsewhere,
        "with_update": can_back_up,
    }


def _repairs(system: System, before: Month, after: Month, notice: int) -> dict[str, Any]:
    """An ignored repair costs no points, but what it warns of breaks all the same. One that names a version you already
    have is an open repair like any other. ``notice``: what waits for a restart without a repair."""
    active = [issue for issue in system.issues if issue.active and issue.domain != DOMAIN]
    breaks = [
        issue
        for issue in active
        if (month := month_of(issue.breaks_in_ha_version)) is not None and before < month <= after
    ]
    others = [issue for issue in active if issue.dismissed_version is None and issue not in breaks]
    restart = [issue for issue in others if is_restart_repair(issue.domain, issue.issue_id)]
    return {
        "check": "repairs",
        "status": "stop" if breaks else "attention" if others or notice else "ok",
        "breaks": [
            {
                "domain": issue.domain,
                "issue_id": issue.issue_id,
                "translation_key": issue.translation_key,
                "translation_placeholders": {
                    str(key): str(value)
                    for key, value in (issue.translation_placeholders or {}).items()
                },
                "version": issue.breaks_in_ha_version,
            }
            for issue in breaks
        ],
        "open": len(others) - len(restart),
        "restart": len(restart) + notice,
    }


def _custom(system: System, coord: HaghsDataUpdateCoordinator) -> dict[str, Any]:
    """Whether a custom integration knows the new version only its author can say. Its own update should come first."""
    pending = sorted(
        (
            {
                "entity_id": state.entity_id,
                "title": state.attributes.get("title") or state.name,
                "release_url": state.attributes.get("release_url"),
            }
            for state in system.states
            if state.domain == "update"
            and state.state == STATE_ON
            and (entry := system.entity(state.entity_id)) is not None
            and entry.platform in STORES
        ),
        key=lambda item: str(item["title"]).lower(),
    )
    count = coord.memory.update_watch.custom_integrations
    return {
        "check": "custom",
        "status": "attention" if pending else "unknown" if count else "ok",
        "pending": pending,
        "count": count,
    }


def _changes(hass: HomeAssistant, before: Month, after: Month) -> dict[str, Any]:
    entries = hass.config_entries.async_entries(include_disabled=False)
    in_use = hass.config.components | {entry.domain for entry in entries}
    changes, unchecked = changes_for(before, after, in_use)
    return {
        "check": "changes",
        "status": "attention" if changes else "unknown" if unchecked else "ok",
        "items": [
            {
                "version": change.version,
                "domains": sorted(change.domains & in_use),
                "text": dict(change.text),
                "link": change.link,
            }
            for change in changes
        ],
        "unchecked": [f"{year}.{month}" for year, month in unchecked],
    }
