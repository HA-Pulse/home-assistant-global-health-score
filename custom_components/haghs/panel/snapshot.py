"""The panel snapshot (`haghs-snapshot/1`): everything the panel draws, computed in Python from the last cycle.

The panel never evaluates a rule. Scores, gains, groups, exclusions and coverage come from here; the page only
switches views and words. Built on request (one read per cycle while a panel is open), never stored and never an
attribute, so the recorder and the sensor stay as they are.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from typing import TYPE_CHECKING, Any

from homeassistant.components.update import UpdateEntityFeature
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_FRIENDLY_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir

from ..checks import sources, tiles
from ..checks.base import Tile
from ..checks.updates import core_update_entity
from ..device_names import SEPARATOR, device_label, device_name, device_place
from ..scoring import FORMULA_SOURCES, Change, GainResult, ScoreInputs, gain
from ..system import System
from .after_update import after_update
from .cause_facts import causes
from .excluded import exclusions
from .labels import area_id_of, device_area_id_of, shown_name
from .removal import device_removable, entity_removable
from .restarts import restart_notice
from .update_check import update_check

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator
    from .action_log import ActionLog


SNAPSHOT_FORMAT = "haghs-snapshot/1"


def _hardware_text(hardware: float) -> str:
    """Two decimals, without trailing zeros (96.67, 100)."""
    return f"{round(hardware, 2):.2f}".rstrip("0").rstrip(".")


def formula_line(hardware: float, application: int, score: int) -> str:
    """The footer line, e.g. ``(96.67 \u00d7 0.4) + (84 \u00d7 0.6) \u2192 89`` (multiplication sign, arrow)."""
    return f"({_hardware_text(hardware)} \u00d7 0.4) + ({application} \u00d7 0.6) \u2192 {score}"


def _gain_dict(result: GainResult) -> dict[str, Any]:
    return {
        "gain": result.points,
        "score_after": result.score_after,
        "blocked_by": result.blocked_by,
        "blockers": list(result.blockers),
    }


def gains(inputs: ScoreInputs, deductions: Iterable[dict[str, Any]]) -> dict[str, Any]:
    """ "What helps most": one row per deduction with its gain, sorted by gain then points; the bonus as held."""
    if not inputs.complete:
        return {"rows": [], "together": None, "held": []}
    rows: list[dict[str, Any]] = []
    held: list[dict[str, Any]] = []
    known = sources()
    names: list[str] = []
    for entry in deductions:
        name = entry["source"]
        if name in FORMULA_SOURCES:
            continue
        if entry["points"] > 0:
            held.append({"source": name, "pillar": entry["pillar"], "points": entry["points"]})
            continue
        if (source := known.get(name)) is None:
            continue
        names.append(name)
        rows.append(
            {
                "source": name,
                "pillar": entry["pillar"],
                "points": entry["points"],
                "count": entry["count"],
                "volatile": source.volatile,
                "fix": source.fix,
                **_gain_dict(gain(inputs, Change.source(name))),
            }
        )
    rows.sort(key=lambda row: (-row["gain"], row["points"], row["source"]))
    together = _gain_dict(gain(inputs, Change.all_of(names))) if names else None
    return {"rows": rows, "together": together, "held": held}


def _removable(hass: HomeAssistant, entry: Any, entity_id: str, reason: Any) -> tuple[bool, Any]:
    """Whether HA would let its UI delete the zombie (`removable`, the delete command's own rule), and why not:
    a running integration still provides it, or it is not in the entity registry."""
    if entry is not None and entity_removable(hass, entity_id):
        return True, None
    if entry is not None or reason == "unavailable":
        return False, "still_provided"
    return False, "reason_unknown"


def _device_removable(hass: HomeAssistant, device: Any, zombie_ids: set[str]) -> bool:
    """Every enabled entity of the device is a zombie and HA would let its UI delete the device (one config entry
    whose integration supports it, no composite device): the delete command's own rule."""
    return device is not None and device_removable(hass, device.id, zombie_ids)


def zombies(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> dict[str, Any]:
    """Every zombie of the last cycle with its device, integration and area, and the groups with their gains."""
    ent_reg = er.async_get(hass)
    dev_reg = dr.async_get(hass)
    area_reg = ar.async_get(hass)
    items: list[dict[str, Any]] = []
    system = System.of(hass)
    zombie_ids = set(coord.cycle.zombies)
    for entity_id, zombie in coord.cycle.zombies.items():
        entry = ent_reg.async_get(entity_id)
        state = hass.states.get(entity_id)
        device = (
            dev_reg.async_get(entry.device_id) if entry is not None and entry.device_id else None
        )
        area_id = area_id_of(hass, entry, device)
        area = area_reg.async_get_area(area_id) if area_id else None
        reason = zombie.reason
        removable, removable_reason = _removable(hass, entry, entity_id, reason)
        items.append(
            {
                "entity_id": entity_id,
                "name": shown_name(state, entry, entity_id),
                "domain": entity_id.split(".", 1)[0],
                "integration": entry.platform if entry is not None else None,
                "device_id": device.id if device is not None else None,
                "device_name": device_name(device),
                "device_place": device_place(system, device),
                "area_id": area_id if area is not None else None,
                "area_name": area.name if area is not None else None,
                "reason": reason,
                "since": zombie.since.isoformat(),
                "removable": removable,
                "removable_reason": removable_reason,
                "device_removable": _device_removable(hass, device, zombie_ids),
            }
        )
    items.sort(key=lambda item: (item["name"].lower(), item["entity_id"]))
    return {
        "total": len(items),
        "denominator": coord.cycle.missing.total,
        "items": items,
        "groups": {
            "device": _groups(coord, items, "device_id", "device_name", "device_place"),
            "integration": _groups(coord, items, "integration", "integration"),
            "area": _groups(coord, items, "area_id", "area_name"),
        },
    }


def _groups(
    coord: HaghsDataUpdateCoordinator,
    items: list[dict[str, Any]],
    key: str,
    name: str,
    place: str | None = None,
) -> list[dict[str, Any]]:
    """Zombies grouped by one key (None = without one), each with the gain of making the whole group go away."""
    inputs = coord.score_inputs
    groups: dict[str | None, dict[str, Any]] = {}
    members: dict[str | None, list[str]] = {}
    for item in items:
        shown = SEPARATOR.join(part for part in (item[name], place and item[place]) if part) or None
        group = groups.setdefault(item[key], {"key": item[key], "name": shown, "count": 0})
        group["count"] += 1
        members.setdefault(item[key], []).append(item["entity_id"])
    result = []
    for value, group in groups.items():
        if inputs.complete:
            entries = coord.cycle.zombies_per_failed_entry(members[value])
            found = gain(inputs, Change.zombie_subset(group["count"], entries))
            group.update(
                gain=found.points, blocked_by=found.blocked_by, blockers=list(found.blockers)
            )
        else:
            group.update(gain=None, blocked_by=None, blockers=[])
        result.append(group)
    result.sort(key=lambda g: (-g["count"], g["name"] is None, str(g["name"] or "")))
    return result


def coverage(coord: HaghsDataUpdateCoordinator) -> list[dict[str, Any]]:
    """One tile per check: measured, not measured, deferred (no result yet, or a check that waits for the start), failed
    (the pillar fell back or the cycle failed) or switched off."""
    data = coord.data or {}
    result = []
    for name, check in tiles():
        tile = coord.cycle.tiles.get(name)
        if not data:
            tile = Tile("deferred")
        elif data.get("update_cycle_failed") or check.pillar in coord.cycle.fallbacks:
            tile = Tile("failed")
        elif tile is None:  # a check that says nothing about itself
            tile = Tile("measured")
        result.append(
            {
                "check": name,
                "status": tile.status,
                "detail": tile.detail,
                "reason_key": tile.reason_key,
            }
        )
    return result


def updates(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> list[dict[str, Any]]:
    """The pending updates HAGHS looked at (not ignored), with what the panel may offer for each.

    b6: `counts_from` says when an update in its grace period (#26) starts to count (ISO 8601, UTC); null for a
    counted update and for one without a first-seen time."""
    core = core_update_entity(System.of(hass))
    result = []
    for entity_id, update in sorted(coord.cycle.updates.items()):
        state = hass.states.get(entity_id)
        if state is None:
            continue
        features = int(state.attributes.get("supported_features") or 0)
        result.append(
            {
                "entity_id": entity_id,
                "title": state.attributes.get("title") or state.attributes.get(ATTR_FRIENDLY_NAME),
                "installed": state.attributes.get("installed_version"),
                "latest": state.attributes.get("latest_version"),
                "counted": update.counted,
                "counts_from": update.counts_from.isoformat() if update.counts_from else None,
                "core": entity_id == core,
                "installable": bool(features & UpdateEntityFeature.INSTALL),
                "supports_backup": bool(features & UpdateEntityFeature.BACKUP),
                "supports_progress": bool(features & UpdateEntityFeature.PROGRESS),
                "release_url": state.attributes.get("release_url"),
                "has_release_notes": bool(features & UpdateEntityFeature.RELEASE_NOTES),
            }
        )
    return result


# Home Assistant's repairs page lists the most severe issues first.
_SEVERITY_ORDER = {"critical": 0, "error": 1, "warning": 2}


def repairs(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> dict[str, Any]:
    """The open repairs the last cycle counted (its `repairs` list, capped by the coordinator, and `repair_count`),
    each with what Home Assistant's repairs page shows for it: the title's translation key and placeholders, the
    integration (``domain``, whose name the page shows) and the severity, most severe first like Home Assistant. An
    issue removed since the cycle keeps its row without these details. Home Assistant has no address for one repair
    (its repairs page opens an issue only on a click), so the panel links every row to that page."""
    data = coord.data or {}
    registry = ir.async_get(hass)
    items: list[dict[str, Any]] = []
    for identifier in data.get("repairs") or []:
        domain, _, issue_id = str(identifier).partition("/")
        issue = registry.async_get_issue(domain, issue_id)
        severity = getattr(issue, "severity", None)
        placeholders = (issue.translation_placeholders if issue is not None else None) or {}
        items.append(
            {
                "domain": domain,
                "issue_id": issue_id,
                "translation_key": issue.translation_key if issue is not None else None,
                "translation_placeholders": {str(k): str(v) for k, v in placeholders.items()},
                "severity": str(getattr(severity, "value", severity)) if severity else None,
            }
        )
    items.sort(key=lambda item: _SEVERITY_ORDER.get(item["severity"], len(_SEVERITY_ORDER)))
    total = max(int(data.get("repair_count") or 0), len(items))
    return {"total": total, "items": items, "truncated": total > len(items)}


def _device_rows(hass: HomeAssistant, data: dict[str, Any], kind: str) -> dict[str, Any]:
    """One device check's list (`<kind>_device_ids`, capped by the coordinator, in its order) with the name Home
    Assistant shows now (else the cycle's) and the area; ``total`` is the check's full count."""
    dev_reg = dr.async_get(hass)
    area_reg = ar.async_get(hass)
    system = System.of(hass)
    names = data.get(f"{kind}_devices") or []
    items: list[dict[str, Any]] = []
    for index, device_id in enumerate(data.get(f"{kind}_device_ids") or []):
        device = dev_reg.async_get(device_id)
        area_id = device_area_id_of(hass, device)
        area = area_reg.async_get_area(area_id) if area_id else None
        cycle_name = names[index] if index < len(names) else None
        items.append(
            {
                "device_id": device_id,
                "name": device_label(system, device) or cycle_name or device_id,
                "area_id": area.id if area is not None else None,
                "area_name": area.name if area is not None else None,
            }
        )
    total = max(int(data.get(f"{kind}_device_count") or 0), len(items))
    return {"total": total, "items": items, "truncated": total > len(items)}


def devices(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> dict[str, Any]:
    """The dead devices and the devices without entities of the last cycle (informational, no points)."""
    data = coord.data or {}
    return {"dead": _device_rows(hass, data, "dead"), "empty": _device_rows(hass, data, "empty")}


def backup(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> dict[str, Any]:
    """The backup status and whether Home Assistant offers its automatic backup service here."""
    can_start = hass.services.has_service("backup", "create_automatic")
    return {
        "status": (coord.data or {}).get("backup_status"),
        "can_start": can_start,
        "reason": None if can_start else "no_backup_service",
    }


ACTIONS: tuple[str, ...] = (
    "recalculate",
    "ignore",
    "unignore",
    "disable",
    "enable",
    "delete_entity",
    "delete_device",
    "install_update",
    "start_backup",
    # Q8: the bulk runs of Ignore, Disable, Undo and Delete (each still needs its own action to be on).
    "bulk",
    # v2.6: "off on purpose, until it is back" for one cause, and its end.
    "pause",
    "resume",
    # v2.6.1: the repairs that only ask for a restart, ignored the way Home Assistant does it, and shown again.
    "ignore_restart",
    "count_restart",
)


def build_snapshot(
    hass: HomeAssistant,
    entry: ConfigEntry,
    coord: HaghsDataUpdateCoordinator,
    log: ActionLog | None = None,
    enabled: Callable[[str], bool] = lambda _action: False,
) -> dict[str, Any]:
    """The whole snapshot of the last result (`haghs-snapshot/1`)."""
    data = coord.data or {}
    inputs = coord.score_inputs
    complete = inputs.complete and bool(data) and not data.get("update_cycle_failed")
    # Unrounded also without complete inputs (a pillar fell back, the start): the attribute keeps only the integer.
    hardware = inputs.hardware if inputs.complete else coord.cycle.inputs.hardware
    application = int(data.get("application_score", 100))
    score = int(data.get("global_score", 100))
    computed = coord.result_at
    found = causes(hass, coord, complete)
    return {
        "format": SNAPSHOT_FORMAT,
        "rev": coord.result_rev,
        "computed_at": computed.isoformat() if computed else None,
        "complete": complete,
        "scores": {"global": score, "hardware": round(hardware, 2), "application": application},
        "formula": formula_line(hardware, application, score),
        "gains": gains(
            inputs if complete else ScoreInputs(complete=False), data.get("score_deductions") or []
        ),
        "causes": found,
        "zombies": zombies(hass, coord),
        "exclusions": exclusions(hass, entry, coord, log),
        "coverage": coverage(coord),
        "updates": updates(hass, coord),
        "update_check": update_check(hass, coord) if complete else None,
        "after_update": after_update(hass, coord, found, log),
        "restart_notice": restart_notice(hass, coord),
        "repairs": repairs(hass, coord),
        "devices": devices(hass, coord),
        "backup": backup(hass, coord),
        "actions_enabled": {action: enabled(action) for action in ACTIONS},
    }
