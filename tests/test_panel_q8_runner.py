"""Q8 bulk actions, the runner's other ways to end an element or a run: Home Assistant refuses one element
(`ha_refused`, the run goes on), an unexpected error in one element (`error`, the run stops), a failed refresh at
the end (`done` without a rev), a log that becomes unreadable mid-run (`log_unreadable`), an undo of a run whose
record is no longer the element's last lasting action (`not_excluded`) and `undo_of_bulk` with another action than
undo (`invalid_format`).
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

from custom_components.haghs.panel import action_log, actions_bulk
from tests.test_panel import _patches
from tests.test_panel_api import _client
from tests.test_panel_q8_support import ZOMBIES, bulk, log_of, preview, run, setup_entry


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client) -> Any:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield await _client(hass, hass_ws_client)


def _items(found: dict[str, Any]) -> list[dict[str, Any]]:
    return [{"target": row["entity_id"], "expected": row["expected"]} for row in found["eligible"]]


def _disabled(hass: HomeAssistant) -> list[bool]:
    registry = er.async_get(hass)
    return [registry.async_get(eid).disabled_by is not None for eid in ZOMBIES]


async def _events_until_done(client: Any) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    async with asyncio.timeout(5):
        while not events or events[-1]["type"] != "done":
            events.append((await client.receive_json())["event"])
    return events


def _execute_with(outcomes: Mock) -> Any:
    """The real `_Bulk.execute`, after `outcomes(target)` (a Mock whose side_effect may raise for an element)."""
    real = actions_bulk._Bulk.execute

    async def execute(bulk_self: Any, context: Any) -> None:
        outcomes(context.target)
        await real(bulk_self, context)

    return execute


def _items_of(events: list[dict[str, Any]]) -> list[tuple[str, str | None]]:
    return [(e["result"], e["code"]) for e in events if e["type"] == "item"]


async def test_bulk_element_refused_by_home_assistant_is_skipped_and_the_run_goes_on(
    hass: HomeAssistant, client: Any, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await setup_entry(hass)
    outcomes = Mock(side_effect=[None, HomeAssistantError("Entity is locked"), None])
    refresh = AsyncMock(wraps=entry.runtime_data.async_refresh)
    with (
        patch.object(actions_bulk._Bulk, "execute", _execute_with(outcomes)),
        patch.object(entry.runtime_data, "async_refresh", refresh),
        caplog.at_level(logging.INFO, logger="custom_components.haghs.panel.actions"),
    ):
        done, events = await run(client, entry, "disable", ZOMBIES)
    assert _items_of(events) == [("ok", None), ("refused", "ha_refused"), ("ok", None)]
    assert (done["ok"], done["skipped"], done["not_run"], done["stopped"]) == (2, 1, 0, None)
    assert done["rev"] == entry.runtime_data.result_rev
    assert refresh.await_count == 1
    assert [(e["target"], e["result"], e["error_code"]) for e in log_of(hass, entry)] == [
        (ZOMBIES[0], "ok", None),
        (ZOMBIES[1], "refused", "ha_refused"),
        (ZOMBIES[2], "ok", None),
    ]
    assert log_of(hass, entry)[1]["after"] is None
    assert _disabled(hass) == [True, False, True]
    assert "Home Assistant refused the panel action disable: Entity is locked" in caplog.text


async def test_bulk_unexpected_error_in_an_element_stops_the_run_with_error(
    hass: HomeAssistant, client: Any, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await setup_entry(hass)
    outcomes = Mock(side_effect=[None, RuntimeError("odd registry state"), None])
    refresh = AsyncMock(wraps=entry.runtime_data.async_refresh)
    with (
        patch.object(actions_bulk._Bulk, "execute", _execute_with(outcomes)),
        patch.object(entry.runtime_data, "async_refresh", refresh),
    ):
        done, events = await run(client, entry, "disable", ZOMBIES)
    assert _items_of(events) == [("ok", None), ("error", "error")]
    assert (done["ok"], done["skipped"], done["not_run"], done["stopped"]) == (1, 1, 1, "error")
    assert outcomes.call_count == 2
    assert refresh.await_count == 1
    assert [(e["target"], e["result"], e["error_code"]) for e in log_of(hass, entry)] == [
        (ZOMBIES[0], "ok", None),
        (ZOMBIES[1], "error", "error"),
    ]
    assert _disabled(hass) == [True, False, False]
    assert "HAGHS: Panel action disable failed" in caplog.text
    assert "odd registry state" in caplog.text


async def test_bulk_failed_refresh_at_the_end_still_sends_done_without_rev(
    hass: HomeAssistant, client: Any, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    refresh = AsyncMock(side_effect=RuntimeError("recorder gone"))
    with patch.object(entry.runtime_data, "async_refresh", refresh):
        done, events = await run(client, entry, "disable", ZOMBIES, found=found)
    assert _items_of(events) == [("ok", None)] * 3
    assert (done["ok"], done["skipped"], done["not_run"], done["stopped"]) == (3, 0, 0, None)
    assert done["rev"] is None
    assert refresh.await_count == 1
    assert [(e["result"], e["error_code"]) for e in log_of(hass, entry)] == [("ok", None)] * 3
    assert _disabled(hass) == [True, True, True]
    assert "Recalculation after the panel bulk run failed" in caplog.text


async def test_bulk_log_unreadable_mid_run_stops_before_the_next_element(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    log = hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id]
    real = actions_bulk._Bulk.execute
    calls = Mock()

    async def execute(bulk_self: Any, context: Any) -> None:
        calls(context.target)
        await real(bulk_self, context)
        log._save_blocked = True  # the log could not be read after the first element

    refresh = AsyncMock(wraps=entry.runtime_data.async_refresh)
    with (
        patch.object(actions_bulk._Bulk, "execute", execute),
        patch.object(entry.runtime_data, "async_refresh", refresh),
    ):
        done, events = await run(client, entry, "disable", ZOMBIES, found=found)
    assert _items_of(events) == [("ok", None)]
    assert (done["ok"], done["skipped"], done["not_run"], done["stopped"]) == (
        1,
        0,
        2,
        "log_unreadable",
    )
    assert calls.call_count == 1
    assert refresh.await_count == 1
    assert [(e["target"], e["result"]) for e in log_of(hass, entry)] == [(ZOMBIES[0], "ok")]
    assert _disabled(hass) == [True, False, False]


async def test_bulk_undo_of_run_skips_an_element_whose_last_action_is_no_longer_the_runs(
    hass: HomeAssistant, client: Any
) -> None:
    """Disable three, then the first is enabled and disabled again by single actions: the undo of the run (also
    with the items of a preview from before) skips it as not_excluded and leaves it disabled; the others undo."""
    entry = await setup_entry(hass)
    first, _ = await run(client, entry, "disable", ZOMBIES)
    assert first["ok"] == 3
    undo = await preview(client, entry, "undo", None, undo_of_bulk=first["bulk_id"])
    assert [row["entity_id"] for row in undo["eligible"]] == list(ZOMBIES)
    for single in ("enable", "disable"):
        response = await bulk(client, entry, single, entity_id=ZOMBIES[0], confirm=True)
        assert response["success"] is True, response
    later = log_of(hass, entry)[-1]
    assert (later["action"], later["target"], later.get("bulk_id")) == (
        "disable",
        ZOMBIES[0],
        None,
    )
    again = await preview(
        client, entry, "undo", None, undo_of_bulk=first["bulk_id"], allow_skipped=True
    )
    assert [row["entity_id"] for row in again["eligible"]] == list(ZOMBIES[1:])
    assert [(row["entity_id"], row["code"]) for row in again["skipped"]] == [
        (ZOMBIES[0], "not_excluded")
    ]
    response = await bulk(
        client,
        entry,
        "bulk",
        action="undo",
        items=_items(undo),
        undo_of_bulk=first["bulk_id"],
        confirm=True,
    )
    assert response["success"] is True
    events = await _events_until_done(client)
    assert _items_of(events) == [("refused", "not_excluded"), ("ok", None), ("ok", None)]
    assert (events[-1]["ok"], events[-1]["skipped"], events[-1]["stopped"]) == (2, 1, None)
    assert _disabled(hass) == [True, False, False]
    undos = [e for e in log_of(hass, entry) if e.get("bulk_id") == events[-1]["bulk_id"]]
    assert [(e["target"], e["result"], e["error_code"]) for e in undos] == [
        (ZOMBIES[0], "refused", "not_excluded"),
        (ZOMBIES[1], "ok", None),
        (ZOMBIES[2], "ok", None),
    ]


async def test_bulk_run_with_undo_of_bulk_and_another_action_is_invalid_format(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    check = AsyncMock(side_effect=AssertionError("checked"))
    with patch.object(actions_bulk._Bulk, "check", check):
        response = await bulk(
            client,
            entry,
            "bulk",
            action="disable",
            items=_items(found),
            undo_of_bulk="a" * 32,
            confirm=True,
        )
        assert response["success"] is False
        assert response["error"]["code"] == "invalid_format"
        # Nothing started: the next message is the answer to the next command.
        snapshot = await bulk(client, entry, "haghs/panel/snapshot")
    assert (snapshot["type"], snapshot["success"]) == ("result", True)
    check.assert_not_awaited()
    assert log_of(hass, entry) == []
    assert _disabled(hass) == [False, False, False]
