"""The recorder's settings: a bonus for a history that does not take too much space and for leaving out what nobody looks
at."""

from __future__ import annotations

import logging
from dataclasses import dataclass, replace
from typing import Any, ClassVar

from homeassistant.core import HomeAssistant
from homeassistant.helpers.recorder import get_instance

from ...const import CONFIG_AUDIT_MAX_BONUS
from ...options import Settings
from ...scoring import Term
from ..base import Advice, Attribute, Check, Context, Report, Source

_LOGGER = logging.getLogger(__name__)

# A retention of at most Home Assistant's default. Home Assistant always sets purge_keep_days (default 10), so
# "configured" alone was true on every installation.
GOOD_KEEP_DAYS = 10
BONUS = CONFIG_AUDIT_MAX_BONUS // 2


@dataclass(frozen=True)
class Recorder:
    keep_days: int | None = None
    filtered: bool = False
    # The recorder is there and could be read.
    available: bool = False
    # The other checks of the pillar ran, too: without them a bonus says nothing.
    counts: bool = True
    # Whether the database is within its limit; None: nobody has measured it, which is no reason for a bonus.
    fits: bool | None = None

    @property
    def lean(self) -> bool:
        """Kept no longer than needed, or longer without taking too much space."""
        return (self.keep_days is not None and self.keep_days <= GOOD_KEEP_DAYS) or bool(self.fits)

    @property
    def bonus(self) -> int:
        if not self.available or not self.counts:
            return 0
        return BONUS * (self.lean + self.filtered)

    @property
    def reasons(self) -> tuple[str, ...]:
        """Why a part of the bonus is missing, as text keys."""
        if not self.available:
            return ("rec_config_audit_no_recorder",)
        history = "unknown" if self.fits is None else "large"
        return (
            *(() if self.lean else (f"rec_config_audit_{history}",)),
            *(() if self.filtered else ("rec_config_audit_filter",)),
        )


class RecorderCheck(Check[Recorder]):
    name = "recorder"
    sources = (Source("config_bonus", bonus=True),)
    attributes = (
        Attribute("recorder_keep_days"),
        Attribute("recorder_filter_active"),
        Attribute("config_audit_bonus"),
    )
    flags = ("rec_config_audit",)
    texts: ClassVar = {
        # {missing} is 5 or 10 (two bonuses of 5 points), so the text has only the plural form.
        "rec_config_audit": "Config-Audit: {missing} bonus points not earned ({reasons}).",
        "rec_config_audit_large": "recorder keeps more than 10 days and the database is above its limit",
        "rec_config_audit_unknown": (
            "recorder keeps more than 10 days and HAGHS does not know how large the database is, "
            "a size sensor in MB in the HAGHS settings can tell"
        ),
        "rec_config_audit_filter": "no entity filter",
        "rec_config_audit_no_recorder": "recorder not found",
    }

    async def async_measure(self, hass: HomeAssistant, settings: Settings) -> Recorder:
        """Through Home Assistant's recorder helper (#236); without a recorder there is nothing to say."""
        try:
            try:
                recorder = get_instance(hass)
            except KeyError:
                _LOGGER.debug("HAGHS: Recorder not set up; config audit without recorder data")
                return Recorder()
            return Recorder(
                keep_days=getattr(recorder, "keep_days", None),
                # Home Assistant leaves the filter at None without an include or exclude of the user.
                filtered=getattr(recorder, "entity_filter", None) is not None,
                available=True,
            )
        except Exception:
            _LOGGER.warning("HAGHS: Failed to read recorder info — skipping", exc_info=True)
            return Recorder()

    def look(self, context: Context, measured: Recorder) -> Recorder:
        return replace(measured, fits=context.told.get("database_fits"))

    def nothing(self, measured: Any) -> Recorder:
        return replace(measured or Recorder(), counts=False)

    def report(self, found: Recorder, settings: Settings) -> Report:
        missing = CONFIG_AUDIT_MAX_BONUS - found.bonus if found.counts else 0
        return Report(
            attributes={
                "recorder_keep_days": found.keep_days,
                "recorder_filter_active": found.filtered,
                "config_audit_bonus": found.bonus,
            },
            flags={"rec_config_audit": missing > 0},
            advice=(
                Advice(180, "rec_config_audit", fill={"missing": missing}, reasons=found.reasons),
            )
            if missing
            else (),
            terms=(Term("config_bonus", flat=-found.bonus),),
        )
