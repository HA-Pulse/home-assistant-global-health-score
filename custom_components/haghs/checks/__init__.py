"""The list of all checks. A new check is one folder and one line here; docs/architecture.md shows how.

Their order is the order of `score_deductions`, of the attributes and of the panel's coverage tiles.
"""

from __future__ import annotations

from typing import Any

from .backup import BackupCheck
from .base import Attribute, Check, Source
from .database import DatabaseCheck
from .devices import DevicesCheck
from .hardware import HardwareCheck
from .integrations import IntegrationsCheck
from .recorder import RecorderCheck
from .repairs import RepairsCheck
from .stale import StaleCheck
from .updates import UpdatesCheck
from .zombies import ZombiesCheck

CHECKS: list[type[Check[Any]]] = [
    HardwareCheck,
    ZombiesCheck,
    IntegrationsCheck,
    BackupCheck,
    UpdatesCheck,
    DatabaseCheck,
    RepairsCheck,
    StaleCheck,
    RecorderCheck,
    DevicesCheck,
]


def sources() -> dict[str, Source]:
    """Everything that can cost points (or bring some), by its name in `score_deductions`."""
    return {source.name: source for check in CHECKS for source in check.sources}


def attributes() -> list[Attribute]:
    return [attribute for check in CHECKS for attribute in check.attributes]


def flags() -> list[str]:
    """The `rec_*` attributes of the checks."""
    return [flag for check in CHECKS for flag in check.flags]


def tiles() -> list[tuple[str, type[Check[Any]]]]:
    """The panel's coverage tiles with their checks, in their order."""
    first = [(tile, check) for check in CHECKS for tile in check.tiles]
    return first + [(tile, check) for check in CHECKS for tile in check.late_tiles]


def texts() -> dict[str, str]:
    """The English recommendation texts of the checks."""
    return {key: text for check in CHECKS for key, text in check.texts.items()}
