"""What a device is called, with where it belongs when its name does not say which one is meant (#360).

Some integrations make a device of every port, plug or channel, all of them named "Port 1". Next to such a name stands
the device it is part of ("Port 1 · Core switch"), else its area or its integration entry.
"""

from __future__ import annotations

import re
from typing import Any

from .system import System, device_config_entry_ids

# One word and a number, or only a number: "Port 1", "CH2", "Outlet-3", "4".
_NUMBERED = re.compile(r"[^\W\d]*[\s_#-]*\d{1,3}")
SEPARATOR = " · "


def device_name(device: Any) -> str | None:
    if device is None:
        return None
    return device.name_by_user or device.name


def device_place(system: System, device: Any) -> str | None:
    """Where the device belongs, or None while its name is enough: no other device has it, and it is no bare number."""
    name = device_name(device)
    if not name or not (_NUMBERED.fullmatch(name.strip()) or system.device_name_count(name) > 1):
        return None
    places = (_above(system, device), _area(system, device), _integration(system, device))
    return next(
        (place for place in places if place and place.casefold() not in name.casefold()), None
    )


def device_label(system: System, device: Any) -> str | None:
    """The name, with its place when it needs one."""
    name, place = device_name(device), device_place(system, device)
    return f"{name}{SEPARATOR}{place}" if place else name


def _above(system: System, device: Any) -> str | None:
    """The device it is part of, or the one it is connected through. A lamp is connected through a stick somewhere else in
    the house, which says nothing: that one counts only while both are not known to be in different areas."""
    if parent := getattr(device, "parent_device_id", None):
        # A child device has no `via_device_id`; reading it logs a warning (#214).
        return device_name(system.device(parent))
    via = system.device(device.via_device_id)
    if via is None or (device.area_id and device.area_id != via.area_id):
        return None
    return device_name(via)


def _area(system: System, device: Any) -> str | None:
    area = system.area(device.area_id)
    return area.name if area is not None else None


def _integration(system: System, device: Any) -> str | None:
    entries = (
        system.config_entry(entry_id) for entry_id in sorted(device_config_entry_ids(device))
    )
    return next((entry.title for entry in entries if entry is not None and entry.title), None)
