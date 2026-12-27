"""The devices behind a move of the history (v2.6): "Kitchen tablet is back" instead of 25 entry names.

When a move is recorded, the entries without a value that came or went are grouped by their device while Home Assistant
still knows it. The groups ride along in the move's reason (``added_devices``, ``removed_devices``, at most
`DEVICES_CAP` each, with the full number in ``…_devices_count``); names, counts and points stay as they are. An entry
without a device is a group of its own.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from ..device_names import device_label
from ..system import System
from .cause_facts import counted_entity

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

DEVICES_CAP = 3
SOURCE = "zombies"


@dataclass(frozen=True)
class Place:
    """One entry while a move is recorded: its device (None without one), how many entries of that device HAGHS looks
    at, whether all of them are without a value now, and whether this entry has one again."""

    device_id: str | None = None
    device_name: str | None = None
    monitored: int = 0
    gone: bool = False
    back: bool = False


Places = Callable[[Iterable[str]], Mapping[str, Place]]


def _has_value(coord: HaghsDataUpdateCoordinator, entity_id: str) -> bool:
    state = coord.hass.states.get(entity_id)
    return state is not None and state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)


def places_of(coord: HaghsDataUpdateCoordinator, entity_ids: Iterable[str]) -> dict[str, Place]:
    """Where these entries belong and how their devices are, read from Home Assistant now."""
    hass = coord.hass
    ent_reg, dev_reg = er.async_get(hass), dr.async_get(hass)
    system = System.of(hass)
    devices: dict[str, tuple[str | None, int, bool]] = {}
    result = {}
    for entity_id in entity_ids:
        entry = ent_reg.async_get(entity_id)
        device = dev_reg.async_get(entry.device_id) if entry and entry.device_id else None
        back = _has_value(coord, entity_id)
        if device is None:
            result[entity_id] = Place(back=back)
            continue
        if device.id not in devices:
            looked_at = [
                item.entity_id
                for item in er.async_entries_for_device(ent_reg, device.id)
                if counted_entity(coord, system, item)
            ]
            devices[device.id] = (
                device_label(system, device),
                len(looked_at),
                bool(looked_at) and not any(_has_value(coord, item) for item in looked_at),
            )
        name, monitored, gone = devices[device.id]
        result[entity_id] = Place(device.id, name, monitored, gone, back)
    return result


def _group(
    side: str, keys: list[str], items: Mapping[str, str], after: Mapping[str, str], places: Any
) -> dict[str, Any]:
    """One device (or one entry without a device) of a side. ``whole``: the device itself went or came back, so most of
    its entries moved together and none is left on the other side."""
    place: Place = places.get(keys[0], Place())
    most = len(keys) * 2 > place.monitored > 0
    group: dict[str, Any] = {"count": len(keys)}
    if side == "added":
        group["whole"] = most and place.gone
    else:
        left = any(places.get(key, Place()).device_id == place.device_id for key in after)
        group["back"] = all(places.get(key, Place()).back for key in keys)
        group["whole"] = most and group["back"] and not left
    # One entry of a device that is otherwise fine is called by its own name.
    alone = len(keys) == 1 and not group["whole"]
    return {"name": items[keys[0]] if alone else place.device_name or items[keys[0]], **group}


def add_devices(
    reasons: Iterable[dict[str, Any]],
    before: Mapping[str, str] | None,
    after: Mapping[str, str] | None,
    read: Places,
) -> None:
    """Adds the devices to the reasons of the entries without a value; nothing where one side is not known."""
    wanted = [item for item in reasons if item.get("source") == SOURCE]
    if not wanted or before is None or after is None:
        return
    places = read({*before, *after})
    for side, changed, items in (
        ("added", set(after) - set(before), after),
        ("removed", set(before) - set(after), before),
    ):
        grouped: dict[str, list[str]] = {}
        for key in sorted(changed):
            place = places.get(key, Place())
            grouped.setdefault(f"device:{place.device_id}" if place.device_id else key, []).append(
                key
            )
        if not grouped:
            continue
        groups = [_group(side, keys, items, after, places) for keys in grouped.values()]
        groups.sort(key=lambda item: (not item["whole"], -item["count"], item["name"].casefold()))
        for reason in wanted:
            reason[f"{side}_devices"] = [dict(group) for group in groups[:DEVICES_CAP]]
            reason[f"{side}_devices_count"] = len(groups)


def _valid_group(group: Any, side: str) -> bool:
    return (
        isinstance(group, dict)
        and isinstance(group.get("name"), str)
        and isinstance(group.get("count"), int)
        and not isinstance(group["count"], bool)
        and group["count"] > 0
        and isinstance(group.get("whole"), bool)
        and (side == "added" or isinstance(group.get("back"), bool))
    )


def clean_devices(reason: dict[str, Any]) -> None:
    """Malformed groups of a loaded reason are dropped with their count; the names stay."""
    for side in ("added", "removed"):
        key, count_key = f"{side}_devices", f"{side}_devices_count"
        if key not in reason and count_key not in reason:
            continue
        groups, count = reason.get(key), reason.get(count_key)
        if not (
            isinstance(groups, list)
            and 0 < len(groups) <= DEVICES_CAP
            and all(_valid_group(group, side) for group in groups)
            and isinstance(count, int)
            and not isinstance(count, bool)
            and count >= len(groups)
        ):
            reason.pop(key, None)
            reason.pop(count_key, None)
