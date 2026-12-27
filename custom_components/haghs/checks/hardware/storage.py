"""Which kind of storage holds Home Assistant, as Linux knows it: the suggestion of the setup form."""

from __future__ import annotations

import os
from pathlib import Path

from homeassistant.core import HomeAssistant

DEVICES = Path("/sys/dev/block")
# What the kernel calls the two kinds of cards.
_CARDS = {"SD": "sd-card", "MMC": "emmc"}


async def async_storage_type(hass: HomeAssistant) -> str | None:
    return await hass.async_add_executor_job(storage_type, hass.config.config_dir)


def storage_type(path: str) -> str | None:
    """The answer for ``path``; None where Linux names no device of its own (a network share, an overlay, Windows).
    Blocks: run it in the executor."""
    try:
        number = os.stat(path).st_dev
        return _kind((DEVICES / f"{os.major(number)}:{os.minor(number)}").resolve(strict=True))
    except (AttributeError, OSError, ValueError):
        return None


def _kind(device: Path) -> str | None:
    if device.name.startswith(("dm-", "md")):
        if (device / "partition").exists():
            device = device.parent
        # A volume (LVM), an encrypted disk or a RAID: what lies below it, if that is one kind.
        below = {_kind(part.resolve(strict=True)) for part in (device / "slaves").iterdir()}
        return below.pop() if len(below) == 1 else None
    for folder in (device, *device.parents):
        if folder.name.startswith("mmcblk") and (kind := folder / "device" / "type").exists():
            return _CARDS.get(kind.read_text(encoding="ascii").strip())
    # Everything else with a device: SSD, NVMe, a hard disk or the disk of a virtual machine.
    return "ssd" if device.name.startswith(("nvme", "sd", "vd", "xvd")) else None
