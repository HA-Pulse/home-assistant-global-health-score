"""Score formulas shared by the coordinator and the panel (pure functions, no Home Assistant imports).

A check says what it found and what that costs (`Term`, `Component`); this module is the only place that adds it up. The
rules across checks live here too: a missing device and its failed integration cost once (`integration_points`), the
cap at 99 while something is reported, the bonus. No check is named here except these two.

The coordinator computes every pillar with these functions, and the panel's gain engine runs the same functions on
changed inputs. A gain is therefore always the difference the score itself would show: weights, caps, the floor at 0
and the rounding to whole points are part of it by construction.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

ZOMBIE_PENALTY_CAP = 20
ZOMBIE_PENALTY_FACTOR = 7
INTEGRATION_PENALTY_PER_ENTRY = 5
INTEGRATION_PENALTY_CAP = 15

# The two sources that share the rule "one problem, one price", and what the formula itself adjusts.
ZOMBIES = "zombies"
INTEGRATIONS = "integrations"
CAP_100, CAP_99, FLOOR_0 = FORMULA_SOURCES = ("cap_100", "cap_99", "floor_0")


# ----------------------------------------------------------------------------------------------------------------------
# Pillar formulas
# ----------------------------------------------------------------------------------------------------------------------


def hardware_score(components: Sequence[float], flat: int) -> float:
    """Average of the measured component scores minus the flat costs, kept within 0..100."""
    return max(0.0, min(100.0, sum(components) / len(components) - flat))


def zombie_penalty(count: int, total: int) -> int:
    """Share of zombies among the entities in the zombie domains in percent, times 7, rounded up, at most 20."""
    if total <= 0:
        return 0
    # In whole numbers: as a fraction, 11 of 700 comes out just above 11 points and would cost 12.
    return min(ZOMBIE_PENALTY_CAP, -(-count * 100 * ZOMBIE_PENALTY_FACTOR // total))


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


# ----------------------------------------------------------------------------------------------------------------------
# What a check costs
# ----------------------------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Term:
    """What one source costs in this cycle: ``each`` points per counted item, or a ``flat`` price (below 0: a bonus)."""

    source: str
    count: int | None = None
    each: int = 0
    flat: int = 0
    # At most this many points, together with the terms named in ``after``, which use it up first.
    cap: int | None = None
    after: tuple[str, ...] = ()
    # While it counts something, the application score stays at 99 or below: the bonus must never hide it.
    holds_99: bool = False

    @property
    def uncapped(self) -> int:
        return self.flat + self.each * (self.count or 0)


def term_points(terms: Sequence[Term]) -> dict[str, int]:
    """The points of every term, caps applied."""
    uncapped = {term.source: term.uncapped for term in terms}
    points = {}
    for term in terms:
        used = sum(uncapped.get(source, 0) for source in term.after)
        cost = term.uncapped
        points[term.source] = cost if term.cap is None else min(term.cap, cost + used) - used
    return points


@dataclass(frozen=True)
class Missing:
    """How many entities are missing, of how many that could be, and how many of them each integration entry has."""

    count: int = 0
    total: int = 0
    per_entry: Mapping[str, int] = field(default_factory=dict)


@dataclass(frozen=True)
class AppTerms:
    """What the application score is computed from. Missing entities and failed integration entries have their own fields,
    because their price depends on each other; everything else is a `Term`."""

    zombie_count: int = 0
    zombie_denominator: int = 0
    integration_count: int = 0
    # (config entry ID, its zombies) for every counted integration entry that has zombies.
    entry_zombies: tuple[tuple[str, int], ...] = ()
    terms: tuple[Term, ...] = ()

    @classmethod
    def of(cls, missing: Missing, failed_entries: Sequence[str], terms: Iterable[Term]) -> AppTerms:
        """The terms of one cycle, from what the checks reported."""
        return cls(
            zombie_count=missing.count,
            zombie_denominator=missing.total,
            integration_count=len(failed_entries),
            entry_zombies=missing_per_entry(missing.per_entry, failed_entries),
            terms=tuple(term for term in terms if term.uncapped),
        )

    def term(self, source: str) -> Term | None:
        return next((term for term in self.terms if term.source == source), None)

    def count(self, source: str) -> int:
        term = self.term(source)
        return (term.count or 0) if term is not None else 0

    def without_terms(self, sources: Iterable[str]) -> AppTerms:
        gone = set(sources)
        return replace(self, terms=tuple(term for term in self.terms if term.source not in gone))

    def fewer(self, source: str, items: int) -> AppTerms:
        """With that many items less in one term; a term without items is gone."""
        terms = (
            replace(term, count=max(0, (term.count or 0) - items))
            if term.source == source
            else term
            for term in self.terms
        )
        return replace(self, terms=tuple(term for term in terms if term.uncapped))


def missing_per_entry(
    missing: Mapping[str, int], failed_entries: Iterable[str]
) -> tuple[tuple[str, int], ...]:
    """How many of these missing entities belong to each failed integration entry, without entries that have none."""
    return tuple((entry, missing[entry]) for entry in failed_entries if missing.get(entry))


@dataclass(frozen=True)
class AppScore:
    """The application score and the steps that lead to it (`score_deductions` is built from them)."""

    p_zombie: int
    p_integration: int
    points: Mapping[str, int]
    raw: int
    clamped: int
    score: int


def application_totals(costs: Iterable[int], capped: bool) -> tuple[int, int, int]:
    """(raw, clamped, score): 100 minus the costs (a bonus is a cost below 0), kept within 0..100, at most 99 when
    ``capped`` (something is reported that the bonus must never hide)."""
    raw = 100 - sum(costs)
    clamped = max(0, min(100, raw))
    return raw, clamped, min(99, clamped) if capped else clamped


def _holding_99(terms: AppTerms) -> tuple[str, ...]:
    """What keeps the application score at 99 (the hard cap) while it is reported."""
    held = [ZOMBIES] if terms.zombie_count > 0 else []
    return (*held, *(term.source for term in terms.terms if term.holds_99 and term.count))


def application_parts(terms: AppTerms) -> AppScore:
    """The application score from its terms (see `application_totals`)."""
    p_zombie = zombie_penalty(terms.zombie_count, terms.zombie_denominator)
    p_integration = integration_points(
        terms.integration_count,
        [own for _entry_id, own in terms.entry_zombies],
        terms.zombie_count,
        terms.zombie_denominator,
    )
    points = term_points(terms.terms)
    raw, clamped, score = application_totals(
        (p_zombie, p_integration, *points.values()), bool(_holding_99(terms))
    )
    return AppScore(p_zombie, p_integration, points, raw, clamped, score)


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


NEUTRAL = (Component("hardware", 100.0),)


@dataclass(frozen=True)
class ScoreInputs:
    """The inputs of one cycle, exactly as the coordinator computed the score from them.

    ``complete`` is False for the neutral first result and when a pillar fell back to its neutral value; the panel
    shows no gains then.
    """

    components: tuple[Component, ...] = NEUTRAL
    # What the hardware score loses on top of the average.
    flat: tuple[Term, ...] = ()
    app: AppTerms = field(default_factory=AppTerms)
    complete: bool = True

    @classmethod
    def of(
        cls, components: Sequence[Component], flat: Iterable[Term], app: AppTerms, complete: bool
    ) -> ScoreInputs:
        """The inputs of one cycle, from what the checks reported. A pillar that could not be calculated has no
        components: it costs nothing."""
        return cls(
            tuple(components) or NEUTRAL,
            tuple(term for term in flat if term.uncapped),
            app,
            complete,
        )

    @property
    def hardware(self) -> float:
        return hardware_score(
            [c.score for c in self.components if c.measured], sum(term_points(self.flat).values())
        )

    @property
    def application(self) -> int:
        return application_score(self.app)

    @property
    def score(self) -> int:
        return global_score(self.hardware, self.application)

    @property
    def deductions(self) -> list[dict[str, Any]]:
        """`score_deductions`: what moved each pillar away from 100, without entries of 0 points.

        Hardware: every averaged component costs its gap to 100 divided by the number averaged, the flat costs, and
        what the clamp at 0 gave back. Application: every source, the bonus, then what the clamp to 0..100 and the cap
        at 99 changed.
        """
        measured = [component for component in self.components if component.measured]
        flat = term_points(self.flat)
        exact = sum(c.score for c in measured) / len(measured) - sum(flat.values())
        parts = application_parts(self.app)
        counts = {term.source: term.count for term in self.app.terms}
        costs = {source: points for source, points in parts.points.items() if points > 0}
        bonus = {source: points for source, points in parts.points.items() if points < 0}
        return _deductions(
            "hardware",
            [
                *((c.name, -(100 - c.score) / len(measured), None) for c in measured),
                *((source, -points, None) for source, points in flat.items()),
                (FLOOR_0, self.hardware - exact, None),
            ],
        ) + _deductions(
            "application",
            [
                (ZOMBIES, -parts.p_zombie, self.app.zombie_count),
                (INTEGRATIONS, -parts.p_integration, self.app.integration_count),
                *((source, -points, counts[source]) for source, points in costs.items()),
                *((source, -points, None) for source, points in bonus.items()),
                (CAP_100, min(0, 100 - parts.raw), None),
                (CAP_99, parts.score - parts.clamped, None),
                (FLOOR_0, max(0, -parts.raw), None),
            ],
        )


def _points(value: float) -> int | float:
    """Points of one `score_deductions` entry: one decimal, a whole number without the decimal."""
    rounded = round(value, 1)
    return int(rounded) if rounded.is_integer() else rounded


def _deductions(pillar: str, entries: list[tuple[str, float, int | None]]) -> list[dict[str, Any]]:
    return [
        {"source": source, "pillar": pillar, "points": points, "count": count}
        for source, value, count in entries
        if (points := _points(value))
    ]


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
        if sources & set(FORMULA_SOURCES):
            raise ValueError(f"unknown sources {sorted(sources & set(FORMULA_SOURCES))!r}")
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
    zombies = 0 if ZOMBIES in drop else max(0, app.zombie_count - change.zombies)
    app = replace(
        app.without_terms(drop),
        zombie_count=zombies,
        entry_zombies=_entries_without(app.entry_zombies, change.entry_zombies)
        if zombies and INTEGRATIONS not in drop
        else (),
        integration_count=0 if INTEGRATIONS in drop else app.integration_count,
    )
    return replace(
        inputs,
        components=components,
        flat=tuple(term for term in inputs.flat if term.source not in drop),
        app=app,
    )


@dataclass(frozen=True)
class GainResult:
    """Global points a change brings, the score after it, and why a change that alters the inputs brings none.

    ``blocked_by``: ``cap_99`` (``blockers`` names what still holds the application score at 99), ``cap_100`` (the
    bonus keeps the raw application score at 100 or above), ``floor_0`` (the pillar stays at 0), ``penalty_cap`` (a
    penalty whose terms change stays at its cap), ``integrations`` (the zombies of a failed integration go, and the
    integration costs the points itself) or ``rounding`` (a pillar or the zombie penalty moves, but by less than one
    point). None when the gain is above 0 or the change alters nothing.
    """

    points: int
    score_after: int
    blocked_by: str | None = None
    blockers: tuple[str, ...] = ()


def _held_by_a_cap(before: AppTerms, after: AppTerms, parts: AppScore) -> bool:
    """A penalty whose terms changed was at its cap before (zombies 20, integrations 15, or a term's own cap)."""
    if (before.zombie_count, before.zombie_denominator) != (
        after.zombie_count,
        after.zombie_denominator,
    ) and parts.p_zombie == ZOMBIE_PENALTY_CAP:
        return True
    if (
        before.integration_count != after.integration_count
        and parts.p_integration == INTEGRATION_PENALTY_CAP
    ):
        return True
    for term in before.terms:
        together = (term.source, *term.after)
        if term.cap is not None and any(before.term(s) != after.term(s) for s in together):
            if sum(parts.points.get(source, 0) for source in together) == term.cap:
                return True
    return False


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
            return GainResult(points, score_after, "cap_99", _holding_99(after.app))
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
    # A hardware component or a flat cost the clamp at 0 absorbs.
    return GainResult(points, score_after, "floor_0")
