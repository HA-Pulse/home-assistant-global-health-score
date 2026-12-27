"""Q5 (v2.6.0b3): the history debounces moves caused only by CPU, RAM and I/O (3-1), an action that runs while a cycle
is computing still marks its move (3-6), and a rise because Home Assistant or an integration disabled a device is no
"rise by excluding" (3-9). Only the recording changes, never the score; the stored format stays `haghs-history/1`."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.exclusions import Exclusion
from custom_components.haghs.panel import history, history_entry, history_results
from custom_components.haghs.panel.action_log import DATA_ACTION_LOGS
from custom_components.haghs.panel.history_entry import EntryHistory
from custom_components.haghs.panel.history_moves import Cycle, Settling

ENTRY = "q5_entry"
T0 = datetime(2026, 12, 1, 12, 0, tzinfo=dt_util.UTC)
BOOT = T0 - timedelta(days=1)
SETTLED = Settling(boot=BOOT, window=timedelta(minutes=60))
CALM = {"cpu": (-1, None)}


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
        (
            move["kind"],
            move["t"],
            move["from"],
            move["to"],
            [reason["source"] for reason in move["reasons"]],
        )
        for move in found.moves
    ]


def started(found: Cycle, minutes: float) -> Cycle:
    return replace(found, started=T0 + timedelta(minutes=minutes))


def at(minutes: float) -> str:
    return (T0 + timedelta(minutes=minutes)).isoformat()


# --- 3-1 debounce ------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("source", ["cpu", "ram", "io"])
async def test_a_volatile_move_is_recorded_once_it_held_longer_than_10_minutes(
    hass: HomeAssistant, source: str
) -> None:
    """The move is recorded at the first cycle more than 10 minutes after its value began, with that cycle's score
    and reasons; another value starts the 10 minutes again (round 2, D) (RED on dev: every cycle with another score
    was a move at once)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, {source: (-1, None)}), SETTLED, excluded=False)
    assert found.observe(cycle(1, 89, {source: (-2, None)}), SETTLED, excluded=False) is False
    # 88 is another value: its own 10 minutes start at minute 6.
    assert found.observe(cycle(6, 88, {source: (-3, None)}), SETTLED, excluded=False) is False
    assert found.observe(cycle(12, 88, {source: (-3, None)}), SETTLED, excluded=False) is False
    # Exactly 10 minutes: not longer yet.
    assert found.observe(cycle(16, 88, {source: (-3, None)}), SETTLED, excluded=False) is False
    assert found.moves == []
    assert found.observe(cycle(17, 88, {source: (-3, None)}), SETTLED, excluded=False) is True
    assert summary(found) == [("move", at(17), 90, 88, [source])]
    assert found.moves[0]["reasons"][0]["before"] == -1
    assert found.moves[0]["reasons"][0]["after"] == -3
    assert [point["global"] for point in found.points] == [90, 88]
    assert found.runtime.pending_since is None


async def test_volatile_flips_back_within_10_minutes_record_nothing(hass: HomeAssistant) -> None:
    """A busy host flipping between 89 and 90 every minute for two hours records no move at all (RED on dev: one
    move per flip, the 500-move cap emptied the 30-day and year views in hours; /code-review 98b9717)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    for minute in range(1, 121):
        busy = minute % 2 == 1
        found.observe(
            cycle(minute, 89 if busy else 90, {"cpu": (-2, None)} if busy else CALM),
            SETTLED,
            excluded=False,
        )
    assert found.moves == []
    assert [point["global"] for point in found.points] == [90]
    # A cap or floor of the formula that comes along keeps the move volatile.
    found.observe(
        cycle(130, 89, {"cpu": (-2, None), "cap_100": (-1, None)}), SETTLED, excluded=False
    )
    found.observe(cycle(135, 90, CALM), SETTLED, excluded=False)
    assert found.moves == []


@pytest.mark.parametrize(
    "source",
    # b4: "integrations" left this list, it waits like load (tests/test_panel_history_b4.py pins it).
    ["zombies", "updates", "backup", "backup_missing", "repairs", "disk", "power"],
)
async def test_any_other_reason_also_mixed_with_load_is_recorded_at_once(
    hass: HomeAssistant, source: str
) -> None:
    """A pending volatile move, then a cycle whose reasons mix load with another source: recorded at once with both
    reasons, the pending one never on its own (RED on dev: the volatile move was recorded first)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    found.observe(cycle(1, 89, {"cpu": (-2, None)}), SETTLED, excluded=False)
    assert (
        found.observe(
            cycle(2, 84, {"cpu": (-2, None), source: (-5, 1)}),
            SETTLED,
            excluded=False,
        )
        is True
    )
    assert summary(found) == [("move", at(2), 90, 84, [source, "cpu"])]
    assert found.runtime.pending_since is None


@pytest.mark.parametrize(
    ("actions", "excluded", "kind"),
    [
        ([{"id": "a", "action": "ignore", "result": "ok"}], False, "exclusion"),
        ([], True, "exclusion"),
        ([{"id": "b", "action": "options", "result": "ok"}], False, "setting"),
    ],
)
async def test_user_actions_are_recorded_at_once_even_with_load_reasons(
    hass: HomeAssistant, actions: list[dict[str, Any]], excluded: bool, kind: str
) -> None:
    """An exclusion or a setting is a user action: recorded at once even when only load moved the deductions (RED on
    dev: the pending volatile fall before it was recorded on its own)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    found.observe(cycle(1, 89, {"cpu": (-2, None)}), SETTLED, excluded=False)
    found.observe(cycle(2, 91, {}), SETTLED, excluded=excluded, actions=actions)
    assert [(m["kind"], m["t"], m["from"], m["to"]) for m in found.moves] == [(kind, at(2), 90, 91)]


async def test_a_pending_volatile_move_survives_an_entry_reload(hass: HomeAssistant) -> None:
    """An entry reload (same Home Assistant start, same options) keeps the pending move in memory; it is recorded
    once it held longer than 10 minutes since it began (RED on dev: recorded at once)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    found.observe(cycle(1, 88, {"cpu": (-3, None)}), SETTLED, excluded=False)
    found.start(boot=BOOT, options="o1")
    assert found.observe(cycle(5, 88, {"cpu": (-3, None)}), SETTLED, excluded=False) is False
    assert found.observe(cycle(12, 88, {"cpu": (-3, None)}), SETTLED, excluded=False) is True
    assert summary(found) == [("move", at(12), 90, 88, ["cpu"])]


async def test_a_restart_drops_a_pending_volatile_move(hass: HomeAssistant, hass_storage) -> None:
    """The pending move lives in memory only: Home Assistant stops 3 minutes into it, and after the settling the
    score is back: one restart marker, no move (RED on dev: the fall was recorded before the restart and the return
    after it was a second move)."""
    found = await fresh(hass)
    found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
    found.observe(cycle(1, 88, {"cpu": (-3, None)}), SETTLED, excluded=False)
    found.observe(cycle(4, 88, {"cpu": (-3, None)}), SETTLED, excluded=False)
    await found.async_flush()
    stored = hass_storage[history_entry.history_key(ENTRY)]["data"]
    assert set(stored) == {
        "points",
        "moves",
        "baseline",
        "baseline_items",  # b5: the item lists of the last point, no pending either
        "baseline_measured",  # b5: the measured hardware components of the last point
        "boot",
        "options",
    }  # no pending in the store
    boot = T0 + timedelta(minutes=10)
    again = await fresh(hass, boot=boot)
    settling = Settling(boot=boot, window=timedelta(minutes=60))
    assert again.observe(cycle(71, 90, CALM), settling, excluded=False) is True
    assert summary(again) == [("restart", boot.isoformat(), 90, 90, [])]
    assert [point["global"] for point in again.points] == [90]
    assert again.runtime.pending_since is None


async def test_a_restart_with_a_volatile_difference_marks_the_restart_and_waits(
    hass: HomeAssistant,
) -> None:
    """After the settling the score differs by load only: the restart marker (equal for the history) and a pending
    move; it is recorded when it held longer than 10 minutes, a flip back records nothing (RED on dev: a normal move
    at once and no restart marker)."""
    for held in (True, False):
        hass.data.pop(history_entry.DATA_HISTORY, None)
        found = EntryHistory(hass, f"{ENTRY}_{held}")
        await found.async_load()
        found.start(boot=BOOT, options="o1")
        found.observe(cycle(0, 90, CALM), SETTLED, excluded=False)
        boot = T0 + timedelta(hours=2)
        found.start(boot=boot, options="o1")
        settling = Settling(boot=boot, window=timedelta(minutes=60))
        assert found.observe(cycle(181, 87, {"cpu": (-4, None)}), settling, excluded=False) is True
        assert summary(found) == [("restart", boot.isoformat(), 90, 90, [])]
        assert found.runtime.pending_since == T0 + timedelta(minutes=181)
        found.observe(
            cycle(186, 87 if held else 90, {"cpu": (-4, None)} if held else CALM),
            settling,
            excluded=False,
        )
        found.observe(
            cycle(192, 87 if held else 90, {"cpu": (-4, None)} if held else CALM),
            settling,
            excluded=False,
        )
        expected = [("restart", boot.isoformat(), 90, 90, [])]
        if held:
            expected.append(("move", at(192), 90, 87, ["cpu"]))
        assert summary(found) == expected, held


# --- 3-6 an action while a cycle is computing --------------------------------------------------------------------


@pytest.mark.parametrize(
    "logged_late", [False, True], ids=["logged-in-time", "logged-after-the-cycle"]
)
async def test_an_action_during_a_running_cycle_marks_its_move_once(
    hass: HomeAssistant, logged_late: bool
) -> None:
    """Ignore A at minute 1.5 while the cycle of minute 2 is computing (that cycle does not show it yet; with
    ``logged_late`` its record is not even in the log when that cycle ends). The next cycle shows the rise: "rise by
    excluding". Ignore B, logged while the cycle of minute 4 computes, marks its rise and not the next one: an action
    that came with a recorded move never marks another (RED on dev: the window started at the last result, after A;
    /code-review 704e4b7 and 44f6e54)."""
    found = await fresh(hass)
    first = {"id": "a", "ts": at(1.5), "action": "ignore", "target": "sensor.x", "result": "ok"}
    second = {"id": "b", "ts": at(3.9), "action": "ignore", "target": "sensor.y", "result": "ok"}
    log: list[dict[str, Any]] = []
    hass.data[DATA_ACTION_LOGS] = {ENTRY: Mock(entries=Mock(return_value=log))}
    coord = Mock(result_rev=0)
    # Each cycle starts 0.2 min before its result, the one of minute 2 at 1.2 (before A).
    steps = [
        (started(cycle(0, 86, {}), -0.2), []),
        (started(cycle(1, 86, {}), 0.8), []),
        (started(cycle(2, 86, {}), 1.2), [] if logged_late else [first]),
        (started(cycle(3, 90, {}), 2.8), [first]),
        (started(cycle(4, 93, {}), 3.8), [first, second]),
        (started(cycle(5, 97, {}), 4.8), [first, second]),
    ]
    with (
        patch.object(history, "settling_of", Mock(return_value=SETTLED)),
        patch.object(history, "excluded_now", Mock(return_value=False)),
    ):
        for rev, (step, entries) in enumerate(steps, start=1):
            log[:] = entries
            coord.result_rev = rev
            with patch.object(history, "cycle_of", Mock(return_value=step)):
                history._async_observe(hass, found, coord)
    assert [(m["kind"], m["from"], m["to"]) for m in found.moves] == [
        ("exclusion", 86, 90),
        ("exclusion", 90, 93),
        ("move", 93, 97),
    ]


# --- 3-9 a rise because Home Assistant or an integration disabled something -------------------------------------


async def test_only_a_device_or_entry_disabled_by_the_user_is_an_exclusion(
    hass: HomeAssistant,
) -> None:
    """The entities of a device that an integration disabled leave the counted set: that rise is a plain move, not
    "rise by excluding"; a device or config entry the user disabled still is one (RED on dev: every disabled device
    or entry counted as the user's)."""
    owner = MockConfigEntry(domain="test", data={})
    owner.add_to_hass(hass)
    off = MockConfigEntry(domain="test", data={}, disabled_by=ConfigEntryDisabler.USER)
    off.add_to_hass(hass)
    devices = dr.async_get(hass)
    entities = er.async_get(hass)

    def entity_on(
        name: str, entry: MockConfigEntry, disabled: dr.DeviceEntryDisabler | None
    ) -> str:
        device = devices.async_get_or_create(
            config_entry_id=entry.entry_id, identifiers={("test", name)}, name=name
        )
        devices.async_update_device(device.id, disabled_by=disabled)
        return entities.async_get_or_create(
            "sensor", "test", name, config_entry=entry, device_id=device.id
        ).entity_id

    by_integration = entity_on("plug", owner, dr.DeviceEntryDisabler.INTEGRATION)
    by_user = entity_on("lamp", owner, dr.DeviceEntryDisabler.USER)
    through_entry = entity_on("hub", off, dr.DeviceEntryDisabler.CONFIG_ENTRY)
    device_kind = Exclusion("disabled_device", disabled_by="device")
    entry_kind = Exclusion("disabled_config_entry", disabled_by="config_entry")
    coord = Mock(exclusions=Mock(find=Mock(return_value=device_kind)))
    assert history_results.excluded_now(hass, coord, by_integration) is False
    assert history_results.excluded_now(hass, coord, by_user) is True
    assert history_results.excluded_now(hass, coord, through_entry) is True
    coord.exclusions.find = Mock(return_value=entry_kind)
    assert history_results.excluded_now(hass, coord, through_entry) is True
    assert (
        history_results.excluded_now(hass, coord, by_integration) is False
    )  # its entry is not disabled

    # The whole way: the integration's device leaves the counted set and the score rises.
    found = await fresh(hass)
    coord = Mock(result_rev=0, exclusions=Mock(find=Mock(return_value=device_kind)))
    cycles = [replace(cycle(0, 86, {}), counted=frozenset({by_integration})), cycle(1, 90, {})]
    with (
        patch.object(history, "cycle_of", Mock(side_effect=cycles)),
        patch.object(history, "settling_of", Mock(return_value=SETTLED)),
    ):
        for rev in (1, 2):
            coord.result_rev = rev
            history._async_observe(hass, found, coord)
    assert [(m["kind"], m["from"], m["to"]) for m in found.moves] == [("move", 86, 90)]
