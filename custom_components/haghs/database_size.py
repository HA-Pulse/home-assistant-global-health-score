"""The last size the database sensor reported, kept across reloads and restarts.

A sensor that is away for a moment says nothing about the database. Without this the score would jump with every restart
of the database or of Home Assistant.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .kept_file import SAVE_DELAY, KeptFile

_LOGGER = logging.getLogger(__name__)

DATABASE_SIZE_STORE_VERSION = 1
# A database hardly changes in a day. After that the size is unknown.
SIZE_HOLDS = timedelta(hours=24)
# The size changes with every look, and nobody needs the file before the next restart. Home Assistant writes what still
# waits when it stops.
LATER = 3600  # seconds


@dataclass(frozen=True)
class SeenSize:
    """What a sensor said about the size of the database, and when."""

    entity_id: str
    size_mb: float
    at: datetime

    def holds(self, entity_id: str, now: datetime) -> bool:
        return self.entity_id == entity_id and timedelta(0) <= now - self.at <= SIZE_HOLDS


class DatabaseSize(KeptFile):
    """The last size (``{"sensor": entity ID, "size_mb": …, "at": ISO UTC}`` in the file)."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        super().__init__(
            hass, entry_id, f"{DOMAIN}.database_size.{entry_id}", DATABASE_SIZE_STORE_VERSION
        )
        self.seen: SeenSize | None = None
        self._waiting = False

    def keep(self, seen: SeenSize) -> None:
        other = self.seen is None or self.seen.entity_id != seen.entity_id
        self.seen = seen
        if self.blocked or (self._waiting and not other):
            return
        self._waiting = True
        self.store.async_delay_save(self.data, SAVE_DELAY if other else LATER)

    async def async_unreadable(self, err: Exception) -> None:
        """Nothing is lost: the sensor says it again."""
        _LOGGER.debug("HAGHS: Could not read the kept size of the database", exc_info=err)

    def take(self, stored: Any) -> None:
        try:
            seen = SeenSize(
                str(stored["sensor"]),
                float(stored["size_mb"]),
                datetime.fromisoformat(stored["at"]).astimezone(dt_util.UTC),
            )
        except (KeyError, TypeError, ValueError, OverflowError):
            seen = None
        if seen is None or not math.isfinite(seen.size_mb) or seen.size_mb <= 0:
            _LOGGER.debug("HAGHS: Skipped an invalid kept size of the database")
        elif self.seen is None:
            self.seen = seen

    def data(self) -> dict[str, Any]:
        self._waiting = False
        if self.seen is None:
            return {}
        return {
            "sensor": self.seen.entity_id,
            "size_mb": self.seen.size_mb,
            "at": self.seen.at.isoformat(),
        }
