"""Q5 correction round 4 (/code-review on 9e05380, must-condition 3-1): the global score flickers across an integer
while the load moves below the shown rounding (every deduction shows the points it showed before, the application
pillar stays). Such a move waits like a load move, so a flicker around a boundary never fills the history; a move no
source explains while the application pillar changed is still recorded at once."""

from __future__ import annotations

from dataclasses import replace

from homeassistant.core import HomeAssistant

from custom_components.haghs.panel import history_moves
from tests.test_panel_q5_history_r2 import CALM, SETTLED, cycle, fresh, minute


def hw(at: float, score: int, hardware: float) -> history_moves.Cycle:
    """A cycle with CPU at the same shown points as the calm baseline and the application pillar at 90: only the
    hardware pillar moves, below the rounding of the CPU deduction."""
    return replace(cycle(at, score, CALM), hardware=hardware, application=90)


async def test_a_flicker_of_the_hardware_pillar_across_an_integer_waits_like_load(
    hass: HomeAssistant,
) -> None:
    """Last point 90 (hardware 89.98); the global score flips 89/90/89 every 4 minutes with no shown reason: nothing
    is recorded; 89 held for longer than 10 minutes is recorded once (RED on 9e05380: every flip was a move)."""
    found = await fresh(hass)
    found.observe(hw(0, 90, 89.98), SETTLED, excluded=False)
    for at, score, hardware in [(4, 89, 89.93), (8, 90, 89.97), (12, 89, 89.94), (16, 90, 89.96)]:
        assert found.observe(hw(at, score, hardware), SETTLED, excluded=False) is False, at
    assert found.moves == []
    for at in (20, 24, 28):
        assert found.observe(hw(at, 89, 89.92), SETTLED, excluded=False) is False, at
    assert found.observe(hw(32, 89, 89.91), SETTLED, excluded=False) is True
    assert found.moves == [
        {"t": minute(32).isoformat(), "from": 90, "to": 89, "reasons": [], "kind": "move"}
    ]
    assert found.points[-1]["global"] == 89


async def test_a_move_no_source_explains_with_the_application_pillar_changed_is_recorded_at_once(
    hass: HomeAssistant,
) -> None:
    """The application pillar moved (by less than any shown deduction): no wait, as before this round."""
    found = await fresh(hass)
    found.observe(hw(0, 90, 89.98), SETTLED, excluded=False)
    moved = replace(cycle(4, 89, CALM), hardware=89.98, application=89)
    assert found.observe(moved, SETTLED, excluded=False) is True
    assert [(m["from"], m["to"], m["reasons"], m["kind"]) for m in found.moves] == [
        (90, 89, [], "move")
    ]
