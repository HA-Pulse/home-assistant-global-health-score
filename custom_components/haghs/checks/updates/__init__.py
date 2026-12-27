"""Pending updates that have been waiting for a week, and a Home Assistant that is three or more versions behind.

An update costs nothing for its first 7 days (#26): most people install updates within a few days. What the user ignored
or skipped in Home Assistant costs nothing either; an outdated Core is still mentioned then.
"""

from __future__ import annotations

import logging
from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, ClassVar

from homeassistant.const import STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.util import dt as dt_util

from ...const import UPDATE_GRACE_DAYS
from ...memory import SeenUpdate
from ...options import Settings
from ...scoring import Term
from ...system import System
from ..base import Advice, Attribute, Check, Context, Report, Source, Tile

_LOGGER = logging.getLogger(__name__)

PENALTY_PER_UPDATE = 5
CORE_LAG_PENALTY = 20
# Updates and the Core lag cost at most this together.
PENALTY_CAP = 35
CORE_LAG_MONTHS = 3
GRACE = timedelta(days=UPDATE_GRACE_DAYS)


@dataclass(frozen=True)
class PendingUpdate:
    """One pending update; ``counts_from``: when it starts to cost points, None once it does."""

    entity_id: str
    name: str
    version: str | None
    counts_from: datetime | None = None

    @property
    def counted(self) -> bool:
        return self.counts_from is None


@dataclass(frozen=True)
class CoreLag:
    """How a Core that is far behind is treated: it costs points, or the user ignored it, or skipped this version."""

    behind: bool = False
    ignored: bool = False
    skipped: str | None = None


@dataclass(frozen=True)
class Updates:
    pending: tuple[PendingUpdate, ...] = ()
    core: CoreLag = field(default_factory=CoreLag)
    # What the memory is to know from now on; None: leave it as it is.
    seen: Mapping[str, SeenUpdate] | None = None

    @property
    def counted(self) -> list[PendingUpdate]:
        return [update for update in self.pending if update.counted]


class UpdatesCheck(Check[Updates]):
    name = "updates"
    sources = (
        Source("updates", fix="/config/updates", named=True, excludable=True, rounds_first=True),
        Source("core_lag", fix="/config/updates", rounds_first=True),
    )
    attributes = (Attribute("pending_updates", recorded=False),)
    flags = (
        "rec_updates_pending",
        "rec_core_lag",
        "rec_core_lag_ignored",
        "rec_core_lag_skipped",
    )
    tiles = ("updates",)
    texts: ClassVar = {
        "rec_updates_pending": "Maintenance: {count} updates pending.",
        "rec_updates_pending_one": "Maintenance: {count} update pending.",
        "rec_core_lag": "Legacy: Core version is ≥3 months old.",
        # #256: the Core update entity carries an ignore label or matches an ignore pattern; shown, no points.
        "rec_core_lag_ignored": (
            "Legacy: Core version is ≥3 months old; Core lag is ignored by label or pattern (no points)."
        ),
        # The user skipped the offered Core version in Home Assistant; shown, no points until a newer one is offered.
        "rec_core_lag_skipped": (
            "Legacy: Core version is ≥3 months old; the update to {version} is skipped "
            "(no points until a newer version is offered)."
        ),
    }

    def look(self, context: Context, measured: Any) -> Updates:
        now = context.now
        seen = dict(context.memory.updates_seen)
        pending = []
        for state in context.system.states:
            if state.domain != "update" or state.state != STATE_ON:
                continue
            entity_id = state.entity_id
            if context.ignored(entity_id, context.system.entity(entity_id)):
                continue
            version = state.attributes.get("latest_version")
            version = version if version is None or isinstance(version, str) else str(version)
            if entity_id not in seen or seen[entity_id].version != version:
                # A new pending update, or a newer offered version: a new window.
                seen[entity_id] = SeenUpdate(now, version)
            since = seen[entity_id].since
            pending.append(
                PendingUpdate(
                    entity_id,
                    state.attributes.get("friendly_name", entity_id),
                    version,
                    None if now - since >= GRACE else dt_util.as_utc(since) + GRACE,
                )
            )
        _forget_done(context, seen, {update.entity_id for update in pending})
        return Updates(tuple(pending), _core_lag(context), seen)

    def nothing(self, measured: Any) -> Updates:
        return Updates()

    def report(self, found: Updates, settings: Settings) -> Report:
        count = len(found.counted)
        core = found.core
        advice = []
        if count:
            advice.append(Advice(120, "rec_updates_pending", count))
        if core.behind:
            advice.append(Advice(140, "rec_core_lag"))
        if core.ignored:
            advice.append(Advice(150, "rec_core_lag_ignored"))
        if core.skipped is not None:
            advice.append(Advice(160, "rec_core_lag_skipped", fill={"version": core.skipped}))
        return Report(
            attributes={"pending_updates": [update.name for update in found.pending]},
            flags={
                "rec_updates_pending": count > 0,
                "rec_core_lag": core.behind,
                "rec_core_lag_ignored": core.ignored,
                "rec_core_lag_skipped": core.skipped is not None,
            },
            advice=tuple(advice),
            terms=(
                Term(
                    "updates",
                    count,
                    each=PENALTY_PER_UPDATE,
                    cap=PENALTY_CAP,
                    after=("core_lag",),
                ),
                Term("core_lag", flat=CORE_LAG_PENALTY if core.behind else 0),
            ),
            # With the version it offers ("Home Assistant Core Update 2026.12.3").
            counted={
                "updates": {
                    update.entity_id: f"{update.name or update.entity_id} {update.version or ''}".strip()
                    for update in found.counted
                }
            },
            tiles={"updates": Tile("measured")},
            remember={"updates_seen": found.seen} if found.seen is not None else {},
        )


def _forget_done(context: Context, seen: dict[str, SeenUpdate], pending: Collection[str]) -> None:
    """Drop the updates that are done (installed or skipped: "off"), ignored, or gone (no state and no registry entry).

    An update entity that is not ready yet (no state but registered, unavailable, unknown) keeps its window: right after
    a restart many update entities appear only after HAGHS's first cycle. So does one that is paused, so after the pause
    it counts as before.
    """
    system = context.system
    for entity_id in [key for key in seen if key not in pending]:
        state, entry = system.state(entity_id), system.entity(entity_id)
        if not context.ignored(entity_id, entry, pauses=False):  # disabled counts as ignored
            if state is None and entry is not None:
                continue
            if state is not None and state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN, STATE_ON):
                continue
        del seen[entity_id]


def core_update_entity(system: System) -> str | None:
    """The update entity of Home Assistant Core, whatever the installation type: by entity ID, else by its title."""
    for state in system.states:
        if state.domain != "update":
            continue
        title = state.attributes.get("title", "")
        if "home_assistant_core" in state.entity_id or (
            title and "home assistant core" in title.lower()
        ):
            return state.entity_id
    _LOGGER.debug("HAGHS: No HA Core update entity found — core lag check skipped")
    return None


def _core_lag(context: Context) -> CoreLag:
    system = context.system
    entity_id = core_update_entity(system)
    state = system.state(entity_id)
    if entity_id is None or state is None:
        return CoreLag()
    installed = _months(state.attributes.get("installed_version"))
    latest = state.attributes.get("latest_version")
    offered = _months(latest)
    if installed is None or offered is None or offered - installed < CORE_LAG_MONTHS:
        return CoreLag()
    # A pause waits until something is back; it never hides an outdated Core.
    if context.ignored(entity_id, system.entity(entity_id), pauses=False):
        return CoreLag(ignored=True)
    # Home Assistant keeps ``skipped_version`` only while it is the offered one, and reports the entity as "off" then.
    skipped = state.attributes.get("skipped_version")
    if skipped is not None and str(skipped) == latest:
        return CoreLag(skipped=latest)
    return CoreLag(behind=True)


def _months(version: Any) -> int | None:
    """2026.12.3 as a number of months."""
    if not version or "." not in version:
        return None
    try:
        year, month = (int(part) for part in version.split(".")[:2])
    except ValueError:
        return None
    return year * 12 + month
