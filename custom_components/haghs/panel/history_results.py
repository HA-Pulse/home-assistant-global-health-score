"""What the history reads from a result of the coordinator, and which actions explain a move."""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Mapping
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry, ConfigEntryDisabler
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from .action_log import DATA_ACTION_LOGS, ActionLog
from .history_moves import Cycle, Settling, deductions_of, parse_time, sources_with

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator


_LOGGER = logging.getLogger(__name__)

# Reading the names of a result failed before in this run (cycle_of): the first failure warns, repeats log at DEBUG.
_NAMES_FAILED: set[bool] = set()
# Panel actions that exclude something (P4) and the panel's options change (P5), as the action log names them.
EXCLUDING_ACTIONS = frozenset({"ignore", "disable", "pause", "ignore_restart"})
SETTING_ACTIONS = frozenset({"options"})
# What the history list passes on of an action log entry (no user, no before/after lists).
ACTION_FIELDS = ("id", "ts", "action", "target", "result")
# An entry of a bulk run (Q8) also passes on its run's ID, so the History chart draws one mark per run; a single
# action's entry has no `bulk_id` (an older entry neither) and stays as it was.
BULK_FIELD = "bulk_id"


def options_hash(entry: ConfigEntry) -> str:
    """A fingerprint of the entry's settings (data and options as the coordinator reads them)."""
    merged = {**entry.data, **entry.options}
    text = json.dumps(merged, sort_keys=True, default=str)
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def settling_of(coord: HaghsDataUpdateCoordinator) -> Settling:
    """The settling window after Home Assistant's start: the longest any check names (`Check.settling`)."""
    window = max((check.settling(coord.settings) for check in coord.checks), default=timedelta(0))
    return Settling(boot=coord.boot_time, window=window)


def cycle_of(coord: HaghsDataUpdateCoordinator) -> Cycle | None:
    """The coordinator's last result as a history cycle, or None when it is not complete."""
    data = coord.data or {}
    inputs = coord.score_inputs
    if not (inputs.complete and data and not data.get("update_cycle_failed")):
        return None
    counted = {
        entity_id
        for source in sources_with("excludable")
        for entity_id in coord.cycle.counted.get(source, ())
    }
    try:
        items = items_of(coord)
    except Exception:  # names are a help: the cycle is still recorded, its reasons without names
        # Not an expected state (a changed result shape or attribute type): WARNING with the traceback the first
        # time in this run, DEBUG for repeats. Without names this move and the next one read with the general
        # wording ("Integration failed"), as moves recorded before b5.
        level = logging.DEBUG if _NAMES_FAILED else logging.WARNING
        _NAMES_FAILED.add(True)
        _LOGGER.log(
            level,
            "HAGHS: The panel history could not read the names of a result; this move is recorded without names",
            exc_info=True,
        )
        items = {}
    return Cycle(
        t=coord.result_at or dt_util.utcnow(),
        score=int(data.get("global_score", 100)),
        hardware=inputs.hardware,
        application=int(data.get("application_score", 100)),
        deductions=deductions_of(data.get("score_deductions") or []),
        counted=frozenset(counted),
        started=coord.result_started_at,
        items=items,
        measured=frozenset(part.name for part in inputs.components if part.measured) or None,
    )


def _entity_name(hass: HomeAssistant, entity_id: str) -> str:
    """The name Home Assistant shows for an entity: its friendly name, else the ID (a registry name alone may be only
    the entity's part of the name, "Battery", without its device)."""
    state = hass.states.get(entity_id)
    friendly = state.attributes.get("friendly_name") if state is not None else None
    return friendly if isinstance(friendly, str) and friendly else entity_id


def items_of(coord: HaghsDataUpdateCoordinator) -> dict[str, dict[str, str]]:
    """What the result counts per named source, as {item key: display name} (b5), as the checks reported it with the
    count (`Report.counted`). An item without a name of its own gets the entity's name."""
    named = sources_with("named")
    return {
        source: {key: name or _entity_name(coord.hass, key) for key, name in items.items()}
        for source, items in coord.cycle.counted.items()
        if source in named
    }


def excluded_now(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str) -> bool:
    """Whether an entity is excluded now by a label, a pattern or the user (not by Home Assistant or an integration:
    the entity, its device or its config entry must be disabled by the user)."""
    entity_entry = er.async_get(hass).async_get(entity_id)
    found = coord.exclusions.find(entity_id, entity_entry)
    if found is None:
        return False
    if found.kind == "disabled_entity":
        return found.disabled_by == er.RegistryEntryDisabler.USER.value
    if found.kind == "disabled_device":
        return _device_disabled_by_user(hass, entity_entry)
    if found.kind == "disabled_config_entry":
        return _config_entry_disabled_by_user(hass, entity_entry)
    return True


def _config_entry_disabled_by_user(
    hass: HomeAssistant, entity_entry: er.RegistryEntry | None
) -> bool:
    entry_id = entity_entry.config_entry_id if entity_entry is not None else None
    config_entry = hass.config_entries.async_get_entry(entry_id) if entry_id else None
    return config_entry is not None and config_entry.disabled_by is ConfigEntryDisabler.USER


def _device_disabled_by_user(hass: HomeAssistant, entity_entry: er.RegistryEntry | None) -> bool:
    """The device was disabled by the user, or through its config entry that the user disabled."""
    device_id = entity_entry.device_id if entity_entry is not None else None
    device = dr.async_get(hass).async_get(device_id) if device_id else None
    if device is None:
        return False
    if device.disabled_by is dr.DeviceEntryDisabler.USER:
        return True
    return (
        device.disabled_by is dr.DeviceEntryDisabler.CONFIG_ENTRY
        and _config_entry_disabled_by_user(hass, entity_entry)
    )


def _finished(log: ActionLog, entry: Mapping[str, Any]) -> datetime | None:
    """When the action's result was written in this run (it ran from ``ts`` until then), else its ``ts``."""
    written = getattr(log, "written_at", None)
    when = written.get(entry.get("id")) if isinstance(written, dict) else None
    return when if isinstance(when, datetime) else parse_time(entry.get("ts"))


def actions_since(log: ActionLog | None, since: datetime | None) -> list[dict[str, Any]]:
    """The log entries whose result was written after ``since`` (a cycle that started before the result was written
    may not show it)."""
    if log is None or since is None:
        return []
    result = []
    for entry in log.entries():
        when = _finished(log, entry)
        if when is not None and when > since:
            result.append(entry)
    return result


def loaded_log(hass: HomeAssistant, entry_id: str) -> ActionLog | None:
    """The entry's action log if a panel command loaded it in this run, else None. Only actions of this run mark a
    move, and every one of them loaded the log first, so the history never loads it itself: an action log of another
    shape or version is met by the panel's actions and their repairs, not by a setup."""
    return hass.data.get(DATA_ACTION_LOGS, {}).get(entry_id)
