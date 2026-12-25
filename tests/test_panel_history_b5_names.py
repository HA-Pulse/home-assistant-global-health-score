"""b5: the history names what changed. A reason of a source that lists what it counts (zombies, failed integrations,
counted updates, repairs, watched stale entities) carries ``added`` and ``removed`` (at most three display names each)
with their full counts, against the item lists kept with the last point (``baseline_items``, store minor version 2).
An unknown side gives no names; older moves stay valid; the score, the moves, their kinds and the debounce stay as
they are (the history only reads the result)."""

from __future__ import annotations

import hashlib
import json
from dataclasses import replace
from datetime import timedelta
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.panel import history
from custom_components.haghs.panel.history import Cycle, EntryHistory
from tests.test_panel_actions_api import _setup, measured  # noqa: F401 (measured: the PSI/disk fixture)
from tests.test_panel_history_b4 import PINNED, _failed_entry, _pins
from tests.test_panel_q5_history import ENTRY, SETTLED, T0, cycle, fresh

TUYA = {"tuya: Tuya": "Tuya"}
FAILED = {"integrations": (-5.0, 1)}


def named(
    minutes: float,
    score: int,
    deductions: dict[str, tuple[float, int | None]],
    items: dict[str, dict[str, str]],
) -> Cycle:
    return replace(cycle(minutes, score, deductions), items=items)


def without_names(moves: list[dict[str, Any]]) -> list[dict[str, Any]]:
    names = {"added", "added_count", "added_keys", "removed", "removed_count", "removed_keys"}
    return [
        {
            **move,
            "reasons": [{k: v for k, v in r.items() if k not in names} for r in move["reasons"]],
        }
        for move in moves
    ]


# --- The reasons ---------------------------------------------------------------------------------------------------


def test_a_reason_names_what_came_and_went_sorted_and_capped() -> None:
    """Up to three names per direction, sorted by name, the counts complete (RED on dev: `reasons` takes no item
    lists)."""
    before = {"zombies": (-10.0, 3)}
    after = {"zombies": (-12.0, 5)}
    items_before = {"zombies": {"light.a": "Alpha", "light.b": "bravo", "light.gone": "Gone"}}
    items_after = {
        "zombies": {
            "light.a": "Alpha",
            "light.b": "bravo",
            "light.z": "Zulu",
            "light.c": "charlie",
            "light.d": "Delta",
            "light.e": "echo",
        }
    }
    (reason,) = history.reasons(before, after, items_before, items_after)
    assert reason == {
        "source": "zombies",
        "before": -10.0,
        "after": -12.0,
        "count_before": 3,
        "count_after": 5,
        "added": ["charlie", "Delta", "echo"],
        "added_keys": ["light.c", "light.d", "light.e"],
        "added_count": 4,
        "removed": ["Gone"],
        "removed_keys": ["light.gone"],
        "removed_count": 1,
    }
    assert history.NAMES_CAP == 3


@pytest.mark.parametrize(
    ("items_before", "items_after"),
    [
        pytest.param(None, {"integrations": TUYA}, id="before-unknown"),
        pytest.param({"integrations": {}}, None, id="after-unknown"),
        pytest.param({"zombies": {}}, {"integrations": TUYA}, id="other-source-known"),
    ],
)
def test_an_unknown_side_gives_no_names(
    items_before: dict[str, dict[str, str]] | None, items_after: dict[str, dict[str, str]] | None
) -> None:
    (reason,) = history.reasons({}, FAILED, items_before, items_after)
    assert set(reason) == {"source", "before", "after", "count_before", "count_after"}


def test_a_reason_without_a_change_of_items_has_no_names() -> None:
    """The points move with the same items (the zombie denominator grew): the reason stays, without names."""
    items = {"zombies": {"light.a": "Alpha"}}
    (reason,) = history.reasons({"zombies": (-10.0, 1)}, {"zombies": (-8.0, 1)}, items, items)
    assert "added" not in reason
    assert "removed" not in reason
    # A source that did not move is no reason, whatever its items did.
    assert (
        history.reasons(
            {"zombies": (-10.0, 1)},
            {"zombies": (-10.0, 1)},
            items,
            {"zombies": {"light.b": "Bravo"}},
        )
        == []
    )


def test_points_that_move_between_zombies_and_their_integration_are_no_new_failure() -> None:
    """v2.6.1: the zombies of a failed integration cover its points, so it has a count without a deduction."""
    items = {"integrations": TUYA}
    (reason,) = history.reasons({}, FAILED, items, items)
    assert (reason["count_before"], reason["count_after"]) == (1, 1)
    (reason,) = history.reasons(FAILED, {}, items, items)
    assert (reason["count_before"], reason["count_after"]) == (1, 1)
    assert "added" not in reason
    assert "removed" not in reason
    (reason,) = history.reasons(FAILED, {}, items, {"integrations": {}})
    assert (reason["count_after"], reason["removed_count"]) == (None, 1)


def test_ignoring_a_restart_is_a_rise_by_excluding() -> None:
    assert "ignore_restart" in history._EXCLUDING_ACTIONS


# --- Recording -----------------------------------------------------------------------------------------------------


async def test_a_failed_integration_and_its_return_are_named(hass: HomeAssistant) -> None:
    """The move after the debounce names the integration, the move back names it as removed (RED on dev: no names;
    `Cycle` has no items)."""
    found = await fresh(hass)
    found.observe(named(0, 90, {}, {"integrations": {}}), SETTLED, excluded=False)
    assert (
        found.observe(named(1, 85, FAILED, {"integrations": TUYA}), SETTLED, excluded=False)
        is False
    )
    assert (
        found.observe(named(12, 85, FAILED, {"integrations": TUYA}), SETTLED, excluded=False)
        is True
    )
    assert found.moves[-1]["reasons"] == [
        {
            "source": "integrations",
            "before": 0,
            "after": -5.0,
            "count_before": None,
            "count_after": 1,
            "added": ["Tuya"],
            "added_keys": ["tuya: Tuya"],
            "added_count": 1,
        }
    ]
    found.observe(named(20, 90, {}, {"integrations": {}}), SETTLED, excluded=False)
    assert found.observe(named(31, 90, {}, {"integrations": {}}), SETTLED, excluded=False) is True
    (back,) = found.moves[-1]["reasons"]
    assert (back["removed"], back["removed_count"], "added" in back) == (["Tuya"], 1, False)


async def test_names_change_neither_the_moves_nor_the_debounce(hass: HomeAssistant) -> None:
    """The same cycles with and without item lists give the same points, moves, kinds and pending state; only the
    names differ (RED on dev: `Cycle` has no items)."""
    script = [
        (0, 90, {}, {"integrations": {}, "zombies": {}}),
        (1, 85, FAILED, {"integrations": TUYA, "zombies": {}}),
        (5, 90, {}, {"integrations": {}, "zombies": {}}),  # back within 10 minutes: nothing
        (6, 85, FAILED, {"integrations": TUYA, "zombies": {}}),
        (17, 85, FAILED, {"integrations": TUYA, "zombies": {}}),  # held: recorded
        (
            18,
            75,
            {**FAILED, "zombies": (-10.0, 1)},
            {"integrations": TUYA, "zombies": {"a.b": "B"}},
        ),
        (19, 85, FAILED, {"integrations": TUYA, "zombies": {}}),
    ]
    plain = EntryHistory(hass, "plain")
    await plain.async_load()
    plain.start(boot=SETTLED.boot, options="o1")
    names = await fresh(hass)
    for minutes, score, deductions, items in script:
        assert plain.observe(cycle(minutes, score, deductions), SETTLED, excluded=False) == (
            names.observe(named(minutes, score, deductions, items), SETTLED, excluded=False)
        )
        assert plain.runtime.pending_since == names.runtime.pending_since
    assert names.points == plain.points
    assert without_names(names.moves) == plain.moves
    assert [m["kind"] for m in names.moves] == ["move", "move", "move"]
    assert [r.get("added") for r in names.moves[1]["reasons"]] == [["B"]]
    assert [r.get("removed") for r in names.moves[2]["reasons"]] == [["B"]]


async def test_the_baseline_keeps_the_items_of_the_last_point_and_saves_them(
    hass: HomeAssistant, hass_storage
) -> None:
    """Saved with the baseline (sorted), read back after a restart: the first move after it is named."""
    found = await fresh(hass)
    found.observe(
        named(0, 90, {}, {"integrations": {}, "zombies": {"b.z": "Zed", "a.y": "Why"}}),
        SETTLED,
        excluded=False,
    )
    await found.async_flush()
    stored = hass_storage[history.history_key(ENTRY)]
    assert stored["minor_version"] == 2
    assert stored["data"]["baseline_items"] == {
        "integrations": {},
        "zombies": {"a.y": "Why", "b.z": "Zed"},
    }
    again = EntryHistory(hass, ENTRY)
    await again.async_load()
    again.start(boot=SETTLED.boot, options="o1")
    assert again.observe(
        named(5, 80, {"zombies": (-10.0, 1)}, {"integrations": {}, "zombies": {"a.y": "Why"}}),
        SETTLED,
        excluded=False,
    )
    (reason,) = again.moves[-1]["reasons"]
    assert (reason["removed"], reason["removed_count"]) == (["Zed"], 1)


async def test_a_source_above_the_baseline_cap_is_not_kept(hass: HomeAssistant) -> None:
    """More than `BASELINE_ITEMS_CAP` items at the last point: not kept, so the next reason of it has no names;
    the move itself is recorded as before."""
    many = {
        f"light.l{index:03d}": f"Light {index}" for index in range(history.BASELINE_ITEMS_CAP + 1)
    }
    assert history.BASELINE_ITEMS_CAP == 100
    found = await fresh(hass)
    found.observe(
        named(0, 80, {"zombies": (-10.0, 101)}, {"zombies": many}), SETTLED, excluded=False
    )
    assert found._data()["baseline_items"] == {}
    fewer = dict(list(many.items())[:100])
    assert found.observe(
        named(5, 81, {"zombies": (-9.0, 100)}, {"zombies": fewer}), SETTLED, excluded=False
    )
    (reason,) = found.moves[-1]["reasons"]
    assert "removed" not in reason
    # 100 items are kept: the next reason names what went.
    assert found._data()["baseline_items"] == {"zombies": fewer}
    assert found.observe(
        named(10, 82, {"zombies": (-8.0, 99)}, {"zombies": dict(list(fewer.items())[1:])}),
        SETTLED,
        excluded=False,
    )
    assert found.moves[-1]["reasons"][0]["removed"] == ["Light 0"]


# --- The store: migration and validation -----------------------------------------------------------------------------

OLD_MOVE = {
    "t": T0.isoformat(),
    "from": 90,
    "to": 85,
    "kind": "move",
    "reasons": [
        {"source": "integrations", "before": 0, "after": -5, "count_before": None, "count_after": 1}
    ],
}


async def test_a_minor_1_store_is_migrated_and_its_moves_stay(
    hass: HomeAssistant, hass_storage
) -> None:
    """A b4 store (minor 1, no item lists): the moves stay as they were; the first move after the update has no
    names (the items of the last point are unknown), the point it records starts them; saved as minor 2 (RED on
    dev: minor 1, no baseline items)."""
    point = {"t": T0.isoformat(), "global": 85, "hardware": 100.0, "application": 85}
    key = history.history_key(ENTRY)
    hass_storage[key] = {
        "version": 1,
        "minor_version": 1,
        "key": key,
        "data": {
            "points": [point],
            "moves": [OLD_MOVE],
            "baseline": [{"source": "integrations", "points": -5, "count": 1}],
            "boot": SETTLED.boot.isoformat(),
            "options": "o1",
        },
    }
    found = await fresh(hass)
    assert found.read_only is False
    assert found.moves == [OLD_MOVE]
    assert found._baseline_items == {}
    assert hass_storage[key]["minor_version"] == 2  # Home Assistant saves the migrated file
    assert found.observe(named(30, 90, {}, {"integrations": {}}), SETTLED, excluded=False) is False
    assert found.observe(named(41, 90, {}, {"integrations": {}}), SETTLED, excluded=False) is True
    assert found.moves[-1]["reasons"] == [
        {"source": "integrations", "before": -5, "after": 0, "count_before": 1, "count_after": None}
    ]
    assert (
        found.observe(named(42, 85, FAILED, {"integrations": TUYA}), SETTLED, excluded=False)
        is False
    )
    assert (
        found.observe(named(53, 85, FAILED, {"integrations": TUYA}), SETTLED, excluded=False)
        is True
    )
    assert found.moves[-1]["reasons"][0]["added"] == ["Tuya"]
    await found.async_flush()
    assert hass_storage[key]["minor_version"] == 2
    assert hass_storage[key]["data"]["moves"][0] == OLD_MOVE


def test_a_move_is_valid_with_and_without_names() -> None:
    with_names = {
        **OLD_MOVE,
        "reasons": [{**OLD_MOVE["reasons"][0], "added": ["Tuya"], "added_count": 1}],
    }
    assert history._valid_move(OLD_MOVE) is True
    assert history._valid_move(with_names) is True


async def test_malformed_names_are_dropped_and_the_reason_stays(
    hass: HomeAssistant, hass_storage
) -> None:
    """Names that are no list of at most three strings with a count at least as large are left out on load; the
    reason, the move and the well-formed names stay."""
    base = OLD_MOVE["reasons"][0]
    good = {**base, "added": ["Tuya"], "added_count": 2, "removed": ["Hue"], "removed_count": 1}
    bad = [
        {**base, "added": "Tuya", "added_count": 1},
        {**base, "added": ["a", "b", "c", "d"], "added_count": 4},
        {**base, "added": ["a", "b"], "added_count": 1},
        {**base, "added": [1], "added_count": 1},
        {**base, "added": ["Tuya"]},
        {**base, "removed_count": 2},
        {**base, "removed": ["Hue"], "removed_count": True},
    ]
    key = history.history_key(ENTRY)
    hass_storage[key] = {
        "version": 1,
        "minor_version": 2,
        "key": key,
        "data": {
            "points": [],
            "moves": [{**OLD_MOVE, "reasons": [good, *bad]}],
            "baseline": [],
            "baseline_items": {"zombies": {"a": 1}, "integrations": TUYA, "cpu": {}},
        },
    }
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    (move,) = found.moves
    assert move["reasons"] == [good, *[base] * len(bad)]
    assert found._baseline_items == {"integrations": TUYA}


async def test_malformed_item_keys_are_dropped_and_the_names_stay(
    hass: HomeAssistant, hass_storage
) -> None:
    """Item keys (b5: the panel pairs short outages by them) that are no list of strings as long as the names are left
    out on load, alone: the names, their count and the reason stay (the panel then pairs by name); keys of names that
    are dropped go with them."""
    base = OLD_MOVE["reasons"][0]
    good = {
        **base,
        "added": ["Home", "Home"],
        "added_keys": ["e_met", "e_solar"],
        "added_count": 2,
        "removed": ["Hue"],
        "removed_keys": ["e_hue"],
        "removed_count": 1,
    }
    named_only = {**base, "added": ["Home"], "added_count": 1}
    bad_keys = [
        {**named_only, "added_keys": "e_met"},
        {**named_only, "added_keys": ["e_met", "e_solar"]},
        {**named_only, "added_keys": []},
        {**named_only, "added_keys": [1]},
    ]
    keys_without_names = {**base, "added": "Home", "added_keys": ["e_met"], "added_count": 1}
    swap = {
        "source": "integrations",
        "before": -5,
        "after": -5,
        "count_before": 1,
        "count_after": 1,
        "added": ["Home"],
        "added_keys": ["e_solar", "e_met"],
        "added_count": 1,
    }
    key = history.history_key(ENTRY)
    hass_storage[key] = {
        "version": 1,
        "minor_version": 2,
        "key": key,
        "data": {
            "points": [],
            "moves": [
                {**OLD_MOVE, "reasons": [good, *bad_keys, keys_without_names], "swaps": [swap]}
            ],
            "baseline": [],
        },
    }
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    (move,) = found.moves
    assert move["reasons"] == [good, *[named_only] * len(bad_keys), base]
    assert move["swaps"] == [{k: v for k, v in swap.items() if k != "added_keys"}]


# --- Reading the names from the result -------------------------------------------------------------------------------


def _coord(hass: HomeAssistant, **data: Any) -> Mock:
    return Mock(
        hass=hass,
        data={"pending_updates": [], **data},
        cycle_zombies={},
        cycle_updates={},
        cycle_failed_entries={},
    )


async def test_the_names_come_from_the_result_read_only(hass: HomeAssistant) -> None:
    """Friendly names (else the ID, never the registry's name alone), an update with its offered version, an integration
    entry's title (else its domain), a repair raw as "domain/issue_id" (the panel formats it; RED on dev: no
    `items_of`)."""
    hass.states.async_set("light.kitchen", "unavailable", {"friendly_name": "Kitchen light"})
    er.async_get(hass).async_get_or_create(
        "sensor", "test", "uid_porch", suggested_object_id="porch", original_name="Porch sensor"
    )
    hass.states.async_set(
        "update.core", "on", {"friendly_name": "Core", "latest_version": "2026.12.3"}
    )
    hass.states.async_set("update.zha", "on", {"friendly_name": "ZHA"})
    hass.states.async_set("sensor.meter", "1", {"friendly_name": "Meter"})
    coord = _coord(
        hass,
        zombie_count=3,
        integration_unhealthy_count=2,
        repairs=["zha/old_firmware"],
        repair_count=1,
        stale_watch_entities=["sensor.meter"],
        stale_watch_count=1,
        score_deductions=[
            {"source": "updates", "pillar": "application", "points": -10, "count": 2}
        ],
    )
    coord.cycle_zombies = {"light.kitchen": {}, "sensor.porch": {}, "switch.gone": {}}
    coord.cycle_updates = {"update.core": True, "update.zha": True, "update.waiting": False}
    coord.cycle_failed_entries = {"e_mqtt": "Mosquitto broker", "e_zha": "zha"}
    assert history.items_of(coord) == {
        "zombies": {
            "light.kitchen": "Kitchen light",
            "sensor.porch": "sensor.porch",
            "switch.gone": "switch.gone",
        },
        "updates": {"update.core": "Core 2026.12.3", "update.zha": "ZHA"},
        "integrations": {"e_mqtt": "Mosquitto broker", "e_zha": "zha"},
        "repairs": {"zha/old_firmware": "zha/old_firmware"},
        "stale": {"sensor.meter": "Meter"},
    }


async def test_a_capped_list_is_unknown_never_partial(hass: HomeAssistant) -> None:
    """A list shorter than its count (the attributes cap theirs at 50 or 100) is left out; so is a result without
    its update list."""
    coord = _coord(
        hass,
        zombie_count=2,
        integration_unhealthy_count=51,
        repairs=["a/b"],
        repair_count=60,
        stale_watch_entities=[],
        stale_watch_count=101,
    )
    coord.cycle_zombies = {"light.kitchen": {}}
    coord.cycle_failed_entries = {"e_a": "A"}
    assert history.items_of(coord) == {"updates": {}}
    # Counted updates that do not match the `updates` deduction's count: unknown.
    coord.cycle_updates = {"update.core": True}
    assert history.items_of(coord) == {}
    coord.data["score_deductions"] = [{"source": "updates", "points": -5, "count": 1}]
    assert history.items_of(coord) == {"updates": {"update.core": "update.core"}}
    coord.data.pop("pending_updates")
    assert history.items_of(coord) == {}


async def test_a_failure_reading_names_still_records_the_cycle(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The names are a help: when reading them fails, the cycle is taken without them. The first failure in a run
    warns with the traceback, a repeat logs at DEBUG only."""
    monkeypatch.setattr(history, "_NAMES_FAILED", set())
    caplog.set_level("DEBUG", logger="custom_components.haghs.panel.history")
    coord = Mock(
        data={"global_score": 80},
        score_inputs=Mock(complete=True, hardware=100.0),
        cycle_zombies={},
        cycle_updates={},
        result_at=T0,
        result_started_at=None,
    )
    message = "HAGHS: The panel history could not read the names of a result; this move is recorded without names"
    with patch.object(history, "items_of", Mock(side_effect=RuntimeError("boom"))):
        found = history.cycle_of(coord)
        again = history.cycle_of(coord)
    assert found == Cycle(t=T0, score=80, hardware=100.0, application=100, deductions={})
    assert found.items == {}
    assert again == found
    assert again.items == {}
    logged = [r for r in caplog.records if r.getMessage() == message]
    assert [r.levelname for r in logged] == ["WARNING", "DEBUG"]
    assert all(r.exc_info is not None and isinstance(r.exc_info[1], RuntimeError) for r in logged)


# --- A real entry: the score and its attributes stay, the move is named ------------------------------------------------

# sha256 of every sensor's attributes (JSON, sorted keys) in this scenario, captured on dev 889cb8f.
ATTRIBUTES_DEV = {
    "healthy": "b731728fd5020a426809e82b5cb5ddb3e1204284c140deada00e8bc0a72b8bdd",
    "failed": "150d2406ba6d6c7ab6ac45750fd5aae5a9efbed7a87f3bf3035e0afc567c467b",
}


def _attributes_hash(hass: HomeAssistant) -> str:
    found = {
        entity_id: dict(state.attributes)
        for entity_id in sorted(hass.states.async_entity_ids("sensor"))
        if (state := hass.states.get(entity_id)) is not None
    }
    return hashlib.sha256(json.dumps(found, sort_keys=True, default=str).encode()).hexdigest()


async def test_a_real_failed_entry_is_named_and_the_score_stays(
    hass: HomeAssistant,
    freezer,
    measured: None,  # noqa: F811
) -> None:
    """The b4 scenario (an MQTT entry fails): the score, the sensor and the pinned attributes as captured on dev,
    the history waits 10 minutes as before and names the entry by its title (RED on dev: no names)."""
    freezer.move_to("2026-12-01T12:00:00+00:00")
    entry = await _setup(hass)
    coord = entry.runtime_data
    found, stop = await history.async_follow(hass, entry, coord)
    assert _pins(coord.data) == PINNED["healthy"]
    assert _attributes_hash(hass) == ATTRIBUTES_DEV["healthy"]
    assert coord.cycle_failed_entries == {}
    failed_entry: MockConfigEntry = _failed_entry(hass)
    try:
        freezer.tick(timedelta(minutes=1))
        await coord.async_refresh()
        await hass.async_block_till_done()
        assert _pins(coord.data) == PINNED["failed"]
        # Every sensor's attributes byte for byte as captured on dev 889cb8f (the counted entries are no attribute).
        assert _attributes_hash(hass) == ATTRIBUTES_DEV["failed"]
        assert found.moves == []
        freezer.tick(timedelta(minutes=11))
        await coord.async_refresh()
        await hass.async_block_till_done()
        (move,) = found.moves
        assert (move["kind"], move["from"], move["to"]) == ("move", 88, 85)
        (reason,) = move["reasons"]
        assert (reason["source"], reason["added"], reason["added_count"]) == (
            "integrations",
            ["Mosquitto broker"],
            1,
        )
        state = hass.states.get("sensor.system_ha_global_health_score")
        assert state is not None
        assert state.state == "85"
        assert state.attributes["score_deductions"] == PINNED["failed"]["score_deductions"]
        assert coord.cycle_failed_entries == {failed_entry.entry_id: "Mosquitto broker"}
        # Back: the move names the entry as removed.
        object.__setattr__(failed_entry, "state", ConfigEntryState.LOADED)
        freezer.tick(timedelta(minutes=1))
        await coord.async_refresh()
        freezer.tick(timedelta(minutes=11))
        await coord.async_refresh()
        await hass.async_block_till_done()
        assert [m["to"] for m in found.moves] == [85, 88]
        assert found.moves[-1]["reasons"][0]["removed"] == ["Mosquitto broker"]
    finally:
        object.__setattr__(failed_entry, "state", ConfigEntryState.NOT_LOADED)
        stop()


async def test_the_export_leaves_the_names_out(hass: HomeAssistant) -> None:
    """The report takes only the `haghs-history/1` reason fields: no name reaches an export (anonymized or not)."""
    from custom_components.haghs.panel import export

    found = await fresh(hass)
    found.observe(named(0, 90, {}, {"zombies": {}}), SETTLED, excluded=False)
    found.observe(
        named(5, 80, {"zombies": (-10.0, 1)}, {"zombies": {"light.k": "Kitchen light"}}),
        SETTLED,
        excluded=False,
    )
    window = found.window(30, T0 + timedelta(hours=1))
    assert window["moves"][0]["reasons"][0]["added"] == ["Kitchen light"]
    kept = export._history_fields(window)
    assert kept["moves"][0]["reasons"] == [
        {"source": "zombies", "before": 0, "after": -10.0, "count_before": None, "count_after": 1}
    ]
    assert "Kitchen light" not in str(kept)


async def test_the_export_leaves_the_item_keys_out(hass: HomeAssistant) -> None:
    """The item keys go to the panel with the names (the window keeps them) but never into an export: the report takes
    only the `haghs-history/1` reason fields and no swaps."""
    from custom_components.haghs.panel import export

    found = await fresh(hass)
    found.observe(
        named(0, 90, {}, {"zombies": {"light.k": "Kitchen light"}}), SETTLED, excluded=False
    )
    found.observe(
        named(5, 80, {"zombies": (-10.0, 1)}, {"zombies": {"light.h": "Hall light"}}),
        SETTLED,
        excluded=False,
    )
    window = found.window(30, T0 + timedelta(hours=1))
    (reason,) = window["moves"][0]["reasons"]
    assert (reason["added_keys"], reason["removed_keys"]) == (["light.h"], ["light.k"])
    kept = export._history_fields(window)
    assert kept["moves"][0]["reasons"] == [
        {"source": "zombies", "before": 0, "after": -10.0, "count_before": 1, "count_after": 1}
    ]
    assert "light.h" not in str(kept)
    assert "light.k" not in str(kept)
    assert "_keys" not in str(kept)


async def test_a_renamed_failed_entry_stays_the_same_item(hass: HomeAssistant) -> None:
    """Failed entries are keyed by entry ID: a renamed entry is not named as gone and back, a new one is (RED on
    dev: no `items_of`)."""
    coord = _coord(hass, integration_unhealthy_count=1)
    coord.cycle_failed_entries = {"e_tuya": "Tuya"}
    before = history.items_of(coord)["integrations"]
    coord.data["integration_unhealthy_count"] = 2
    coord.cycle_failed_entries = {"e_tuya": "Tuya garden", "e_zha": "ZHA"}
    after = history.items_of(coord)["integrations"]
    (reason,) = history.reasons(
        {"integrations": (-5.0, 1)},
        {"integrations": (-10.0, 2)},
        {"integrations": before},
        {"integrations": after},
    )
    assert (reason.get("added"), reason.get("removed")) == (["ZHA"], None)
    # A coordinator without the list: unknown (the count does not match), the rest stays.
    del coord.cycle_failed_entries
    assert "integrations" not in history.items_of(coord)


async def test_the_names_are_the_entries_the_result_counted(
    hass: HomeAssistant,
    freezer,
    measured: None,  # noqa: F811
) -> None:
    """One entry recovers and another fails after the count, before the history records the move: the move names
    the entry the result counted, not what Home Assistant shows by then (RED on dev: no names)."""
    freezer.move_to("2026-12-01T12:00:00+00:00")
    entry = await _setup(hass)
    coord = entry.runtime_data
    found, stop = await history.async_follow(hass, entry, coord)
    counted: MockConfigEntry = _failed_entry(hass)
    other = MockConfigEntry(domain="zha", title="Zigbee", data={})
    other.add_to_hass(hass)
    object.__setattr__(other, "state", ConfigEntryState.LOADED)
    maintenance = coord._async_calc_maintenance

    async def swap_after_the_count() -> tuple[float, int, float]:
        object.__setattr__(counted, "state", ConfigEntryState.LOADED)
        object.__setattr__(other, "state", ConfigEntryState.SETUP_RETRY)
        return await maintenance()

    try:
        freezer.tick(timedelta(minutes=1))
        await coord.async_refresh()
        freezer.tick(timedelta(minutes=11))
        with patch.object(coord, "_async_calc_maintenance", Mock(side_effect=swap_after_the_count)):
            await coord.async_refresh()
        await hass.async_block_till_done()
        assert coord.data["integration_unhealthy_count"] == 1
        assert coord.cycle_failed_entries == {counted.entry_id: "Mosquitto broker"}
        (move,) = found.moves
        assert move["reasons"][0]["added"] == ["Mosquitto broker"]
    finally:
        object.__setattr__(counted, "state", ConfigEntryState.NOT_LOADED)
        object.__setattr__(other, "state", ConfigEntryState.NOT_LOADED)
        stop()


def test_an_averaged_hardware_reason_says_how_the_components_compare() -> None:
    """Only CPU, RAM, I/O and Disk carry the marks: changed (with the load's own direction when the component's gap
    to 100 moved too), unknown on one side, nothing when the same or unknown on both (RED on dev)."""
    three = frozenset({"cpu", "ram", "disk"})
    four = frozenset({"cpu", "ram", "io", "disk"})
    # CPU at 70 of 100 with 3 components: -10.0; with 4: -7.5 (same load); -11.25 with 4 is 55 (load higher).
    before = {"cpu": (-10.0, None), "disk": (-2.0, None), "io": (0, None), "zombies": (-5.0, 1)}
    same = {"cpu": (-7.5, None), "disk": (-1.5, None), "io": (-0.5, None), "zombies": (-10.0, 2)}
    marks = ("components_changed", "components_unknown", "load")

    def marked(after, b, a):
        return {
            r["source"]: {k: r[k] for k in marks if k in r}
            for r in history.reasons(before, after, measured_before=b, measured_after=a)
        }

    assert marked(same, three, four) == {
        "cpu": {"components_changed": True},
        "disk": {"components_changed": True},
        "io": {"components_changed": True},
        "zombies": {},
    }
    assert marked({**same, "cpu": (-11.25, None)}, three, four)["cpu"] == {
        "components_changed": True,
        "load": "worse",
    }
    assert marked({**same, "disk": (-0.25, None)}, three, four)["disk"] == {
        "components_changed": True,
        "load": "better",
    }
    assert marked(same, None, four)["cpu"] == {"components_unknown": True}
    assert marked(same, three, None)["disk"] == {"components_unknown": True}
    for b, a in ((three, three), (None, None)):
        assert all(m == {} for m in marked(same, b, a).values())


def test_a_swap_of_names_with_the_same_count_is_named() -> None:
    """A named source whose points and count stayed but whose items differ gives a names-only reason; a source with
    a reason of its own, an unknown side or the same items gives none (RED on dev: no `swaps`)."""
    deductions = {"zombies": (-10.0, 1), "integrations": (-5.0, 1)}
    before = {"zombies": {"light.k": "Kitchen light"}, "integrations": {"e": "Tuya"}, "stale": {}}
    after = {"zombies": {"light.h": "Hall light"}, "integrations": {"z": "ZHA"}, "stale": {}}
    assert history.swaps(deductions, before, after, ["integrations"]) == [
        {
            "source": "zombies",
            "before": -10.0,
            "after": -10.0,
            "count_before": 1,
            "count_after": 1,
            "added": ["Hall light"],
            "added_keys": ["light.h"],
            "added_count": 1,
            "removed": ["Kitchen light"],
            "removed_keys": ["light.k"],
            "removed_count": 1,
        }
    ]
    assert history.swaps(deductions, before, {"stale": {}}, []) == []
    assert history.swaps(deductions, before, before, []) == []


async def test_a_swap_comes_along_with_the_next_move_also_over_a_keep_alive(
    hass: HomeAssistant,
) -> None:
    """The swap does not move the score; the next move carries it in its own `swaps` field (no reason, so a version
    before b5 ignores it), also when a daily keep-alive came in between; the export leaves it out."""
    from custom_components.haghs.panel import export

    kitchen = {"zombies": {"light.k": "Kitchen light"}}
    hall = {"zombies": {"light.h": "Hall light"}}
    zombie = {"zombies": (-10.0, 1)}
    found = await fresh(hass)
    found.observe(named(0, 80, zombie, kitchen), SETTLED, excluded=False)
    assert found.observe(named(5, 80, zombie, hall), SETTLED, excluded=False) is False
    keep_alive = 24 * 60 + 10
    assert found.observe(named(keep_alive, 80, zombie, hall), SETTLED, excluded=False) is True
    assert found.moves == []
    disk = {**zombie, "disk": (-2.0, None)}
    assert found.observe(named(keep_alive + 5, 78, disk, hall), SETTLED, excluded=False) is True
    (move,) = found.moves
    assert [r["source"] for r in move["reasons"]] == ["disk"]
    assert move["swaps"] == [
        {
            "source": "zombies",
            "before": -10.0,
            "after": -10.0,
            "count_before": 1,
            "count_after": 1,
            "added": ["Hall light"],
            "added_keys": ["light.h"],
            "added_count": 1,
            "removed": ["Kitchen light"],
            "removed_keys": ["light.k"],
            "removed_count": 1,
        }
    ]
    window = found.window(30, T0 + timedelta(days=2))
    assert window["moves"][0]["swaps"] == move["swaps"]  # the panel gets it
    (kept,) = export._history_fields(window)["moves"]
    assert ([r["source"] for r in kept["reasons"]], "swaps" in kept) == (["disk"], False)
    # A move without a swap has no `swaps` field at all.
    assert found.observe(named(keep_alive + 10, 80, zombie, hall), SETTLED, excluded=False) is True
    assert "swaps" not in found.moves[-1]


async def test_the_components_mark_needs_both_sets_known_and_different(
    hass: HomeAssistant, hass_storage
) -> None:
    """The measured components are kept with the baseline (sorted, saved, read back); a disk move is marked changed
    when they differ, unknown when one side is unknown, neither when they stayed or both are unknown (RED on dev:
    `Cycle` has no `measured`)."""
    three = frozenset({"cpu", "ram", "disk"})
    four = frozenset({"cpu", "ram", "io", "disk"})

    def hw(minutes: float, score: int, disk: float, parts: frozenset[str] | None) -> Cycle:
        return replace(cycle(minutes, score, {"disk": (disk, None)}), measured=parts)

    found = await fresh(hass)
    found.observe(hw(0, 90, -2.0, three), SETTLED, excluded=False)
    await found.async_flush()
    assert hass_storage[history.history_key(ENTRY)]["data"]["baseline_measured"] == [
        "cpu",
        "disk",
        "ram",
    ]
    again = EntryHistory(hass, ENTRY)
    await again.async_load()
    again.start(boot=SETTLED.boot, options="o1")
    assert again.observe(hw(5, 91, -1.5, four), SETTLED, excluded=False) is True
    assert again.moves[-1]["reasons"][0]["components_changed"] is True
    assert again.observe(hw(10, 90, -2.5, four), SETTLED, excluded=False) is True
    assert "components_changed" not in again.moves[-1]["reasons"][0]
    assert again.observe(hw(15, 91, -1.0, None), SETTLED, excluded=False) is True
    assert again.moves[-1]["reasons"][0]["components_unknown"] is True
    assert again.observe(hw(20, 90, -2.0, None), SETTLED, excluded=False) is True
    assert "components_unknown" not in again.moves[-1]["reasons"][0]
    assert again.observe(hw(25, 91, -1.0, three), SETTLED, excluded=False) is True
    assert again.moves[-1]["reasons"][0]["components_unknown"] is True


async def test_the_cycle_takes_the_measured_components_of_the_result(hass: HomeAssistant) -> None:
    """From the coordinator's `cycle_measured`: the measured names; nothing known without it (RED on dev)."""
    coord = Mock(
        data={"global_score": 80},
        score_inputs=Mock(complete=True, hardware=100.0),
        cycle_zombies={},
        cycle_updates={},
        cycle_measured={"cpu": True, "ram": False, "disk": True},
        result_at=T0,
        result_started_at=None,
    )
    with patch.object(history, "items_of", Mock(return_value={})):
        assert history.cycle_of(coord).measured == frozenset({"cpu", "disk"})
        coord.cycle_measured = {}
        assert history.cycle_of(coord).measured is None


async def test_the_export_leaves_the_components_mark_out(hass: HomeAssistant) -> None:
    """Like the names, the b5 mark stays in the panel: the report keeps the `haghs-history/1` fields only."""
    from custom_components.haghs.panel import export

    found = await fresh(hass)
    found.observe(
        replace(cycle(0, 90, {"disk": (-2.0, None)}), measured=frozenset({"disk"})),
        SETTLED,
        excluded=False,
    )
    found.observe(
        replace(cycle(5, 91, {"disk": (-1.0, None)}), measured=frozenset({"disk", "cpu"})),
        SETTLED,
        excluded=False,
    )
    window = found.window(30, T0 + timedelta(hours=1))
    assert window["moves"][0]["reasons"][0]["components_changed"] is True
    kept = export._history_fields(window)
    assert kept["moves"][0]["reasons"] == [
        {"source": "disk", "before": -2.0, "after": -1.0, "count_before": None, "count_after": None}
    ]


async def test_a_keep_alive_after_a_count_change_takes_the_new_list(hass: HomeAssistant) -> None:
    """A count that changed without moving the score: the keep-alive takes the new list with the new count, so the
    next move's names match its counts (the old list stays only for a source whose points and count stayed)."""
    a = {"light.a": "A"}
    ab = {**a, "light.b": "B"}
    found = await fresh(hass)
    found.observe(named(0, 80, {"zombies": (-10.0, 1)}, {"zombies": a}), SETTLED, excluded=False)
    keep_alive = 24 * 60 + 10
    assert found.observe(
        named(keep_alive, 80, {"zombies": (-10.2, 2)}, {"zombies": ab}), SETTLED, excluded=False
    )
    assert found.moves == []
    assert found.observe(
        named(keep_alive + 5, 78, {"zombies": (-12.0, 3)}, {"zombies": {**ab, "light.c": "C"}}),
        SETTLED,
        excluded=False,
    )
    (reason,) = found.moves[-1]["reasons"]
    assert (
        reason["count_before"],
        reason["count_after"],
        reason["added"],
        reason["added_count"],
    ) == (
        2,
        3,
        ["C"],
        1,
    )
    assert "removed" not in reason


async def test_a_keep_alive_takes_the_new_list_of_a_source_without_a_deduction_entry(
    hass: HomeAssistant,
) -> None:
    """A source whose points round to 0 has no deduction entry, so no count on either side: the keep-alive keeps its
    old list only while the number of items stayed. A list that grew is taken as it is, so a later move carries no
    swap for it (the new item came before the keep-alive, not with that move)."""
    a = {"sensor.a": "A"}
    ab = {**a, "sensor.b": "B"}
    found = await fresh(hass)
    found.observe(named(0, 80, {}, {"stale": a}), SETTLED, excluded=False)
    keep_alive = 24 * 60 + 10
    assert found.observe(named(keep_alive, 80, {}, {"stale": ab}), SETTLED, excluded=False) is True
    assert found.moves == []
    assert found.observe(
        named(keep_alive + 5, 78, {"disk": (-2.0, None)}, {"stale": ab}), SETTLED, excluded=False
    )
    assert [r["source"] for r in found.moves[-1]["reasons"]] == ["disk"]
    assert "swaps" not in found.moves[-1]
    # The same number of other items is still a swap that comes along with the next move.
    found = await fresh(hass)
    found.observe(named(0, 80, {}, {"stale": a}), SETTLED, excluded=False)
    assert found.observe(
        named(keep_alive, 80, {}, {"stale": {"sensor.b": "B"}}), SETTLED, excluded=False
    )
    assert found.observe(
        named(keep_alive + 5, 78, {"disk": (-2.0, None)}, {"stale": {"sensor.b": "B"}}),
        SETTLED,
        excluded=False,
    )
    (swap,) = found.moves[-1]["swaps"]
    assert (swap["source"], swap["added"], swap["removed"]) == ("stale", ["B"], ["A"])


def test_the_export_keeps_a_reason_that_is_no_swap() -> None:
    """Only a names-only reason is left out of the export; a partial reason keeps its picked fields as before."""
    from custom_components.haghs.panel import export

    kept = export._history_fields(
        {
            "points": [],
            "moves": [
                {
                    "t": T0.isoformat(),
                    "kind": "move",
                    "from": 90,
                    "to": 88,
                    "reasons": [
                        {"source": "zombies"},
                        {"source": "disk", "before": -1, "after": -1},
                    ],
                }
            ],
        }
    )
    assert kept["moves"][0]["reasons"] == [
        {"source": "zombies"},
        {"source": "disk", "before": -1, "after": -1},
    ]


async def test_a_swap_left_without_names_is_dropped_on_load(
    hass: HomeAssistant, hass_storage
) -> None:
    """A stored swap whose names are malformed says nothing once they are stripped: dropped from `swaps`, as is an
    entry that is no swap and a `swaps` left empty or malformed; reasons and a well-formed swap stay."""
    swap = {"source": "zombies", "before": -3, "after": -3, "count_before": 1, "count_after": 1}
    named_swap = {**swap, "added": ["Hall light"], "added_count": 1}
    stripped = {**swap, "added": ["a", "b", "c", "d"], "added_count": 4}
    disk = {"source": "disk", "before": -1, "after": -2, "count_before": None, "count_after": None}
    key = history.history_key(ENTRY)
    hass_storage[key] = {
        "version": 1,
        "minor_version": 2,
        "key": key,
        "data": {
            "points": [],
            "moves": [
                {**OLD_MOVE, "reasons": [disk], "swaps": [stripped, named_swap, disk]},
                {**OLD_MOVE, "t": "2026-11-30T10:00:00+00:00", "reasons": [], "swaps": [stripped]},
                {**OLD_MOVE, "t": "2026-11-30T11:00:00+00:00", "reasons": [], "swaps": "zombies"},
            ],
            "baseline": [],
        },
    }
    found = EntryHistory(hass, ENTRY)
    await found.async_load()
    first, second, third = found.moves
    assert (first["reasons"], first["swaps"]) == ([disk], [named_swap])
    assert ("swaps" in second, "swaps" in third) == (False, False)
    assert [
        history.is_swap(r) for r in (disk, swap, named_swap, {**named_swap, "source": "disk"})
    ] == [
        False,
        False,
        True,
        False,
    ]


def test_counted_updates_follow_the_updates_entry_also_with_a_core_lag(hass: HomeAssistant) -> None:
    """The Core lag (at most 20 points) never fills the updates cap (35) on its own, so the `updates` entry is missing
    only when no update counts: without it none are expected, even with a full Core lag and facts marked as counted
    (they disagree with the result: unknown); with it the names of exactly the counted ones."""
    coord = _coord(hass, score_deductions=[{"source": "core_lag", "points": -20}])
    coord.cycle_updates = {"update.a": True, "update.b": True, "update.c": False}
    assert "updates" not in history.items_of(coord)
    coord.cycle_updates = {"update.c": False}
    assert history.items_of(coord)["updates"] == {}
    coord.data["score_deductions"] = [
        {"source": "core_lag", "points": -20},
        {"source": "updates", "points": -10, "count": 2},
    ]
    coord.cycle_updates = {"update.a": True, "update.b": True, "update.c": False}
    assert history.items_of(coord)["updates"] == {"update.a": "update.a", "update.b": "update.b"}
    coord.cycle_updates = {"update.a": True, "update.c": False}
    assert "updates" not in history.items_of(coord)


async def test_failed_integrations_are_named_as_read_with_the_count(hass: HomeAssistant) -> None:
    """A failed entry's name is the coordinator's title-or-domain, unchanged (no lookup, no domain added), also for two
    entries with the same title: kept apart by entry ID, they read alike."""
    met = MockConfigEntry(domain="met", title="Home")
    other = MockConfigEntry(domain="forecast_solar", title="Home")
    untitled = MockConfigEntry(domain="zha", title="")
    for entry in (met, other, untitled):
        entry.add_to_hass(hass)
    coord = _coord(hass, integration_unhealthy_count=3)
    coord.cycle_failed_entries = {
        met.entry_id: "Home",
        other.entry_id: "Home",
        untitled.entry_id: "zha",
    }
    items = history.items_of(coord)["integrations"]
    assert items == {met.entry_id: "Home", other.entry_id: "Home", untitled.entry_id: "zha"}
    (reason,) = history.reasons(
        {}, {"integrations": (-15.0, 3)}, {"integrations": {}}, {"integrations": items}
    )
    assert (reason["added"], reason["added_count"]) == (["Home", "Home", "zha"], 3)
    # One "Home" went, the other came: both by their entry, named alike.
    (swap,) = history.swaps(
        {"integrations": (-5.0, 1)},
        {"integrations": {met.entry_id: "Home"}},
        {"integrations": {other.entry_id: "Home"}},
        (),
    )
    assert (swap["added"], swap["removed"]) == (["Home"], ["Home"])


async def test_a_keep_alive_keeps_the_list_when_only_the_share_moved(hass: HomeAssistant) -> None:
    """A zombie swap while a new entity moved the zombie share (points, not the count): the keep-alive keeps the old
    list, so the next move still carries the swap."""
    found = await fresh(hass)
    found.observe(
        named(0, 80, {"zombies": (-5.0, 1)}, {"zombies": {"light.a": "A"}}), SETTLED, excluded=False
    )
    keep_alive = 24 * 60 + 10
    assert found.observe(
        named(keep_alive, 80, {"zombies": (-4.8, 1)}, {"zombies": {"light.b": "B"}}),
        SETTLED,
        excluded=False,
    )
    assert found.moves == []
    assert found.observe(
        named(
            keep_alive + 5,
            78,
            {"zombies": (-4.8, 1), "disk": (-2.0, None)},
            {"zombies": {"light.b": "B"}},
        ),
        SETTLED,
        excluded=False,
    )
    (swap,) = found.moves[-1]["swaps"]
    assert (swap["added"], swap["removed"]) == (["B"], ["A"])
