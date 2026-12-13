"""Home Assistant's rules for deleting an entity or a device from its UI, in one place (package P7).

The snapshot marks each zombie row with them (`removable`, `device_removable`) and the delete commands check them
again before they remove anything, so the menu and the server always agree. A refusal is an `ActionError` with the
reason the panel shows.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_RESTORED, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from ..coordinator import zombie_domain, zombie_state
from .actions import ActionError


def entity_removable(hass: HomeAssistant, entity_id: str) -> bool:
    """HA's condition for its own Delete button: no integration provides the entity (no state, or only the state HA
    restored for a registry entry nobody set up)."""
    state = hass.states.get(entity_id)
    return state is None or state.attributes.get(ATTR_RESTORED) is True


def main_device(dev_reg: dr.DeviceRegistry, device_id: str) -> Any:
    """The device as HA's remove handler resolves it: never a composite device (HA 2026.11+ has them)."""
    try:
        return dev_reg.async_get(device_id, include_composite_devices=False)
    except TypeError:  # before composite devices (HA 2026.6)
        return dev_reg.async_get(device_id)


def device_config_entry_id(device: Any) -> str:
    """The one config entry of the device. HA 2026.11+ has exactly one; before, a device with several entries only
    loses one of them in HA's UI (the device stays), which is no deletion: not offered."""
    single = getattr(device, "config_entry_id", None)
    if isinstance(single, str):
        return single
    entries = set(getattr(device, "config_entries", ()) or ())
    if len(entries) != 1:
        raise ActionError("not_removable", "several_integrations" if entries else "no_integration")
    return next(iter(entries))


@dataclass(frozen=True)
class DeviceRemoval:
    """A device HA would let its UI delete, with the one config entry that lets it go."""

    device: Any
    config_entry: ConfigEntry
    entities: list[er.RegistryEntry]


def not_working_now(hass: HomeAssistant, entity_id: str) -> bool:
    """The entity still does not work right now: no state, unavailable or unknown. The zombie list is that of the
    last cycle; an entity that works again since must never go with its device (Deniz 2026-12-11, round 4)."""
    state = hass.states.get(entity_id)
    return state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)


def _no_sign_of_life(hass: HomeAssistant, entity_id: str, zombie_ids: Collection[str]) -> bool:
    """The entity does not keep its device: it does not work right now and is either a zombie of the last cycle or
    `unknown` in a domain where `unknown` is a normal value that HAGHS does not count (a sensor without a reading, a
    button never pressed, since v2.6.0): such a value says nothing about whether the device still works."""
    if not not_working_now(hass, entity_id):
        return False
    if entity_id in zombie_ids:
        return True
    state = hass.states.get(entity_id)
    return (
        state is not None
        and state.state == STATE_UNKNOWN
        and zombie_domain(state.domain)
        and not zombie_state(state.domain, STATE_UNKNOWN)
    )


def device_removal(
    hass: HomeAssistant, device_id: str, zombie_ids: Collection[str]
) -> DeviceRemoval:
    """Every enabled entity of the device is a zombie of the last cycle or `unknown` where HAGHS does not count
    `unknown` (`_no_sign_of_life`, at least one zombie), none works right now, the device is no composite one, it has one config entry and that entry's integration supports removing devices
    (HA's own check in config/device_registry; known once the entry was set up in this run). Raises the refusal
    otherwise. The integration itself still answers when asked."""
    dev_reg = dr.async_get(hass)
    device = main_device(dev_reg, device_id)
    if device is None:
        raise (
            ActionError("not_removable", "composite")
            if dev_reg.async_get(device_id)
            else ActionError("changed")
        )
    entries = er.async_entries_for_device(
        er.async_get(hass), device_id, include_disabled_entities=True
    )
    enabled = [entry for entry in entries if entry.disabled_by is None]
    if not any(entry.entity_id in zombie_ids for entry in enabled):
        raise ActionError("not_a_zombie")
    if not all(_no_sign_of_life(hass, entry.entity_id, zombie_ids) for entry in enabled):
        raise ActionError("not_removable", "working_entities")
    config_entry = hass.config_entries.async_get_entry(device_config_entry_id(device))
    if config_entry is None:
        raise ActionError("not_removable", "integration_missing")
    if not config_entry.supports_remove_device:
        raise ActionError("not_removable", "integration_unsupported")
    return DeviceRemoval(device=device, config_entry=config_entry, entities=entries)


def device_removable(hass: HomeAssistant, device_id: str, zombie_ids: Collection[str]) -> bool:
    try:
        device_removal(hass, device_id, zombie_ids)
    except ActionError:
        return False
    return True
