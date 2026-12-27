"""What an entity, a device and an area are called, as Home Assistant shows them."""

from __future__ import annotations

from typing import Any

from homeassistant.const import ATTR_FRIENDLY_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er


def shown_name(state: Any, entry: er.RegistryEntry | None, entity_id: str) -> str:
    """The name HA shows (friendly name), else the registry name, else the entity ID."""
    if state is not None and state.attributes.get(ATTR_FRIENDLY_NAME):
        return str(state.attributes[ATTR_FRIENDLY_NAME])
    if entry is not None and (entry.name or entry.original_name):
        return str(entry.name or entry.original_name)
    return entity_id


def device_name_of(device: Any) -> str | None:
    if device is None:
        return None
    return device.name_by_user or device.name


def area_id_of(hass: HomeAssistant, entry: er.RegistryEntry | None, device: Any) -> str | None:
    if entry is None:
        return None
    resolve = getattr(er, "async_get_effective_area_id", None)
    if resolve is not None:
        return resolve(hass, entry)
    return entry.area_id or (device.area_id if device is not None else None)


def device_area_id_of(hass: HomeAssistant, device: dr.DeviceEntry | None) -> str | None:
    """The device's area as Home Assistant shows it (its effective area where HA has that helper)."""
    if device is None:
        return None
    effective_area = getattr(dr, "async_get_effective_area_id", None)
    return effective_area(hass, device) if effective_area is not None else device.area_id
