"""Which exclusions still do something (v2.7).

An exclusion that was needed once stays forever: the device answers again, or HAGHS no longer counts that kind of
entity. The state of one moment cannot tell, because a tablet that is ignored for being off most of the day works right
now. So HAGHS counts, for each exclusion, the days in a row on which nothing it covers would have counted. After
`UNNEEDED_AFTER_DAYS` of them the page Excluded offers it for tidying up. Nothing is ever removed by itself, and the
score does not change.

An exclusion here is one ignore label on one entity, device or area, one ignore pattern, or one integration entry left
out. Conditional labels, pauses and what is disabled are none: the first two end by themselves, and something is
disabled for other reasons than the score.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable, Set
from datetime import date
from typing import Any

from homeassistant.core import HomeAssistant

from .const import DOMAIN
from .exclusions import Exclusions, entry_key, label_key, pattern_key
from .kept_file import KeptFile
from .system import System

_LOGGER = logging.getLogger(__name__)

EXCLUSION_DAYS_STORE_VERSION = 1
UNNEEDED_AFTER_DAYS = 30


def configured(system: System, exclusions: Exclusions) -> set[str]:
    """Every exclusion there is now, by its key."""
    ignore = set(exclusions.base_labels)
    labelled: tuple[tuple[str, Iterable[Any]], ...] = (
        ("entity", system.entities),
        ("device", [*system.devices, *system.child_devices]),
        ("area", system.areas),
    )
    return {
        *(
            label_key(where, item.id, label)
            for where, items in labelled
            for item in items
            for label in ignore.intersection(item.labels or ())
        ),
        *(pattern_key(pattern.glob) for pattern in exclusions.patterns),
        *map(entry_key, exclusions.ignored_entries),
    }


class ExclusionDays(KeptFile):
    """The days in a row each exclusion was not needed (``{"day": ISO date, "days": {key: days}}`` in the file). Only
    days on which HAGHS ran count, so a system that was off for a month proves nothing."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        super().__init__(
            hass, entry_id, f"{DOMAIN}.exclusion_days.{entry_id}", EXCLUSION_DAYS_STORE_VERSION
        )
        self.day: date | None = None
        self.days: dict[str, int] = {}

    def follow(self, today: date, exclusions: Set[str], needed: Set[str]) -> None:
        """One complete cycle: ``needed`` are the exclusions without which something would have counted in it."""
        more = 1 if self.day is not None and today > self.day else 0
        days = {
            key: 0 if key in needed or key not in self.days else self.days[key] + more
            for key in exclusions
        }
        if today != self.day or days != self.days:
            self.day, self.days = today, days
            self.save_soon()

    def unneeded(self, key: str | None) -> bool:
        return key is not None and self.days.get(key, 0) >= UNNEEDED_AFTER_DAYS

    async def async_unreadable(self, err: Exception) -> None:
        """Nothing depends on it: the days start again."""
        _LOGGER.warning(
            "HAGHS: Could not read since when exclusions are not needed (%s); the days start again",
            self.store.path,
            exc_info=err,
        )

    def take(self, stored: Any) -> None:
        try:
            day = date.fromisoformat(stored["day"])
            days = {str(key): int(count) for key, count in stored["days"].items()}
        except (AttributeError, KeyError, TypeError, ValueError):
            _LOGGER.debug("HAGHS: Skipped invalid stored days of the exclusions")
            return
        self.day, self.days = day, days

    def data(self) -> dict[str, Any]:
        return {"day": self.day.isoformat() if self.day else None, "days": self.days}
