"""Panel payload fixtures (SPEC D.3): real coordinator runs, compared with the stored fixtures and validated
against the JSON Schemas the JS tests use too."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import Mock

import jsonschema
import pytest
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import options_schema
from custom_components.haghs.const import CONF_STALE_THRESHOLD_HOURS, DOMAIN
from custom_components.haghs.panel import action_log, actions
from custom_components.haghs.panel.snapshot import build_snapshot
from tests import panel_fixtures as pf


def validate(payload: Any, kind: str) -> None:
    jsonschema.Draft202012Validator(pf.load_schema(kind)).validate(payload)


def test_every_schema_is_a_valid_draft_2020_12_schema() -> None:
    names = sorted(path.stem for path in pf.SCHEMAS.glob("*.schema.json"))
    assert names == ["actions.schema", "error.schema", "options.schema", "snapshot.schema"]
    for path in pf.SCHEMAS.glob("*.schema.json"):
        jsonschema.Draft202012Validator.check_schema(json.loads(path.read_text("utf-8")))


def test_the_test_package_and_the_constraints_name_the_same_home_assistant() -> None:
    """Both lines of requirements_test.txt rise together; the fixtures follow that version."""
    pins = (pf.FIXTURES.parents[2] / "requirements_test.txt").read_text("utf-8")
    assert f"/core/{pf.FIXTURE_HA_VERSION}/homeassistant/package_constraints.txt\n" in pins


def test_every_fixture_has_a_writer_and_a_schema() -> None:
    written = set(pf.SNAPSHOT_SCENARIOS) | {
        "options-default",
        "options-errors",
        "errors-all-codes",
        "actions-log",
    }
    assert {path.stem for path in pf.FIXTURES.glob("*.json")} - {
        "clean",
        "critical",
        "mixed",
        "sketch",
    } == written


@pytest.mark.parametrize("name", sorted(pf.SNAPSHOT_SCENARIOS))
async def test_snapshot_fixture(hass: HomeAssistant, freezer, name: str) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.SNAPSHOT_SCENARIOS[name](hass)
    payload = pf.normalise(
        build_snapshot(hass, hass.config_entries.async_get_entry(pf.HAGHS_ENTRY), coord), hass
    )
    validate(payload, "snapshot")
    pf.check_fixture(name, payload)


async def test_options_fixtures(hass: HomeAssistant) -> None:
    MockConfigEntry(
        domain="test_platform", entry_id=pf.SOURCE_ENTRY, title="Test platform"
    ).add_to_hass(hass)
    entry = MockConfigEntry(domain=DOMAIN, entry_id=pf.HAGHS_ENTRY, title="Home", data={})
    entry.add_to_hass(hass)
    entries = options_schema.sorted_entries(hass.config_entries.async_entries())
    default = options_schema.options_payload(entry, entries)
    validate(default, "options")
    pf.check_fixture("options-default", json.loads(json.dumps(default)))

    submitted = {
        **default["values"],
        CONF_STALE_THRESHOLD_HOURS: 0,
        "backup_external_sensor": "light.kitchen",
        "conditional_ignore_labels": ["away"],
        "conditional_ignore_entity": None,
    }
    values, errors = options_schema.validate_options(submitted, [e.entry_id for e in entries])
    assert values is None
    refused = {
        "format": options_schema.OPTIONS_FORMAT,
        "ok": False,
        "values": default["values"],
        "errors": errors,
    }
    validate(refused, "options")
    pf.check_fixture("options-errors", json.loads(json.dumps(refused)))


def test_error_fixture_lists_every_code() -> None:
    errors = [
        {"code": code, "message": str(actions.ActionError(code))} for code in actions.ERROR_CODES
    ]
    errors.append({"code": "unauthorized", "message": "Unauthorized"})
    for error in errors:
        validate(error, "error")
    pf.check_fixture("errors-all-codes", errors)


async def test_action_log_fixture(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    log = action_log.ActionLog(hass, pf.HAGHS_ENTRY)
    await log.async_load()
    refresh_rev = iter(range(1, 10))

    async def refresh() -> int:
        return next(refresh_rev)

    async def fine(_ctx: actions.ActionContext) -> None:
        return None

    async def boom(_ctx: actions.ActionContext) -> None:
        raise RuntimeError("fixture")

    def run(action: str, execute=fine, target: str | None = None):
        return actions.async_run_action(
            hass,
            entry_id=pf.HAGHS_ENTRY,
            log=log,
            context=actions.ActionContext(
                action=action, target=target, user_id="admin", params={}, before={"labels": []}
            ),
            check=fine,
            confirmed=Mock(return_value=True),
            preview=dict,
            execute=execute,
            refresh=refresh,
        )

    assert (await run("recalculate"))["ok"] is True
    with pytest.raises(actions.ActionError):
        await run("recalculate")
    with pytest.raises(actions.ActionError):
        await run("ignore", boom, "sensor.plug")
    payload = log.payload()
    ids = {entry["id"]: f"log_{n}" for n, entry in enumerate(payload["entries"], 1)}
    text = json.dumps(payload, sort_keys=True)
    for real, stable in ids.items():
        text = text.replace(real, stable)
    payload = json.loads(text)
    assert [entry["ts"] for entry in payload["entries"]] == [dt_util.utcnow().isoformat()] * 3
    validate(payload, "actions")
    pf.check_fixture("actions-log", payload)
