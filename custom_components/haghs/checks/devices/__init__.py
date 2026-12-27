"""Devices where nothing answers any more (#120) and devices without any entity (#93). For information only: what is
missing on them costs points as zombies already."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any, ClassVar

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE

from ...const import DEAD_DEVICE_LIST_CAP, EMPTY_DEVICE_LIST_CAP
from ...device_names import device_label
from ...exclusions import label_key
from ...missing import mirrors_members
from ...options import Settings
from ...system import device_config_entry_ids, is_composite, parent_device_ids
from ..base import Advice, Attribute, Check, Context, Report, Tile

# Any domain whose entities represent a physical device or integration channel. Helpers (input_*, counter, timer),
# user-defined logic (automation, script, scene), HA-internal entities (person, zone, sun) and domains whose default
# state is `unknown` until first interaction (button, event) are left out.
DEAD_DEVICE_DOMAINS: frozenset[str] = frozenset(
    [
        "alarm_control_panel",
        "binary_sensor",
        "camera",
        "climate",
        "cover",
        "device_tracker",
        "fan",
        "humidifier",
        "lawn_mower",
        "light",
        "lock",
        "media_player",
        "number",
        "remote",
        "select",
        "sensor",
        "siren",
        "switch",
        "text",
        "vacuum",
        "valve",
        "water_heater",
    ]
)


@dataclass(frozen=True)
class Named:
    """Devices as (name, device ID), sorted; ``ok`` is False when they could not be looked at."""

    devices: tuple[tuple[str, str], ...] = ()
    ok: bool = True


@dataclass(frozen=True)
class Devices:
    dead: Named = field(default_factory=Named)
    empty: Named = field(default_factory=Named)


class DevicesCheck(Check[Devices]):
    name = "devices"
    attributes = (
        Attribute("dead_device_count"),
        Attribute("dead_devices", recorded=False),
        Attribute("dead_device_ids", recorded=False),
        Attribute("empty_device_count"),
        Attribute("empty_devices", recorded=False),
        Attribute("empty_device_ids", recorded=False),
    )
    flags = ("rec_dead_devices", "rec_empty_devices")
    tiles = ("dead_devices", "empty_devices")
    texts: ClassVar = {
        "rec_dead_devices": (
            "Devices: {count} devices with all monitored entities unavailable past the grace period."
        ),
        "rec_dead_devices_one": (
            "Devices: {count} device with all monitored entities unavailable past the grace period."
        ),
        "rec_empty_devices": "Devices: {count} devices without any entity.",
        "rec_empty_devices_one": "Devices: {count} device without any entity.",
    }

    def look(self, context: Context, measured: Any) -> Devices:
        failed = Named(ok=False)
        return Devices(
            context.guarded("dead devices", lambda: _named(context, dead_devices(context)), failed),
            context.guarded(
                "empty devices", lambda: _named(context, empty_devices(context)), failed
            ),
        )

    def nothing(self, measured: Any) -> Devices:
        return Devices()

    def report(self, found: Devices, settings: Settings) -> Report:
        attributes: dict[str, Any] = {}
        advice = []
        kinds = (
            ("dead", found.dead, DEAD_DEVICE_LIST_CAP),
            ("empty", found.empty, EMPTY_DEVICE_LIST_CAP),
        )
        for rank, (kind, named, cap) in enumerate(kinds, start=200):
            count = len(named.devices)
            listed = list(named.devices)[:cap]
            attributes[f"{kind}_device_count"] = count
            attributes[f"{kind}_devices"] = [name for name, _id in listed]
            # In the same order, so a dashboard card can link each name.
            attributes[f"{kind}_device_ids"] = [device for _name, device in listed]
            if count:
                advice.append(Advice(rank, f"rec_{kind}_devices", count))
        return Report(
            attributes=attributes,
            flags={
                "rec_dead_devices": bool(found.dead.devices),
                "rec_empty_devices": bool(found.empty.devices),
            },
            advice=tuple(advice),
            tiles={
                "dead_devices": Tile("measured" if found.dead.ok else "failed"),
                "empty_devices": Tile("measured" if found.empty.ok else "failed"),
            },
        )


def _named(context: Context, devices: Iterable[Any]) -> Named:
    return Named(
        tuple(
            sorted(
                (device_label(context.system, device) or device.id, device.id) for device in devices
            )
        )
    )


def dead_devices(context: Context) -> list[Any]:
    """Devices with every monitored entity unavailable past its grace period.

    Monitored: registered, enabled, with a state, in DEAD_DEVICE_DOMAINS, no group next to its members. Unknown is no outage. Ignored entities still
    count for "every", so the text cannot lie; a device where all of them are ignored stays silent.
    """
    if not context.ready:
        return []
    system, now = context.system, context.now

    def dead(state: Any) -> bool:
        return state.state == STATE_UNAVAILABLE and context.grace.past(state, now)

    candidates = {
        entry.device_id
        for state in system.states
        if state.domain in DEAD_DEVICE_DOMAINS
        and state.state == STATE_UNAVAILABLE
        and (entry := system.entity(state.entity_id)) is not None
        and entry.device_id is not None
        and context.grace.past(state, now)
    }
    found = []
    for device_id in candidates:
        monitored = [
            (entry, state)
            for entry in system.entities_of(device_id)
            if entry.disabled_by is None
            and (state := system.state(entry.entity_id)) is not None
            and state.domain in DEAD_DEVICE_DOMAINS
            and not mirrors_members(state, entry, system)
        ]
        if (
            monitored
            and all(dead(state) for _entry, state in monitored)
            and not all(context.ignored(entry.entity_id, entry) for entry, _state in monitored)
            and (device := system.device(device_id)) is not None
        ):
            found.append(device)
    return found


def empty_devices(context: Context) -> list[Any]:
    """Devices without any entity, from Home Assistant facts only: no name rules.

    A device counts when it has no entity (disabled ones included), is not disabled, is no service, no other device
    hangs off it (hubs, bridges), it is no merged or split device (one report fewer rather than a wrong one) and all its
    integration entries are loaded: a failing one may not have created its entities yet. An ignore label on the device
    or its area leaves it out. For a child device (Home Assistant 2026.11+, #219) the parent's labels count as well, and
    it is left out with a disabled parent. After the start it waits for one more grace period.
    """
    if not context.ready:
        return []
    if (context.now - context.grace.boot).total_seconds() < context.grace.seconds:
        return []
    system = context.system
    parents = parent_device_ids(system.devices, system.child_devices)
    found = [
        device
        for device in system.devices
        if device.disabled_by is None
        and device.entry_type is None
        and device.id not in parents
        and not is_composite(device)
        and _empty(context, device, (device,), device.area_id)
    ]
    # A child has no entry type, via device or composite marker; reading them logs a warning (#214).
    for child in system.child_devices:
        parent = system.device(getattr(child, "parent_device_id", None))
        if child.disabled_by is not None or (parent is not None and parent.disabled_by is not None):
            continue
        area_id = child.area_id or (parent.area_id if parent is not None else None)
        if _empty(context, child, (child, parent) if parent is not None else (child,), area_id):
            found.append(child)
    return found


def _empty(context: Context, device: Any, carriers: tuple[Any, ...], area_id: str | None) -> bool:
    """``carriers``: the devices whose labels leave it out, the device itself and its parent."""
    system = context.system
    entries = [system.config_entry(entry_id) for entry_id in device_config_entry_ids(device)]
    if not entries or any(
        entry is None or entry.state is not ConfigEntryState.LOADED for entry in entries
    ):
        return False
    if system.entities_of(device.id):
        return False
    area = system.area(area_id)
    labelled = [("device", carrier) for carrier in carriers]
    if area is not None:
        labelled.append(("area", area))
    ignore = set(context.ignore_labels)
    found = [
        label_key(where, item.id, label)
        for where, item in labelled
        for label in ignore.intersection(item.labels or ())
    ]
    context.needs(found)
    return not found
