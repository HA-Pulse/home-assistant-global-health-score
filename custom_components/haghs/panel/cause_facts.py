"""The facts `causes.py` groups, read from the last cycle and Home Assistant's registries (v2.6)."""

from __future__ import annotations

from collections import Counter
from typing import TYPE_CHECKING, Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from ..checks.integrations import IntegrationsCheck
from ..device_names import device_label
from ..missing import mirrors_members, zombie_domain
from ..system import System
from .causes import DeviceFacts, Facts, FailedEntry, Lost, Repair, causes_payload, find_causes
from .removal import device_removable, entity_removable
from .restarts import is_restart_repair

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator
    from .causes import Cause


def _name(hass: HomeAssistant, entity_id: str, entry: er.RegistryEntry | None) -> str:
    state = hass.states.get(entity_id)
    name = state.attributes.get("friendly_name") if state is not None else None
    return str(name or (entry and (entry.name or entry.original_name)) or entity_id)


def _lost(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> list[Lost]:
    ent_reg, dev_reg = er.async_get(hass), dr.async_get(hass)
    system = System.of(hass)
    result = []
    for entity_id, zombie in coord.cycle.zombies.items():
        entry = ent_reg.async_get(entity_id)
        device = dev_reg.async_get(entry.device_id) if entry and entry.device_id else None
        entry_id = entry.config_entry_id if entry is not None else None
        config_entry = hass.config_entries.async_get_entry(entry_id) if entry_id else None
        result.append(
            Lost(
                entity_id=entity_id,
                name=_name(hass, entity_id, entry),
                reason=zombie.reason,
                since=zombie.since.isoformat(),
                device_id=device.id if device is not None else None,
                device_name=device_label(system, device),
                entry_id=entry_id if config_entry is not None else None,
                entry_title=config_entry.title if config_entry is not None else None,
                integration=entry.platform if entry is not None else None,
                removable=entry is not None and entity_removable(hass, entity_id),
            )
        )
    return result


def counted_entity(
    coord: HaghsDataUpdateCoordinator, system: System, entry: er.RegistryEntry
) -> bool:
    """An entity HAGHS looks at: enabled, in a zombie domain, no group and not excluded."""
    state = coord.hass.states.get(entry.entity_id)
    return (
        entry.disabled_by is None
        and zombie_domain(entry.domain)
        and not (state is not None and mirrors_members(state, entry, system))
        and not coord.exclusions.ignored(entry.entity_id, entry)
    )


def _devices(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, lost: list[Lost]
) -> tuple[dict[str, DeviceFacts], dict[str, int]]:
    """The devices with a zombie, and how many devices HAGHS looks at each of their integration entries has."""
    ent_reg = er.async_get(hass)
    system = System.of(hass)
    zombie_ids = set(coord.cycle.zombies)
    devices = {}
    for device_id in {item.device_id for item in lost if item.device_id}:
        entries = er.async_entries_for_device(ent_reg, device_id)
        devices[device_id] = DeviceFacts(
            monitored=sum(1 for entry in entries if counted_entity(coord, system, entry)),
            removable=device_removable(hass, device_id, zombie_ids),
        )
    entry_devices = {}
    for entry_id in {item.entry_id for item in lost if item.entry_id}:
        entry_devices[entry_id] = len(
            {
                entry.device_id
                for entry in er.async_entries_for_config_entry(ent_reg, entry_id)
                if entry.device_id and counted_entity(coord, system, entry)
            }
        )
    return devices, entry_devices


def _failed(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> list[FailedEntry]:
    result = []
    for failed in coord.cycle.found(IntegrationsCheck).failed:
        entry_id = failed.entry_id
        entry = hass.config_entries.async_get_entry(entry_id)
        result.append(
            FailedEntry(
                entry_id=entry_id,
                title=failed.title or failed.domain,
                domain=entry.domain if entry is not None else "",
                state=entry.state.value if entry is not None else None,
                reason=entry.reason if entry is not None else None,
            )
        )
    return result


def collect(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> Facts:
    """Everything `find_causes` needs, from the cycle the score came from."""
    data = coord.data or {}
    lost = _lost(hass, coord)
    devices, entry_devices = _devices(hass, coord, lost)
    repairs = [str(item).partition("/") for item in data.get("repairs") or []]
    return Facts(
        lost=lost,
        devices=devices,
        failed=_failed(hass, coord),
        repairs=[
            Repair(domain, issue_id, is_restart_repair(domain, issue_id))
            for domain, _, issue_id in repairs
        ],
        entry_devices=entry_devices,
        domain_entries=Counter(entry.domain for entry in hass.config_entries.async_entries()),
    )


def causes(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, complete: bool
) -> dict[str, Any]:
    """The snapshot's `causes`. ``complete``: the snapshot's own word on the cycle."""
    inputs = coord.score_inputs
    if not complete or not inputs.complete:
        return causes_payload(Facts(), type(inputs)(complete=False))
    return causes_payload(collect(hass, coord), inputs)


def current_causes(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator) -> list[Cause] | None:
    """The causes as they are now, the most expensive first; None while no complete result has them."""
    if not coord.score_inputs.complete:
        return None
    return find_causes(collect(hass, coord), coord.score_inputs)


def current_cause(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, cause_id: str
) -> Cause | None:
    """The cause with this ID as it is now, for an action on it."""
    found = current_causes(hass, coord) or []
    return next((cause for cause in found if cause.id == cause_id), None)
