"""Home Assistant at one moment: every state and registry entry a cycle looks at, read once and given to all checks.

A check never asks Home Assistant itself. It gets a `System`, so all checks of a cycle see the same moment, and a check
can be tested with a few plain lists instead of a running Home Assistant. Every list is read when it is needed first:
a registry that cannot be read costs only the checks that need it.

The differences between the supported Home Assistant versions in reading devices live here as well.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable, Mapping
from datetime import datetime
from functools import cached_property
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.util import dt as dt_util

# A plain list, or a function that reads one from Home Assistant.
Given = Iterable[Any] | Callable[[], Iterable[Any]]


class System:
    """The states and registries of one moment."""

    def __init__(
        self,
        now: datetime,
        *,
        states: Given = (),
        entities: Given = (),
        devices: Given = (),
        child_devices: Given = (),
        areas: Given = (),
        config_entries: Given = (),
        issues: Given = (),
        state: Callable[[str], State | None] | None = None,
    ) -> None:
        self.now = now
        # Asks for a single state; without one it comes from ``states``.
        self._state = state
        self._given: dict[str, Given] = {
            "states": states,
            "entities": entities,
            "devices": devices,
            "child_devices": child_devices,
            "areas": areas,
            "config_entries": config_entries,
            "issues": issues,
        }

    @classmethod
    def of(cls, hass: HomeAssistant, now: datetime | None = None) -> System:
        """Home Assistant as it is now."""
        return cls(
            now or dt_util.utcnow(),
            states=lambda: hass.states.async_all(),
            entities=lambda: er.async_get(hass).entities.values(),
            devices=lambda: device_entries(dr.async_get(hass)),
            child_devices=lambda: child_device_entries(dr.async_get(hass)),
            areas=lambda: ar.async_get(hass).async_list_areas(),
            config_entries=lambda: hass.config_entries.async_entries(),
            issues=lambda: ir.async_get(hass).issues.values(),
            state=hass.states.get,
        )

    def _read(self, name: str) -> list[Any]:
        given = self._given[name]
        return list(given() if callable(given) else given)

    @cached_property
    def states(self) -> list[State]:
        return self._read("states")

    @cached_property
    def entities(self) -> list[er.RegistryEntry]:
        """Every entry of the entity registry, disabled ones included."""
        return self._read("entities")

    @cached_property
    def devices(self) -> list[dr.DeviceEntry]:
        return self._read("devices")

    @cached_property
    def child_devices(self) -> list[Any]:
        """The parts of a device Home Assistant lists on their own (since 2026.11), empty before."""
        return self._read("child_devices")

    @cached_property
    def areas(self) -> list[ar.AreaEntry]:
        return self._read("areas")

    @cached_property
    def integration_entries(self) -> list[ConfigEntry]:
        return self._read("config_entries")

    @cached_property
    def issues(self) -> list[ir.IssueEntry]:
        return self._read("issues")

    @cached_property
    def _states(self) -> Mapping[str, State]:
        return {state.entity_id: state for state in self.states}

    @cached_property
    def _entities(self) -> Mapping[str, er.RegistryEntry]:
        return {entry.entity_id: entry for entry in self.entities}

    @cached_property
    def _by_device(self) -> Mapping[str, list[er.RegistryEntry]]:
        found: dict[str, list[er.RegistryEntry]] = {}
        for entry in self.entities:
            if entry.device_id is not None:
                found.setdefault(entry.device_id, []).append(entry)
        return found

    @cached_property
    def _devices(self) -> Mapping[str, Any]:
        return {device.id: device for device in (*self.devices, *self.child_devices)}

    @cached_property
    def _device_names(self) -> Mapping[str, int]:
        return Counter(device.name_by_user or device.name for device in self._devices.values())

    @cached_property
    def _areas(self) -> Mapping[str, ar.AreaEntry]:
        return {area.id: area for area in self.areas}

    @cached_property
    def _config_entries(self) -> Mapping[str, ConfigEntry]:
        return {entry.entry_id: entry for entry in self.integration_entries}

    def state(self, entity_id: str | None) -> State | None:
        if not entity_id:
            return None
        return self._state(entity_id) if self._state is not None else self._states.get(entity_id)

    def entity(self, entity_id: str) -> er.RegistryEntry | None:
        return self._entities.get(entity_id)

    @cached_property
    def _current_ids(self) -> Mapping[str, str]:
        return {entry.id: entry.entity_id for entry in self.entities}

    def current_id(self, stored: str) -> str:
        """The entity ID behind what a setting stored: an entity ID, or the entry's own ID, which survives a rename."""
        return stored if "." in stored else self._current_ids.get(stored, stored)

    def entity_id(self, domain: str, platform: str, unique_id: str) -> str | None:
        """The entity an integration registered under this unique ID, whatever the user renamed it to."""
        return next(
            (
                entry.entity_id
                for entry in self.entities
                if entry.unique_id == unique_id
                and entry.platform == platform
                and entry.domain == domain
            ),
            None,
        )

    def entities_of(self, device_id: str) -> list[er.RegistryEntry]:
        """The entities of a device, disabled ones included."""
        return self._by_device.get(device_id, [])

    def device(self, device_id: str | None) -> Any:
        return self._devices.get(device_id) if device_id else None

    def device_name_count(self, name: str) -> int:
        """How many devices have this name."""
        return self._device_names.get(name, 0)

    def area(self, area_id: str | None) -> ar.AreaEntry | None:
        return self._areas.get(area_id) if area_id else None

    def config_entry(self, entry_id: str | None) -> ConfigEntry | None:
        return self._config_entries.get(entry_id) if entry_id else None

    def number(self, entity_id: str | None) -> float:
        """A sensor's value as a number, 0 when it has none."""
        state = self.state(entity_id)
        try:
            return float(state.state) if state is not None else 0.0
        except (ValueError, TypeError):  # unknown and unavailable included
            return 0.0


# --- Devices across Home Assistant versions ---------------------------------------------------------------------


def device_entries(dev_reg: dr.DeviceRegistry) -> list[dr.DeviceEntry]:
    """All device entries without the deprecated mapping access of ``devices``.

    Newer Home Assistant versions yield the entries when ``devices`` is iterated and report its use as a mapping
    (``.values()``, lookups); older versions yield device IDs, resolved here with ``async_get``.
    """
    return _resolved(dev_reg, dev_reg.devices)


def child_device_entries(dev_reg: dr.DeviceRegistry) -> list[Any]:
    """Child devices (Home Assistant 2026.11+, ``child_devices``); an empty list on older versions."""
    return _resolved(dev_reg, getattr(dev_reg, "child_devices", ()) or ())


def _resolved(dev_reg: dr.DeviceRegistry, items: Iterable[Any]) -> list[Any]:
    entries = (dev_reg.async_get(item) if isinstance(item, str) else item for item in items)
    return [entry for entry in entries if entry is not None]


def device_config_entry_ids(device: dr.DeviceEntry) -> set[str]:
    """Config entries of a device across Home Assistant versions.

    Newer versions (2026.9 at the latest) give a device one config entry (``config_entry_id``); the old
    ``config_entries`` set is a deprecated shim there. Older versions only have the set.
    """
    if hasattr(device, "config_entry_id"):
        return {device.config_entry_id} if device.config_entry_id else set()
    legacy = device.config_entries  # deprecated-fallback: HA < 2026.9 has no config_entry_id
    return set(legacy or ())


def parent_device_ids(devices: Iterable[dr.DeviceEntry], children: Iterable[Any]) -> set[str]:
    """IDs of devices other devices hang off: ``via_device_id`` targets and parents of child devices.

    A child device has no ``via_device_id``: Home Assistant logs a deprecation warning when an integration reads it
    (#214), so it is never read on children.
    """
    parents = {via for device in devices if (via := getattr(device, "via_device_id", None))}
    return parents | {
        parent for child in children if (parent := getattr(child, "parent_device_id", None))
    }


def is_composite(device: dr.DeviceEntry) -> bool:
    """A merged (composite) device or one split from it (Home Assistant 2026.10+); never on older versions."""
    return bool(
        getattr(device, "composite_device_id", None)
        or getattr(device, "has_composite_identifiers", False)
        or getattr(device, "is_composite_device", False)
    )
