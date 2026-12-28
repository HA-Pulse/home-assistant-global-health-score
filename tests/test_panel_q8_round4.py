"""Q8 bulk actions, the last branches without a test: the log line of a run stopped by an unexpected error, a
preview refused as a whole by a stopping code, the preview's refusal of a malformed selection, and a run whose entry
is no longer loaded.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.haghs.panel import action_log, actions_bulk
from custom_components.haghs.panel.actions import ActionError
from tests.test_panel import _patches
from tests.test_panel_api import _client
from tests.test_panel_q8_support import ZOMBIES, bulk, log_of, new_run_id, preview, setup_entry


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


async def test_bulk_unexpected_stop_logs_its_run(
    hass: HomeAssistant, client: Any, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    real = actions_bulk._Bulk.prepare
    calls = Mock(side_effect=[None, RuntimeError("odd registry data")])

    def prepare(bulk_self: Any, target: str) -> Any:
        calls(target)
        return real(bulk_self, target)

    with (
        patch.object(actions_bulk._Bulk, "prepare", prepare),
        caplog.at_level(logging.ERROR, logger="custom_components.haghs.panel.actions"),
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
    bulk_id = events[0]["bulk_id"]
    assert events[-1]["stopped"] == "error"
    stops = [
        record
        for record in caplog.records
        if record.getMessage() == f"HAGHS: Panel bulk run {bulk_id} stopped by an unexpected error"
    ]
    assert len(stops) == 1
    assert stops[0].levelno == logging.ERROR
    assert stops[0].exc_info is not None
    assert str(stops[0].exc_info[1]) == "odd registry data"


async def test_bulk_preview_refused_as_a_whole_by_a_stopping_code(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass)
    check = AsyncMock(side_effect=ActionError("incomplete"))
    with patch.object(actions_bulk._Bulk, "check", check):
        response = await bulk(client, entry, "bulk_preview", action="disable", targets=ZOMBIES)
    assert response["success"] is False
    assert response["error"]["code"] == "incomplete"
    assert check.await_count == 1  # the first element's stopping code ends the preview
    assert log_of(hass, entry) == []
    assert _disabled(hass) == [False, False, False]


HANDLER = "Either targets or undo_of_bulk"
# The schema's own wording of the path differs between voluptuous versions; its start does not.
SCHEMA = "two or more values in the same group of exclusion 'selection' "


@pytest.mark.parametrize(
    ("params", "message"),
    [
        # Both: the schema's Exclusive group refuses it before the handler.
        ({"action": "undo", "targets": ZOMBIES[:1], "undo_of_bulk": "c" * 32}, SCHEMA),
        ({"action": "undo"}, HANDLER),  # neither
        ({"action": "disable", "undo_of_bulk": "c" * 32}, HANDLER),  # undo_of_bulk without undo
    ],
)
async def test_bulk_preview_refuses_a_malformed_selection(
    hass: HomeAssistant, client: Any, params: dict[str, Any], message: str
) -> None:
    entry = await setup_entry(hass)
    check = AsyncMock()
    with patch.object(actions_bulk._Bulk, "check", check):
        response = await bulk(client, entry, "bulk_preview", **params)
    assert response["success"] is False
    assert response["error"]["code"] == "invalid_format"
    if message == HANDLER:
        assert response["error"]["message"] == HANDLER
    else:
        assert response["error"]["message"].startswith(SCHEMA)
    check.assert_not_awaited()
    # Refused before the entry is looked up: the action log was never even opened.
    assert entry.entry_id not in hass.data.get(action_log.DATA_ACTION_LOGS, {})
    assert _disabled(hass) == [False, False, False]


async def test_bulk_run_refused_when_the_entry_is_no_longer_loaded(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await setup_entry(hass)
    found = await preview(client, entry, "disable", ZOMBIES)
    log_before = list(log_of(hass, entry))
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    execute = AsyncMock()
    with patch.object(actions_bulk._Bulk, "execute", execute):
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
        response = await client.receive_json()
    assert response["success"] is False
    assert response["error"]["code"] == "not_loaded"
    execute.assert_not_awaited()
    assert log_of(hass, entry) == log_before == []
    assert _disabled(hass) == [False, False, False]
