"""The panel history (SPEC item 5, P3): moves with reasons, restart is no move, rise by excluding, settings, keep-alive,
limits, the store and its migration (`panel/history.py`)."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.haghs.checks import CHECKS
from custom_components.haghs.checks.stale import SETTLING_MAX
from custom_components.haghs.panel import history, history_entry, history_moves, history_results
from custom_components.haghs.panel.action_log import DATA_ACTION_LOGS
from custom_components.haghs.panel.history_entry import EntryHistory
from custom_components.haghs.panel.history_moves import Cycle, Settling
from custom_components.haghs.scoring import ScoreInputs
from tests.one_check import given_cycle

ENTRY = "history_entry"
T0 = datetime(2026, 12, 1, 12, 0, tzinfo=dt_util.UTC)
BOOT = T0 - timedelta(days=1)
SETTLED = Settling(boot=BOOT, window=timedelta(minutes=60))


def cycle(
    minutes: float,
    score: int,
    deductions: dict[str, tuple[float, int | None]] | None = None,
    *,
    hardware: float = 100.0,
    application: int | None = None,
) -> Cycle:
    return Cycle(
        t=T0 + timedelta(minutes=minutes),
        score=score,
        hardware=hardware,
        application=score if application is None else application,
        deductions=deductions or {},
    )


async def fresh(hass: HomeAssistant, *, boot: datetime = BOOT, options: str = "o1") -> EntryHistory:
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    found.start(boot=boot, options=options)
    return found


# --- Moves and their reasons -----------------------------------------------------------------------------------


async def test_the_first_result_is_a_point_not_a_move(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    assert found.observe(cycle(0, 95), SETTLED, excluded=False) is True
    assert found.moves == []
    assert found.points == [
        {"t": T0.isoformat(), "global": 95, "hardware": 100.0, "application": 95}
    ]


async def test_a_fall_is_a_move_with_its_reasons_per_source(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 95, {"updates": (-5, 1)}), SETTLED, excluded=False)
    found.observe(
        cycle(10, 86, {"updates": (-5, 1), "zombies": (-16, 9), "cap_99": (-1, None)}),
        SETTLED,
        excluded=False,
    )
    (move,) = found.moves
    assert move == {
        "t": (T0 + timedelta(minutes=10)).isoformat(),
        "from": 95,
        "to": 86,
        "reasons": [
            {
                "source": "zombies",
                "before": 0,
                "after": -16,
                "count_before": None,
                "count_after": 9,
            },
            {
                "source": "cap_99",
                "before": 0,
                "after": -1,
                "count_before": None,
                "count_after": None,
            },
        ],
        "kind": "move",
    }
    assert [point["global"] for point in found.points] == [95, 86]


async def test_an_equal_score_adds_nothing_until_the_daily_keep_alive(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 95), SETTLED, excluded=False)
    assert found.observe(cycle(60, 95, {"cpu": (-1.5, None)}), SETTLED, excluded=False) is False
    assert found.observe(cycle(24 * 60, 95), SETTLED, excluded=False) is True
    assert [point["t"] for point in found.points] == [
        T0.isoformat(),
        (T0 + timedelta(days=1)).isoformat(),
    ]
    assert found.moves == []


async def test_a_recalculation_alone_is_no_move(hass: HomeAssistant) -> None:
    """SPEC §14 decision 10: a recalculation with the same result changes nothing, logged or not."""
    found = await fresh(hass)
    found.observe(cycle(0, 95), SETTLED, excluded=False)
    recalc = [{"action": "recalculate", "result": "ok"}]
    assert found.observe(cycle(1, 95), SETTLED, excluded=False, actions=recalc) is False
    assert found.moves == []


# --- Kinds -----------------------------------------------------------------------------------------------------


async def test_a_rise_by_excluding_zombies_is_marked(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86, {"zombies": (-16, 9)}), SETTLED, excluded=False)
    found.observe(cycle(5, 89, {"zombies": (-11, 6)}), SETTLED, excluded=True)
    assert found.moves[-1]["kind"] == "exclusion"


@pytest.mark.parametrize("action", ["ignore", "disable"])
async def test_a_rise_after_ignore_or_disable_in_the_panel_is_marked(
    hass: HomeAssistant, action: str
) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    done = [{"action": action, "result": "ok"}]
    found.observe(cycle(5, 89), SETTLED, excluded=False, actions=done)
    assert found.moves[-1]["kind"] == "exclusion"


async def test_a_refused_action_or_a_fall_is_no_exclusion(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    found.observe(
        cycle(5, 89), SETTLED, excluded=False, actions=[{"action": "ignore", "result": "refused"}]
    )
    found.observe(cycle(10, 80), SETTLED, excluded=True)
    assert [move["kind"] for move in found.moves] == ["move", "move"]


async def test_entities_excluded_while_settling_still_mark_the_rise_that_ends_it(
    hass: HomeAssistant,
) -> None:
    """An update counted after the restart is excluded during the settling window: the cycle that ends the
    settling still sees it gone and marks the rise as excluding (RED: `gone` only compared with the cycle just
    before, so the move was a plain `move`; review round 1, finding 4d)."""
    from dataclasses import replace
    from unittest.mock import Mock, patch

    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    boot = T0 + timedelta(hours=2)
    found.start(boot=boot, options="o1")
    coord = Mock(result_rev=0)
    cycles = [
        replace(cycle(121, 80), counted=frozenset({"update.router"})),
        cycle(150, 80),  # the update was ignored meanwhile: no longer counted, still settling
        cycle(181, 90),  # the settling is over
    ]
    excluded_now = Mock(return_value=True)
    with (
        patch.object(history, "cycle_of", Mock(side_effect=cycles)),
        patch.object(history, "settling_of", Mock(return_value=Settling(boot, timedelta(hours=1)))),
        patch.object(history, "excluded_now", excluded_now),
    ):
        for rev in (1, 2, 3):
            coord.result_rev = rev
            history._async_observe(hass, found, coord)
    assert [(m["kind"], m["from"], m["to"]) for m in found.moves] == [("exclusion", 86, 90)]
    assert excluded_now.call_args.args[2] == "update.router"
    assert found.runtime.gone_while_settling == frozenset()


async def test_a_settings_change_marks_the_next_result_only(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    found.start(boot=BOOT, options="o2")  # the entry reloaded with other options
    found.observe(cycle(5, 80), SETTLED, excluded=False)
    found.start(boot=BOOT, options="o3")
    found.observe(cycle(10, 80), SETTLED, excluded=False)  # no move: the change is over
    found.observe(cycle(15, 70), SETTLED, excluded=False)
    assert [move["kind"] for move in found.moves] == ["setting", "move"]


async def test_an_options_change_in_the_panel_is_a_setting(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    found.observe(
        cycle(5, 90), SETTLED, excluded=False, actions=[{"action": "options", "result": "ok"}]
    )
    assert found.moves[-1]["kind"] == "setting"


# --- Restart ---------------------------------------------------------------------------------------------------


async def test_a_restart_with_an_equal_score_is_one_marker(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86, {"zombies": (-16, 9)}), SETTLED, excluded=False)
    boot = T0 + timedelta(hours=2)
    found.start(boot=boot, options="o1")
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    # Inside the zombie grace the zombies are not counted yet: held back, not recorded.
    assert found.observe(cycle(121, 100), settling, excluded=False) is False
    assert found.observe(cycle(170, 95, {"zombies": (-5, 3)}), settling, excluded=False) is False
    assert found.observe(cycle(181, 86, {"zombies": (-16, 9)}), settling, excluded=False) is True
    assert found.moves == [
        {"t": boot.isoformat(), "from": 86, "to": 86, "reasons": [], "kind": "restart"}
    ]
    assert len(found.points) == 1  # a restart marker is no point


async def test_a_restart_with_another_score_after_settling_is_a_normal_move(
    hass: HomeAssistant,
) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86, {"zombies": (-16, 9)}), SETTLED, excluded=False)
    boot = T0 + timedelta(hours=2)
    found.start(boot=boot, options="o1")
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    found.observe(
        cycle(185, 80, {"zombies": (-16, 9), "updates": (-10, 2)}), settling, excluded=False
    )
    (move,) = found.moves
    assert (move["kind"], move["from"], move["to"]) == ("move", 86, 80)
    assert [reason["source"] for reason in move["reasons"]] == ["updates"]


async def test_an_entry_reload_is_no_restart(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    found.start(boot=BOOT, options="o1")  # same Home Assistant start: a reload
    assert found.runtime.restart_pending is False
    found.observe(cycle(1, 80), SETTLED, excluded=False)
    assert found.moves[-1]["kind"] == "move"


async def test_a_restart_survives_a_reload_during_settling(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    boot = T0 + timedelta(hours=2)
    found.start(boot=boot, options="o1")
    found.start(boot=boot, options="o1")  # reload while settling
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    assert found.observe(cycle(125, 100), settling, excluded=False) is False
    found.observe(cycle(181, 86), settling, excluded=False)
    assert [move["kind"] for move in found.moves] == ["restart"]


async def test_the_first_point_of_a_fresh_history_waits_for_the_settling(
    hass: HomeAssistant,
) -> None:
    """The update to this version restarts Home Assistant and there is no history yet: the first point waits for
    the settling, so the end of the zombie grace is no move (RED: the first point was taken inside the grace;
    review round 2, item 1)."""
    boot = T0
    found = await fresh(hass, boot=boot)
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    assert found.observe(cycle(1, 100), settling, excluded=False) is False
    assert found.observe(cycle(30, 95, {"zombies": (-5, 3)}), settling, excluded=False) is False
    assert (found.points, found.moves) == ([], [])
    assert found.observe(cycle(61, 86, {"zombies": (-16, 9)}), settling, excluded=False) is True
    assert [point["global"] for point in found.points] == [86]
    assert found.moves == []


async def test_a_restart_marker_keeps_the_baseline_of_the_last_point(hass: HomeAssistant) -> None:
    """Equal score over a restart, but the deductions moved between sources: the marker adds no point, so the next
    move's reasons are measured from the last point (RED: the baseline was replaced without a point; review round
    2, 6a)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, {"zombies": (-10, 2)}), SETTLED, excluded=False)
    boot = T0 + timedelta(hours=2)
    found.start(boot=boot, options="o1")
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    shifted = {"zombies": (-5, 1), "updates": (-5, 1)}
    assert found.observe(cycle(181, 90, shifted), settling, excluded=False) is True
    assert [move["kind"] for move in found.moves] == ["restart"]
    found.observe(cycle(200, 95, {"zombies": (-5, 1)}), settling, excluded=False)
    move = found.moves[-1]
    assert (move["kind"], move["from"], move["to"]) == ("move", 90, 95)
    assert move["reasons"] == [
        {"source": "zombies", "before": -10, "after": -5, "count_before": 2, "count_after": 1}
    ]


async def test_actions_before_the_first_cycle_of_a_run_never_mark_a_move(
    hass: HomeAssistant, hass_storage
) -> None:
    """After a process restart the runtime is fresh: an Ignore logged before the restart (after the last stored
    point) does not make a later rise "rise by excluding"; one after the first cycle of this run does (RED: the
    stored point's time was used as "the cycle before"; review round 2, item 2)."""
    from unittest.mock import Mock, patch

    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    await found.async_flush()
    again = EntryHistory(hass, ENTRY)  # the next process
    await again.async_load()
    boot = T0 + timedelta(hours=1)
    again.start(boot=boot, options="o1")
    entries = [
        {
            "id": "a",
            "ts": (T0 + timedelta(minutes=30)).isoformat(),
            "action": "ignore",
            "result": "ok",
        },
        {
            "id": "b",
            "ts": (T0 + timedelta(minutes=200)).isoformat(),
            "action": "ignore",
            "result": "ok",
        },
    ]
    hass.data[DATA_ACTION_LOGS] = {ENTRY: Mock(entries=Mock(return_value=entries))}
    coord = Mock(result_rev=0)
    with (
        patch.object(history, "cycle_of", Mock(side_effect=[cycle(180, 90), cycle(210, 95)])),
        patch.object(history, "settling_of", Mock(return_value=Settling(boot, timedelta(hours=1)))),
        patch.object(history, "excluded_now", Mock(return_value=False)),
    ):
        for rev in (1, 2):
            coord.result_rev = rev
            history._async_observe(hass, again, coord)
    assert [(m["kind"], m["from"], m["to"]) for m in again.moves] == [
        ("move", 86, 90),
        ("exclusion", 90, 95),
    ]


async def test_a_failing_record_is_logged_and_the_next_cycle_records(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    """The broad except of `_async_observe`: an error while recording is logged with its traceback and never
    reaches the coordinator; the next result is recorded (review round 2, item 4)."""
    from unittest.mock import Mock, patch

    found = await fresh(hass)
    coord = Mock(result_rev=0)
    with (
        patch.object(history, "cycle_of", Mock(side_effect=[RuntimeError("boom"), cycle(5, 90)])),
        patch.object(history, "settling_of", Mock(return_value=SETTLED)),
        caplog.at_level(logging.ERROR),
    ):
        coord.result_rev = 1
        history._async_observe(hass, found, coord)
        assert found.points == []
        coord.result_rev = 2
        history._async_observe(hass, found, coord)
    (record,) = [r for r in caplog.records if "could not record a result" in r.getMessage()]
    assert record.levelno == logging.ERROR
    assert record.exc_info is not None
    assert isinstance(record.exc_info[1], RuntimeError)
    assert [point["global"] for point in found.points] == [90]


@pytest.mark.parametrize(
    ("data", "complete"),
    [
        pytest.param({"global_score": 80}, False, id="fallback"),
        pytest.param({"global_score": 80, "update_cycle_failed": True}, True, id="failed"),
        pytest.param({}, True, id="no-data"),
    ],
)
async def test_an_incomplete_cycle_is_not_recorded(
    hass: HomeAssistant, data: dict[str, Any], complete: bool
) -> None:
    """`cycle_of` gives None for a fallback, a failed or an empty result: no point, no move (review round 2,
    item 4)."""
    from unittest.mock import Mock, patch

    coord = Mock(
        data=data,
        score_inputs=ScoreInputs(complete=complete),
        cycle=given_cycle(),
        result_at=T0,
        result_started_at=None,
        result_rev=1,
    )
    assert history_results.cycle_of(coord) is None
    found = await fresh(hass)
    with patch.object(history, "settling_of", Mock(return_value=SETTLED)):
        history._async_observe(hass, found, coord)
    assert (found.points, found.moves) == ([], [])
    coord.data, coord.score_inputs, coord.result_rev = {"global_score": 80}, ScoreInputs(), 2
    assert history_results.cycle_of(coord) == Cycle(
        t=T0,
        score=80,
        hardware=100.0,
        application=100,
        deductions={},
        items={source: {} for source in history_moves.sources_with("named")},
        measured=frozenset({"hardware"}),
    )


def test_settling_windows_follow_the_options() -> None:
    from unittest.mock import Mock

    settings: dict[str, Any] = {"zombie_grace_minutes": 5, "battery_grace_minutes": 60}
    coord = Mock(settings=settings, checks=[check() for check in CHECKS], boot_time=BOOT)
    assert history_results.settling_of(coord) == Settling(BOOT, timedelta(hours=1))
    settings["stale_watch_labels"] = ["watch"]
    # The stale threshold (24 h) counts at most STALE_SETTLE_MAX (review round 1, finding 1).
    assert history_results.settling_of(coord).until == BOOT + timedelta(hours=1)
    settings.update(stale_watch_labels=[], battery_grace_minutes=0)
    assert history_results.settling_of(coord).window == timedelta(
        minutes=5
    )  # zombie grace and backup start grace


async def test_a_long_stale_threshold_holds_the_history_back_for_at_most_the_bound(
    hass: HomeAssistant,
) -> None:
    """Watch labels with a 720 h stale threshold: after a restart the history records again once the bound (the
    longest default grace, 60 min) is over, not after 30 days (RED: the window was the whole threshold)."""
    from unittest.mock import Mock

    boot = T0 + timedelta(hours=2)
    coord = Mock(
        settings={
            "zombie_grace_minutes": 5,
            "battery_grace_minutes": 0,
            "stale_watch_labels": ["watch"],
            "stale_threshold_hours": 720,
        },
        checks=[check() for check in CHECKS],
        boot_time=boot,
    )
    settling = history_results.settling_of(coord)
    assert SETTLING_MAX == timedelta(minutes=60)
    assert settling == Settling(boot, timedelta(minutes=60))
    found = await fresh(hass)
    found.observe(cycle(0, 86), SETTLED, excluded=False)
    found.start(boot=boot, options="o1")
    assert found.observe(cycle(150, 80), settling, excluded=False) is False  # inside the bound
    assert found.observe(cycle(181, 80), settling, excluded=False) is True
    assert found.observe(cycle(200, 75), settling, excluded=False) is True
    assert [(m["kind"], m["from"], m["to"]) for m in found.moves] == [
        ("move", 86, 80),
        ("move", 80, 75),
    ]


# --- Limits and the store --------------------------------------------------------------------------------------


async def test_newest_500_moves_and_nothing_older_than_365_days(hass: HomeAssistant) -> None:
    found = await fresh(hass)
    for n in range(520):
        found.observe(cycle(n, 50 + n % 2), SETTLED, excluded=False)
    assert len(found.moves) == history_entry.MAX_MOVES
    assert found.moves[-1]["t"] == (T0 + timedelta(minutes=519)).isoformat()
    found.observe(cycle(366 * 24 * 60, 70), SETTLED, excluded=False)
    assert [move["to"] for move in found.moves] == [70]
    assert len(found.points) == 1


async def test_the_history_is_saved_and_read_back(hass: HomeAssistant, hass_storage) -> None:
    found = await fresh(hass)
    found.observe(cycle(0, 95, {"updates": (-5, 1)}), SETTLED, excluded=False)
    found.observe(cycle(5, 90, {"updates": (-10, 2)}), SETTLED, excluded=False)
    await found.async_flush()
    stored = hass_storage[history_entry.history_key(ENTRY)]
    # b5: minor version 2 (the baseline keeps the item lists of the last point; reasons may carry names).
    assert (stored["version"], stored["minor_version"]) == (1, 2)
    assert stored["data"]["boot"] == BOOT.isoformat()
    again = EntryHistory(hass, ENTRY)
    await again.async_load()
    assert (again.points, again.moves) == (found.points, found.moves)
    again.start(boot=BOOT, options="o1")
    again.observe(cycle(10, 80, {"updates": (-10, 2), "repairs": (-5, 1)}), SETTLED, excluded=False)
    assert [r["source"] for r in again.moves[-1]["reasons"]] == ["repairs"]  # baseline kept


async def test_broken_entries_are_dropped_on_load(hass: HomeAssistant, hass_storage) -> None:
    good = {"t": T0.isoformat(), "global": 90, "hardware": 99.5, "application": 85}
    hass_storage[history_entry.history_key(ENTRY)] = {
        "version": 1,
        "minor_version": 1,
        "key": history_entry.history_key(ENTRY),
        "data": {
            "points": [good, {"t": "never", "global": 1}, "x"],
            "moves": [{"t": T0.isoformat(), "from": 1, "to": 2, "kind": "other", "reasons": []}],
        },
    }
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    assert (found.points, found.moves) == ([good], [])


async def test_a_history_of_a_newer_version_starts_empty_with_a_warning(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture
) -> None:
    hass_storage[history_entry.history_key(ENTRY)] = {
        "version": 2,
        "minor_version": 1,
        "key": history_entry.history_key(ENTRY),
        "data": {"points": [], "moves": []},
    }
    with caplog.at_level(logging.WARNING):
        found = EntryHistory(hass, ENTRY)
        await found.async_load()
    assert found.points == []
    assert "panel history could not be read" in caplog.text


@pytest.mark.parametrize(
    "stored",
    [
        pytest.param(
            {"version": 2, "minor_version": 1, "data": {"points": ["kept"], "moves": []}},
            id="newer-major",
        ),
        pytest.param({"version": 1, "minor_version": 1, "data": "damaged"}, id="not-a-dict"),
    ],
)
async def test_an_unreadable_history_is_never_written_over(
    hass: HomeAssistant, hass_storage, caplog: pytest.LogCaptureFixture, stored: dict[str, Any]
) -> None:
    """A failed load makes the history read-only for this run: no point, no save, the file as it was, and one
    warning (RED: the first cycle saved an empty history over it; review round 1, finding 3)."""
    from unittest.mock import Mock, patch

    key = history_entry.history_key(ENTRY)
    hass_storage[key] = {**stored, "key": key}
    original = {**hass_storage[key]}
    with caplog.at_level(logging.WARNING):
        found = await fresh(hass, options="o2")
        with patch.object(found._store, "async_delay_save", Mock(return_value=None)) as delayed:
            assert found.observe(cycle(0, 90), SETTLED, excluded=False) is False
            assert found.observe(cycle(5, 80), SETTLED, excluded=False) is False
            found.start(boot=BOOT + timedelta(hours=1), options="o3")
            await found.async_flush()
    delayed.assert_not_called()
    assert found.read_only is True
    assert (found.points, found.moves) == ([], [])
    # The panel learns it, so it does not announce a history that will not start in this run.
    assert history.history_payload(found, None, 7, T0)["read_only"] is True
    assert "read_only" not in history.history_payload(EntryHistory(hass, ENTRY), None, 7, T0)
    assert hass_storage[key] == original
    assert caplog.text.count("panel history could not be read") == 1


async def test_an_older_minor_version_is_migrated(hass: HomeAssistant, hass_storage) -> None:
    point = {"t": T0.isoformat(), "global": 90, "hardware": 99.5, "application": 85}
    hass_storage[history_entry.history_key(ENTRY)] = {
        "version": 1,
        "minor_version": 0,
        "key": history_entry.history_key(ENTRY),
        "data": {"points": [point], "moves": []},
    }
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    assert found.points == [point]


async def test_the_window_and_the_payload(hass: HomeAssistant) -> None:
    from unittest.mock import Mock

    found = await fresh(hass)
    found.observe(cycle(0, 95), SETTLED, excluded=False)
    found.observe(cycle(10 * 24 * 60, 90), SETTLED, excluded=False)
    now = T0 + timedelta(days=12)
    log = Mock()
    log.entries = Mock(
        return_value=[
            {
                "id": "a",
                "ts": T0.isoformat(),
                "action": "ignore",
                "target": "x",
                "result": "ok",
                "user_id": "u",
                "before": {"labels": []},
            },
            {"id": "b", "ts": now.isoformat(), "action": "disable", "target": "y", "result": "ok"},
        ]
    )
    payload = history.history_payload(found, log, 7, now)
    assert payload["format"] == "haghs-history/1"
    # The last point before the range comes along (review round 2, 6b): the line starts at the left edge.
    assert [point["global"] for point in payload["points"]] == [95, 90]
    assert [move["to"] for move in payload["moves"]] == [90]
    assert payload["actions"] == [
        {"id": "b", "ts": now.isoformat(), "action": "disable", "target": "y", "result": "ok"}
    ]
    assert len(history.history_payload(found, log, 30, now)["points"]) == 2


async def test_the_window_starts_with_the_last_point_before_it(hass: HomeAssistant) -> None:
    """Only the newest point before the range comes along, and moves stay inside the range (review round 2,
    6b)."""
    found = await fresh(hass)
    found.observe(cycle(0, 95), SETTLED, excluded=False)
    found.observe(cycle(2 * 24 * 60, 93), SETTLED, excluded=False)
    found.observe(cycle(10 * 24 * 60, 90), SETTLED, excluded=False)
    window = found.window(7, T0 + timedelta(days=12))
    assert [(point["t"], point["global"]) for point in window["points"]] == [
        ((T0 + timedelta(days=2)).isoformat(), 93),
        ((T0 + timedelta(days=10)).isoformat(), 90),
    ]
    assert [move["to"] for move in window["moves"]] == [90]
    assert [p["global"] for p in found.window(30, T0 + timedelta(days=12))["points"]] == [
        95,
        93,
        90,
    ]


async def test_report_history_has_the_d2_fields_or_none(hass: HomeAssistant) -> None:
    assert await history.async_report_history(hass, ENTRY, 30) is None
    found = await history_entry.async_get_history(hass, ENTRY)
    found.start(boot=BOOT, options="o1")
    now = dt_util.utcnow()
    found.observe(Cycle(now - timedelta(hours=2), 95, 100.0, 92, {}), SETTLED, excluded=False)
    found.observe(
        Cycle(now - timedelta(hours=1), 90, 100.0, 84, {"updates": (-5, 1)}),
        SETTLED,
        excluded=False,
    )
    report = await history.async_report_history(hass, ENTRY, 30)
    assert set(report) == {"points", "moves"}
    assert set(report["points"][0]) == {"t", "global", "hardware", "application"}
    assert set(report["moves"][0]) == {"t", "from", "to", "reasons", "kind"}
    assert set(report["moves"][0]["reasons"][0]) == {
        "source",
        "before",
        "after",
        "count_before",
        "count_after",
    }


def test_reasons_order_and_absent_sources() -> None:
    found: list[dict[str, Any]] = history_moves.reasons(
        {"zombies": (-20, 4), "cpu": (-1.5, None)}, {"zombies": (-20, 5), "updates": (-5, 1)}
    )
    assert [r["source"] for r in found] == ["updates", "cpu", "zombies"]
    assert found[1] == {
        "source": "cpu",
        "before": -1.5,
        "after": 0,
        "count_before": None,
        "count_after": None,
    }
