"""The size of the database against a limit that grows with the number of entities."""

from __future__ import annotations

import logging
import math
import os
from dataclasses import dataclass
from typing import Any, ClassVar

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT, UnitOfInformation
from homeassistant.core import HomeAssistant
from homeassistant.helpers.recorder import get_instance

from ...const import CONF_DB_SENSOR
from ...database_size import SeenSize
from ...options import OptionSpec, Settings, sensor
from ...scoring import Term
from ..base import Advice, Attribute, Check, Context, Report, Source, Tile

_LOGGER = logging.getLogger(__name__)

SENSOR = OptionSpec(CONF_DB_SENSOR, "measurement", sensor, order=60, nullable=True)

LIMIT_BASE_MB = 1000
LIMIT_PER_ENTITY_MB = 2.5
# Above this many times the limit it costs the full price.
FAR_OVER = 2.5
# A sensor is expected to report MB. In another unit its number says nothing about the limit.
MB_UNITS = (None, UnitOfInformation.MEGABYTES, UnitOfInformation.MEBIBYTES)


def sqlite_file(hass: HomeAssistant) -> str | None:
    """The SQLite file the recorder writes to, wherever it is (`db_url`); None with another database or without a recorder:
    then a file on the disk is only a leftover.

    The address of another database holds its password: never log it.
    """
    try:
        db_url = get_instance(hass).db_url
    except KeyError:
        return None
    # Comes with the recorder.
    from sqlalchemy import make_url

    url = make_url(db_url)
    if url.get_backend_name() != "sqlite" or not url.database:
        return None
    # SQLite's own way to write a path ("file:/config/home-assistant_v2.db").
    return url.database.removeprefix("file:")


@dataclass(frozen=True)
class Database:
    # 0: unknown, not small.
    size_mb: float = 0.0
    limit_mb: float = float(LIMIT_BASE_MB)
    in_mb: bool = True
    # What a sensor said just now.
    seen: SeenSize | None = None

    @property
    def points(self) -> int:
        if self.size_mb <= self.limit_mb:
            return 0
        return 10 if self.size_mb <= self.limit_mb * FAR_OVER else 30

    @property
    def fits(self) -> bool | None:
        """Whether it is within its limit; None while nobody has measured it."""
        if self.size_mb <= 0 or not self.in_mb:
            return None
        return self.size_mb <= self.limit_mb


def _entities(context: Context) -> int:
    """How many entities there are. While Home Assistant starts most have no state yet; then those of the registry count
    too, or every restart would make the limit too small for some minutes."""
    found = {state.entity_id for state in context.system.states}
    if not context.ready:
        found.update(entry.entity_id for entry in context.system.entities if not entry.disabled_by)
    return len(found)


class DatabaseCheck(Check[Database]):
    name = "database"
    sources = (Source("database", fix="/config/system_health"),)
    options = (SENSOR,)
    attributes = (Attribute("db_size_mb"),)
    flags = ("rec_db_over_limit",)
    tiles = ("database",)
    texts: ClassVar = {
        "rec_db_over_limit": "Database: DB ({db_gb:.1f} GB) exceeds dynamic limit ({limit_gb:.1f} GB)."
    }

    async def async_measure(self, hass: HomeAssistant, settings: Settings) -> float:
        """The size of Home Assistant's own database file in MB; 0 without one (another database) and with a sensor,
        whose value counts instead."""
        if SENSOR.of(settings):
            return 0.0
        try:
            path = sqlite_file(hass)
        except Exception:
            _LOGGER.debug("HAGHS: No database address from the recorder, size not measured")
            return 0.0
        if path is None:
            return 0.0
        try:
            size: int = await hass.async_add_executor_job(os.path.getsize, path)
        except OSError:
            _LOGGER.debug("HAGHS: No SQLite database at %s, size not measured", path)
            return 0.0
        return size / (1024 * 1024)

    def look(self, context: Context, measured: float) -> Database:
        limit = LIMIT_BASE_MB + _entities(context) * LIMIT_PER_ENTITY_MB
        entity_id = SENSOR.of(context.settings)
        if not entity_id:
            return Database(measured, limit)
        size = context.system.number(entity_id)
        if math.isfinite(size) and size > 0:
            state = context.system.state(entity_id)
            in_mb = state is None or state.attributes.get(ATTR_UNIT_OF_MEASUREMENT) in MB_UNITS
            seen = SeenSize(entity_id, size, context.now) if in_mb else None
            return Database(size, limit, in_mb, seen)
        # No value right now: for a while its last one still holds, or the score would jump with every restart.
        last = context.memory.database_size
        held = last is not None and last.holds(entity_id, context.now)
        return Database(last.size_mb if last is not None and held else 0.0, limit)

    def nothing(self, measured: Any) -> Database:
        return Database()

    def report(self, found: Database, settings: Settings) -> Report:
        over = found.size_mb > found.limit_mb
        how = "none" if found.size_mb <= 0 else "sensor" if SENSOR.of(settings) else "auto"
        return Report(
            attributes={"db_size_mb": round(found.size_mb, 1)},
            flags={"rec_db_over_limit": over},
            advice=(
                Advice(
                    70,
                    "rec_db_over_limit",
                    fill={"db_gb": found.size_mb / 1000, "limit_gb": found.limit_mb / 1000},
                ),
            )
            if over
            else (),
            terms=(Term("database", flat=found.points),),
            remember={"database_size": found.seen} if found.seen is not None else {},
            tells={"database_fits": found.fits},
            tiles={"database": Tile("measured", how)},
        )
