"""History fixtures (SPEC D.3, P3): real coordinator runs recorded by `panel/history.py`, compared with the stored
fixtures in tests/fixtures/panel/history/ and validated against schema/history/history.schema.json."""

from __future__ import annotations

import json
from typing import Any

import jsonschema
import pytest
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.haghs.panel import action_log, history
from tests import panel_fixtures as pf

SCHEMA = pf.SCHEMAS / "history" / "history.schema.json"


def validate(payload: Any) -> None:
    jsonschema.Draft202012Validator(json.loads(SCHEMA.read_text("utf-8"))).validate(payload)


def test_the_history_schema_is_a_valid_draft_2020_12_schema() -> None:
    jsonschema.Draft202012Validator.check_schema(json.loads(SCHEMA.read_text("utf-8")))


def test_every_history_fixture_has_a_writer() -> None:
    assert {path.stem for path in pf.HISTORY_FIXTURES.glob("*.json")} == set(pf.HISTORY_SCENARIOS)


async def _payload(hass: HomeAssistant, name: str, freezer) -> dict[str, Any]:
    found = await pf.HISTORY_SCENARIOS[name](hass, freezer)
    log = await action_log.async_get_action_log(hass, pf.HAGHS_ENTRY)
    payload = history.history_payload(found, log, pf.HISTORY_DAYS, dt_util.utcnow())
    found.detach()
    return pf.normalise(json.loads(json.dumps(payload)), hass)


@pytest.mark.parametrize("name", sorted(pf.HISTORY_SCENARIOS))
async def test_history_fixture(hass: HomeAssistant, freezer, name: str) -> None:
    payload = await _payload(hass, name, freezer)
    validate(payload)
    pf.check_history_fixture(name, payload)


async def test_restart_fixture_holds_back_the_settling_and_marks_the_restart(
    hass: HomeAssistant, freezer
) -> None:
    payload = await _payload(hass, "history-restart", freezer)
    kinds = [move["kind"] for move in payload["moves"]]
    assert kinds == ["move", "restart"]
    fall, restart = payload["moves"]
    assert fall["to"] < fall["from"]
    assert [reason["source"] for reason in fall["reasons"]] == ["updates"]
    assert restart["from"] == restart["to"] == fall["to"]
    assert restart["reasons"] == []
    assert restart["t"] == "2026-12-08T10:00:00+00:00"  # the start of Home Assistant
    # The better score during the zombie grace was never recorded: two points (start, fall), no third.
    assert [point["global"] for point in payload["points"]] == [fall["from"], fall["to"]]


async def test_exclusion_fixture_marks_the_rise_by_excluding(hass: HomeAssistant, freezer) -> None:
    payload = await _payload(hass, "history-exclusion", freezer)
    (move,) = payload["moves"]
    assert move["kind"] == "exclusion"
    assert move["to"] > move["from"]
    (zombies,) = [
        reason for reason in payload["moves"][0]["reasons"] if reason["source"] == "zombies"
    ]
    assert (zombies["count_before"], zombies["count_after"]) == (4, 1)
    assert [entry["action"] for entry in payload["actions"]] == ["ignore", "ignore"]
    assert set(payload["actions"][0]) == {"id", "ts", "action", "target", "result"}
