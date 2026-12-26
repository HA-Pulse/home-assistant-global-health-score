"""Score formulas shared by the coordinator and the panel (pure functions, no Home Assistant imports).

The coordinator computes every pillar with these functions, and the panel's gain engine runs the same functions on
changed inputs. A gain is therefore always the difference the score itself would show: weights, caps, the floor at 0
and the rounding to whole points are part of it by construction.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace

from .const import (
    REPAIR_PENALTY_CAP,
    REPAIR_PENALTY_PER_ISSUE,
    STALE_PENALTY_CAP,
    STALE_PENALTY_PER_ENTITY,
)

ZOMBIE_PENALTY_CAP = 20
ZOMBIE_PENALTY_FACTOR = 7
INTEGRATION_PENALTY_PER_ENTRY = 5
INTEGRATION_PENALTY_CAP = 15
UPDATE_PENALTY_PER_UPDATE = 5
UPDATE_PENALTY_CAP = 35

HARDWARE_SOURCES = ("cpu", "ram", "io", "disk", "power")
APPLICATION_SOURCES = (
    "zombies",
    "integrations",
    "backup",
    "updates",
    "core_lag",
    "database",
    "repairs",
    "stale",
)
# What keeps the application score at 99 (the hard cap) while it is reported.
CAP_99_SOURCES = ("zombies", "repairs", "stale")


# ----------------------------------------------------------------------------------------------------------------------
# Pillar formulas
# ----------------------------------------------------------------------------------------------------------------------


def hardware_score(components: Sequence[float], power_penalty: int) -> float:
    """Average of the measured component scores minus the power penalty, kept within 0..100."""
    return max(0.0, min(100.0, sum(components) / len(components) - power_penalty))


def zombie_penalty(count: int, total: int) -> int:
    """Share of zombies among the entities in the zombie domains in percent, times 7, rounded up, at most 20."""
    if total <= 0:
        return 0
    ratio_pct = (count / total) * 100
    return min(ZOMBIE_PENALTY_CAP, math.ceil(ratio_pct * ZOMBIE_PENALTY_FACTOR))


def integration_penalty(count: int) -> int:
    """5 points per unhealthy integration entry, at most 15, before its zombies are set against it
    (`integration_points`)."""
    return min(INTEGRATION_PENALTY_CAP, count * INTEGRATION_PENALTY_PER_ENTRY)


def integration_points(
    count: int, entry_zombies: Sequence[int], zombies: int, denominator: int
) -> int:
    """What the unhealthy integration entries cost on top of the zombie penalty (v2.6.1).

    A device that is off takes its entities and, after a restart, its integration entry with it. Both are one problem,
    so an entry costs 5 points or what its own zombies (``entry_zombies``, one number per entry that has any) cost,
    whichever is more. Without zombies of its own it costs the full 5, and together the entries never cost more than
    before v2.6.1.

    Zombies and entries together cost the dearest way to look at the problems, each of them once: some entries (at
    most three, the cap of 15) at 5 points each and without their zombies, all other zombies at their usual price (at
    most 20). The entries with the fewest zombies are the ones that can make it dearer. Every such sum can only fall
    when a zombie or an entry goes, so fixing, ignoring or pausing something never lowers the score, and a restart that
    adds a failed entry never raises it. Calculated in whole numbers (points times the denominator) and rounded up
    once, like the zombie penalty.
    """
    if count <= 0:
        return 0
    if denominator <= 0 or not zombies:
        return integration_penalty(count)
    own = sorted([0] * (count - len(entry_zombies)) + list(entry_zombies))
    most = min(count, INTEGRATION_PENALTY_CAP // INTEGRATION_PENALTY_PER_ENTRY)
    together = max(
        INTEGRATION_PENALTY_PER_ENTRY * entries * denominator
        + min(
            ZOMBIE_PENALTY_CAP * denominator,
            ZOMBIE_PENALTY_FACTOR * 100 * max(0, zombies - sum(own[:entries])),
        )
        for entries in range(most + 1)
    )
    return max(0, -(-together // denominator) - zombie_penalty(zombies, denominator))


def update_penalty(count: int, core_lag_penalty: int) -> int:
    """5 points per counted update plus the Core lag, at most 35 together."""
    return min(UPDATE_PENALTY_CAP, (count * UPDATE_PENALTY_PER_UPDATE) + core_lag_penalty)


def repair_penalty(count: int) -> int:
    """5 points per open repair issue, at most 10."""
    return min(REPAIR_PENALTY_CAP, count * REPAIR_PENALTY_PER_ISSUE)


def stale_penalty(count: int) -> int:
    """5 points per overdue watched entity, at most 10."""
    return min(STALE_PENALTY_CAP, STALE_PENALTY_PER_ENTITY * count)


@dataclass(frozen=True)
class AppTerms:
    """What the application score is computed from (counts where the formula needs counts)."""

    zombie_count: int = 0
    zombie_denominator: int = 0
    integration_count: int = 0
    backup_penalty: int = 0
    update_count: int = 0
    core_lag_penalty: int = 0
    database_penalty: int = 0
    repair_count: int = 0
    stale_watch_count: int = 0
    config_bonus: int = 0
    # (config entry ID, its zombies) for every counted integration entry that has zombies.
    entry_zombies: tuple[tuple[str, int], ...] = ()


@dataclass(frozen=True)
class AppScore:
    """The application score and the steps that lead to it (the coordinator builds `score_deductions` from them)."""

    p_zombie: int
    p_integration: int
    p_updates: int
    p_repairs: int
    p_stale: int
    raw: int
    clamped: int
    score: int


def application_totals(penalties: Iterable[int], bonus: int, capped: bool) -> tuple[int, int, int]:
    """(raw, clamped, score): 100 minus the penalties plus the bonus, kept within 0..100, at most 99 when ``capped``
    (a zombie, an open repair or an overdue watched entity is reported; the bonus must never hide them)."""
    raw = 100 - sum(penalties) + bonus
    clamped = max(0, min(100, raw))
    return raw, clamped, min(99, clamped) if capped else clamped


def application_parts(terms: AppTerms) -> AppScore:
    """The application score from its terms (see `application_totals`)."""
    p_zombie = zombie_penalty(terms.zombie_count, terms.zombie_denominator)
    p_integration = integration_points(
        terms.integration_count,
        [own for _entry_id, own in terms.entry_zombies],
        terms.zombie_count,
        terms.zombie_denominator,
    )
    p_updates = update_penalty(terms.update_count, terms.core_lag_penalty)
    p_repairs = repair_penalty(terms.repair_count)
    p_stale = stale_penalty(terms.stale_watch_count)
    raw, clamped, score = application_totals(
        (
            p_zombie,
            p_integration,
            terms.backup_penalty,
            p_updates,
            terms.database_penalty,
            p_repairs,
            p_stale,
        ),
        terms.config_bonus,
        terms.zombie_count > 0 or terms.repair_count > 0 or terms.stale_watch_count > 0,
    )
    return AppScore(p_zombie, p_integration, p_updates, p_repairs, p_stale, raw, clamped, score)


def application_score(terms: AppTerms) -> int:
    """The application score (see `application_parts`)."""
    return application_parts(terms).score


def global_score(hardware: float, application: int) -> int:
    """Global score: 40 % hardware plus 60 % application, rounded down to a whole point, kept within 0..100.

    Computed as ``(hardware * 4 + application * 6) // 10``. The older form ``floor(hardware * 0.4 + application * 0.6)``
    could lose a point: 0.4 and 0.6 have no exact binary value, so the sum of two whole-number parts could land just
    below the whole number (hardware 3, application 48 gave 29.999… and so 29 instead of 30). Multiplying by 4 and 6
    keeps whole-number parts exact; ``tests/test_global_score_rounding.py`` pins the result against exact arithmetic
    for the hardware values the component tiers produce (with and without the power penalty) and every application.
    """
    return max(0, min(100, int((hardware * 4 + application * 6) // 10)))


# ----------------------------------------------------------------------------------------------------------------------
# Inputs of one cycle and the gain engine
# ----------------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Component:
    """One hardware component: its score and whether it was measured (only measured ones are averaged)."""

    name: str
    score: float
    measured: bool = True


@dataclass(frozen=True)
class ScoreInputs:
    """The inputs of one cycle, exactly as the coordinator computed the score from them.

    ``complete`` is False for the neutral first result and when a pillar fell back to its neutral value; the panel
    shows no gains then.
    """

    components: tuple[Component, ...] = (Component("disk", 100.0),)
    power_penalty: int = 0
    app: AppTerms = field(default_factory=AppTerms)
    complete: bool = True

    @property
    def hardware(self) -> float:
        return hardware_score([c.score for c in self.components if c.measured], self.power_penalty)

    @property
    def application(self) -> int:
        return application_score(self.app)

    @property
    def score(self) -> int:
        return global_score(self.hardware, self.application)


@dataclass(frozen=True)
class Change:
    """What the gain engine removes: whole sources, and/or a number of zombies.

    ``zombies`` removes that many zombies (one zombie, a group); the source ``zombies`` removes all of them. A removed
    zombie stays in the denominator: a repaired or excluded entity is still an entity of a zombie domain.
    ``entry_zombies`` says how many of them belong to which counted integration entry.
    """

    sources: frozenset[str] = frozenset()
    zombies: int = 0
    entry_zombies: tuple[tuple[str, int], ...] = ()

    @classmethod
    def source(cls, name: str) -> Change:
        return cls.all_of((name,))

    @classmethod
    def all_of(cls, names: Iterable[str]) -> Change:
        sources = frozenset(names)
        unknown = sources - set(HARDWARE_SOURCES) - set(APPLICATION_SOURCES)
        if unknown:
            raise ValueError(f"unknown sources {sorted(unknown)!r}")
        return cls(sources=sources)

    @classmethod
    def zombie_subset(cls, count: int, entry_zombies: Iterable[tuple[str, int]] = ()) -> Change:
        if count < 0:
            raise ValueError("count must not be negative")
        return cls(zombies=count, entry_zombies=tuple(entry_zombies))


def _entries_without(
    entry_zombies: Iterable[tuple[str, int]], removed: Iterable[tuple[str, int]]
) -> tuple[tuple[str, int], ...]:
    gone = dict(removed)
    left = ((entry_id, own - gone.get(entry_id, 0)) for entry_id, own in entry_zombies)
    return tuple((entry_id, own) for entry_id, own in left if own > 0)


def apply_change(inputs: ScoreInputs, change: Change) -> ScoreInputs:
    """The inputs as they would be after the change: counts down, penalties 0, component scores 100."""
    drop = change.sources
    components = tuple(
        replace(c, score=100.0) if c.name in drop and c.measured else c for c in inputs.components
    )
    app = inputs.app
    zombies = 0 if "zombies" in drop else max(0, app.zombie_count - change.zombies)
    app = replace(
        app,
        zombie_count=zombies,
        entry_zombies=_entries_without(app.entry_zombies, change.entry_zombies)
        if zombies and "integrations" not in drop
        else (),
        integration_count=0 if "integrations" in drop else app.integration_count,
        backup_penalty=0 if "backup" in drop else app.backup_penalty,
        update_count=0 if "updates" in drop else app.update_count,
        core_lag_penalty=0 if "core_lag" in drop else app.core_lag_penalty,
        database_penalty=0 if "database" in drop else app.database_penalty,
        repair_count=0 if "repairs" in drop else app.repair_count,
        stale_watch_count=0 if "stale" in drop else app.stale_watch_count,
    )
    return replace(
        inputs,
        components=components,
        power_penalty=0 if "power" in drop else inputs.power_penalty,
        app=app,
    )


@dataclass(frozen=True)
class GainResult:
    """Global points a change brings, the score after it, and why a change that alters the inputs brings none.

    ``blocked_by``: ``cap_99`` (``blockers`` names what still holds the application score at 99), ``cap_100`` (the
    bonus keeps the raw application score at 100 or above), ``floor_0`` (the pillar stays at 0), ``penalty_cap`` (a
    penalty whose terms change stays at its cap: zombies 20, integrations 15, updates with Core lag 35, repairs 10,
    stale 10) ``integrations``
    (the zombies of a failed integration go, and the integration costs the points itself) or ``rounding`` (a pillar or
    the zombie penalty moves, but by less than one point). None when the gain is above 0 or the change alters nothing.
    """

    points: int
    score_after: int
    blocked_by: str | None = None
    blockers: tuple[str, ...] = ()


def _cap_99_blockers(terms: AppTerms) -> tuple[str, ...]:
    counts = {
        "zombies": terms.zombie_count,
        "repairs": terms.repair_count,
        "stale": terms.stale_watch_count,
    }
    return tuple(name for name in CAP_99_SOURCES if counts[name] > 0)


def _held_by_a_cap(before: AppTerms, after: AppTerms, parts: AppScore) -> bool:
    """A penalty whose terms changed was at its cap before (zombies 20, integrations 15, updates with Core lag 35,
    repairs 10, stale 10)."""
    capped = (
        (
            (before.zombie_count, before.zombie_denominator)
            != (after.zombie_count, after.zombie_denominator),
            parts.p_zombie == ZOMBIE_PENALTY_CAP,
        ),
        (
            before.integration_count != after.integration_count,
            parts.p_integration == INTEGRATION_PENALTY_CAP,
        ),
        (
            (before.update_count, before.core_lag_penalty)
            != (after.update_count, after.core_lag_penalty),
            parts.p_updates == UPDATE_PENALTY_CAP,
        ),
        (before.repair_count != after.repair_count, parts.p_repairs == REPAIR_PENALTY_CAP),
        (before.stale_watch_count != after.stale_watch_count, parts.p_stale == STALE_PENALTY_CAP),
    )
    return any(changed and at_cap for changed, at_cap in capped)


def gain(inputs: ScoreInputs, change: Change) -> GainResult:
    """``score(apply_change(inputs, change)) - score(inputs)``, with the reason when a real change brings 0."""
    after = apply_change(inputs, change)
    score_after = after.score
    points = score_after - inputs.score
    if points > 0 or after == inputs:
        return GainResult(points, score_after)
    app_before, app_after = application_parts(inputs.app), application_parts(after.app)
    if app_after.score != app_before.score or after.hardware != inputs.hardware:
        return GainResult(points, score_after, "rounding")
    if app_after.raw != app_before.raw:
        if app_after.score == 99 and app_after.clamped == 100:
            return GainResult(points, score_after, "cap_99", _cap_99_blockers(after.app))
        if app_before.raw >= 100:
            return GainResult(points, score_after, "cap_100")
        return GainResult(points, score_after, "floor_0")
    if after.app != inputs.app:
        # Terms changed, the penalties did not: a penalty still at its cap, or the zombie share the same after
        # rounding up.
        if _held_by_a_cap(inputs.app, after.app, app_before):
            return GainResult(points, score_after, "penalty_cap")
        if app_after.p_integration > app_before.p_integration:
            return GainResult(points, score_after, "integrations")
        return GainResult(points, score_after, "rounding")
    # A hardware component or the power penalty the clamp at 0 absorbs.
    return GainResult(points, score_after, "floor_0")
