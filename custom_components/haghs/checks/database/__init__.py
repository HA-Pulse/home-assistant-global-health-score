"""The size of the database against a limit that grows with the number of entities."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any, ClassVar

from homeassistant.core import HomeAssistant
from homeassistant.helpers.recorder import get_instance

from ...const import CONF_DB_SENSOR
from ...options import OptionSpec, Settings, sensor
from ...scoring import Term
from ..base import Advice, Attribute, Check, Context, Report, Source, Tile

_LOGGER = logging.getLogger(__name__)

SENSOR = OptionSpec(CONF_DB_SENSOR, "measurement", sensor, order=60, nullable=True)

DB_NAME = "home-assistant_v2.db"
LIMIT_BASE_MB = 1000
LIMIT_PER_ENTITY_MB = 2.5
# Above this many times the limit it costs the full price.
FAR_OVER = 2.5


def sqlite_file(hass: HomeAssistant) -> str | None:
    """The SQLite file the recorder writes to, wherever it is (`db_url`); None with another database.

    The address of another database holds its password: never log it.
    """
    try:
        db_url = get_instance(hass).db_url
    except KeyError:
        return hass.config.path(DB_NAME)
    # Comes with the recorder.
    from sqlalchemy import make_url

    url = make_url(db_url)
    if url.get_backend_name() != "sqlite" or not url.database:
        return None
    # SQLite's own way to write a path ("file:/config/home-assistant_v2.db").
    return url.database.removeprefix("file:")


@dataclass(frozen=True)
class Database:
    size_mb: float = 0.0
    limit_mb: float = float(LIMIT_BASE_MB)

    @property
    def points(self) -> int:
        if self.size_mb <= self.limit_mb:
            return 0
        return 10 if self.size_mb <= self.limit_mb * FAR_OVER else 30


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
        # The sensor is expected to report MB; without a value above 0 the check costs nothing.
        entity_id = SENSOR.of(context.settings)
        size = max(0.0, context.system.number(entity_id)) if entity_id else measured
        limit = LIMIT_BASE_MB + len(context.system.states) * LIMIT_PER_ENTITY_MB
        return Database(size, limit)

    def nothing(self, measured: Any) -> Database:
        return Database()

    def report(self, found: Database, settings: Settings) -> Report:
        over = found.size_mb > found.limit_mb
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
            tiles={"database": Tile("measured", "sensor" if SENSOR.of(settings) else "auto")},
        )
