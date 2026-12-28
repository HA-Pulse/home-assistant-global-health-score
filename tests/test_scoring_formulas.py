"""The pillar formulas in scoring.py give exactly what the coordinator's inline arithmetic gave on dev (P1b refactor).

The old expressions are copied here verbatim from coordinator.py (dev 6e16d00) and run against the new functions over
the full input grids; any difference is a behaviour change and fails.
"""

from __future__ import annotations

import itertools
import math

import pytest

from custom_components.haghs import scoring
from custom_components.haghs.checks.database import Database
from custom_components.haghs.scoring import ScoreInputs
from tests.one_check import app_terms

_TIERS = (100, 90, 75, 50, 20)
_DISK = (0.0, 50.0, 100.0, 12.5, 37.0, 99.9)


def _old_hardware(components: list[float], p_power: int) -> float:
    return max(0.0, min(100.0, sum(components) / len(components) - p_power))


def _old_zombie(zombie_count: int, zombie_domain_total: int) -> int:
    if zombie_domain_total > 0:
        zombie_ratio_pct = (zombie_count / zombie_domain_total) * 100
        return min(20, math.ceil(zombie_ratio_pct * 7))
    return 0


def _old_application(
    p_zombie, p_integration, p_backup, p_updates, p_db, p_repairs, p_stale, bonus, capped
) -> tuple[int, int, int]:
    raw = 100 - p_zombie - p_integration - p_backup - p_updates - p_db - p_repairs - p_stale + bonus
    clamped = max(0, min(100, raw))
    app_final = clamped
    if capped:
        app_final = min(99, app_final)
    return raw, clamped, app_final


def test_hardware_score_matches_the_inline_formula() -> None:
    for n in (1, 2, 3, 4):
        for comps in itertools.product(*([_TIERS] * (n - 1) + [_DISK])):
            for power in (0, 20):
                assert scoring.hardware_score(list(comps), power) == _old_hardware(
                    list(comps), power
                )


def test_zombie_penalty_matches_the_inline_formula() -> None:
    for total in (*range(0, 60), 99, 100, 101, 997, 1000, 2000, 5003):
        for count in range(0, min(total, 400) + 1):
            assert scoring.zombie_penalty(count, total) == _old_zombie(count, total), (count, total)
    # As a fraction the share came out just above a whole number of points and cost one more.
    assert [scoring.zombie_penalty(11, 700), scoring.zombie_penalty(22, 1400)] == [11, 11]
    assert [_old_zombie(11, 700), _old_zombie(22, 1400)] == [12, 12]


def test_a_database_exactly_at_its_limit_costs_nothing() -> None:
    sizes = (1500.0, 1500.1, 3750.0, 3750.1)
    assert [Database(size, 1500.0).points for size in sizes] == [0, 10, 10, 30]


@pytest.mark.parametrize("count", range(0, 12))
def test_count_penalties_match_the_inline_formulas(count: int) -> None:
    assert scoring.integration_penalty(count) == min(15, count * 5)
    points = scoring.term_points(app_terms(repair_count=count, stale_watch_count=count).terms)
    assert points.get("repairs", 0) == min(10, count * 5)
    assert points.get("stale", 0) == min(10, 5 * count)
    for core_lag in (0, 20):
        terms = app_terms(update_count=count, core_lag_penalty=core_lag).terms
        assert sum(scoring.term_points(terms).values()) == min(35, (count * 5) + core_lag)


def test_application_totals_match_the_inline_formula() -> None:
    for zombie, integ, backup, updates, db, repairs, stale, bonus in itertools.product(
        (0, 1, 7, 20), (0, 5, 15), (0, 30), (0, 5, 35), (0, 10, 30), (0, 10), (0, 10), (0, 5, 10)
    ):
        penalties = (zombie, integ, backup, updates, db, repairs, stale)
        for capped in (False, True):
            assert scoring.application_totals((*penalties, -bonus), capped) == _old_application(
                zombie, integ, backup, updates, db, repairs, stale, bonus, capped
            )


def test_application_parts_from_terms() -> None:
    terms = app_terms(
        zombie_count=3,
        zombie_denominator=200,
        integration_count=1,
        backup_penalty=30,
        update_count=2,
        core_lag_penalty=20,
        database_penalty=10,
        repair_count=1,
        stale_watch_count=1,
        config_bonus=5,
    )
    parts = scoring.application_parts(terms)
    assert (
        parts.p_zombie,
        parts.p_integration,
        parts.points["updates"] + parts.points["core_lag"],
        parts.points["repairs"],
        parts.points["stale"],
    ) == (
        11,
        5,
        30,
        5,
        5,
    )
    # 100 - 11 - 5 - 30 - 30 - 10 - 5 - 5 + 5
    assert (parts.raw, parts.clamped, parts.score) == (9, 9, 9)
    assert scoring.application_score(terms) == 9


def test_score_inputs_reproduce_the_scores() -> None:
    inputs = ScoreInputs(
        components=(
            scoring.Component("cpu", 90),
            scoring.Component("ram", 75),
            scoring.Component("io", 100, measured=False),
            scoring.Component("disk", 100.0),
        ),
        app=app_terms(zombie_count=1, zombie_denominator=100, config_bonus=5),
    )
    assert inputs.hardware == pytest.approx(88.33333333333333)
    assert inputs.application == 98
    assert inputs.score == 94
