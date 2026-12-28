"""Shared scaffolding of the Q8 bulk tests (no tests here): the entry with three zombies, the WebSocket calls of the
bulk commands and the JSON Schemas of their payloads."""

from __future__ import annotations

import json
import uuid
from typing import Any

import jsonschema
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.panel import action_log
from tests import panel_fixtures as pf
from tests.test_panel_actions_api import HEALTHY, _setup

ZOMBIES = ("sensor.q8_one", "sensor.q8_three", "sensor.q8_two")
BULK_SCHEMAS = pf.SCHEMAS / "actions_bulk"

__all__ = ["HEALTHY", "ZOMBIES"]


def preview_schema() -> dict[str, Any]:
    return json.loads((BULK_SCHEMAS / "preview.schema.json").read_text("utf-8"))


def events_schema() -> dict[str, Any]:
    return json.loads((BULK_SCHEMAS / "events.schema.json").read_text("utf-8"))


async def setup_entry(hass: HomeAssistant, **kwargs: Any) -> MockConfigEntry:
    """A loaded HAGHS entry with the three zombies of one integration (sorted as the page shows them)."""
    return await _setup(hass, zombies=ZOMBIES, **kwargs)


def log_of(hass: HomeAssistant, entry: MockConfigEntry) -> list[dict[str, Any]]:
    return hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id].entries()


def new_run_id() -> str:
    """A fresh `run_id` (32 lowercase hex), as the panel makes one per confirmation."""
    return uuid.uuid4().hex


async def bulk(
    client: Any, entry: MockConfigEntry, command: str, skip: int = 0, **params: Any
) -> dict[str, Any]:
    """One command and its answer; `skip` messages of another subscription come first. A run gets a fresh
    `run_id` unless it names one."""
    kind = command if command.startswith("haghs/") else f"haghs/action/{command}"
    if kind == "haghs/action/bulk":
        params.setdefault("run_id", new_run_id())
    await client.send_json_auto_id({"type": kind, "entry_id": entry.entry_id, **params})
    for _ in range(skip):
        await client.receive_json()
    return await client.receive_json()


async def snapshot_of(client: Any, entry: MockConfigEntry) -> dict[str, Any]:
    return (await bulk(client, entry, "haghs/panel/snapshot"))["result"]


async def preview(
    client: Any,
    entry: MockConfigEntry,
    action: str,
    targets: Any,
    *,
    allow_skipped: bool = False,
    **params: Any,
) -> dict[str, Any]:
    """`haghs/action/bulk_preview`, checked against its schema; without `allow_skipped` nothing is skipped."""
    if targets is not None:
        params["targets"] = list(targets)
    response = await bulk(client, entry, "bulk_preview", action=action, **params)
    assert response["success"] is True, response
    found = response["result"]
    jsonschema.Draft202012Validator(preview_schema()).validate(found)
    assert allow_skipped or found["skipped"] == [], found["skipped"]
    return found


async def run(
    client: Any,
    entry: MockConfigEntry,
    action: str,
    targets: Any,
    *,
    found: dict[str, Any] | None = None,
    items: list[dict[str, Any]] | None = None,
    **params: Any,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """A confirmed run of what the preview found (asked for here unless given): the `done` event and all events."""
    run_id = params.pop("run_id", None) or new_run_id()
    if items is None:
        found = found or await preview(client, entry, action, targets, **params)
        items = [
            {"target": row["entity_id"], "expected": row["expected"]} for row in found["eligible"]
        ]
    params.pop("undo_of_bulk", None)
    confirm = "delete" if action == "delete_entity" else True
    response = await bulk(
        client, entry, "bulk", action=action, items=items, confirm=confirm, run_id=run_id, **params
    )
    assert response["success"] is True, response
    events: list[dict[str, Any]] = []
    while not events or events[-1]["type"] != "done":
        events.append((await client.receive_json())["event"])
    return events[-1], events
