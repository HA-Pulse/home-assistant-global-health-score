"""Q5 correction round 1 (/code-review on 62890aa): an action is used up by the first complete cycle that ends after
it, also when that cycle left the score unchanged (only one logged while the last cycle was computing may mark the
next one), so a later load move stays debounced; a restart with an equal score starts no pending load move; the
coordinator reports when the cycle of its result started."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from unittest.mock import Mock, patch

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.haghs.panel import history, history_results
from custom_components.haghs.panel.action_log import DATA_ACTION_LOGS
from custom_components.haghs.panel.history_entry import EntryHistory
from custom_components.haghs.panel.history_moves import Cycle, Settling
from tests import panel_fixtures as pf

ENTRY = "q5_r1_entry"
T0 = datetime(2026, 12, 1, 12, 0, tzinfo=dt_util.UTC)
BOOT = T0 - timedelta(days=1)
SETTLED = Settling(boot=BOOT, window=timedelta(minutes=60))
CALM = {"cpu": (-1, None)}
BUSY = {"cpu": (-2, None)}


def cycle(minutes: float, score: int, deductions: dict[str, tuple[float, int | None]]) -> Cycle:
    return Cycle(
        t=T0 + timedelta(minutes=minutes),
        score=score,
        hardware=100.0,
        application=score,
        deductions=deductions,
    )


def at(minutes: float) -> str:
    return (T0 + timedelta(minutes=minutes)).isoformat()


async def fresh(hass: HomeAssistant, *, boot: datetime = BOOT) -> EntryHistory:
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    found.start(boot=boot, options="o1")
    return found


async def test_an_action_whose_cycle_left_the_score_unchanged_is_used_up(
    hass: HomeAssistant,
) -> None:
    """Ignore at minute 0.5; the cycle of minute 1 (the first to end after it) leaves the score unchanged, which
    uses the action up. A later rise by load alone is no "rise by excluding" and waits its 10 minutes like any load
    move (RED on 62890aa: the window reached back to the cycle before the last one, so the Ignore marked the load
    rise as an exclusion and it was recorded at once)."""
    found = await fresh(hass)
    ignore = {"id": "a", "ts": at(0.5), "action": "ignore", "target": "sensor.x", "result": "ok"}
    hass.data[DATA_ACTION_LOGS] = {ENTRY: Mock(entries=Mock(return_value=[ignore]))}
    coord = Mock(result_rev=0)
    steps = [cycle(0, 86, CALM), cycle(1, 86, CALM), cycle(2, 87, BUSY), cycle(6, 87, BUSY)]
    steps.append(cycle(13, 87, BUSY))
    with (
        patch.object(history, "settling_of", Mock(return_value=SETTLED)),
        patch.object(history, "excluded_now", Mock(return_value=False)),
    ):
        for rev, step in enumerate(steps, start=1):
            coord.result_rev = rev
            with patch.object(history, "cycle_of", Mock(return_value=step)):
                history._async_observe(hass, found, coord)
            if rev == 4:
                assert found.moves == []  # still waiting: the load move is debounced
    assert [(m["kind"], m["t"], m["from"], m["to"]) for m in found.moves] == [
        ("move", at(13), 86, 87)
    ]


async def test_a_restart_with_an_equal_score_starts_no_pending_load_move(
    hass: HomeAssistant,
) -> None:
    """After the settling the score is equal, only the load reasons shifted: the restart marker, nothing pending. A
    load move two minutes later waits its own 10 minutes (RED on 62890aa: the restart cycle started the pending
    move, so the later one was recorded after 9 minutes)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    boot = T0 + timedelta(hours=2)
    found.start(boot=boot, options="o1")
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    assert found.observe(cycle(181, 90, {"cpu": (-1.4, None)}), settling, excluded=False) is True
    assert [m["kind"] for m in found.moves] == ["restart"]
    found.observe(cycle(183, 89, BUSY), settling, excluded=False)
    assert found.observe(cycle(192, 89, BUSY), settling, excluded=False) is False
    assert [m["kind"] for m in found.moves] == ["restart"]
    assert found.observe(cycle(194, 89, BUSY), settling, excluded=False) is True
    assert [(m["kind"], m["t"]) for m in found.moves][-1] == ("move", at(194))
    assert found.runtime.pending_since is None


async def test_the_coordinator_reports_when_the_cycle_of_its_result_started(
    hass: HomeAssistant, freezer: Any
) -> None:
    """The history takes the start of a cycle from the coordinator (`result_started_at`, set when the complete
    result is taken over); it is never later than the result itself (RED on 62890aa: no start was known)."""
    freezer.move_to("2026-12-09T09:00:00+00:00")
    coord = await pf._instance(hass, healthy=3)
    await pf.cycle(coord, cpu=0.0)
    found = history_results.cycle_of(coord)
    assert found is not None
    assert found.started == coord.result_started_at
    assert isinstance(found.started, datetime)
    assert found.started <= found.t
