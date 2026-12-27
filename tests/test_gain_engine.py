"""The gain engine (SPEC A.2/A.3): a gain is the score difference the change itself would give."""

from __future__ import annotations

import random

import pytest

from custom_components.haghs.scoring import (
    AppTerms,
    Change,
    Component,
    ScoreInputs,
    Term,
    apply_change,
    gain,
)
from tests.one_check import APPLICATION_SOURCES, HARDWARE_SOURCES, app_terms


def power(points: int) -> tuple[Term, ...]:
    return (Term("power", flat=points),) if points else ()


_TIERS = (100, 90, 75, 50, 20)
# The bonus is no problem anybody could solve.
_SOURCES = tuple(
    source for source in HARDWARE_SOURCES + APPLICATION_SOURCES if source != "config_bonus"
)


def _random_inputs(rng: random.Random) -> ScoreInputs:
    denominator = rng.randint(1, 2000)
    disk = rng.choice((0.0, 50.0, 100.0, round(rng.uniform(0, 100), 1)))
    zombies = rng.choice((0, rng.randint(0, denominator), rng.randint(0, min(denominator, 40))))
    failed = rng.randint(0, 4)
    entry_zombies = []
    left = zombies
    for index in range(failed):
        if own := rng.randint(0, left):
            entry_zombies.append((f"entry_{index}", own))
            left -= own
    return ScoreInputs(
        components=(
            Component("cpu", rng.choice(_TIERS), rng.random() < 0.9),
            Component("ram", rng.choice(_TIERS), rng.random() < 0.9),
            Component("io", rng.choice(_TIERS), rng.random() < 0.7),
            Component("disk", disk),
        ),
        flat=power(rng.choice((0, 0, 0, 20))),
        app=app_terms(
            zombie_count=zombies,
            zombie_denominator=denominator,
            integration_count=failed,
            entry_zombies=tuple(entry_zombies),
            backup_penalty=rng.choice((0, 0, 15, 30)),
            update_count=rng.randint(0, 10),
            core_lag_penalty=rng.choice((0, 0, 20)),
            database_penalty=rng.choice((0, 0, 10, 30)),
            repair_count=rng.randint(0, 3),
            stale_watch_count=rng.randint(0, 5),
            config_bonus=rng.choice((0, 5, 10)),
        ),
    )


def _random_change(rng: random.Random, inputs: ScoreInputs) -> Change:
    kind = rng.random()
    if kind < 0.6:
        return Change.source(rng.choice(_SOURCES))
    if kind < 0.8:
        own = [(entry_id, rng.randint(0, count)) for entry_id, count in inputs.app.entry_zombies]
        of_entries = sum(count for _entry_id, count in own)
        others = inputs.app.zombie_count - sum(count for _, count in inputs.app.entry_zombies)
        return Change.zombie_subset(of_entries + rng.randint(0, others), own)
    return Change.all_of(rng.sample(_SOURCES, rng.randint(1, len(_SOURCES))))


def test_gain_invariant_property() -> None:
    rng = random.Random(20261210)
    for _ in range(20_000):
        inputs = _random_inputs(rng)
        change = _random_change(rng, inputs)
        result = gain(inputs, change)
        after = apply_change(inputs, change)
        assert result.points == after.score - inputs.score
        assert result.score_after == after.score
        assert 0 <= result.points <= 100 - inputs.score
        if result.points > 0 or after == inputs:
            assert result.blocked_by is None
        else:
            assert result.blocked_by in (
                "cap_99",
                "cap_100",
                "floor_0",
                "penalty_cap",
                "rounding",
                "integrations",
            )


def _clean(**app: int) -> ScoreInputs:
    return ScoreInputs(components=(Component("disk", 100.0),), app=app_terms(**app))


def test_gain_cap_99() -> None:
    # zombies 1 % of 1000 -> 7 points, one repair -> 5 points, bonus 10: 100 - 7 - 5 + 10 = 98
    inputs = _clean(zombie_count=10, zombie_denominator=1000, repair_count=1, config_bonus=10)
    assert (inputs.application, inputs.score) == (98, 98)
    zombies = Change.source("zombies")
    assert apply_change(inputs, zombies).application == 99  # 105, held at 99 by the repair
    assert (gain(inputs, zombies).points, gain(inputs, zombies).blocked_by) == (1, None)
    both = Change.all_of(("zombies", "repairs"))
    assert apply_change(inputs, both).application == 100
    assert (gain(inputs, both).points, gain(inputs, both).score_after) == (2, 100)


def test_cap_99_names_the_remaining_blockers() -> None:
    # 100 - 7 - 5 + 20 = 108, held at 99
    inputs = _clean(zombie_count=10, zombie_denominator=1000, repair_count=1, config_bonus=20)
    result = gain(inputs, Change.source("zombies"))
    assert (result.points, result.blocked_by, result.blockers) == (0, "cap_99", ("repairs",))
    result = gain(inputs, Change.source("repairs"))
    assert (result.points, result.blocked_by, result.blockers) == (0, "cap_99", ("zombies",))


def test_cap_100_when_the_bonus_covers_the_penalty() -> None:
    inputs = _clean(update_count=1, config_bonus=10)
    result = gain(inputs, Change.source("updates"))
    assert (result.points, result.blocked_by, result.blockers) == (0, "cap_100", ())


def test_floor_0_when_the_pillar_stays_at_0() -> None:
    # 100 - 20 - 15 - 30 - 35 - 30 - 10 - 10 = -50
    inputs = _clean(
        zombie_count=1,
        zombie_denominator=1,
        integration_count=3,
        backup_penalty=30,
        update_count=7,
        database_penalty=30,
        repair_count=2,
        stale_watch_count=2,
    )
    assert inputs.application == 0
    result = gain(inputs, Change.source("database"))
    assert (result.points, result.blocked_by) == (0, "floor_0")
    # A full disk (0 points) is already at the hardware floor: the power penalty costs nothing on top
    full = ScoreInputs(components=(Component("disk", 0.0),), flat=power(20))
    result = gain(full, Change.source("power"))
    assert (result.points, result.blocked_by) == (0, "floor_0")


def test_rounding_when_the_pillar_moves_less_than_a_point() -> None:
    inputs = ScoreInputs(
        components=(Component("cpu", 90), Component("ram", 100), Component("disk", 100.0)),
        app=AppTerms(),
    )
    # hardware 96.67 -> 100 with application 100: 98 -> 100
    assert gain(inputs, Change.source("cpu")).points == 2
    # hardware 99.67 -> 100 with application 97 (3 of 1000 zombies -> 3 points): 98.07 and 98.2, both 98
    small = ScoreInputs(
        components=(Component("cpu", 100), Component("ram", 100), Component("disk", 99.0)),
        app=AppTerms(zombie_count=3, zombie_denominator=1000),
    )
    result = gain(small, Change.source("disk"))
    assert (result.points, result.blocked_by) == (0, "rounding")


def test_no_reason_when_nothing_changes() -> None:
    inputs = _clean()
    for source in _SOURCES:
        assert gain(inputs, Change.source(source)) == gain(inputs, Change())
        assert gain(inputs, Change.source(source)).blocked_by is None


def test_an_unmeasured_component_is_not_lifted() -> None:
    inputs = ScoreInputs(
        components=(Component("io", 20, measured=False), Component("disk", 100.0)), app=AppTerms()
    )
    assert apply_change(inputs, Change.source("io")) == inputs


def test_zombie_subset_keeps_the_denominator() -> None:
    inputs = _clean(zombie_count=10, zombie_denominator=100)
    after = apply_change(inputs, Change.zombie_subset(4))
    assert (after.app.zombie_count, after.app.zombie_denominator) == (6, 100)
    assert apply_change(inputs, Change.zombie_subset(50)).app.zombie_count == 0
    # 10 % and 6 % both cost the capped 20 points: no gain until the share is below 20/7 %
    result = gain(inputs, Change.zombie_subset(4))
    assert (result.points, result.blocked_by) == (0, "penalty_cap")
    # 2 of 10 000 and 1 of 10 000 both round up to 1 point
    tiny = _clean(zombie_count=2, zombie_denominator=10_000)
    result = gain(tiny, Change.zombie_subset(1))
    assert (result.points, result.blocked_by) == (0, "rounding")


def test_an_integration_that_takes_over_the_points_of_its_zombies_says_so() -> None:
    inputs = _clean(
        zombie_count=6, zombie_denominator=900, integration_count=1, entry_zombies=(("tablet", 6),)
    )
    result = gain(inputs, Change.zombie_subset(6, (("tablet", 6),)))
    assert (result.points, result.blocked_by) == (0, "integrations")


def test_core_lag_held_by_the_update_cap_is_a_penalty_cap() -> None:
    """8 updates (40) plus Core lag (20) cost the capped 35; without the Core lag still 35."""
    inputs = _clean(update_count=8, core_lag_penalty=20)
    result = gain(inputs, Change.source("core_lag"))
    assert (result.points, result.blocked_by) == (0, "penalty_cap")
    # With the zombie penalty at its cap too, the reason is still the cap (not the zombie share).
    both = _clean(update_count=8, core_lag_penalty=20, zombie_count=50, zombie_denominator=100)
    assert gain(both, Change.source("core_lag")).blocked_by == "penalty_cap"
    # Below the cap the Core lag counts in full.
    assert gain(_clean(update_count=1, core_lag_penalty=20), Change.source("core_lag")).points > 0


def test_unknown_sources_and_negative_subsets_are_refused() -> None:
    with pytest.raises(ValueError, match="unknown"):
        Change.source("cap_99")
    with pytest.raises(ValueError, match="unknown"):
        Change.all_of(("zombies", "floor_0"))
    with pytest.raises(ValueError, match="negative"):
        Change.zombie_subset(-1)
