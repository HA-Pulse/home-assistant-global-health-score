"""Why an entity is not counted: the exclusion model behind `_is_ignored` and the panel's "Excluded" list.

`exclusion_for` runs the same checks in the same order as `_is_ignored` always did (disabled, pattern, entity label,
device label, parent device label, area label) and returns the first that applies, with what it found. The coordinator
asks only whether there is one; the panel shows what it is.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

ExclusionKind = Literal[
    "label",
    "conditional_label",
    "pattern",
    "disabled_entity",
    "disabled_device",
    "disabled_config_entry",
    # v2.6: paused in the panel until it is back (pauses.py); checked last, by the coordinator.
    "paused",
]
ExclusionVia = Literal["entity", "device", "parent_device", "area"]


@dataclass(frozen=True)
class IgnorePattern:
    """One ignore pattern as the user wrote it (a glob) and as it is matched."""

    glob: str
    regex: re.Pattern[str]


@dataclass(frozen=True)
class ExclusionContext:
    """What one check looks at: the active ignore labels (``conditional`` are the ones active only through the
    helper entity), the patterns and the helper entity."""

    labels: Sequence[str]
    patterns: Sequence[IgnorePattern] = ()
    conditional: frozenset[str] = frozenset()
    helper: str | None = None


@dataclass(frozen=True)
class Exclusion:
    """The first reason an entity is not counted."""

    kind: ExclusionKind
    via: ExclusionVia | None = None
    label_id: str | None = None
    pattern: str | None = None
    helper: str | None = None
    disabled_by: str | None = None
    # The device or area that carries the label (via device, parent_device or area).
    target_id: str | None = None
    extra: dict[str, Any] = field(default_factory=dict, compare=False)


_DISABLED_KIND: dict[str, ExclusionKind] = {
    er.RegistryEntryDisabler.DEVICE.value: "disabled_device",
    er.RegistryEntryDisabler.CONFIG_ENTRY.value: "disabled_config_entry",
}


def _label_exclusion(
    ctx: ExclusionContext, found: set[str] | Any, via: ExclusionVia, target_id: str | None
) -> Exclusion | None:
    for label in ctx.labels:
        if label in found:
            if label in ctx.conditional:
                return Exclusion(
                    "conditional_label", via, label_id=label, helper=ctx.helper, target_id=target_id
                )
            return Exclusion("label", via, label_id=label, target_id=target_id)
    return None


def exclusion_for(
    hass: HomeAssistant,
    entity_id: str,
    entity_entry: er.RegistryEntry | None,
    ctx: ExclusionContext,
) -> Exclusion | None:
    """The first exclusion that applies to the entity, or None when it is counted.

    Order (cheapest first, unchanged from `_is_ignored`): disabled in the entity registry, ignore pattern on the
    entity id, ignore label on the entity, on its device, on that device's parent (child devices, #219), on the
    effective area. Hidden entities are not excluded (hidden is a dashboard choice, not "do not count").
    """
    if entity_entry is not None and entity_entry.disabled_by is not None:
        disabler = entity_entry.disabled_by.value
        return Exclusion(_DISABLED_KIND.get(disabler, "disabled_entity"), disabled_by=disabler)

    for pattern in ctx.patterns:
        if pattern.regex.match(entity_id):
            return Exclusion("pattern", pattern=pattern.glob)

    if not ctx.labels or entity_entry is None:
        return None

    found = _label_exclusion(ctx, entity_entry.labels or set(), "entity", None)
    if found is not None:
        return found

    dev_reg = dr.async_get(hass)
    device_entry = None
    if entity_entry.device_id:
        device_entry = dev_reg.async_get(entity_entry.device_id)
        if device_entry:
            found = _label_exclusion(
                ctx, device_entry.labels or set(), "device", getattr(device_entry, "id", None)
            )
            if found is not None:
                return found
            # A label on the parent covers its child devices too (#219).
            parent = parent_of(dev_reg, device_entry)
            if parent is not None:
                found = _label_exclusion(
                    ctx, parent.labels or set(), "parent_device", getattr(parent, "id", None)
                )
                if found is not None:
                    return found

    # Use HA's own inheritance rules where available. Older supported cores only provide explicit entity and
    # device area assignments.
    resolve_area = getattr(er, "async_get_effective_area_id", None)
    if resolve_area is not None:
        area_id = resolve_area(hass, entity_entry)
    else:
        area_id = entity_entry.area_id or (device_entry.area_id if device_entry else None)
    if area_id is None:
        return None
    area_entry = ar.async_get(hass).async_get_area(area_id)
    if area_entry is None:
        return None
    return _label_exclusion(ctx, area_entry.labels, "area", area_id)


def parent_of(dev_reg: dr.DeviceRegistry, device: Any) -> Any:
    """The parent device of a child device (#219), ``None`` for a main device or older HA versions."""
    parent_id = getattr(device, "parent_device_id", None)
    return dev_reg.async_get(parent_id) if parent_id else None
