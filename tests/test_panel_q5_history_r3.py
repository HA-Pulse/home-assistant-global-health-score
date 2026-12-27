"""Q5 correction round 3 (review on abb34ee): a load score that keeps changing is recorded once it stayed away from
the last point for longer than one hour (item 1, `DEBOUNCE_MAX`); an action written before a cycle started is still
used by that cycle (action window unchanged)."""

from __future__ import annotations

from unittest.mock import Mock

from homeassistant.core import HomeAssistant

from custom_components.haghs.panel import history_moves
from tests.test_panel_q5_history_r2 import CALM, SETTLED, cycle, fresh, minute, run

# Before the Ignore: one zombie and some load; the load eases first, then the zombie is excluded.
BEFORE = {"cpu": (-3, None), "zombies": (-7, 1)}
EASED = {"cpu": (-1, None), "zombies": (-7, 1)}
EXCLUDED = {"cpu": (-1, None)}


def load(at: float, score: int) -> history_moves.Cycle:
    """A cycle whose difference to the calm baseline (97 with cpu -1) is CPU load only."""
    return cycle(at, score, {"cpu": (score - 98, None)})


async def test_a_load_score_that_keeps_changing_is_recorded_after_one_hour_away(
    hass: HomeAssistant,
) -> None:
    """Last point 97; from minute 4 the load alternates 95/96 every 4 minutes, so no value holds. Nothing for the first
    hour; the first cycle more than one hour after leaving 97 (minute 68, 95) is recorded as a move with its score
    and reasons; from there the per-value rule applies again (RED on abb34ee: every new value restarted the wait and
    nothing was ever recorded)."""
    found = await fresh(hass)
    found.observe(cycle(0, 97, CALM), SETTLED, excluded=False)
    for at in range(4, 65, 4):
        score = 95 if at % 8 else 96
        assert found.observe(load(at, score), SETTLED, excluded=False) is False, at
    assert found.moves == []
    assert found.observe(load(68, 95), SETTLED, excluded=False) is True
    assert found.moves == [
        {
            "t": minute(68).isoformat(),
            "from": 97,
            "to": 95,
            "reasons": [
                {
                    "source": "cpu",
                    "before": -1,
                    "after": -3,
                    "count_before": None,
                    "count_after": None,
                }
            ],
            "kind": "move",
        }
    ]
    assert found.points[-1]["global"] == 95
    assert (found.runtime.pending_since, found.runtime.away_since) == (None, None)
    # Per value again from 95: a flip and back records nothing, 96 is recorded once it held longer than 10 minutes.
    for at, score in [(72, 96), (76, 95), (80, 96), (84, 96), (88, 96)]:
        assert found.observe(load(at, score), SETTLED, excluded=False) is False, at
    assert found.runtime.away_since == minute(80)
    assert found.observe(load(92, 96), SETTLED, excluded=False) is True
    assert [(m["kind"], m["t"], m["from"], m["to"]) for m in found.moves][1:] == [
        ("move", minute(92).isoformat(), 95, 96)
    ]
    assert history_moves.DEBOUNCE_MAX == history_moves.DEBOUNCE * 6


async def test_an_action_written_before_a_cycle_started_is_used_by_that_cycle(
    hass: HomeAssistant,
) -> None:
    """Ignore written at 1.0, before the cycle that started at 1.2: that cycle's rise is "rise by excluding" at once,
    and the next cycle no longer sees the Ignore (unchanged behaviour, GREEN on abb34ee too)."""
    found = await fresh(hass)
    ignore = {"id": "a", "ts": minute(0.9).isoformat(), "action": "ignore", "result": "ok"}
    log = Mock(entries=Mock(return_value=[ignore]), written_at={"a": minute(1.0)})
    steps = [
        cycle(1, 86, BEFORE, started=0.8),
        cycle(2, 88, EASED, started=1.2),
        cycle(3, 95, EXCLUDED, started=2.2),
    ]
    assert await run(hass, found, log, steps) == [("exclusion", 86, 88), ("move", 88, 95)]
