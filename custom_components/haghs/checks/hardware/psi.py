"""Linux's pressure stall information: which share of the last 10 seconds tasks waited for a resource."""

from __future__ import annotations

import re
from dataclasses import dataclass

from homeassistant.core import HomeAssistant

FOLDER = "/proc/pressure"
_SOME_AVG10 = re.compile(r"some\s+avg10=(\d+\.?\d*)")


@dataclass(frozen=True)
class Psi:
    """In percent; None where the machine does not say (Windows, an old kernel, a container without /proc)."""

    cpu: float | None = None
    memory: float | None = None
    io: float | None = None

    @property
    def available(self) -> bool:
        return self.cpu is not None and self.memory is not None


async def async_read_psi(hass: HomeAssistant) -> Psi:
    return await hass.async_add_executor_job(read_psi)


def read_psi() -> Psi:
    """Blocks: run it in the executor."""
    return Psi(cpu=_read("cpu"), memory=_read("memory"), io=_read("io"))


def _read(resource: str) -> float | None:
    try:
        with open(f"{FOLDER}/{resource}", encoding="utf-8") as file:
            found = _SOME_AVG10.search(file.read())
        return float(found.group(1)) if found else None
    except (OSError, ValueError):
        return None
