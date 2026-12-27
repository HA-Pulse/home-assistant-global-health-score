"""Backup Health (#218, #254): is there a recent backup, and does HAGHS know of one at all?

Three places can say so: the Google Drive Backup add-on's sensor, Home Assistant's own backup integration, and a sensor
the user names in the options. A stale backup from any of them costs the points once. No backup detected at all costs
them after BACKUP_MISSING_LEAD_DAYS; who backs up outside Home Assistant can say so and loses nothing.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Any, ClassVar

from homeassistant.util import dt as dt_util

from ...const import (
    BACKUP_EXTERNAL_DOMAINS,
    BACKUP_EXTERNAL_MAX_AGE_DAYS_MAX,
    BACKUP_MAX_AGE_HOURS,
    BACKUP_MISSING_LEAD_DAYS,
    BACKUP_PENALTY,
    BACKUP_STARTUP_GRACE_MINUTES,
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_BACKUP_OUTSIDE_HA,
    DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    IssueIds,
)
from ...memory import BackupSilence
from ...options import OPTIONS_FLOW, OptionSpec, Settings, WholeNumber, boolean, number
from ...scoring import Term
from ..base import Advice, Attribute, Check, Context, OwnRepair, Report, Source, Tile
from .sources import BUILT_IN, Sources, backup_sensor


def _refuse_sensor(value: Any) -> str | None:
    if value and value.split(".", 1)[0] not in BACKUP_EXTERNAL_DOMAINS:
        return "invalid_backup_sensor"
    return None


SENSOR = OptionSpec(
    CONF_BACKUP_EXTERNAL_SENSOR,
    "backup",
    backup_sensor,
    order=140,
    nullable=True,
    flows=OPTIONS_FLOW,
    refuse=_refuse_sensor,
)
MAX_AGE = OptionSpec(
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    "backup",
    number(1, BACKUP_EXTERNAL_MAX_AGE_DAYS_MAX, "d"),
    order=150,
    default=DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    flows=OPTIONS_FLOW,
    whole=WholeNumber(1, BACKUP_EXTERNAL_MAX_AGE_DAYS_MAX, "invalid_backup_max_age"),
)
OUTSIDE = OptionSpec(
    CONF_BACKUP_OUTSIDE_HA, "backup", boolean, order=160, default=False, flows=OPTIONS_FLOW
)

STARTUP_GRACE = timedelta(minutes=BACKUP_STARTUP_GRACE_MINUTES)
LEAD = timedelta(days=BACKUP_MISSING_LEAD_DAYS)
CONFIRMED = ("ok", "stale", "user_confirmed")


@dataclass(frozen=True)
class Backup:
    """Where the signal comes from and what it says."""

    source: str = "none"  # addon / core / both / external / none
    # ok / stale / not_configured / unknown / no_source / user_confirmed; "unavailable" only while the application
    # pillar could not be calculated
    status: str = "unavailable"
    last_success: datetime | None = None  # the built-in integration's
    age_hours: int | None = None
    max_age_hours: int | None = None
    external_last_success: datetime | None = None
    external_age_hours: int | None = None
    external_max_age_hours: int | None = None
    # No backup detected: since when, and whether it costs points by now.
    missing_since: datetime | None = None
    missing_due: bool = False
    # The cause the built-in backups name (not_configured / unknown); None while starting or when the silence is not
    # theirs.
    reason: str | None = None
    # What the memory is to know from now on; None: leave it as it is.
    silence: BackupSilence | None = field(default=None, compare=False)

    @property
    def unverified(self) -> bool:
        """No schedule, no source, or no successful backup known."""
        return self.status not in CONFIRMED and (
            self.reason is not None or self.missing_since is not None
        )


class BackupCheck(Check[Backup]):
    name = "backup"
    sources = (
        Source("backup", fix="/config/backup", serious=True),
        Source("backup_missing", fix="/config/backup", serious=True, row="backup"),
    )
    options = (SENSOR, MAX_AGE, OUTSIDE)
    attributes = (
        Attribute("backup_source"),
        Attribute("backup_status"),
        Attribute("backup_last_success", recorded=False),
        Attribute("backup_age_hours", recorded=False),
        Attribute("backup_max_age_hours"),
        Attribute("backup_missing_since", recorded=False),
        Attribute("backup_external_last_success", recorded=False),
        Attribute("backup_external_age_hours", recorded=False),
        Attribute("backup_external_max_age_hours"),
    )
    flags = ("rec_backup_stale", "rec_backup_unverified")
    tiles = ("backup",)
    texts: ClassVar = {
        "rec_backup_stale": "Security: Stale backup detected!",
        "rec_backup_no_schedule": "Backups: No automatic backup schedule is set up in Home Assistant.",
        "rec_backup_unknown": (
            "Backups: Home Assistant reports no successful automatic backup "
            "(none yet, or the backup sensors are unavailable)."
        ),
        "rec_backup_missing": (
            "Backups: Backup source silent since {date}; {points} points from {due}. Set up "
            "automatic backups in Home Assistant, or confirm backups made elsewhere in the HAGHS options "
            "(external backup sensor, or the switch for backups outside Home Assistant)."
        ),
    }

    def settling(self, settings: Settings) -> timedelta:
        return STARTUP_GRACE

    def look(self, context: Context, measured: Any) -> Backup:
        """No successful automatic backup known is no stale one: never a deduction from a sensor that cannot say whether
        a schedule is set. Every other state without ok, stale or a word of the user is "no backup detected"."""
        now = context.now
        outside = bool(OUTSIDE.of(context.settings))
        external_id = SENSOR.of(context.settings) or None
        sources = Sources(context, external_id)
        core, external = sources.built_in(), sources.external()
        addon = sources.addon()
        max_age = int(MAX_AGE.of(context.settings)) * 24
        core_status = core.status(BACKUP_MAX_AGE_HOURS) if core is not None else None
        external_status = external.status(max_age) if external is not None else None

        if "stale" in (addon, core_status, external_status):
            status = "stale"
        elif "ok" in (addon, core_status, external_status):
            status = "ok"  # one that works covers an instance without automatic backups
        elif outside or (
            # A source the user switched off confirms only while no other one names a cause: the built-in backups
            # readable without a schedule or a successful backup, or a silent external sensor the user did not switch
            # off itself.
            sources.switched_off
            and core_status is None
            and (external_status != "unknown" or external_id in sources.switched_off)
        ):
            status = "user_confirmed"
        else:
            # The built-in backups name the cause first (no schedule); then a silent external sensor.
            status = core_status or ("unknown" if external_status == "unknown" else "no_source")
        silence = context.memory.backup_silence
        starting = now - context.grace.boot < STARTUP_GRACE
        if starting and status == "user_confirmed" and not outside and silence.since is not None:
            # While the other sensors still load, a switched-off source may only look like the last one: it does not
            # end a stored time then.
            status = "unknown"
        silence = _follow(silence, status in CONFIRMED, starting, now)
        since = None if status in CONFIRMED else silence.since
        return Backup(
            source=_place(addon is not None, core is not None, external is not None),
            status=status,
            last_success=core.last if core is not None else None,
            age_hours=core.age_hours if core is not None else None,
            max_age_hours=BACKUP_MAX_AGE_HOURS if core is not None else None,
            external_last_success=external.last if external is not None else None,
            external_age_hours=external.age_hours if external is not None else None,
            external_max_age_hours=max_age if external is not None else None,
            missing_since=since,
            missing_due=since is not None and now - since >= LEAD,
            # Only the built-in backups name a cause, and not while the sensors may still load.
            reason=status if not starting and status == core_status in BUILT_IN else None,
            silence=silence,
        )

    def nothing(self, measured: Any) -> Backup:
        return Backup()

    def report(self, found: Backup, settings: Settings) -> Report:
        stale = found.status == "stale"
        since = found.missing_since
        advice = []
        if stale:
            advice.append(Advice(90, "rec_backup_stale"))
        if found.unverified and found.reason is not None:
            advice.append(Advice(100, BUILT_IN[found.reason]))
        repair = None
        if since is not None:
            # In local dates: a new time zone rewrites them.
            seen, due = (_local_date(day) for day in (since, since + LEAD))
            fill = {"date": seen, "due": due, "points": BACKUP_PENALTY}
            advice.append(Advice(110, "rec_backup_missing", fill=fill))
            repair = OwnRepair(
                key=f"{since.isoformat()}|{seen}|{due}",
                placeholders={"since": seen, "date": due, "points": str(BACKUP_PENALTY)},
            )
        return Report(
            attributes={
                "backup_source": found.source,
                "backup_status": found.status,
                "backup_last_success": _iso(found.last_success),
                "backup_age_hours": found.age_hours,
                "backup_max_age_hours": found.max_age_hours,
                "backup_missing_since": _iso(since),
                "backup_external_last_success": _iso(found.external_last_success),
                "backup_external_age_hours": found.external_age_hours,
                "backup_external_max_age_hours": found.external_max_age_hours,
            },
            flags={"rec_backup_stale": stale, "rec_backup_unverified": found.unverified},
            advice=tuple(advice),
            terms=(
                Term("backup", flat=BACKUP_PENALTY if stale else 0),
                Term("backup_missing", flat=BACKUP_PENALTY if found.missing_due else 0),
            ),
            tiles={"backup": Tile("measured", found.source)},
            repairs={IssueIds.BACKUP_MISSING: repair},
            remember={"backup_silence": found.silence} if found.silence is not None else {},
        )


def _place(addon: bool, core: bool, external: bool) -> str:
    if addon and core:
        return "both"
    return "addon" if addon else "core" if core else "external" if external else "none"


def _iso(when: datetime | None) -> str | None:
    return when.isoformat() if when is not None else None


def _local_date(when: datetime) -> str:
    return dt_util.as_local(when).date().isoformat()


def _follow(
    silence: BackupSilence, confirmed: bool, starting: bool, now: datetime
) -> BackupSilence:
    """Since when no backup was detected; None while one is, or while the user confirms one.

    The time is the last moment HAGHS saw a backup in this run, otherwise the first time it saw none. It starts only
    after STARTUP_GRACE without one, counted from the end of the start, so a sensor that is unavailable for a moment (an
    add-on update, a reload, a restart) raises no repair. A stored time goes on, and a backup ends it at any time.
    """
    if confirmed:
        return BackupSilence(confirmed_at=now)
    if silence.since is not None or starting:
        return silence
    silent_from = silence.silent_from or now
    if now - silent_from < STARTUP_GRACE:
        return replace(silence, silent_from=silent_from)
    return replace(silence, since=silence.confirmed_at or silent_from, silent_from=silent_from)
