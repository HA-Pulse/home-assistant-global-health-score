"""Watched entities that report no more: they have a value, but nobody confirmed it for a long time.

Every sensor that has been silent for longer than the threshold is a candidate (shown only). It costs points when the
user put a watch label on it.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, ClassVar

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, UnitOfTime

from ...const import (
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STALE_WATCH_LABELS,
    DEFAULT_STALE_THRESHOLD_HOURS,
    DOMAIN,
    STALE_LIST_CAP,
    STALE_PENALTY_CAP,
    STALE_PENALTY_PER_ENTITY,
    STALE_THRESHOLD_MAX_HOURS,
)
from ...options import OPTIONS_FLOW, OptionSpec, Settings, WholeNumber, labels, number
from ...scoring import Term, term_points
from ..base import Advice, Attribute, Check, Context, Report, Source, Tile

THRESHOLD = OptionSpec(
    CONF_STALE_THRESHOLD_HOURS,
    "zombies_stale",
    number(1, STALE_THRESHOLD_MAX_HOURS, UnitOfTime.HOURS),
    order=70,
    default=DEFAULT_STALE_THRESHOLD_HOURS,
    flows=OPTIONS_FLOW,
    whole=WholeNumber(1, STALE_THRESHOLD_MAX_HOURS, "invalid_stale_threshold"),
)
WATCH = OptionSpec(
    CONF_STALE_WATCH_LABELS, "zombies_stale", labels, order=80, is_list=True, flows=OPTIONS_FLOW
)
SETTLING_MAX = timedelta(minutes=60)


@dataclass(frozen=True)
class Stale:
    """The entities that have been silent for too long, sorted."""

    candidates: list[str] = field(default_factory=list)
    watched: list[str] = field(default_factory=list)


class StaleCheck(Check[Stale]):
    name = "stale"
    sources = (Source("stale", fix="/config/entities", named=True),)
    options = (THRESHOLD, WATCH)
    attributes = (
        Attribute("stale_candidate_count"),
        Attribute("stale_candidates", recorded=False),
        Attribute("stale_watch_count"),
        Attribute("stale_watch_entities", recorded=False),
        Attribute("stale_penalty"),
        Attribute("stale_threshold_hours"),
    )
    flags = ("rec_stale",)
    tiles = ("stale",)
    # The penalty is 5 points per watched entity, so it is never 1 point; the threshold in hours is shown as "h".
    texts: ClassVar = {
        "rec_stale": (
            "Stale reporting: {count} watched entities have not reported for more than "
            "{hours} h; application penalty {penalty} points before the configuration bonus."
        ),
        "rec_stale_one": (
            "Stale reporting: {count} watched entity has not reported for more than "
            "{hours} h; application penalty {penalty} points before the configuration bonus."
        ),
    }

    def settling(self, settings: Settings) -> timedelta:
        """The threshold can be up to a year; the history must go on in bounded time after every restart."""
        if not WATCH.of(settings):
            return timedelta(0)
        return min(timedelta(hours=THRESHOLD.of(settings)), SETTLING_MAX)

    def look(self, context: Context, measured: Any) -> Stale:
        if not context.ready:
            return Stale()
        system = context.system
        threshold = timedelta(hours=THRESHOLD.of(context.settings))
        watch = set(WATCH.of(context.settings) or [])
        candidates: list[str] = []
        watched: list[str] = []
        for state in system.states:
            if state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                continue
            reported = getattr(state, "last_reported", None)
            if not isinstance(reported, datetime) or reported.utcoffset() is None:
                continue
            if context.now - reported <= threshold:
                continue
            entry = system.entity(state.entity_id)
            if entry is not None and entry.platform == DOMAIN:
                continue
            on_watch = entry is not None and bool(watch.intersection(entry.labels))
            if context.ignored(state.entity_id, entry, costs=on_watch):
                continue
            if state.domain in ("sensor", "binary_sensor"):
                candidates.append(state.entity_id)
            if on_watch:
                watched.append(state.entity_id)
        return Stale(sorted(candidates), sorted(watched))

    def nothing(self, measured: Any) -> Stale:
        return Stale()

    def report(self, found: Stale, settings: Settings) -> Report:
        count = len(found.watched)
        hours = THRESHOLD.of(settings)
        term = Term(
            "stale", count, each=STALE_PENALTY_PER_ENTITY, cap=STALE_PENALTY_CAP, holds_99=True
        )
        points = term_points([term])["stale"]
        on = bool(WATCH.of(settings))
        return Report(
            attributes={
                "stale_candidate_count": len(found.candidates),
                "stale_candidates": found.candidates[:STALE_LIST_CAP],
                "stale_watch_count": count,
                "stale_watch_entities": found.watched[:STALE_LIST_CAP],
                "stale_penalty": points,
                "stale_threshold_hours": hours,
            },
            flags={"rec_stale": count > 0},
            advice=(Advice(10, "rec_stale", count, {"hours": hours, "penalty": points}),)
            if count
            else (),
            terms=(term,),
            counted={"stale": dict.fromkeys(found.watched)},
            tiles={
                "stale": Tile("measured", hours) if on else Tile("off", hours, "no_watch_labels")
            },
        )
