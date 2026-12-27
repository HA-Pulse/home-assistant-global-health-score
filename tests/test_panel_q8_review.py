"""Q8 bulk actions, review round 1: a run ends its subscription and is never run twice (the same run_id), an
element whose context cannot be built still ends the run with `done` and its one refresh, the undo of an Ignore
run removes the run's own label, and the ignore label is part of each element's hash.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.haghs.panel import actions_bulk
from tests.test_panel import _patches
from tests.test_panel_api import _client
from tests.test_panel_q8_support import (
    ZOMBIES,
    bulk,
    log_of,
    new_run_id,
    preview,
    run,
    setup_entry,
)


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client) -> Any:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield await _client(hass, hass_ws_client)


def _items(found: dict[str, Any]) -> list[dict[str, Any]]:
    return [{"target": row["entity_id"], "expected": row["expected"]} for row in found["eligible"]]


async def _events_until_done(client: Any) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    async with asyncio.timeout(5):
        while not events or events[-1]["type"] != "done":
            events.append((await client.receive_json())["event"])
    return events


async def test_bulk_run_message_sent_again_after_done_does_nothing(
    hass: HomeAssistant, client: Any
) -> None:
    """A client that subscribes anew after a reconnect sends the confirmed run once more: refused, no write, no log;
    and the finished run's subscription is gone on the server."""
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES[:2])
    message = {
        "type": "haghs/action/bulk",
        "entry_id": entry.entry_id,
        "action": "disable",
        "items": _items(found),
        "confirm": True,
        "run_id": new_run_id(),
    }
    first = dict(message)
    await client.send_json_auto_id(first)
    assert (await client.receive_json())["success"] is True
    run_id = first["id"]
    events = await _events_until_done(client)
    assert events[-1]["ok"] == 2
    log_before = list(log_of(hass, entry))
    # The run is over: its subscription ended with it.
    await client.send_json_auto_id({"type": "unsubscribe_events", "subscription": run_id})
    assert (await client.receive_json())["error"]["code"] == "not_found"
    # The same run message once more (a new id, as a resubscribe sends it).
    again = {key: value for key, value in message.items() if key not in ("type", "entry_id")}
    response = await bulk(client, entry, "bulk", **again)
    assert response["success"] is False
    assert response["error"]["code"] == "changed"
    assert log_of(hass, entry) == log_before
    assert [er.async_get(hass).async_get(eid).disabled_by is not None for eid in ZOMBIES] == [
        True,
        True,
        False,
    ]


async def test_bulk_prepare_error_still_ends_with_done_and_one_refresh(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    real = actions_bulk._Bulk.prepare
    calls = Mock(side_effect=[None, RuntimeError("odd registry data")])

    def prepare(bulk_self: Any, target: str) -> Any:
        calls(target)
        return real(bulk_self, target)

    refresh = AsyncMock(wraps=entry.runtime_data.async_refresh)
    with (
        patch.object(actions_bulk._Bulk, "prepare", prepare),
        patch.object(entry.runtime_data, "async_refresh", refresh),
    ):
        await client.send_json_auto_id(
            {
                "type": "haghs/action/bulk",
                "entry_id": entry.entry_id,
                "action": "disable",
                "items": _items(found),
                "confirm": True,
                "run_id": new_run_id(),
            }
        )
        assert (await client.receive_json())["success"] is True
        events = await _events_until_done(client)
    done = events[-1]
    assert (done["ok"], done["skipped"], done["not_run"], done["stopped"]) == (1, 0, 2, "error")
    assert refresh.await_count == 1
    assert [e["target"] for e in log_of(hass, entry)] == [ZOMBIES[0]]
    assert er.async_get(hass).async_get(ZOMBIES[1]).disabled_by is None


async def test_bulk_undo_of_ignore_run_removes_the_runs_own_label(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass, labels=("user_a", "run_b"))
    target = ZOMBIES[0]
    done, _ = await run(client, entry, "ignore", [target], label_id="run_b")
    assert done["ok"] == 1
    registry = er.async_get(hass)
    registry.async_update_entity(target, labels={"run_b", "user_a"})
    await entry.runtime_data.async_refresh()
    # HAGHS reports the user's own label first: the single Undo of the row would remove that one.
    assert (
        entry.runtime_data.exclusions.find(target, registry.async_get(target)).label_id == "user_a"
    )
    found = await preview(client, entry, "undo", None, undo_of_bulk=done["bulk_id"])
    assert [(row["entity_id"], row["action"], row["label_id"]) for row in found["eligible"]] == [
        (target, "unignore", "run_b")
    ]
    response = await bulk(
        client,
        entry,
        "bulk",
        action="undo",
        items=_items(found),
        undo_of_bulk=done["bulk_id"],
        confirm=True,
    )
    assert response["success"] is True
    assert (await _events_until_done(client))[-1]["ok"] == 1
    assert set(registry.async_get(target).labels) == {"user_a"}
    last = log_of(hass, entry)[-1]
    assert (last["action"], last["after"]["label_id"], last["undo_of"]) == (
        "unignore",
        "run_b",
        log_of(hass, entry)[0]["id"],
    )


async def test_bulk_undo_of_ignore_run_needs_the_runs_label(
    hass: HomeAssistant, client: Any
) -> None:
    """The run's label is gone (removed by hand): the undo of the run skips the element, the user's label stays."""
    entry = await setup_entry(hass, labels=("user_a", "run_b"))
    target = ZOMBIES[0]
    done, _ = await run(client, entry, "ignore", [target], label_id="run_b")
    registry = er.async_get(hass)
    registry.async_update_entity(target, labels={"user_a"})
    await entry.runtime_data.async_refresh()
    found = await preview(
        client, entry, "undo", None, undo_of_bulk=done["bulk_id"], allow_skipped=True
    )
    assert found["eligible"] == []
    assert [(row["entity_id"], row["code"]) for row in found["skipped"]] == [
        (target, "not_excluded")
    ]
    assert set(registry.async_get(target).labels) == {"user_a"}


async def test_bulk_ignore_label_is_part_of_the_element_hash(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass, labels=("haghs_ignore", "second"))
    found = await preview(client, entry, "ignore", ZOMBIES[:2])
    assert found["label"]["label_id"] == "haghs_ignore"
    # A run with another label than the one previewed: every element is `changed`, nothing is written.
    response = await bulk(
        client,
        entry,
        "bulk",
        action="ignore",
        items=_items(found),
        label_id="second",
        confirm=True,
    )
    assert response["success"] is True
    events = await _events_until_done(client)
    assert [(e["result"], e["code"]) for e in events if e["type"] == "item"] == [
        ("refused", "changed"),
        ("refused", "changed"),
    ]
    assert all("second" not in er.async_get(hass).async_get(eid).labels for eid in ZOMBIES[:2])
    reg_entry = er.async_get(hass).async_get(ZOMBIES[0])
    assert actions_bulk.element_hash("ignore", reg_entry, "haghs_ignore") != (
        actions_bulk.element_hash("ignore", reg_entry, "second")
    )


async def test_bulk_same_elements_again_after_undo_run_with_a_new_run_id(
    hass: HomeAssistant, client: Any
) -> None:
    """Disable three, undo the run, disable the same three again in the same session: the elements hash as in the
    first run, the new run_id still lets the second run through."""
    entry = await setup_entry(hass)
    first, _ = await run(client, entry, "disable", ZOMBIES, run_id=new_run_id())
    assert first["ok"] == 3
    undone, _ = await run(client, entry, "undo", None, undo_of_bulk=first["bulk_id"])
    assert undone["ok"] == 3
    registry = er.async_get(hass)
    assert [registry.async_get(eid).disabled_by for eid in ZOMBIES] == [None, None, None]
    again, events = await run(client, entry, "disable", ZOMBIES, run_id=new_run_id())
    assert (again["ok"], again["skipped"], again["not_run"], again["stopped"]) == (3, 0, 0, None)
    assert [e["result"] for e in events if e["type"] == "item"] == ["ok", "ok", "ok"]
    assert all(registry.async_get(eid).disabled_by is not None for eid in ZOMBIES)
    assert [e["action"] for e in log_of(hass, entry)] == ["disable"] * 3 + ["enable"] * 3 + [
        "disable"
    ] * 3


@pytest.mark.parametrize(
    "run_id",
    [None, "A" * 32, "a" * 31, "a" * 33, "g" * 32, str(uuid.UUID(int=1)), 12345],
    ids=["missing", "upper", "short", "long", "not_hex", "dashes", "not_str"],
)
async def test_bulk_without_valid_run_id_is_invalid_format(
    hass: HomeAssistant, client: Any, run_id: Any
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    message = {
        "type": "haghs/action/bulk",
        "entry_id": entry.entry_id,
        "action": "disable",
        "items": _items(found),
        "confirm": True,
    }
    if run_id is not None:
        message["run_id"] = run_id
    execute = Mock(side_effect=AssertionError("run"))
    with patch.object(actions_bulk._Bulk, "execute", execute):
        await client.send_json_auto_id(message)
        response = await client.receive_json()
        assert response["success"] is False
        assert response["error"]["code"] == "invalid_format"
        # No `started` follows: the next message is the answer to the next command.
        snapshot = await bulk(client, entry, "haghs/panel/snapshot")
    assert snapshot["type"] == "result"
    assert snapshot["success"] is True
    assert execute.call_count == 0
    assert log_of(hass, entry) == []
    assert [er.async_get(hass).async_get(eid).disabled_by for eid in ZOMBIES] == [None, None, None]


async def test_bulk_ignore_with_the_chosen_label_runs_on_the_preview_of_that_label(
    hass: HomeAssistant, client: Any
) -> None:
    """The panel asks for a fresh preview with the label picked in the dialog: the run with that label and the
    hashes of that preview changes every element."""
    entry = await setup_entry(hass, labels=("haghs_ignore", "second"))
    found = await preview(client, entry, "ignore", ZOMBIES[:2], label_id="second")
    assert found["label"]["label_id"] == "second"
    done, events = await run(client, entry, "ignore", None, found=found, label_id="second")
    assert [(e["result"], e["code"]) for e in events if e["type"] == "item"] == [
        ("ok", None),
        ("ok", None),
    ]
    assert done["ok"] == 2
    assert all("second" in er.async_get(hass).async_get(eid).labels for eid in ZOMBIES[:2])


async def test_bulk_error_before_the_run_still_ends_the_subscription(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    message = {
        "type": "haghs/action/bulk",
        "entry_id": entry.entry_id,
        "action": "disable",
        "items": _items(found),
        "confirm": True,
        "run_id": new_run_id(),
    }
    with patch.object(actions_bulk, "_bulk_for", Mock(side_effect=RuntimeError("odd log record"))):
        await client.send_json_auto_id(message)
        response = await client.receive_json()
    assert response["success"] is False
    # The subscription went with the error: nothing is left to unsubscribe.
    await client.send_json_auto_id({"type": "unsubscribe_events", "subscription": message["id"]})
    assert (await client.receive_json())["error"]["code"] == "not_found"
    assert log_of(hass, entry) == []
