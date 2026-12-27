"""A device that is off takes its entities and its integration entry with it: one problem, one price (v2.6.1).

The two conditions the owner set for the rule: a restart of Home Assistant never raises the score while the device
stays off, and ignoring a broken integration never lowers it. Both hold for one real cycle and for every combination.
"""

from __future__ import annotations

import random
from datetime import timedelta
from fractions import Fraction
from itertools import combinations
from math import ceil
from typing import Any

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.scoring import (
    Component,
    ScoreInputs,
    application_parts,
    integration_points,
    zombie_penalty,
)
from tests.factories import make_coordinator
from tests.one_check import app_terms


def score(zombies: dict[str, int], failed: set[str], total: int, bonus: int = 0) -> int:
    """The score of a system whose only problems are these. ``zombies``: per integration entry."""
    terms = app_terms(
        zombie_count=sum(zombies.values()),
        zombie_denominator=total,
        integration_count=len(failed),
        entry_zombies=tuple((entry, zombies[entry]) for entry in failed if zombies.get(entry)),
        config_bonus=bonus,
    )
    return ScoreInputs(components=(Component("disk", 100.0),), app=terms).score


def test_the_wall_tablet() -> None:
    """24 of 900 entities belong to a tablet that is off."""
    off = {"tablet": 24}
    assert score(off, set(), 900) == 88  # before the restart: the entry is still loaded
    assert score(off, {"tablet"}, 900) == 88  # after it, 85 before v2.6.1
    assert score({}, {"tablet"}, 900) == 97  # an entry that failed and has no entities


@pytest.mark.parametrize("total", [25, 100, 300, 500, 700, 900, 2000, 10_000])
def test_one_device_costs_the_same_whether_its_entry_failed_or_not(total: int) -> None:
    """However large its share is: entities that cost 5 points or more leave nothing for the entry."""
    off = {"tablet": 24}
    points = zombie_penalty(24, total)
    alone = integration_points(1, [24], 24, total)
    assert points + alone == max(5, points)
    if points >= 5:
        assert score(off, {"tablet"}, total) == score(off, set(), total)


def test_each_failed_entry_costs_the_larger_of_the_two() -> None:
    """Devices that all failed, among 1000 entities: 2 cost 1.4 points, 10 cost 7, 30 cost the limit of 20."""
    for own, points in (([2], 5), ([10], 7), ([30], 20), ([2, 10], 12), ([10, 10], 14)):
        count, total = len(own), sum(own)
        assert zombie_penalty(total, 1000) + integration_points(count, own, total, 1000) == points
    # The limit of 20 is for missing entities only: a second problem still costs its 5 points.
    assert zombie_penalty(32, 1000) + integration_points(2, [2, 30], 32, 1000) == 25


@pytest.mark.parametrize(
    ("own", "others", "points"),
    [
        (0, 0, 5),  # nothing is missing: the entry costs its full 5
        (1, 0, 4),  # one entity costs 1 already
        (5, 0, 1),
        (24, 0, 0),
        (1, 5, 4),  # the zombies of others cover nothing: 5.4 with, 4.7 without the one entity
        (
            24,
            100,
            5,
        ),  # the others alone are at the cap of 20: nothing of the tablet's own is paid yet
    ],
)
def test_an_entry_costs_what_its_own_zombies_do_not(own: int, others: int, points: int) -> None:
    assert integration_points(1, [own] if own else [], own + others, 900) == points


def _system(rng: random.Random) -> tuple[dict[str, int], set[str], int]:
    entries = [f"e{index}" for index in range(rng.randint(1, 6))]
    zombies = {entry: rng.choice((0, 0, 1, 2, rng.randint(0, 60))) for entry in entries}
    failed = {entry for entry in entries if rng.random() < 0.5}
    return zombies, failed, sum(zombies.values()) + rng.randint(1, 2500)


def test_a_restart_never_raises_the_score_while_the_device_stays_off() -> None:
    rng = random.Random(20261225)
    for _ in range(20_000):
        zombies, failed, total = _system(rng)
        bonus = rng.choice((0, 5, 10))
        before = score(zombies, failed, total, bonus)
        # The restart: entries that were loaded with a device that is off fail now. Nothing came back.
        more = failed | {entry for entry in zombies if rng.random() < 0.5}
        assert score(zombies, more, total, bonus) <= before, (zombies, failed, more, total)


def test_nothing_somebody_does_about_a_problem_lowers_the_score() -> None:
    """Ignoring the integration, pausing it, ignoring or repairing any of its entities."""
    rng = random.Random(20261226)
    for _ in range(20_000):
        zombies, failed, total = _system(rng)
        bonus = rng.choice((0, 5, 10))
        before = score(zombies, failed, total, bonus)
        entry = rng.choice(list(zombies))
        ignored = score(zombies, failed - {entry}, total, bonus)
        assert ignored >= before, (zombies, failed, entry, total)
        paused = score({**zombies, entry: 0}, failed - {entry}, total, bonus)
        assert paused >= ignored, (zombies, failed, entry, total)
        fewer = {**zombies, entry: rng.randint(0, zombies[entry])}
        assert score(fewer, failed, total, bonus) >= before, (zombies, fewer, failed, total)


def test_the_rule_never_costs_more_than_before() -> None:
    rng = random.Random(20261227)
    for _ in range(20_000):
        zombies, failed, total = _system(rng)
        parts = application_parts(
            app_terms(
                zombie_count=sum(zombies.values()),
                zombie_denominator=total,
                integration_count=len(failed),
                entry_zombies=tuple((entry, zombies[entry]) for entry in failed if zombies[entry]),
            )
        )
        assert parts.p_zombie == zombie_penalty(sum(zombies.values()), total)
        assert 0 <= parts.p_integration <= min(15, 5 * len(failed))
        if not any(zombies.values()):
            assert parts.p_integration == min(15, 5 * len(failed))


def test_every_way_to_count_each_problem_once() -> None:
    """The documented rule spelled out: any choice of failed entries at 5 points, everything else as zombies."""
    rng = random.Random(20261228)
    for _ in range(5_000):
        zombies, failed, total = _system(rng)
        own, everything = [zombies[entry] for entry in failed], sum(zombies.values())
        dearest = max(
            5 * size + min(20, Fraction(700 * (everything - sum(chosen)), total))
            for size in range(min(3, len(own)) + 1)
            for chosen in combinations(own, size)
        )
        points = integration_points(len(own), [n for n in own if n], everything, total)
        assert zombie_penalty(everything, total) + points == ceil(dearest), (zombies, failed, total)


async def _cycle(hass: HomeAssistant, **options: Any) -> dict[str, Any]:
    coord = make_coordinator(hass, options=options)
    app = await coord._async_calc_application()
    return {
        "score": app.app_score,
        "points": {row["source"]: row["points"] for row in app.deductions},
        "zombies": app.zombie_count,
        "unhealthy": app.integration_unhealthy_count,
    }


@pytest.mark.parametrize(("fine", "points"), [(294, -14), (94, -20)])
async def test_restart_and_ignore_in_a_real_cycle(
    hass: HomeAssistant, fine: int, points: int
) -> None:
    """The tablet's share of the system is 2 percent, and 6 percent: there it reaches the limit of 20 alone."""
    hass.set_state(CoreState.running)
    tablet = MockConfigEntry(domain="fully_kiosk", title="Wall tablet", data={})
    tablet.add_to_hass(hass)
    registry = er.async_get(hass)
    past = dt_util.utcnow() - timedelta(hours=2)
    for index in range(6):
        entity = registry.async_get_or_create(
            "sensor", "fully_kiosk", f"t{index}", config_entry=tablet
        )
        hass.states.async_set(entity.entity_id, "unavailable")
        hass.states.get(entity.entity_id).last_changed = past
    for index in range(fine):
        hass.states.async_set(f"sensor.fine_{index}", "1")

    object.__setattr__(tablet, "state", ConfigEntryState.LOADED)
    before = await _cycle(hass)
    assert before["points"] == {"zombies": points}

    object.__setattr__(tablet, "state", ConfigEntryState.SETUP_RETRY)
    restarted = await _cycle(hass)
    assert restarted["unhealthy"] == 1
    assert restarted["zombies"] == before["zombies"] == 6
    assert restarted["score"] == before["score"], "a restart does not improve it"

    ignored = await _cycle(hass, ignored_integration_entries=[tablet.entry_id])
    assert ignored["unhealthy"] == 0
    assert ignored["score"] == restarted["score"], "ignoring does not make it worse"

    # Entities of another integration do not pay for the tablet.
    for entity in er.async_entries_for_config_entry(registry, tablet.entry_id):
        registry.async_update_entity(entity.entity_id, config_entry_id=None)
    assert (await _cycle(hass))["points"] == {"zombies": points, "integrations": -5}
    object.__setattr__(tablet, "state", ConfigEntryState.NOT_LOADED)
