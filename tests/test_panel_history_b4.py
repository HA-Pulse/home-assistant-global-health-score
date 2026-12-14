"""b4 (U3): a move caused only by failed integrations (alone or with load) waits like a load move before the history
records it: 10 minutes held, at most one hour away. Any other source with it records at once; the restart handling,
the score, the sensor and every attribute stay as they are (the history only reads the cycle)."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.panel import history
from custom_components.haghs.panel.history import Cycle, EntryHistory, Settling
from tests.test_panel_actions_api import _setup, measured  # noqa: F401 (measured: the PSI/disk fixture)

ENTRY = "b4_entry"
T0 = datetime(2026, 12, 1, 12, 0, tzinfo=dt_util.UTC)
BOOT = T0 - timedelta(days=1)
SETTLED = Settling(boot=BOOT, window=timedelta(minutes=60))
CALM: dict[str, tuple[float, int | None]] = {}
FAILED = {"integrations": (-5.0, 1)}


def cycle(minutes: float, score: int, deductions: dict[str, tuple[float, int | None]]) -> Cycle:
    return Cycle(
        t=T0 + timedelta(minutes=minutes),
        score=score,
        hardware=100.0,
        application=score,
        deductions=deductions,
    )


async def fresh(hass: HomeAssistant, *, boot: datetime = BOOT) -> EntryHistory:
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    found.start(boot=boot, options="o1")
    return found


def summary(found: EntryHistory) -> list[tuple[str, str, int, int, list[str]]]:
    return [
        (m["kind"], m["t"], m["from"], m["to"], [r["source"] for r in m["reasons"]])
        for m in found.moves
    ]


def at(minutes: float) -> str:
    return (T0 + timedelta(minutes=minutes)).isoformat()


def test_integrations_join_the_debounced_sources_and_load_stays_load() -> None:
    """`DEBOUNCED_SOURCES` = CPU, RAM, I/O and integrations; `VOLATILE_SOURCES` (load, also the panel's "changes with
    load" rows) is unchanged (RED on dev: no DEBOUNCED_SOURCES)."""
    assert history.DEBOUNCED_SOURCES == frozenset({"cpu", "ram", "io", "integrations"})
    assert history.VOLATILE_SOURCES == frozenset({"cpu", "ram", "io"})
    integrations = [{"source": "integrations"}]
    assert history.volatile_only(integrations) is True
    assert history.volatile_only([*integrations, {"source": "cpu"}, {"source": "cap_99"}]) is True
    assert history.volatile_only([*integrations, {"source": "zombies"}]) is False
    assert history.volatile_only(integrations, history.VOLATILE_SOURCES) is False


@pytest.mark.parametrize(
    "deductions",
    [
        pytest.param(FAILED, id="integrations"),
        pytest.param({**FAILED, "cpu": (-2.0, None)}, id="integrations-and-load"),
        pytest.param({**FAILED, "cap_99": (-1.0, None)}, id="integrations-and-cap"),
    ],
)
async def test_an_integrations_move_waits_and_is_recorded_after_10_minutes(
    hass: HomeAssistant, deductions: dict[str, tuple[float, int | None]]
) -> None:
    """Recorded at the first cycle more than 10 minutes after the value began, with that cycle's score and reasons
    (RED on dev: recorded at once)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    assert found.observe(cycle(1, 85, deductions), SETTLED, excluded=False) is False
    assert found.observe(cycle(6, 85, deductions), SETTLED, excluded=False) is False
    assert (
        found.observe(cycle(11, 85, deductions), SETTLED, excluded=False) is False
    )  # exactly 10 minutes
    assert found.moves == []
    assert [point["global"] for point in found.points] == [90]
    assert found.observe(cycle(12, 85, deductions), SETTLED, excluded=False) is True
    assert summary(found)[0][:4] == ("move", at(12), 90, 85)
    assert sorted(summary(found)[0][4]) == sorted(deductions)
    assert [point["global"] for point in found.points] == [90, 85]
    assert found.runtime.pending_since is None


async def test_an_integration_that_comes_back_within_10_minutes_records_nothing(
    hass: HomeAssistant,
) -> None:
    """An integration failing for a few minutes, again and again for two hours: no move (RED on dev: one move per
    flip)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    for minute in range(1, 120):
        failing = minute % 8 < 4  # four minutes failed, four minutes back (the last cycle is back)
        found.observe(
            cycle(minute, 85 if failing else 90, FAILED if failing else CALM),
            SETTLED,
            excluded=False,
        )
    assert found.moves == []
    assert [point["global"] for point in found.points] == [90]
    assert found.runtime.pending_since is None


async def test_an_integrations_score_that_never_holds_is_recorded_after_one_hour(
    hass: HomeAssistant,
) -> None:
    """Integrations fail and recover one after another, the score never holds a value for 10 minutes and never comes
    back: recorded once it stayed away for longer than an hour, with that cycle's score (RED on dev: every change was
    a move at once)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    minute = 1
    while minute <= 60:
        count = 1 + (minute // 5) % 2  # one or two failed entries, changing every 5 minutes
        assert (
            found.observe(
                cycle(minute, 90 - 5 * count, {"integrations": (-5.0 * count, count)}),
                SETTLED,
                excluded=False,
            )
            is False
        ), minute
        minute += 1
    assert found.moves == []
    assert (
        found.observe(cycle(62, 85, {"integrations": (-5.0, 1)}), SETTLED, excluded=False) is True
    )
    assert summary(found) == [("move", at(62), 90, 85, ["integrations"])]


@pytest.mark.parametrize("other", ["zombies", "updates", "repairs", "backup", "disk"])
async def test_integrations_with_any_other_source_are_recorded_at_once(
    hass: HomeAssistant, other: str
) -> None:
    """A pending integrations move, then a cycle whose reasons add another source: recorded at once with both
    reasons, never the pending one alone."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    assert found.observe(cycle(1, 85, FAILED), SETTLED, excluded=False) is False
    assert (
        found.observe(cycle(2, 80, {**FAILED, other: (-5.0, 1)}), SETTLED, excluded=False) is True
    )
    assert summary(found) == [("move", at(2), 90, 80, sorted(["integrations", other]))]
    assert found.runtime.pending_since is None


async def test_after_a_restart_an_integrations_difference_is_a_move_at_once_as_before(
    hass: HomeAssistant,
) -> None:
    """The restart handling stays: after the settling, a difference of integrations is a normal move at once (no
    restart marker, no waiting); a difference of load only still gives the marker and waits."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    await found.async_flush()
    boot = T0 + timedelta(minutes=10)
    again = await fresh(hass, boot=boot)
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    assert again.observe(cycle(30, 85, FAILED), settling, excluded=False) is False  # settling
    assert again.observe(cycle(71, 85, FAILED), settling, excluded=False) is True
    assert summary(again) == [("move", at(71), 90, 85, ["integrations"])]
    assert again.runtime.pending_since is None
    # Load only after a restart: the marker, and the load move waits.
    await again.async_flush()
    boot = T0 + timedelta(minutes=100)
    third = await fresh(hass, boot=boot)
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    assert third.observe(cycle(161, 83, {**FAILED, "cpu": (-2.0, None)}), settling, excluded=False)
    assert summary(third)[-1] == ("restart", boot.isoformat(), 85, 85, [])
    assert third.runtime.pending_since == T0 + timedelta(minutes=161)


# --- The coordinator: the score, the sensor and every attribute stay ------------------------------------------------

FROZEN = "2026-12-01T12:00:00+00:00"
# Captured on a clean checkout of dev 5d89414 (before this change) with the same scenario and clock.
PINNED = {
    "healthy": {
        "global_score": 88,
        "hardware_score": 100,
        "application_score": 80,
        "integration_unhealthy_count": 0,
        "integration_unhealthy_entries": [],
        "score_deductions": [
            {"source": "zombies", "pillar": "application", "points": -20, "count": 1}
        ],
        "recommendation_keys": ["rec_zombies", "rec_config_audit"],
    },
    "failed": {
        "global_score": 85,
        "hardware_score": 100,
        "application_score": 75,
        "integration_unhealthy_count": 1,
        "integration_unhealthy_entries": ["mqtt: Mosquitto broker"],
        "score_deductions": [
            {"source": "zombies", "pillar": "application", "points": -20, "count": 1},
            {"source": "integrations", "pillar": "application", "points": -5, "count": 1},
        ],
        "recommendation_keys": ["rec_zombies", "rec_integration_health", "rec_config_audit"],
    },
}
PINNED_KEYS = (
    "global_score",
    "hardware_score",
    "application_score",
    "integration_unhealthy_count",
    "integration_unhealthy_entries",
    "score_deductions",
    "recommendation_keys",
)

SCORE_KEYS = PINNED_KEYS[:-1]


def _failed_entry(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(domain="mqtt", title="Mosquitto broker", data={})
    entry.add_to_hass(hass)
    object.__setattr__(entry, "state", ConfigEntryState.SETUP_ERROR)
    return entry


def _pins(data: dict[str, Any]) -> dict[str, Any]:
    return {key: data.get(key) for key in PINNED_KEYS}


async def test_the_coordinator_score_and_attributes_stay_while_the_history_waits(
    hass: HomeAssistant,
    freezer,
    measured: None,  # noqa: F811
) -> None:
    """A real entry: an integration fails, the score and the attributes move as on dev, the history waits 10 minutes
    (RED on dev: the history recorded the move with the first cycle)."""
    freezer.move_to(FROZEN)
    entry = await _setup(hass)
    coord = entry.runtime_data
    found, stop = await history.async_follow(hass, entry, coord)
    healthy = _pins(coord.data)
    state = hass.states.get("sensor.system_ha_global_health_score")
    assert state is not None
    assert state.state == str(healthy["global_score"])
    assert healthy == PINNED["healthy"]
    assert [point["global"] for point in found.points] == [healthy["global_score"]]
    failed_entry = _failed_entry(hass)
    try:
        freezer.tick(timedelta(minutes=1))
        await coord.async_refresh()
        await hass.async_block_till_done()
        failed = _pins(coord.data)
        assert failed == PINNED["failed"]
        assert failed["global_score"] < healthy["global_score"]
        assert found.moves == []  # waits
        freezer.tick(timedelta(minutes=11))
        await coord.async_refresh()
        await hass.async_block_till_done()
        # The score and its deductions as before (the recommendations follow the clock, e.g. the backup grace).
        later = _pins(coord.data)
        assert {key: later[key] for key in SCORE_KEYS} == {key: failed[key] for key in SCORE_KEYS}
        assert [(m["from"], m["to"], [r["source"] for r in m["reasons"]]) for m in found.moves] == [
            (healthy["global_score"], failed["global_score"], ["integrations"])
        ]
        assert hass.states.get(state.entity_id).state == str(failed["global_score"])
        assert {
            key: hass.states.get(state.entity_id).attributes.get(key)
            for key in ("integration_unhealthy_count", "score_deductions")
        } == {key: failed[key] for key in ("integration_unhealthy_count", "score_deductions")}
    finally:
        object.__setattr__(failed_entry, "state", ConfigEntryState.NOT_LOADED)
        stop()
