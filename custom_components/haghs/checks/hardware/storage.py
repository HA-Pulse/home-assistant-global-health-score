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
        device = (DEVICES / f"{os.major(number)}:{os.minor(number)}").resolve(strict=True)
        for folder in (device, *device.parents):
            if folder.name.startswith("mmcblk") and (kind := folder / "device" / "type").exists():
                return _CARDS.get(kind.read_text(encoding="ascii").strip())
    except (AttributeError, OSError, ValueError):
        return None
    # Everything else with a device: SSD, NVMe, a hard disk or the disk of a virtual machine.
    return "ssd" if device.name.startswith(("nvme", "sd", "vd", "xvd")) else None
