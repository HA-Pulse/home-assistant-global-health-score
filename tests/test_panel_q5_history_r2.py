"""Q5 correction round 2 (review on 55fa35e): an action is matched by the time its result was written, not by when it
started (C); only an action that classified a recorded move is used up by it (B); a pending load move waits 10
minutes for each new value (D)."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any
from unittest.mock import Mock, patch

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.haghs.panel import history, history_entry
from custom_components.haghs.panel.action_log import DATA_ACTION_LOGS, ActionLog
from custom_components.haghs.panel.history_entry import EntryHistory
from custom_components.haghs.panel.history_moves import Cycle, Settling

ENTRY = "q5_r2_entry"
T0 = datetime(2026, 12, 1, 12, 0, tzinfo=dt_util.UTC)
BOOT = T0 - timedelta(days=1)
SETTLED = Settling(boot=BOOT, window=timedelta(minutes=60))
CALM = {"cpu": (-1, None)}


def minute(value: float) -> datetime:
    return T0 + timedelta(minutes=value)


def cycle(
    minutes: float,
    score: int,
    deductions: dict[str, tuple[float, int | None]] | None = None,
    *,
    started: float | None = None,
) -> Cycle:
    found = Cycle(
        t=minute(minutes),
        score=score,
        hardware=100.0,
        application=score,
        deductions=deductions or {},
    )
    return found if started is None else replace(found, started=minute(started))


async def fresh(hass: HomeAssistant) -> EntryHistory:
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    found.start(boot=BOOT, options="o1")
    return found


async def run(
    hass: HomeAssistant, found: EntryHistory, log: Any, steps: list[Cycle]
) -> list[tuple[str, int, int]]:
    hass.data[DATA_ACTION_LOGS] = {ENTRY: log}
    coord = Mock(result_rev=0)
    with (
        patch.object(history, "settling_of", Mock(return_value=SETTLED)),
        patch.object(history, "excluded_now", Mock(return_value=False)),
    ):
        for rev, step in enumerate(steps, start=1):
            coord.result_rev = rev
            with patch.object(history, "cycle_of", Mock(return_value=step)):
                history._async_observe(hass, found, coord)
    return [(m["kind"], m["from"], m["to"]) for m in found.moves]


async def test_an_action_counts_from_when_its_result_was_written(hass: HomeAssistant) -> None:
    """Ignore started at minute 0.5 and its result was written at 1.5. A cycle that started at 1.0 (before the
    result) leaves the score unchanged: the Ignore stays for the next cycle, whose rise is "rise by excluding". A
    cycle that started at 1.6 (after the result) uses it up, moved or not (RED on 55fa35e: the window used the start
    time ``ts``, so the cycle that started at 1.0 used it up without showing it)."""
    expected = {
        1.0: [("exclusion", 86, 90), ("move", 90, 95)],
        1.6: [("move", 86, 90), ("move", 90, 95)],
    }
    for cycle_start, moves in expected.items():
        hass.data.pop(history_entry.DATA_HISTORY, None)
        found = await fresh(hass)
        ignore = {"id": "a", "ts": minute(0.5).isoformat(), "action": "ignore", "result": "ok"}
        log = Mock(entries=Mock(return_value=[ignore]), written_at={"a": minute(1.5)})
        steps = [
            cycle(0, 86, started=-0.2),
            cycle(2, 86, started=cycle_start),
            cycle(2.5, 90, started=2.2),
            cycle(3, 95, started=2.7),
        ]
        assert await run(hass, found, log, steps) == moves, cycle_start


async def test_the_action_log_notes_when_it_wrote_a_result_in_memory_only(
    hass: HomeAssistant, freezer: Any
) -> None:
    """`ActionLog.written_at`: the time this run wrote each entry's result (append, and a pending entry when it is
    resolved); never part of the stored entries (RED on 55fa35e: no such time)."""
    freezer.move_to("2026-12-01T12:00:00+00:00")
    log = ActionLog(hass, ENTRY)
    record = {
        "id": "x",
        "ts": "2026-12-01T11:59:00+00:00",
        "action": "start_backup",
        "target": None,
        "result": "pending",
    }
    log.append(record)
    assert log.written_at == {"x": dt_util.utcnow()}
    freezer.move_to("2026-12-01T12:05:00+00:00")
    assert log.resolve("x", "ok") is True
    assert log.written_at == {"x": dt_util.utcnow()}
    assert all("written_at" not in entry for entry in log.payload()["entries"])


async def test_an_action_a_recorded_fall_did_not_classify_still_marks_its_rise(
    hass: HomeAssistant,
) -> None:
    """Ignore written at 1.5 while the cycle that started at 1.2 computes; that cycle records an unrelated fall (a
    new zombie). The Ignore did not classify the fall, so the next cycle's rise is still "rise by excluding" (RED on
    55fa35e: every ok action of a recorded move was used up)."""
    found = await fresh(hass)
    ignore = {"id": "a", "ts": minute(1.4).isoformat(), "action": "ignore", "result": "ok"}
    log = Mock(entries=Mock(return_value=[ignore]), written_at={"a": minute(1.5)})
    steps = [
        cycle(1, 86, started=0.8),
        cycle(2, 80, {"zombies": (-6, 1)}, started=1.2),
        cycle(2.5, 85, started=2.2),
    ]
    assert await run(hass, found, log, steps) == [("move", 86, 80), ("exclusion", 80, 85)]


async def test_a_load_value_that_held_one_cycle_is_never_recorded(hass: HomeAssistant) -> None:
    """The load keeps the score away from 90 for half an hour, but no value holds for more than 10 minutes (89, 88,
    then 91 the other way, then 88 again): nothing is recorded; the last value is recorded once it held (RED on
    55fa35e: the timer ran from the first value, so a value that held one cycle was recorded)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    values = [(1, 89), (6, 88), (11, 89), (16, 91), (21, 88), (26, 89), (31, 88)]
    for at, score in values:
        assert (
            found.observe(cycle(at, score, {"cpu": (score - 91, None)}), SETTLED, excluded=False)
            is False
        ), at
    assert found.moves == []
    assert found.observe(cycle(42, 88, {"cpu": (-3, None)}), SETTLED, excluded=False) is True
    assert [(m["kind"], m["t"], m["from"], m["to"]) for m in found.moves] == [
        ("move", minute(42).isoformat(), 90, 88)
    ]
