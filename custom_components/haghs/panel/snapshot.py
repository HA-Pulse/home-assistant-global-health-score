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
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util

from ..const import CONF_IGNORED_INTEGRATION_ENTRIES
from ..coordinator import (
    available_devices_once,
    context_entity,
    zombie_domain,
    zombie_state,
)
from ..exclusions import Exclusion
from ..scoring import (
    APPLICATION_SOURCES,
    HARDWARE_SOURCES,
    Change,
    GainResult,
    ScoreInputs,
    gain,
)
from .cause_facts import causes
from .removal import device_removable, entity_removable
from .restarts import restart_name, restart_repairs

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator
    from .actions import ActionLog

SNAPSHOT_FORMAT = "haghs-snapshot/1"
EXCLUSION_ITEMS_CAP = 2000
# `score_deductions` sources that are not a row of "What helps most": the formula's own adjustments.
_FORMULA_SOURCES = frozenset({"cap_100", "cap_99", "floor_0"})
# A deduction source -> the gain engine source it is removed by.
_GAIN_SOURCE = {"backup_missing": "backup"}
# The rows that change with load (the label "changes with load"): CPU, RAM and I/O, the sources the history debounces
# as load (`history.VOLATILE_SOURCES`; history imports this module through `api`, so the set is written out here and
# a test keeps both equal). Disk and power do not change with load (86-4).
_LOAD_SOURCES = frozenset({"cpu", "ram", "io"})
# Where the user can act on a source (spec 12-09 §5.4); the panel adds its own actions from P4/P7.
FIX_LINKS: dict[str, str] = {
    "updates": "/config/updates",
    "core_lag": "/config/updates",
    "repairs": "/config/repairs",
    "integrations": "/config/integrations/dashboard",
    "backup": "/config/backup",
    "backup_missing": "/config/backup",
    "zombies": "/config/entities",
    "stale": "/config/entities",
    "cpu": "/config/hardware",
    "ram": "/config/hardware",
    "io": "/config/hardware",
    "disk": "/config/storage",
    "power": "/config/hardware",
    "database": "/config/system_health",
}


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
    sources: list[str] = []
    for entry in deductions:
        source = entry["source"]
        if source in _FORMULA_SOURCES:
            continue
        if entry["points"] > 0:
            held.append({"source": source, "pillar": entry["pillar"], "points": entry["points"]})
            continue
        engine_source = _GAIN_SOURCE.get(source, source)
        if engine_source not in HARDWARE_SOURCES and engine_source not in APPLICATION_SOURCES:
            continue
        sources.append(engine_source)
        rows.append(
            {
                "source": source,
                "pillar": entry["pillar"],
                "points": entry["points"],
                "count": entry["count"],
                "volatile": source in _LOAD_SOURCES,
                "fix": FIX_LINKS.get(source),
                **_gain_dict(gain(inputs, Change.source(engine_source))),
            }
        )
    rows.sort(key=lambda row: (-row["gain"], row["points"], row["source"]))
    together = _gain_dict(gain(inputs, Change.all_of(sources))) if sources else None
    return {"rows": rows, "together": together, "held": held}


def _name(state: Any, entry: er.RegistryEntry | None, entity_id: str) -> str:
    """The name HA shows (friendly name), else the registry name, else the entity ID."""
    if state is not None and state.attributes.get(ATTR_FRIENDLY_NAME):
        return str(state.attributes[ATTR_FRIENDLY_NAME])
    if entry is not None and (entry.name or entry.original_name):
        return str(entry.name or entry.original_name)
    return entity_id


def _device_name(device: Any) -> str | None:
    if device is None:
        return None
    return device.name_by_user or device.name


def _area_id(hass: HomeAssistant, entry: er.RegistryEntry | None, device: Any) -> str | None:
    if entry is None:
        return None
    resolve = getattr(er, "async_get_effective_area_id", None)
    if resolve is not None:
        return resolve(hass, entry)
    return entry.area_id or (device.area_id if device is not None else None)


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
    zombie_ids = set(coord.cycle_zombies)
    for entity_id, facts in coord.cycle_zombies.items():
        entry = ent_reg.async_get(entity_id)
        state = hass.states.get(entity_id)
        device = (
            dev_reg.async_get(entry.device_id) if entry is not None and entry.device_id else None
        )
        area_id = _area_id(hass, entry, device)
        area = area_reg.async_get_area(area_id) if area_id else None
        reason = facts.get("reason")
        removable, removable_reason = _removable(hass, entry, entity_id, reason)
        items.append(
            {
                "entity_id": entity_id,
                "name": _name(state, entry, entity_id),
                "domain": entity_id.split(".", 1)[0],
                "integration": entry.platform if entry is not None else None,
                "device_id": device.id if device is not None else None,
                "device_name": _device_name(device),
                "area_id": area_id if area is not None else None,
                "area_name": area.name if area is not None else None,
                "reason": reason,
                "since": facts.get("since"),
                "removable": removable,
                "removable_reason": removable_reason,
                "device_removable": _device_removable(hass, device, zombie_ids),
            }
        )
    items.sort(key=lambda item: (item["name"].lower(), item["entity_id"]))
    return {
        "total": len(items),
        "denominator": coord.cycle_zombie_denominator,
        "items": items,
        "groups": {
            "device": _groups(coord, items, "device_id", "device_name"),
            "integration": _groups(coord, items, "integration", "integration"),
            "area": _groups(coord, items, "area_id", "area_name"),
        },
    }


def _groups(
    coord: HaghsDataUpdateCoordinator, items: list[dict[str, Any]], key: str, name: str
) -> list[dict[str, Any]]:
    """Zombies grouped by one key (None = without one), each with the gain of making the whole group go away."""
    inputs = coord.score_inputs
    groups: dict[str | None, dict[str, Any]] = {}
    members: dict[str | None, list[str]] = {}
    for item in items:
        group = groups.setdefault(item[key], {"key": item[key], "name": item[name], "count": 0})
        group["count"] += 1
        members.setdefault(item[key], []).append(item["entity_id"])
    result = []
    for value, group in groups.items():
        if inputs.complete:
            entries = coord.zombies_per_failed_entry(members[value], coord.cycle_failed_entries)
            found = gain(inputs, Change.zombie_subset(group["count"], entries))
            group.update(
                gain=found.points, blocked_by=found.blocked_by, blockers=list(found.blockers)
            )
        else:
            group.update(gain=None, blocked_by=None, blockers=[])
        result.append(group)
    result.sort(key=lambda g: (-g["count"], g["name"] is None, str(g["name"] or "")))
    return result


def _undo(exclusion: Exclusion, entry: er.RegistryEntry | None) -> dict[str, Any]:
    """How the row can be undone: in the panel (P4/P5), or a link to the place in HA."""
    kind = exclusion.kind
    if kind in ("label", "conditional_label"):
        if exclusion.via == "entity":
            return {"kind": "remove_label", "label_id": exclusion.label_id}
        if exclusion.via in ("device", "parent_device"):
            return {"kind": "link", "path": f"/config/devices/device/{exclusion.target_id}"}
        return {"kind": "link", "path": f"/config/areas/area/{exclusion.target_id}"}
    if kind == "pattern":
        return {"kind": "options", "key": "ignore_patterns"}
    if kind == "disabled_entity" and exclusion.disabled_by == "user":
        return {
            "kind": "enable_entity"
        }  # only what the user disabled; P4's Enable refuses the rest
    if kind == "disabled_device" and entry is not None and entry.device_id:
        return {"kind": "link", "path": f"/config/devices/device/{entry.device_id}"}
    if kind == "disabled_config_entry" and entry is not None:
        return {"kind": "link", "path": f"/config/integrations/integration/{entry.platform}"}
    return {"kind": "none", "reason": kind}


def exclusions(
    hass: HomeAssistant,
    entry: ConfigEntry,
    coord: HaghsDataUpdateCoordinator,
    log: ActionLog | None,
) -> dict[str, Any]:
    """What is not counted and why (SPEC B): entities of the zombie domains and pending updates that ignore labels
    or patterns exclude, what the user disabled, ignored integration entries, ignored restart repairs and an ignored
    Core lag. Disabled by an integration and hidden entities are not listed."""
    ent_reg = er.async_get(hass)
    label_reg = lr.async_get(hass)
    now = dt_util.utcnow()
    set_by_haghs = log.active_targets() if log is not None else set()
    items: list[dict[str, Any]] = []
    grouped: dict[tuple[str, str], dict[str, Any]] = {}

    def recently_changed(sibling: State) -> bool:
        return coord._within_regular_grace(sibling, now)

    # Devices with a sibling that vouches (#316): one pass, only once a would-count check needs it; the same `now`
    # as the targets' own grace.
    available_devices = available_devices_once(hass, ent_reg, recently_changed)

    def label_name(label_id: str | None) -> str | None:
        label = label_reg.async_get_label(label_id) if label_id else None
        return label.name if label is not None else None

    def would_count(entity_id: str) -> bool:
        state = hass.states.get(entity_id)
        reg_entry = ent_reg.async_get(entity_id)
        return (
            state is not None
            and zombie_state(state.domain, state.state)  # the zombie check's own state rule
            and coord._past_grace(state, now)
            and "integration_health" not in entity_id  # skipped by the zombie check too
            # a context button (#316) or configuration entity (b6) of a working device
            and not context_entity(state, reg_entry, available_devices)
        )

    def row(
        found: Exclusion | None,
        kind: str,
        name: str,
        entity_ids: list[str],
        target_id: str | None,
        undo: dict[str, Any],
        counts_if_included: bool,
        set_by_key: str | None,
        device_name: str | None = None,
        integration: str | None = None,
    ) -> dict[str, Any]:
        """One row; every kind has the same fields (None where a field does not apply). `device_name` and
        `integration` (the domain) only feed the page's search (#290), like the zombie rows' fields of that name; a
        disabled device's row names every integration of its entities, sorted and separated by spaces."""
        label_id = found.label_id if found is not None else None
        return {
            "kind": kind,
            "via": found.via if found is not None else None,
            "entity_id": entity_ids[0] if len(entity_ids) == 1 else None,
            "entity_ids": entity_ids,
            "name": name,
            "label_id": label_id,
            "label_name": label_name(label_id),
            "pattern": found.pattern if found is not None else None,
            "helper": found.helper if found is not None else None,
            "target_id": target_id,
            "would_count": counts_if_included,
            "set_by": "haghs" if set_by_key in set_by_haghs else "home_assistant",
            "undo": undo,
            "device_name": device_name,
            "integration": integration,
            # Only a pause knows since when (v2.6).
            "since": None,
        }

    def device_of(reg_entry: er.RegistryEntry | None) -> str | None:
        device_id = reg_entry.device_id if reg_entry is not None else None
        return _device_name(dev_reg.async_get(device_id)) if device_id else None

    dev_reg = dr.async_get(hass)
    # Registered entities of the zombie domains, plus states without a registry entry (patterns can match them).
    candidates: list[tuple[str, er.RegistryEntry | None]] = [
        (reg_entry.entity_id, reg_entry)
        for reg_entry in ent_reg.entities.values()
        if zombie_domain(reg_entry.domain)
    ]
    candidates += [
        (state.entity_id, None)
        for state in hass.states.async_all()
        if zombie_domain(state.domain) and ent_reg.async_get(state.entity_id) is None
    ]
    # Pending updates (the update check skips ignored ones); the Core lag has its own row below.
    core_lag_ignored = bool(coord.data and coord.data.get("rec_core_lag_ignored"))
    core = coord._detect_core_update_entity() if core_lag_ignored else None
    # C-2: the Core lag of a version skipped in Home Assistant (the entity is "off", so never a pending update).
    core_lag_skipped = bool(coord.data and coord.data.get("rec_core_lag_skipped"))
    skipped_core = coord._detect_core_update_entity() if core_lag_skipped else None
    candidates += [
        (state.entity_id, ent_reg.async_get(state.entity_id))
        for state in hass.states.async_all("update")
        if state.state == "on" and state.entity_id != core
    ]
    paused: dict[tuple[str, str], list[str]] = {}
    for entity_id, reg_entry in sorted(candidates, key=lambda pair: pair[0]):
        found = coord.exclusion_for(entity_id, reg_entry)
        if found is None:
            continue
        if found.kind == "paused":
            paused.setdefault((found.extra["pause"], str(found.target_id)), []).append(entity_id)
            continue  # one row per pause, below
        if found.kind == "disabled_entity" and found.disabled_by != "user":
            continue  # an integration's default, not the user's choice
        if found.kind in ("disabled_device", "disabled_config_entry") and reg_entry is not None:
            # One row per disabled device or integration entry, listing its entities.
            if found.kind == "disabled_device":
                target = reg_entry.device_id
                device = dev_reg.async_get(target) if target else None
                name = _device_name(device) or str(target)
                device_name = _device_name(device)
                domain = reg_entry.platform
            else:
                target = reg_entry.config_entry_id
                config_entry = hass.config_entries.async_get_entry(target) if target else None
                name = (config_entry.title or config_entry.domain) if config_entry else str(target)
                device_name = None
                domain = config_entry.domain if config_entry else reg_entry.platform
            group = grouped.get((found.kind, str(target)))
            if group is None:
                group = grouped[(found.kind, str(target))] = row(
                    None,
                    found.kind,
                    name,
                    [],
                    target,
                    _undo(found, reg_entry),
                    False,
                    None,
                    device_name,
                    domain,
                )
            group["entity_ids"].append(entity_id)
            group["entity_id"] = group["entity_ids"][0] if len(group["entity_ids"]) == 1 else None
            if found.kind == "disabled_device":
                domains = set((group["integration"] or "").split()) | {reg_entry.platform}
                group["integration"] = " ".join(sorted(domains))
            group["would_count"] = group["would_count"] or would_count(entity_id)
            continue
        items.append(
            row(
                found,
                found.kind,
                _name(hass.states.get(entity_id), reg_entry, entity_id),
                [entity_id],
                found.target_id,
                _undo(found, reg_entry),
                # A pending update would count (after its grace period); a registered entity while unavailable or
                # unknown; an unregistered one never (it only shows as unregistered, #98).
                entity_id.startswith("update.")
                or (reg_entry is not None and would_count(entity_id)),
                entity_id,
                device_of(reg_entry),
                reg_entry.platform if reg_entry is not None else None,
            )
        )
    # Grouped and special rows first, so the cap at EXCLUSION_ITEMS_CAP only ever cuts single-entity rows.
    special: list[dict[str, Any]] = list(grouped.values())
    # v2.6: one row per pause, also when nothing of it would count right now.
    for pause in coord.pauses.all():
        entity_ids = paused.get(pause.key, [])
        pause_row = row(
            None,
            "paused",
            pause.name,
            entity_ids,
            pause.target,
            {"kind": "resume", "pause": pause.kind, "target": pause.target},
            any(would_count(entity_id) for entity_id in entity_ids),
            None,
        )
        pause_row.update(set_by="haghs", since=pause.since.isoformat())
        special.append(pause_row)
    options = {**entry.data, **entry.options}
    for entry_id in options.get(CONF_IGNORED_INTEGRATION_ENTRIES) or []:
        config_entry = hass.config_entries.async_get_entry(entry_id)
        if config_entry is None:
            continue
        special.append(
            row(
                None,
                "ignored_integration_entry",
                config_entry.title or config_entry.domain,
                [],
                entry_id,
                {"kind": "options", "key": CONF_IGNORED_INTEGRATION_ENTRIES},
                False,
                entry_id,
                None,
                config_entry.domain,
            )
        )
    # v2.6.1: the ignored restart repairs, one row for all of them like the one cause they are while they count.
    if ignored := restart_repairs(hass, ignored=True):
        if log is not None and not log.ignored_restarts().isdisjoint(
            (issue.domain, issue.issue_id) for issue in ignored
        ):
            set_by_haghs.add("restart")
        special.append(
            row(
                None,
                "ignored_restart",
                ", ".join(dict.fromkeys(restart_name(issue) for issue in ignored)),
                [],
                "restart",
                {
                    "kind": "count_restart",
                    "repairs": [
                        {"domain": issue.domain, "issue_id": issue.issue_id} for issue in ignored
                    ],
                },
                False,
                "restart",
            )
        )
    if core_lag_ignored and core is not None:
        core_entry = ent_reg.async_get(core)
        reason = coord.exclusion_for(core, core_entry)
        special.append(
            row(
                reason,
                "core_lag_ignored",
                _name(hass.states.get(core), core_entry, core),
                [core],
                reason.target_id if reason is not None else None,
                _undo(reason, core_entry)
                if reason is not None
                else {"kind": "none", "reason": "core"},
                True,
                core,
                device_of(core_entry),
                core_entry.platform if core_entry is not None else None,
            )
        )
    if core_lag_skipped and skipped_core is not None:
        # Set in Home Assistant, not by a HAGHS rule: no undo here; the link opens the entity, where the skip shows
        # and can be cleared (the updates page hides skipped updates by default).
        special.append(
            row(
                None,
                "core_lag_skipped",
                _name(hass.states.get(skipped_core), ent_reg.async_get(skipped_core), skipped_core),
                [skipped_core],
                None,
                {"kind": "more_info", "entity_id": skipped_core},
                True,
                None,
            )
        )
    items = special + items
    counts: dict[str, int] = {}
    for item in items:
        counts[item["kind"]] = counts.get(item["kind"], 0) + 1
    return {
        "counts": counts,
        "items": items[:EXCLUSION_ITEMS_CAP],
        "truncated": len(items) > EXCLUSION_ITEMS_CAP,
    }


def coverage(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> list[dict[str, Any]]:
    """One tile per check: measured, not measured, deferred (no result yet, or zombies during the start), failed
    (the pillar fell back or the cycle failed) or switched off."""
    data = coord.data or {}
    measured = coord.cycle_measured

    def pillar_status(pillar: str) -> str | None:
        if not data:
            return "deferred"
        if data.get("update_cycle_failed") or pillar in coord.cycle_fallbacks:
            return "failed"
        return None

    def tile(
        check: str, status: str, detail: Any = None, reason_key: str | None = None
    ) -> dict[str, Any]:
        return {"check": check, "status": status, "detail": detail, "reason_key": reason_key}

    def hardware(name: str, detail: Any) -> dict[str, Any]:
        status = pillar_status("hardware")
        if status is not None:
            return tile(name, status)
        if measured.get(name):
            return tile(name, "measured", detail)
        return tile(name, "not_measured", None, f"{name}_not_measured")

    def application(name: str, detail: Any = None) -> dict[str, Any]:
        status = pillar_status("application")
        return tile(name, status, None) if status is not None else tile(name, "measured", detail)

    def zombies() -> dict[str, Any]:
        status = pillar_status("application")
        if status is not None:
            return tile("zombies", status)
        if coord.cycle_zombies_deferred:
            return tile("zombies", "deferred", None, "start")
        return tile("zombies", "measured", coord.cycle_zombie_denominator)

    def power() -> dict[str, Any]:
        status = pillar_status("hardware")
        if status is not None:
            return tile("power", status)
        if hass.states.get("binary_sensor.rpi_power_status"):
            return tile("power", "measured")
        return tile("power", "not_measured", None, "power_not_measured")

    def stale() -> dict[str, Any]:
        status = pillar_status("application")
        if status is not None:
            return tile("stale", status)
        if coord.stale_watch_labels:
            return tile("stale", "measured", coord.stale_threshold_hours)
        return tile("stale", "off", coord.stale_threshold_hours, "no_watch_labels")

    def informational(name: str, label: str) -> dict[str, Any]:
        status = pillar_status("application")
        if status is not None:
            return tile(name, status)
        return tile(name, "failed" if label in coord._failed_informational else "measured")

    psi = bool(data.get("psi_available"))
    return [
        hardware("cpu", "psi" if psi else "sensor"),
        hardware("ram", "psi" if psi else "sensor"),
        hardware("io", "psi"),
        hardware("disk", coord._storage_type),
        power(),
        zombies(),
        application("integrations"),
        application("backup", data.get("backup_source")),
        application("updates"),
        application("database", "sensor" if coord.db_sensor_id else "auto"),
        application("repairs"),
        stale(),
        informational("dead_devices", "dead devices"),
        informational("empty_devices", "empty devices"),
        informational("zombie_reasons", "zombie reasons"),
    ]


def updates(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> list[dict[str, Any]]:
    """The pending updates HAGHS looked at (not ignored), with what the panel may offer for each.

    b6: `counts_from` says when an update in its grace period (#26) starts to count (ISO 8601, UTC); null for a
    counted update and for one without a first-seen time."""
    core = coord._detect_core_update_entity()
    result = []
    for entity_id, counted in sorted(coord.cycle_updates.items()):
        state = hass.states.get(entity_id)
        if state is None:
            continue
        features = int(state.attributes.get("supported_features") or 0)
        counts_from = None if counted else coord.update_counts_from(entity_id)
        result.append(
            {
                "entity_id": entity_id,
                "title": state.attributes.get("title") or state.attributes.get(ATTR_FRIENDLY_NAME),
                "installed": state.attributes.get("installed_version"),
                "latest": state.attributes.get("latest_version"),
                "counted": counted,
                "counts_from": counts_from.isoformat() if counts_from else None,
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


def _device_area_id(hass: HomeAssistant, device: dr.DeviceEntry | None) -> str | None:
    """The device's area as Home Assistant shows it (its effective area where HA has that helper)."""
    if device is None:
        return None
    effective_area = getattr(dr, "async_get_effective_area_id", None)
    return effective_area(hass, device) if effective_area is not None else device.area_id


def _device_rows(hass: HomeAssistant, data: dict[str, Any], kind: str) -> dict[str, Any]:
    """One device check's list (`<kind>_device_ids`, capped by the coordinator, in its order) with the name Home
    Assistant shows now (else the cycle's) and the area; ``total`` is the check's full count."""
    dev_reg = dr.async_get(hass)
    area_reg = ar.async_get(hass)
    names = data.get(f"{kind}_devices") or []
    items: list[dict[str, Any]] = []
    for index, device_id in enumerate(data.get(f"{kind}_device_ids") or []):
        device = dev_reg.async_get(device_id)
        area_id = _device_area_id(hass, device)
        area = area_reg.async_get_area(area_id) if area_id else None
        cycle_name = names[index] if index < len(names) else None
        items.append(
            {
                "device_id": device_id,
                "name": _device_name(device) or cycle_name or device_id,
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
    hardware = inputs.hardware if inputs.complete else coord.result_hardware
    application = int(data.get("application_score", 100))
    score = int(data.get("global_score", 100))
    computed = coord.result_at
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
        "causes": causes(hass, coord, complete),
        "zombies": zombies(hass, coord),
        "exclusions": exclusions(hass, entry, coord, log),
        "coverage": coverage(hass, coord),
        "updates": updates(hass, coord),
        "repairs": repairs(hass, coord),
        "devices": devices(hass, coord),
        "backup": backup(hass, coord),
        "actions_enabled": {action: enabled(action) for action in ACTIONS},
    }
