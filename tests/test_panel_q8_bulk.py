"""Q8 bulk actions of the panel: `haghs/action/bulk_preview` and the subscription `haghs/action/bulk`.

Each test runs over the real WebSocket against a loaded HAGHS entry with three zombies of one integration: the
preview's gain is the group's, a run checks every element live, logs one entry per element with its `bulk_id`,
calculates once, stops on run codes and on unsubscribe, and undoing a run brings back the start.
"""

from __future__ import annotations

import asyncio
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import jsonschema
import pytest
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util

from custom_components.haghs.checks.zombies import ZombiesCheck
from custom_components.haghs.panel import (
    action_log,
    actions_bulk,
    api,
    history,
    history_entry,
)
from custom_components.haghs.scoring import Change, gain
from tests import panel_fixtures as pf
from tests.one_check import changed
from tests.test_panel import _patches
from tests.test_panel_api import _client
from tests.test_panel_q8_support import (
    HEALTHY,
    ZOMBIES,
    bulk,
    events_schema,
    log_of,
    new_run_id,
    preview,
    preview_schema,
    run,
    setup_entry,
    snapshot_of,
)


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client) -> Any:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield await _client(hass, hass_ws_client)


def _labels(hass: HomeAssistant) -> dict[str, set[str]]:
    return {eid: set(er.async_get(hass).async_get(eid).labels) for eid in ZOMBIES}


def _disabled(hass: HomeAssistant) -> dict[str, Any]:
    return {eid: er.async_get(hass).async_get(eid).disabled_by for eid in ZOMBIES}


def _restored(hass: HomeAssistant, entity_id: str) -> None:
    """Only Home Assistant's restored state: nobody provides the entity, so HA's UI would delete it."""
    hass.states.async_set(entity_id, STATE_UNAVAILABLE, {"restored": True})
    hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(hours=2)


class _Gate:
    """Holds the run inside the execute of one element until released (a run is faster than any message)."""

    def __init__(self, index: int = 0) -> None:
        self.index = index
        self.seen = 0
        self.entered = asyncio.Event()
        self.release = asyncio.Event()

    def wrap(self, execute: Any) -> Any:
        async def gated(bulk_self: Any, context: Any) -> None:
            if self.seen == self.index:
                self.entered.set()
                await self.release.wait()
            self.seen += 1
            await execute(bulk_self, context)

        return gated


# --- Preview ----------------------------------------------------------------------------------------------------


async def test_bulk_preview_gain_is_subset_gain(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    coord = entry.runtime_data
    found = await preview(client, entry, "disable", ZOMBIES)
    expected = gain(coord.score_inputs, Change.zombie_subset(3))
    assert (found["gain"]["points"], found["gain"]["score_after"]) == (
        expected.points,
        expected.score_after,
    )
    (group,) = (await snapshot_of(client, entry))["zombies"]["groups"]["integration"]
    assert group["count"] == 3
    assert found["gain"]["points"] == group["gain"]  # the group chip, not a sum of single gains
    two = await preview(client, entry, "ignore", ZOMBIES[:2])
    assert two["gain"]["points"] == gain(coord.score_inputs, Change.zombie_subset(2)).points


async def test_bulk_preview_writes_nothing(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    labels, disabled = _labels(hass), _disabled(hass)
    label_ids = set(lr.async_get(hass).labels)
    for action in ("ignore", "disable", "delete_entity"):
        await preview(client, entry, action, ZOMBIES, allow_skipped=True)
    assert (_labels(hass), _disabled(hass), set(lr.async_get(hass).labels)) == (
        labels,
        disabled,
        label_ids,
    )
    assert [er.async_get(hass).async_get(eid) is not None for eid in ZOMBIES] == [True] * 3
    assert log_of(hass, entry) == []


async def test_bulk_preview_lists_skipped_with_codes(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    _restored(hass, ZOMBIES[0])
    await entry.runtime_data.async_refresh()
    found = await preview(
        client, entry, "delete_entity", [ZOMBIES[0], ZOMBIES[1], HEALTHY], allow_skipped=True
    )
    assert [row["entity_id"] for row in found["eligible"]] == [ZOMBIES[0]]
    assert [(row["entity_id"], row["code"], row["reason"]) for row in found["skipped"]] == [
        (ZOMBIES[1], "not_removable", "still_provided"),
        (HEALTHY, "not_a_zombie", None),
    ]
    assert found["delete"]["count"] == 1
    assert found["confirm"] == "delete"
    # Excluded: a row that only links (a label on the device) and a row that is not excluded are no undo targets.
    device = pf._device(hass, "hallway")
    er.async_get(hass).async_update_entity(ZOMBIES[1], device_id=device.id)
    dr.async_get(hass).async_update_device(device.id, labels={"haghs_ignore"})
    undo = await preview(client, entry, "undo", [ZOMBIES[1], ZOMBIES[2]], allow_skipped=True)
    assert [(row["entity_id"], row["code"]) for row in undo["skipped"]] == [
        (ZOMBIES[1], "not_excluded"),
        (ZOMBIES[2], "not_excluded"),
    ]
    assert undo["eligible"] == []


async def test_bulk_ignore_sets_up_the_first_label(hass: HomeAssistant, client: Any) -> None:
    """Nobody has an ignore label at first. The entities get the default one, and it counts once the run is over."""
    entry = await setup_entry(hass, labels=())
    coord = entry.runtime_data
    found = await preview(client, entry, "ignore", ZOMBIES)
    assert (found["label"], found["adds_ignore_label"]) == (
        {"label_id": None, "name": "haghs_ignore"},
        True,
    )
    assert lr.async_get(hass).labels == {}, "a preview writes nothing"
    done, _events = await run(client, entry, "ignore", ZOMBIES, found=found)
    assert (done["ok"], done["rev"]) == (3, None), "the entry reloads and calculates then"
    await hass.async_block_till_done()
    assert entry.options["ignore_labels"] == ["haghs_ignore"]
    assert set(map(frozenset, _labels(hass).values())) == {frozenset({"haghs_ignore"})}
    assert entry.runtime_data is not coord
    assert not entry.runtime_data.cycle.zombies

    # The next run has a label, and undoing the first one takes it from the entities again.
    undone, _events = await run(client, entry, "undo", None, undo_of_bulk=done["bulk_id"])
    assert undone["ok"] == 3
    assert set(entry.runtime_data.cycle.zombies) == set(ZOMBIES)
    again = await preview(client, entry, "ignore", ZOMBIES)
    assert (again["label"]["label_id"], again["adds_ignore_label"]) == ("haghs_ignore", False)


async def test_a_run_that_ignored_nothing_leaves_no_label(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass, labels=())
    options = dict(entry.options)
    found = await preview(client, entry, "ignore", ZOMBIES)
    with patch.object(er.EntityRegistry, "async_update_entity", side_effect=ValueError("no")):
        done, _events = await run(client, entry, "ignore", ZOMBIES, found=found)
    assert done["ok"] == 0
    assert lr.async_get(hass).labels == {}
    assert dict(entry.options) == options


async def test_a_label_that_is_no_ignore_label_is_refused(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    for command, params in (
        ("bulk_preview", {"targets": list(ZOMBIES)}),
        ("bulk", {"items": [{"target": ZOMBIES[0], "expected": "0" * 64}], "confirm": True}),
    ):
        response = await bulk(client, entry, command, action="ignore", label_id="other", **params)
        assert response["error"]["code"] == "no_ignore_label"
    assert log_of(hass, entry) == []


# --- Round trips ------------------------------------------------------------------------------------------------


async def test_bulk_disable_roundtrip_undo_of_bulk(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    start_score, start = entry.runtime_data.data["global_score"], _disabled(hass)
    done, events = await run(client, entry, "disable", ZOMBIES)
    assert (done["ok"], done["skipped"], done["not_run"], done["stopped"]) == (3, 0, 0, None)
    assert done["rev"] == entry.runtime_data.result_rev
    assert entry.runtime_data.data["global_score"] > start_score
    assert set(entry.runtime_data.cycle.zombies).isdisjoint(ZOMBIES)
    for event in events:
        jsonschema.Draft202012Validator(events_schema()).validate(event)
    undo = await preview(client, entry, "undo", None, undo_of_bulk=done["bulk_id"])
    assert [row["action"] for row in undo["eligible"]] == ["enable"] * 3
    assert (undo["reload_integrations"], undo["restart_needed"]) == (0, True)
    source = hass.config_entries.async_get_entry(pf.SOURCE_ENTRY)
    with patch.object(source, "supports_unload", True):
        reloads = await preview(client, entry, "undo", None, undo_of_bulk=done["bulk_id"])
    # One integration entry: Home Assistant collects the enables into one reload.
    assert (reloads["reload_integrations"], reloads["restart_needed"]) == (1, False)
    undone, _ = await run(client, entry, "undo", None, found=undo)
    assert undone["ok"] == 3
    assert _disabled(hass) == start
    await entry.runtime_data.async_refresh()
    assert entry.runtime_data.data["global_score"] == start_score
    assert set(ZOMBIES) <= set(entry.runtime_data.cycle.zombies)
    disables = [e["id"] for e in log_of(hass, entry) if e["action"] == "disable"]
    assert [e["undo_of"] for e in log_of(hass, entry) if e["action"] == "enable"] == disables


async def test_bulk_ignore_roundtrip_labels_equal_start(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    lr.async_get(hass).async_create("other")
    er.async_get(hass).async_update_entity(ZOMBIES[0], labels={"other"})
    await entry.runtime_data.async_refresh()
    start = _labels(hass)
    done, _ = await run(client, entry, "ignore", ZOMBIES)
    assert done["ok"] == 3
    assert _labels(hass) == {eid: labels | {"haghs_ignore"} for eid, labels in start.items()}
    undone, _ = await run(client, entry, "undo", ZOMBIES)
    assert undone["ok"] == 3
    assert _labels(hass) == start
    assert [e["action"] for e in log_of(hass, entry)] == ["ignore"] * 3 + ["unignore"] * 3


async def test_bulk_same_effect_as_singles(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)

    def outcome(snapshot: dict[str, Any]) -> tuple[Any, ...]:
        rows = sorted(
            (row["kind"], row["entity_id"], row["set_by"])
            for row in snapshot["exclusions"]["items"]
        )
        return snapshot["scores"], snapshot["zombies"]["total"], rows

    done, _ = await run(client, entry, "disable", ZOMBIES)
    by_bulk = outcome(await snapshot_of(client, entry))
    await run(client, entry, "undo", None, undo_of_bulk=done["bulk_id"])
    await entry.runtime_data.async_refresh()
    for entity_id in ZOMBIES:
        for confirm in (False, True):
            response = await bulk(client, entry, "disable", entity_id=entity_id, confirm=confirm)
            assert response["success"] is True
    assert outcome(await snapshot_of(client, entry)) == by_bulk


# --- Checks per element -----------------------------------------------------------------------------------------


async def test_bulk_changed_element_skipped_others_run(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "ignore", ZOMBIES)
    lr.async_get(hass).async_create("other")
    er.async_get(hass).async_update_entity(ZOMBIES[1], labels={"other"})
    done, events = await run(client, entry, "ignore", None, found=found)
    items = [(e["target"], e["result"], e["code"]) for e in events if e["type"] == "item"]
    assert items == [
        (ZOMBIES[0], "ok", None),
        (ZOMBIES[1], "refused", "changed"),
        (ZOMBIES[2], "ok", None),
    ]
    assert (done["ok"], done["skipped"]) == (2, 1)
    assert _labels(hass)[ZOMBIES[1]] == {"other"}


async def test_bulk_each_element_checked_live(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    execute = actions_bulk._Bulk.execute

    async def ignore_the_next(bulk_self: Any, context: Any) -> None:
        await execute(bulk_self, context)
        if context.target == ZOMBIES[0]:  # ignored in HA while the run goes on
            er.async_get(hass).async_update_entity(ZOMBIES[1], labels={"haghs_ignore"})

    with patch.object(actions_bulk._Bulk, "execute", ignore_the_next):
        done, events = await run(client, entry, "disable", None, found=found)
    codes = [e["code"] for e in events if e["type"] == "item"]
    assert codes == [None, "not_a_zombie", None]
    assert _disabled(hass)[ZOMBIES[1]] is None
    refused = [e for e in log_of(hass, entry) if e["target"] == ZOMBIES[1]]
    assert [(e["result"], e["after"]) for e in refused] == [("refused", None)]
    assert done["ok"] == 2


async def test_bulk_stops_on_incomplete_and_unloaded(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    coord = entry.runtime_data
    found = await preview(client, entry, "disable", ZOMBIES)
    execute = actions_bulk._Bulk.execute

    async def incomplete_after_first(bulk_self: Any, context: Any) -> None:
        await execute(bulk_self, context)
        coord.cycle = changed(
            coord, ZombiesCheck, deferred=True
        )  # the cycle waits for the start again: incomplete

    with patch.object(actions_bulk._Bulk, "execute", incomplete_after_first):
        done, _ = await run(client, entry, "disable", None, found=found)
    assert (done["ok"], done["skipped"], done["not_run"], done["stopped"]) == (
        1,
        1,
        1,
        "incomplete",
    )
    assert [(e["target"], e["error_code"]) for e in log_of(hass, entry)] == [
        (ZOMBIES[0], None),
        (ZOMBIES[1], "incomplete"),
    ]
    assert _disabled(hass)[ZOMBIES[2]] is None
    coord.cycle = changed(coord, ZombiesCheck, deferred=False)

    found = await preview(client, entry, "disable", ZOMBIES[1:])
    unloaded = patch.object(api, "_loaded_coordinator", Mock(return_value=None))

    async def unload_after_first(bulk_self: Any, context: Any) -> None:
        await execute(bulk_self, context)
        unloaded.start()

    refresh = AsyncMock(wraps=coord.async_refresh)
    with (
        patch.object(actions_bulk._Bulk, "execute", unload_after_first),
        patch.object(coord, "async_refresh", refresh),
    ):
        try:
            done, _ = await run(client, entry, "disable", None, found=found)
        finally:
            unloaded.stop()
    assert (done["ok"], done["not_run"], done["stopped"], done["rev"]) == (1, 1, "not_loaded", None)
    refresh.assert_not_awaited()  # an unloaded entry is not calculated
    assert _disabled(hass)[ZOMBIES[2]] is None
    assert len(log_of(hass, entry)) == 3


async def test_bulk_cancel_by_unsubscribe(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    gate = _Gate()
    refresh = AsyncMock(wraps=entry.runtime_data.async_refresh)
    with (
        patch.object(actions_bulk._Bulk, "execute", gate.wrap(actions_bulk._Bulk.execute)),
        patch.object(entry.runtime_data, "async_refresh", refresh),
    ):
        message = {
            "type": "haghs/action/bulk",
            "entry_id": entry.entry_id,
            "action": "disable",
            "items": [
                {"target": r["entity_id"], "expected": r["expected"]} for r in found["eligible"]
            ],
            "confirm": True,
            "run_id": new_run_id(),
        }
        await client.send_json_auto_id(message)
        sub_id = message["id"]
        assert (await client.receive_json())["success"] is True
        assert (await client.receive_json())["event"]["type"] == "started"
        await gate.entered.wait()
        await client.send_json_auto_id({"type": "unsubscribe_events", "subscription": sub_id})
        assert (await client.receive_json())["success"] is True
        gate.release.set()
        item = (await client.receive_json())["event"]
        done = (await client.receive_json())["event"]
    assert (item["target"], item["result"]) == (ZOMBIES[0], "ok")
    assert (done["ok"], done["not_run"], done["stopped"]) == (1, 2, "cancelled")
    assert refresh.await_count == 1
    assert [e["target"] for e in log_of(hass, entry)] == [
        ZOMBIES[0]
    ]  # not_run elements are not logged
    assert _disabled(hass)[ZOMBIES[1]] is None


async def test_bulk_disconnect_cancels(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    gate = _Gate()
    refresh = AsyncMock(wraps=entry.runtime_data.async_refresh)
    with (
        patch.object(actions_bulk._Bulk, "execute", gate.wrap(actions_bulk._Bulk.execute)),
        patch.object(entry.runtime_data, "async_refresh", refresh),
    ):
        await client.send_json_auto_id(
            {
                "type": "haghs/action/bulk",
                "entry_id": entry.entry_id,
                "action": "disable",
                "items": [
                    {"target": r["entity_id"], "expected": r["expected"]} for r in found["eligible"]
                ],
                "confirm": True,
                "run_id": new_run_id(),
            }
        )
        await gate.entered.wait()
        await client.close()
        await hass.async_block_till_done()
        gate.release.set()
        for _ in range(20):
            if refresh.await_count:
                break
            await asyncio.sleep(0)
        await hass.async_block_till_done()
    assert refresh.await_count == 1
    assert [e["target"] for e in log_of(hass, entry)] == [ZOMBIES[0]]
    assert [_disabled(hass)[eid] is None for eid in ZOMBIES] == [False, True, True]


async def test_bulk_limits(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    many = [f"sensor.q8_many_{index:03d}" for index in range(101)]
    items = [{"target": target, "expected": "x"} for target in many]
    for command, payload in (
        ("bulk_preview", {"action": "disable", "targets": many}),
        ("bulk_preview", {"action": "delete_entity", "targets": many[:26]}),
        ("bulk", {"action": "disable", "items": items, "confirm": True}),
        ("bulk", {"action": "delete_entity", "items": items[:26], "confirm": "delete"}),
    ):
        response = await bulk(client, entry, command, **payload)
        assert response["error"]["code"] == "invalid_format", (command, payload["action"])
    # At the limits the commands answer.
    assert (
        len((await preview(client, entry, "disable", many[:100], allow_skipped=True))["skipped"])
        == 100
    )
    found = await preview(client, entry, "delete_entity", many[:25], allow_skipped=True)
    assert len(found["skipped"]) == 25
    assert log_of(hass, entry) == []


async def test_bulk_busy_both_ways(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    items = [{"target": r["entity_id"], "expected": r["expected"]} for r in found["eligible"]]
    lock = action_log.writes_of(hass, entry.entry_id).lock
    await lock.acquire()  # a single action runs
    try:
        response = await bulk(client, entry, "bulk", action="disable", items=items, confirm=True)
    finally:
        lock.release()
    assert response["error"]["code"] == "busy"
    assert log_of(hass, entry) == []

    gate = _Gate()
    with patch.object(actions_bulk._Bulk, "execute", gate.wrap(actions_bulk._Bulk.execute)):
        await client.send_json_auto_id(
            {
                "type": "haghs/action/bulk",
                "entry_id": entry.entry_id,
                "action": "disable",
                "items": items,
                "confirm": True,
                "run_id": new_run_id(),
            }
        )
        await gate.entered.wait()
        single = await bulk(client, entry, "disable", entity_id=ZOMBIES[2], confirm=True, skip=2)
        recalculate = await bulk(client, entry, "haghs/recalculate", skip=0)
        gate.release.set()
        await hass.async_block_till_done()
    assert (single["error"]["code"], recalculate["error"]["code"]) == ("busy", "busy")


async def test_bulk_one_refresh_per_run(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    refresh = AsyncMock(wraps=entry.runtime_data.async_refresh)
    with patch.object(entry.runtime_data, "async_refresh", refresh):
        done, _ = await run(client, entry, "disable", ZOMBIES)
    assert done["ok"] == 3
    assert refresh.await_count == 1


async def test_bulk_log_entries_with_bulk_id(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES[:2])
    items = [{"target": r["entity_id"], "expected": r["expected"]} for r in found["eligible"]]
    done, _ = await run(
        client, entry, "disable", None, items=[*items, {"target": HEALTHY, "expected": "0" * 64}]
    )
    assert (done["ok"], done["skipped"]) == (2, 1)
    entries = log_of(hass, entry)
    assert [(e["target"], e["result"], e["error_code"]) for e in entries] == [
        (ZOMBIES[0], "ok", None),
        (ZOMBIES[1], "ok", None),
        (HEALTHY, "refused", "not_a_zombie"),
    ]
    assert len({e["bulk_id"] for e in entries}) == 1
    assert entries[0]["bulk_id"]
    await bulk(client, entry, "disable", entity_id=ZOMBIES[2], confirm=True)
    assert log_of(hass, entry)[-1].get("bulk_id") is None  # a single action: no bulk_id
    payload = hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id].payload()
    jsonschema.Draft202012Validator(pf.load_schema("actions")).validate(payload)


async def test_history_groups_bulk_run(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    done, _ = await run(client, entry, "disable", ZOMBIES[:2])
    await bulk(client, entry, "disable", entity_id=ZOMBIES[2], confirm=True)
    store = await history_entry.async_get_history(hass, entry.entry_id)
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    payload = history.history_payload(store, log, 7, dt_util.utcnow())
    jsonschema.Draft202012Validator(pf.load_schema("history/history")).validate(payload)
    assert [entry.get("bulk_id") for entry in payload["actions"]] == [
        done["bulk_id"],
        done["bulk_id"],
        None,
    ]
    assert set(payload["actions"][2]) == {"id", "ts", "action", "target", "result"}


# --- Delete -----------------------------------------------------------------------------------------------------


async def test_bulk_delete_requires_token_and_expected(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    for entity_id in ZOMBIES[:2]:
        _restored(hass, entity_id)
    await entry.runtime_data.async_refresh()
    found = await preview(client, entry, "delete_entity", ZOMBIES[:2])
    items = [{"target": r["entity_id"], "expected": r["expected"]} for r in found["eligible"]]
    response = await bulk(client, entry, "bulk", action="delete_entity", items=items, confirm=True)
    assert response["error"]["code"] == "confirm_required"
    wrong = [{**item, "expected": "f" * 64} for item in items]
    done, _ = await run(client, entry, "delete_entity", None, items=wrong)
    assert (done["ok"], done["skipped"]) == (0, 2)
    assert [er.async_get(hass).async_get(eid) is not None for eid in ZOMBIES[:2]] == [True, True]
    assert {e["error_code"] for e in log_of(hass, entry)} == {"changed"}


async def test_bulk_delete_changed_item_kept(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    for entity_id in ZOMBIES:
        _restored(hass, entity_id)
    await entry.runtime_data.async_refresh()
    found = await preview(client, entry, "delete_entity", ZOMBIES)
    hass.states.async_set(ZOMBIES[1], STATE_UNAVAILABLE)  # an integration provides it again
    done, events = await run(client, entry, "delete_entity", None, found=found)
    assert [e["code"] for e in events if e["type"] == "item"] == [None, "not_removable", None]
    assert [er.async_get(hass).async_get(eid) is not None for eid in ZOMBIES] == [
        False,
        True,
        False,
    ]
    removed = [e for e in log_of(hass, entry) if e["result"] == "ok"]
    assert [e["before"]["items"][0]["entity_id"] for e in removed] == [ZOMBIES[0], ZOMBIES[2]]
    assert removed[0]["before"]["items"][0]["unique_id"] == f"uid_{ZOMBIES[0]}"
    assert done["ok"] == 2


# --- Rights and gates -------------------------------------------------------------------------------------------


async def test_bulk_non_admin_unauthorized(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str
) -> None:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        client = await _client(hass, hass_ws_client, hass_read_only_access_token)
        entry = await setup_entry(hass)
        for command, payload in (
            ("bulk_preview", {"action": "disable", "targets": list(ZOMBIES)}),
            (
                "bulk",
                {
                    "action": "disable",
                    "items": [{"target": ZOMBIES[0], "expected": "x"}],
                    "confirm": True,
                },
            ),
        ):
            response = await bulk(client, entry, command, **payload)
            assert response["error"]["code"] == "unauthorized"
    assert _disabled(hass) == dict.fromkeys(ZOMBIES)


async def test_bulk_log_unreadable_refused(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    items = [{"target": r["entity_id"], "expected": r["expected"]} for r in found["eligible"]]
    log = hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id]
    log._save_blocked = True
    check = AsyncMock(side_effect=AssertionError("checked"))
    with (
        patch.object(log, "async_try_unblock", AsyncMock(return_value=False)),
        patch.object(actions_bulk._Bulk, "check", check),
    ):
        for command, payload in (
            ("bulk", {"items": items, "confirm": True}),
            ("bulk_preview", {"targets": list(ZOMBIES)}),
        ):
            response = await bulk(client, entry, command, action="disable", **payload)
            assert response["error"]["code"] == "log_unreadable"
    check.assert_not_awaited()
    assert _disabled(hass) == dict.fromkeys(ZOMBIES)
    assert log.entries() == []


async def test_bulk_enable_device_disabled_skipped(hass: HomeAssistant, client: Any) -> None:
    entry = await setup_entry(hass)
    device = pf._device(hass, "garage")
    registry = er.async_get(hass)
    for entity_id in ZOMBIES:
        registry.async_update_entity(entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    registry.async_update_entity(ZOMBIES[1], device_id=device.id)
    dr.async_get(hass).async_update_device(device.id, disabled_by=dr.DeviceEntryDisabler.USER)
    await entry.runtime_data.async_refresh()
    found = await preview(client, entry, "undo", ZOMBIES, allow_skipped=True)
    assert [(row["entity_id"], row["code"]) for row in found["skipped"]] == [
        (ZOMBIES[1], "device_disabled")
    ]
    items = [{"target": eid, "expected": "0" * 64} for eid in ZOMBIES]
    items[0]["expected"] = found["eligible"][0]["expected"]
    items[2]["expected"] = found["eligible"][1]["expected"]
    done, events = await run(client, entry, "undo", None, items=items)
    assert [e["code"] for e in events if e["type"] == "item"] == [None, "device_disabled", None]
    assert _disabled(hass) == {
        ZOMBIES[0]: None,
        ZOMBIES[1]: er.RegistryEntryDisabler.USER,
        ZOMBIES[2]: None,
    }
    assert done["ok"] == 2
    jsonschema.Draft202012Validator(preview_schema()).validate(found)
