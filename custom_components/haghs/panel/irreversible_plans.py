"""What deleting or installing would do, before it is done: the plans the user confirms."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import attr
from homeassistant.components.update import UpdateEntityFeature
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from ..checks.updates import core_update_entity
from ..device_names import device_label
from ..system import System
from .actions import ActionError, require_complete_cycle
from .labels import shown_name
from .removal import device_removal, entity_removable

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

CONFIRM_DELETE = "delete"
CONFIRM_CORE = "core"


# --- Home Assistant's rules (in removal.py, shared with the snapshot rows) -------------------------------------


def _removed_with_device(device: Any, config_entry_id: str, entity: er.RegistryEntry) -> bool:
    """Whether HA's entity registry removes the entity with the device (else it only drops the device link)."""
    if entity.config_entry_id != config_entry_id:
        return False
    subentry = getattr(entity, "config_subentry_id", None)
    if isinstance(getattr(device, "config_entry_id", None), str):
        return subentry == getattr(device, "config_subentry_id", None)
    subentries = getattr(device, "config_entries_subentries", None) or {}
    return subentry in subentries.get(config_entry_id, {None})


# --- Plans: what a delete would remove, recomputed for every call ----------------------------------------------


def _entity_row(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entry: er.RegistryEntry
) -> dict[str, Any]:
    zombie = coord.cycle.zombies.get(entry.entity_id)
    return {
        "kind": "entity",
        "entity_id": entry.entity_id,
        "name": shown_name(hass.states.get(entry.entity_id), entry, entry.entity_id),
        "unique_id": entry.unique_id,
        "platform": entry.platform,
        "device_id": entry.device_id,
        "disabled": entry.disabled_by is not None,
        "zombie": zombie is not None,
        "reason": zombie.reason if zombie is not None else None,
        "since": zombie.since.isoformat() if zombie is not None else None,
    }


def digest(items: Iterable[dict[str, Any]]) -> str:
    """`expected`: sha256 of what the dialog lists (kind and ID of every row, in the order shown)."""
    keys = [[item["kind"], item.get("entity_id") or item.get("device_id")] for item in items]
    return hashlib.sha256(json.dumps(keys, separators=(",", ":")).encode()).hexdigest()


@dataclass
class DeletePlan:
    """Rows in the dialog's order: the device first (device delete), then every entity that goes."""

    items: list[dict[str, Any]]
    unlinked: list[dict[str, Any]] = field(
        default_factory=list
    )  # stay, but lose the device (other integration)
    device: Any = None
    config_entry: ConfigEntry | None = None

    @property
    def expected(self) -> str:
        return digest([*self.items, *({**row, "kind": "unlink"} for row in self.unlinked)])

    def preview(self, action: str, target: str) -> dict[str, Any]:
        return {
            "action": action,
            "target": target,
            "items": self.items,
            "unlinked": self.unlinked,
            "count": sum(1 for item in self.items if item["kind"] == "entity"),
            "expected": self.expected,
            "confirm": CONFIRM_DELETE,
        }


def _require_result(coord: HaghsDataUpdateCoordinator) -> None:
    if not coord.data:
        raise ActionError("incomplete")


def _ignored_since_cycle(
    coord: HaghsDataUpdateCoordinator, entity_id: str, entry: er.RegistryEntry
) -> bool:
    """A zombie of the cycle that an ignore label or pattern excludes now (live registries): it was ignored since
    the cycle the user saw. Being disabled is no ignore here (a disabled entity of a device goes with it)."""
    found = coord.exclusions.find(entity_id, attr.evolve(entry, disabled_by=None))
    return found is not None


def entity_plan(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> DeletePlan:
    """One zombie entity HA would let its UI delete; raises the refusal otherwise."""
    require_complete_cycle(coord)  # the rule of Ignore and Disable
    if entity_id not in coord.cycle.zombies:
        raise ActionError("not_a_zombie")
    entry = er.async_get(hass).async_get(entity_id)
    if entry is None:
        raise ActionError("changed")
    if _ignored_since_cycle(coord, entity_id, entry):
        raise ActionError("not_a_zombie")  # as Ignore and Disable: excluded since the cycle
    if not entity_removable(hass, entity_id):
        raise ActionError("not_removable", "still_provided")
    row = _entity_row(hass, coord, entry)
    device = dr.async_get(hass).async_get(entry.device_id) if entry.device_id else None
    row["device_name"] = device_label(System.of(hass), device)
    return DeletePlan(items=[row])


def device_plan(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, device_id: str
) -> DeletePlan:
    """A device whose every enabled entity is a zombie and whose integration lets HA remove it."""
    require_complete_cycle(coord)  # the rule of Ignore and Disable
    removal = device_removal(hass, device_id, coord.cycle.zombies)
    if any(
        _ignored_since_cycle(coord, entry.entity_id, entry)
        for entry in removal.entities
        if entry.entity_id in coord.cycle.zombies
    ):
        # One of its zombies (or the device, its parent or area) was ignored since the cycle.
        raise ActionError("not_a_zombie")
    device, config_entry = removal.device, removal.config_entry
    config_entry_id = config_entry.entry_id
    rows = sorted(removal.entities, key=lambda entry: entry.entity_id)
    items: list[dict[str, Any]] = [
        {
            "kind": "device",
            "device_id": device.id,
            "name": device.name_by_user or device.name,
            "integration": config_entry.domain,
            "integration_title": config_entry.title,
        }
    ]
    unlinked = []
    for entry in rows:
        (items if _removed_with_device(device, config_entry_id, entry) else unlinked).append(
            _entity_row(hass, coord, entry)
        )
    return DeletePlan(items=items, unlinked=unlinked, device=device, config_entry=config_entry)


@dataclass(frozen=True)
class UpdatePlan:
    entity_id: str
    title: str | None
    installed: str | None
    latest: str | None
    core: bool
    features: int

    def supports(self, feature: UpdateEntityFeature) -> bool:
        return bool(self.features & feature)

    def preview(self) -> dict[str, Any]:
        return {
            "action": "install_update",
            "target": self.entity_id,
            "title": self.title,
            "installed": self.installed,
            "latest": self.latest,
            "core": self.core,
            "installable": self.supports(UpdateEntityFeature.INSTALL),
            "supports_backup": self.supports(UpdateEntityFeature.BACKUP),
            "supports_progress": self.supports(UpdateEntityFeature.PROGRESS),
            "has_release_notes": self.supports(UpdateEntityFeature.RELEASE_NOTES),
            "confirm": CONFIRM_CORE if self.core else True,
        }


def update_plan(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> UpdatePlan:
    """A pending update HAGHS lists in this cycle (not ignored); `changed` when it is no longer there."""
    _require_result(coord)
    state = hass.states.get(entity_id)
    if entity_id not in coord.cycle.updates or state is None or state.state != "on":
        raise ActionError("changed")
    return UpdatePlan(
        entity_id=entity_id,
        title=state.attributes.get("title") or state.attributes.get("friendly_name"),
        installed=state.attributes.get("installed_version"),
        latest=state.attributes.get("latest_version"),
        core=entity_id == core_update_entity(System.of(hass)),
        features=int(state.attributes.get("supported_features") or 0),
    )
