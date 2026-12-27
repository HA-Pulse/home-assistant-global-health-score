"""The panel's reversible actions (P4, SPEC items 2-4, section 8 E): round trips through Home Assistant's registries.

Each write runs over the real WebSocket against a loaded HAGHS entry: do -> the registry changed -> an action log
entry -> undo -> back to the start. Every command also refuses non-admins, a missing or wrong confirmation and a
target outside the current zombie set or the Excluded rows.
"""

from __future__ import annotations

import asyncio
import json
from datetime import timedelta
from typing import Any
from unittest.mock import Mock, patch

import jsonschema
import pytest
from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.checks.zombies import ZombiesCheck
from custom_components.haghs.const import (
    _CONFIG_VERSION,
    CONF_IGNORE_LABELS,
    DATA_BOOT_TIME,
    DOMAIN,
)
from custom_components.haghs.exclusions import Exclusion
from custom_components.haghs.panel import (
    action_log,
    action_parts,
    actions_api,
    actions_bulk,
    actions_irreversible,
    actions_pause,
    actions_restart,
    api,
    excluded,
)
from tests import panel_fixtures as pf
from tests.factories import make_labels
from tests.one_check import changed, past_every_grace
from tests.test_panel import _patches
from tests.test_panel_api import _client

SCHEMA_DIR = pf.SCHEMAS / "actions_api"
ZOMBIE = "sensor.garage_door_battery"
HEALTHY = "sensor.working"


def _validate(payload: Any, name: str) -> None:
    schema = jsonschema.Draft202012Validator(
        json.loads((SCHEMA_DIR / f"{name}.schema.json").read_text("utf-8"))
    )
    schema.validate(payload)


@pytest.fixture
def measured() -> Any:
    """PSI and disk readers patched for the whole test: every action recalculates."""
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


async def _setup(
    hass: HomeAssistant,
    *,
    options: dict[str, Any] | None = None,
    zombies: tuple[str, ...] = (ZOMBIE,),
    labels: tuple[str, ...] = ("haghs_ignore",),
) -> MockConfigEntry:
    """A loaded HAGHS entry with 20 working sensors, the given zombies and labels (names = label ids)."""
    hass.data.setdefault(DOMAIN, {})[DATA_BOOT_TIME] = dt_util.utcnow() - timedelta(hours=3)
    MockConfigEntry(
        domain="test_platform", entry_id=pf.SOURCE_ENTRY, title="Test platform"
    ).add_to_hass(hass)
    label_reg = lr.async_get(hass)
    for name in labels:
        label_reg.async_create(name)
    for index in range(20):
        hass.states.async_set(f"sensor.healthy_{index:04d}", "1")
    er.async_get(hass).async_get_or_create(
        "sensor", "test_platform", "uid_working", suggested_object_id="working"
    )
    hass.states.async_set(HEALTHY, "1")
    for entity_id in zombies:
        pf.zombie(hass, entity_id)
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Home",
        data={},
        options={CONF_IGNORE_LABELS: list(labels), **(options or {})},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert set(zombies) <= set(entry.runtime_data.cycle.zombies)
    return entry


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client, measured) -> Any:
    return await _client(hass, hass_ws_client)


async def _call(client: Any, command: str, entry: MockConfigEntry, **params: Any) -> dict[str, Any]:
    kind = command if command.startswith("haghs/") else f"haghs/action/{command}"
    await client.send_json_auto_id({"type": kind, "entry_id": entry.entry_id, **params})
    return await client.receive_json()


async def _do(client: Any, command: str, entry: MockConfigEntry, **params: Any) -> dict[str, Any]:
    """Preview first (as the dialog does), then confirm; returns the confirmed result."""
    preview = await _call(client, command, entry, **params)
    assert preview["success"] is True, preview
    assert preview["result"]["ok"] is False
    assert preview["result"]["code"] == "confirm_required"
    _validate(preview["result"]["preview"], "preview")
    done = await _call(client, command, entry, confirm=True, **params)
    assert done["success"] is True, done
    _validate(done["result"], "result")
    return done["result"]


def _labels(hass: HomeAssistant, entity_id: str = ZOMBIE) -> set[str]:
    return set(er.async_get(hass).async_get(entity_id).labels)


def _log(hass: HomeAssistant, entry: MockConfigEntry) -> list[dict[str, Any]]:
    return hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id].entries()


def _score(entry: MockConfigEntry) -> int:
    return entry.runtime_data.data["global_score"]


async def _snapshot(client: Any, entry: MockConfigEntry) -> dict[str, Any]:
    response = await _call(client, "haghs/panel/snapshot", entry)
    assert response["success"] is True
    return response["result"]


# --- Round trips (SPEC 8 E) -------------------------------------------------------------------------------------


async def test_action_ignore_roundtrip(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass)
    start_labels, start_score = _labels(hass), _score(entry)
    rev = entry.runtime_data.result_rev
    preview = (await _call(client, "ignore", entry, entity_id=ZOMBIE))["result"]["preview"]
    assert preview["label"] == {"label_id": "haghs_ignore", "name": "haghs_ignore"}
    assert preview["create_label"] is None
    assert preview["gain"]["score_before"] == start_score

    done = await _do(client, "ignore", entry, entity_id=ZOMBIE)
    assert done["ok"] is True
    assert done["rev"] == entry.runtime_data.result_rev > rev  # refreshed
    assert _labels(hass) == start_labels | {"haghs_ignore"}
    assert (
        _score(entry) == preview["gain"]["score_after"] > start_score
    )  # the gain the dialog showed
    assert ZOMBIE not in entry.runtime_data.cycle.zombies
    row = next(
        item
        for item in (await _snapshot(client, entry))["exclusions"]["items"]
        if item["entity_id"] == ZOMBIE
    )
    assert (row["kind"], row["set_by"], row["undo"]) == (
        "label",
        "haghs",
        {"kind": "remove_label", "label_id": "haghs_ignore"},
    )
    ignore_log = _log(hass, entry)[-1]
    assert {k: ignore_log[k] for k in ("action", "target", "result", "before", "after")} == {
        "action": "ignore",
        "target": ZOMBIE,
        "result": "ok",
        "before": {"labels": []},
        "after": {"labels": ["haghs_ignore"], "label_id": "haghs_ignore"},
    }
    assert ignore_log["user_id"] is not None

    undone = await _do(client, "unignore", entry, entity_id=ZOMBIE, label_id="haghs_ignore")
    assert undone["ok"] is True
    assert _labels(hass) == start_labels
    assert _score(entry) == start_score
    assert ZOMBIE in entry.runtime_data.cycle.zombies
    unignore_log = _log(hass, entry)[-1]
    assert (unignore_log["action"], unignore_log["undo_of"]) == ("unignore", ignore_log["id"])
    jsonschema.Draft202012Validator(pf.load_schema("actions")).validate(
        hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id].payload()
    )


async def test_action_ignore_creates_label(hass: HomeAssistant, client: Any) -> None:
    """No ignore label set up: the label haghs_ignore is created, added to the ignore labels and to the entity."""
    entry = await _setup(hass, labels=())
    preview = (await _call(client, "ignore", entry, entity_id=ZOMBIE))["result"]["preview"]
    assert (preview["label"], preview["labels"], preview["create_label"]) == (
        None,
        [],
        "haghs_ignore",
    )
    assert lr.async_get(hass).async_get_label("haghs_ignore") is None  # the preview creates nothing

    done = await _do(client, "ignore", entry, entity_id=ZOMBIE)
    await hass.async_block_till_done()  # the entry reloads with its new ignore label
    assert done["rev"] is None  # the reload calculates
    label = next(iter(lr.async_get(hass).labels.values()))
    assert label.name == "haghs_ignore"
    assert entry.options[CONF_IGNORE_LABELS] == [label.label_id]
    assert _labels(hass) == {label.label_id}
    assert ZOMBIE not in entry.runtime_data.cycle.zombies  # the new coordinator ignores it
    record = _log(hass, entry)[-1]
    assert (record["before"], record["after"]) == (
        {"labels": [], "ignore_labels": []},
        {
            "labels": [label.label_id],
            "label_id": label.label_id,
            "ignore_labels": [label.label_id],
            "label_created": True,
        },
    )

    # Unignore removes the label from the entity; the label and the option stay (SPEC 8 E).
    await _do(client, "unignore", entry, entity_id=ZOMBIE, label_id=label.label_id)
    assert _labels(hass) == set()
    assert lr.async_get(hass).async_get_label(label.label_id) is not None
    assert entry.options[CONF_IGNORE_LABELS] == [label.label_id]
    assert ZOMBIE in entry.runtime_data.cycle.zombies


async def test_action_ignore_reuses_an_existing_haghs_ignore_label(
    hass: HomeAssistant, client: Any
) -> None:
    """The label exists but is no ignore label: it is reused (not created twice) and added to the ignore labels."""
    entry = await _setup(hass, labels=())
    existing = lr.async_get(hass).async_create("haghs_ignore")
    await _do(client, "ignore", entry, entity_id=ZOMBIE)
    await hass.async_block_till_done()
    assert len(lr.async_get(hass).labels) == 1
    assert entry.options[CONF_IGNORE_LABELS] == [existing.label_id]
    assert _log(hass, entry)[-1]["after"]["label_created"] is False


@pytest.mark.parametrize(
    ("failure", "code", "result"),
    [
        pytest.param(RuntimeError("options"), "error", "error", id="error"),
        pytest.param(HomeAssistantError("options"), "ha_refused", "refused", id="ha-refused"),
    ],
)
async def test_action_ignore_takes_the_label_back_when_the_ignore_labels_cannot_be_updated(
    hass: HomeAssistant, client: Any, failure: Exception, code: str, result: str
) -> None:
    """Two writes: the label on the entity, then the entry's ignore labels. If the second fails, the first is undone."""
    entry = await _setup(hass, labels=())
    kitchen = lr.async_get(hass).async_create("kitchen")
    er.async_get(hass).async_update_entity(ZOMBIE, labels={kitchen.label_id})
    preview = await _call(client, "ignore", entry, entity_id=ZOMBIE)
    assert preview["result"]["code"] == "confirm_required"
    with patch.object(
        hass.config_entries, "async_update_entry", Mock(side_effect=failure)
    ) as update:
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    update.assert_called_once()
    assert response["success"] is False
    assert response["error"]["code"] == code
    assert _labels(hass) == {kitchen.label_id}  # exactly the labels from before
    assert entry.options[CONF_IGNORE_LABELS] == []
    assert ZOMBIE in entry.runtime_data.cycle.zombies
    record = _log(hass, entry)[-1]
    assert (record["action"], record["result"], record["error_code"]) == ("ignore", result, code)
    assert (record["before"], record["after"]) == (
        {"labels": [kitchen.label_id], "ignore_labels": []},
        None,
    )


async def test_action_ignore_with_several_labels_takes_the_first_or_the_chosen_one(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass, labels=("first", "second"))
    preview = (await _call(client, "ignore", entry, entity_id=ZOMBIE))["result"]["preview"]
    assert preview["label"]["label_id"] == "first"
    assert [item["label_id"] for item in preview["labels"]] == ["first", "second"]
    await _do(client, "ignore", entry, entity_id=ZOMBIE, label_id="second")
    assert _labels(hass) == {"second"}


async def test_action_ignore_with_a_label_that_is_no_ignore_label_is_refused(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass)
    lr.async_get(hass).async_create("other")
    response = await _call(
        client, "ignore", entry, entity_id=ZOMBIE, label_id="other", confirm=True
    )
    assert response["error"]["code"] == "no_ignore_label"
    assert _labels(hass) == set()
    assert (_log(hass, entry)[-1]["result"], _log(hass, entry)[-1]["error_code"]) == (
        "refused",
        "no_ignore_label",
    )


async def test_action_disable_roundtrip(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass)
    start_score = _score(entry)
    preview = (await _call(client, "disable", entry, entity_id=ZOMBIE))["result"]["preview"]
    assert (preview["name"], preview["integration"]) == (ZOMBIE, "test_platform")
    assert preview["gain"]["points"] == preview["gain"]["score_after"] - start_score > 0

    done = await _do(client, "disable", entry, entity_id=ZOMBIE)
    assert done["ok"] is True
    reg_entry = er.async_get(hass).async_get(ZOMBIE)
    assert reg_entry.disabled_by is er.RegistryEntryDisabler.USER
    assert _score(entry) == preview["gain"]["score_after"]
    disable_log = _log(hass, entry)[-1]
    assert (disable_log["before"], disable_log["after"]) == (
        {"disabled_by": None},
        {"disabled_by": "user"},
    )
    row = next(
        item
        for item in (await _snapshot(client, entry))["exclusions"]["items"]
        if item["entity_id"] == ZOMBIE
    )
    assert (row["kind"], row["set_by"], row["undo"]) == (
        "disabled_entity",
        "haghs",
        {"kind": "enable_entity"},
    )

    enable_preview = (await _call(client, "enable", entry, entity_id=ZOMBIE))["result"]["preview"]
    # The source entry of the test platform cannot unload: Home Assistant would need a restart.
    assert enable_preview["reload_after_s"] is None
    undone = await _do(client, "enable", entry, entity_id=ZOMBIE)
    assert (undone["ok"], undone["reload_after_s"]) == (True, None)
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is None
    enable_log = _log(hass, entry)[-1]
    assert (enable_log["after"], enable_log["undo_of"]) == (
        {"disabled_by": None},
        disable_log["id"],
    )
    # The entity runs again (here: its state comes back unavailable) and counts as before.
    pf.zombie(hass, ZOMBIE)
    await entry.runtime_data.async_refresh()
    assert _score(entry) == start_score


async def test_action_enable_says_when_home_assistant_reloads(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass)
    er.async_get(hass).async_update_entity(ZOMBIE, disabled_by=er.RegistryEntryDisabler.USER)
    source = hass.config_entries.async_get_entry(pf.SOURCE_ENTRY)
    with patch.object(source, "supports_unload", True):
        done = await _do(client, "enable", entry, entity_id=ZOMBIE)
    assert done["reload_after_s"] == 30


async def test_action_enable_device_disabled_refused(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass, zombies=())
    device = pf._device(hass, "garage")
    pf.zombie(hass, ZOMBIE, device.id, disabled_by=er.RegistryEntryDisabler.USER)
    dr.async_get(hass).async_update_device(device.id, disabled_by=dr.DeviceEntryDisabler.USER)
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is er.RegistryEntryDisabler.USER
    response = await _call(client, "enable", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "device_disabled"
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is er.RegistryEntryDisabler.USER
    assert _log(hass, entry)[-1]["error_code"] == "device_disabled"


async def test_action_enable_of_a_disabled_integration_entry_is_refused(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass)
    er.async_get(hass).async_update_entity(ZOMBIE, disabled_by=er.RegistryEntryDisabler.USER)
    source = hass.config_entries.async_get_entry(pf.SOURCE_ENTRY)
    with patch.object(source, "disabled_by", ConfigEntryDisabler.USER):
        response = await _call(client, "enable", entry, entity_id=ZOMBIE, confirm=True)
    # No English text from Python: the code alone, the panel shows its translated text (round 2, 4d).
    assert response["error"] == {"code": "ha_refused", "message": "ha_refused"}
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is er.RegistryEntryDisabler.USER
    assert _log(hass, entry)[-1]["error_code"] == "ha_refused"


async def test_excluded_undo_manual_disable(hass: HomeAssistant, client: Any) -> None:
    """An entity disabled in Home Assistant before HAGHS: Enable works the same, with no HAGHS action to undo."""
    entry = await _setup(hass, zombies=())
    pf.zombie(hass, ZOMBIE, disabled_by=er.RegistryEntryDisabler.USER)
    done = await _do(client, "enable", entry, entity_id=ZOMBIE)
    assert done["ok"] is True
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is None
    assert _log(hass, entry)[-1]["undo_of"] is None
    # And back: it is a zombie again after the next cycle, so Disable is offered again.
    pf.zombie(hass, ZOMBIE)
    await entry.runtime_data.async_refresh()
    await _do(client, "disable", entry, entity_id=ZOMBIE)
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is er.RegistryEntryDisabler.USER


async def test_excluded_undo_manual_label(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass, zombies=())
    pf.zombie(hass, ZOMBIE, labels=make_labels(hass, "haghs_ignore", "unrelated"))
    await entry.runtime_data.async_refresh()
    preview = (await _call(client, "unignore", entry, entity_id=ZOMBIE, label_id="haghs_ignore"))[
        "result"
    ]["preview"]
    assert preview["would_count"] is True  # unavailable for hours: it counts once the label is gone
    await _do(client, "unignore", entry, entity_id=ZOMBIE, label_id="haghs_ignore")
    assert _labels(hass) == {"unrelated"}  # exactly that label
    assert _log(hass, entry)[-1]["undo_of"] is None
    assert ZOMBIE in entry.runtime_data.cycle.zombies


async def test_unignore_of_the_core_lag_row(hass: HomeAssistant, client: Any) -> None:
    """The Core lag row of an update entity with the label on it can be undone like an entity row."""
    entry = await _setup(hass, zombies=())
    reg_entry = er.async_get(hass).async_get_or_create(
        "update", "test_platform", "core", suggested_object_id="home_assistant_core_update"
    )
    er.async_get(hass).async_update_entity(
        reg_entry.entity_id, labels=make_labels(hass, "haghs_ignore")
    )
    hass.states.async_set(
        reg_entry.entity_id, "on", {"installed_version": "1", "latest_version": "2"}
    )
    await _do(client, "unignore", entry, entity_id=reg_entry.entity_id, label_id="haghs_ignore")
    assert _labels(hass, reg_entry.entity_id) == set()


# --- Refusals ---------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("command", "params"),
    [
        ("haghs/recalculate", {}),
        ("ignore", {"entity_id": ZOMBIE, "confirm": True}),
        ("unignore", {"entity_id": ZOMBIE, "label_id": "haghs_ignore", "confirm": True}),
        ("disable", {"entity_id": ZOMBIE, "confirm": True}),
        ("enable", {"entity_id": ZOMBIE, "confirm": True}),
    ],
)
async def test_non_admin_refused(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    measured,
    command: str,
    params: dict[str, Any],
) -> None:
    client = await _client(hass, hass_ws_client, hass_read_only_access_token)
    entry = await _setup(hass)
    response = await _call(client, command, entry, **params)
    assert response["error"]["code"] == "unauthorized"
    assert _labels(hass) == set()
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is None
    assert hass.data.get(action_log.DATA_ACTION_LOGS, {}).get(entry.entry_id) is None  # nothing ran


@pytest.mark.parametrize("command", ["ignore", "disable"])
@pytest.mark.parametrize("confirm", ["delete", 1, "true", None])
async def test_wrong_confirm_refused(
    hass: HomeAssistant, client: Any, command: str, confirm: Any
) -> None:
    entry = await _setup(hass)
    response = await _call(client, command, entry, entity_id=ZOMBIE, confirm=confirm)
    assert response["error"]["code"] == "invalid_format"
    assert _labels(hass) == set()
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is None


@pytest.mark.parametrize("command", ["ignore", "disable"])
async def test_without_confirm_nothing_changes_and_nothing_is_logged(
    hass: HomeAssistant, client: Any, command: str
) -> None:
    entry = await _setup(hass)
    rev = entry.runtime_data.result_rev
    for params in ({}, {"confirm": False}):
        response = await _call(client, command, entry, entity_id=ZOMBIE, **params)
        assert response["result"]["code"] == "confirm_required"
    assert _labels(hass) == set()
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is None
    assert _log(hass, entry) == []
    assert entry.runtime_data.result_rev == rev


@pytest.mark.parametrize("command", ["ignore", "disable"])
async def test_not_a_zombie_refused(hass: HomeAssistant, client: Any, command: str) -> None:
    entry = await _setup(hass)
    for target in (HEALTHY, "sensor.not_there"):
        response = await _call(client, command, entry, entity_id=target, confirm=True)
        assert response["error"]["code"] == "not_a_zombie", target
    # Ignored since the last cycle (still in its zombie list): refused, nothing written twice.
    er.async_get(hass).async_update_entity(ZOMBIE, labels=make_labels(hass, "haghs_ignore"))
    response = await _call(client, command, entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "not_a_zombie"
    assert er.async_get(hass).async_get(HEALTHY).disabled_by is None
    assert [record["error_code"] for record in _log(hass, entry)] == ["not_a_zombie"] * 3


async def test_not_excluded_refused(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass, zombies=(ZOMBIE, "sensor.plug"))
    device = pf._device(hass, "hub")
    pf.zombie(hass, "sensor.hub_status", device.id)
    dr.async_get(hass).async_update_device(device.id, labels=make_labels(hass, "haghs_ignore"))
    er.async_get(hass).async_update_entity("sensor.plug", labels=make_labels(hass, "other"))
    cases = [
        ("unignore", ZOMBIE, {"label_id": "haghs_ignore"}),  # no label at all
        (
            "unignore",
            "sensor.hub_status",
            {"label_id": "haghs_ignore"},
        ),  # the label is on the device
        ("unignore", "sensor.plug", {"label_id": "other"}),  # not an ignore label
        ("unignore", "automation.x", {"label_id": "haghs_ignore"}),  # not in the Excluded list
        ("enable", ZOMBIE, {}),  # not disabled
        ("enable", "sensor.not_there", {}),
    ]
    for command, target, params in cases:
        response = await _call(client, command, entry, entity_id=target, confirm=True, **params)
        assert response["error"]["code"] == "not_excluded", (command, target)
    # Disabled by its integration, not by the user: not a row of the Excluded list.
    er.async_get(hass).async_update_entity(ZOMBIE, disabled_by=er.RegistryEntryDisabler.INTEGRATION)
    response = await _call(client, "enable", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "not_excluded"


async def test_incomplete_cycle_refuses_ignore_and_disable(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass)
    coord = entry.runtime_data
    coord.cycle = changed(
        coord, ZombiesCheck, deferred=True
    )  # the zombie check waited for the start
    for command in ("ignore", "disable"):
        response = await _call(client, command, entry, entity_id=ZOMBIE, confirm=True)
        assert response["error"]["code"] == "incomplete"
    assert _labels(hass) == set()


async def test_recalculate_rate_limit(hass: HomeAssistant, client: Any, freezer) -> None:
    entry = await _setup(hass)
    rev = entry.runtime_data.result_rev
    first = await _call(client, "haghs/recalculate", entry)
    assert first["success"] is True
    _validate(first["result"], "result")
    assert (first["result"]["ok"], first["result"]["rev"]) == (True, rev + 1)
    second = await _call(client, "haghs/recalculate", entry)
    assert second["error"]["code"] == "rate_limited"
    freezer.tick(timedelta(seconds=11))
    third = await _call(client, "haghs/recalculate", entry)
    assert third["result"]["rev"] == rev + 2
    assert [(r["action"], r["result"], r["error_code"]) for r in _log(hass, entry)] == [
        ("recalculate", "ok", None),
        ("recalculate", "refused", "rate_limited"),
        ("recalculate", "ok", None),
    ]


async def test_busy_while_another_write_of_the_entry_runs(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass)
    lock = action_log.writes_of(hass, entry.entry_id).lock
    await lock.acquire()
    try:
        for command, params in (
            ("haghs/recalculate", {}),
            ("ignore", {"entity_id": ZOMBIE, "confirm": True}),
        ):
            response = await _call(client, command, entry, **params)
            assert response["error"]["code"] == "busy"
    finally:
        lock.release()
    assert _labels(hass) == set()
    await asyncio.sleep(0)


async def test_home_assistant_refusing_the_write_is_ha_refused(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass)
    with patch.object(
        er.EntityRegistry, "async_update_entity", side_effect=ValueError("not allowed")
    ):
        response = await _call(client, "disable", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"] == {"code": "ha_refused", "message": "not allowed"}
    assert _log(hass, entry)[-1]["error_code"] == "ha_refused"


async def test_an_unexpected_error_is_error(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass)
    with patch.object(er.EntityRegistry, "async_update_entity", side_effect=RuntimeError("x")):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"] == {"code": "error", "message": "error"}
    assert _log(hass, entry)[-1]["result"] == "error"


async def test_unknown_and_unloaded_entries(hass: HomeAssistant, client: Any) -> None:
    entry = await _setup(hass)
    response = await _call(client, "disable", MockConfigEntry(domain=DOMAIN), entity_id=ZOMBIE)
    assert response["error"]["code"] == "not_found"
    await hass.config_entries.async_unload(entry.entry_id)
    response = await _call(client, "disable", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "not_loaded"
    assert er.async_get(hass).async_get(ZOMBIE).disabled_by is None


# --- The snapshot hook ------------------------------------------------------------------------------------------


async def test_snapshot_turns_on_the_actions_of_this_package(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass)
    enabled = (await _snapshot(client, entry))["actions_enabled"]
    assert enabled == {
        "recalculate": True,
        "ignore": True,
        "unignore": True,
        "disable": True,
        "enable": True,
        "delete_entity": False,
        "delete_device": False,
        "install_update": False,
        "start_backup": False,
        "bulk": True,
        "pause": True,
        "resume": True,
        "ignore_restart": True,
        "count_restart": True,
    }
    assert actions_api.ACTIONS == ("recalculate", "ignore", "unignore", "disable", "enable")
    # Registered: this package's actions and those of P7 (they stay off above: no target in this cycle).
    assert api.enabled_actions(hass) == frozenset(
        actions_api.ACTIONS
        + actions_irreversible.ACTIONS
        + actions_bulk.ACTIONS
        + actions_pause.ACTIONS
        + actions_restart.ACTIONS
    )


def test_a_command_turns_on_only_its_own_action() -> None:
    """The action is the last part of the command type, known to the snapshot and offered by the command's module."""
    import sys
    from types import ModuleType

    module = ModuleType("pkg_first")
    module.ACTIONS = ("ignore", "unknown_action")

    def command(command_type: Any, module_name: str = "pkg_first") -> Any:
        handler = Mock(spec=["_ws_command", "__module__"])
        handler._ws_command = command_type
        handler.__module__ = module_name
        return handler

    with patch.dict(sys.modules, {module.__name__: module}):
        assert api._command_action(command("haghs/action/ignore")) == "ignore"
        assert (
            api._command_action(command("haghs/action/unknown_action")) is None
        )  # not in the snapshot
        assert (
            api._command_action(command("haghs/action/disable")) is None
        )  # not offered by its module
        assert api._command_action(command("haghs/action/ignore", "pkg_gone")) is None
        assert api._command_action(command(None)) is None
    assert api._command_action(actions_api.ws_recalculate) == "recalculate"
    assert [api._command_action(handler) for handler in actions_api.COMMANDS] == list(
        actions_api.ACTIONS
    )


async def test_no_actions_before_the_commands_are_registered(hass: HomeAssistant) -> None:
    assert api.enabled_actions(hass) == frozenset()


async def test_a_package_whose_commands_fail_to_register_enables_nothing(
    hass: HomeAssistant,
) -> None:
    from homeassistant.components import websocket_api

    def register(_hass: HomeAssistant, command: Any) -> None:
        if getattr(command, "__module__", "") == actions_api.__name__:
            raise ValueError("refused")

    with patch.object(websocket_api, "async_register_command", side_effect=register):
        await api.async_register_commands(hass)
    assert api.enabled_actions(hass) == frozenset(
        actions_irreversible.ACTIONS
        + actions_bulk.ACTIONS
        + actions_pause.ACTIONS
        + actions_restart.ACTIONS
    )  # none of this package's


async def test_an_action_whose_own_command_fails_to_register_stays_off(hass: HomeAssistant) -> None:
    """One command that cannot register turns off only its own action (review round 1, 3f)."""
    from homeassistant.components import websocket_api

    def register(_hass: HomeAssistant, command: Any) -> None:
        if command is actions_api.ws_enable:
            raise ValueError("refused")

    with patch.object(websocket_api, "async_register_command", side_effect=register):
        await api.async_register_commands(hass)
    assert api.enabled_actions(hass) == frozenset(
        {
            "recalculate",
            "ignore",
            "unignore",
            "disable",
            *actions_irreversible.ACTIONS,
            *actions_bulk.ACTIONS,
            *actions_pause.ACTIONS,
            *actions_restart.ACTIONS,
        }
    )


# --- Review round 1 (P4 code review, 2026-12-10) ----------------------------------------------------------------


def test_only_an_entity_the_user_disabled_gets_the_enable_undo() -> None:
    """Disabled by an integration or by Home Assistant: no Enable button (the server refuses it anyway)."""
    assert excluded._undo(Exclusion("disabled_entity", disabled_by="user"), None) == {
        "kind": "enable_entity"
    }
    for disabler in ("integration", "hass", None):
        assert excluded._undo(Exclusion("disabled_entity", disabled_by=disabler), None) == {
            "kind": "none",
            "reason": "disabled_entity",
        }, disabler


async def test_a_preview_is_never_written_to_the_action_log(
    hass: HomeAssistant, client: Any
) -> None:
    """Opening a dialog is no attempt: a refused preview (also busy) leaves the log as it was (review round 1, 3a)."""
    entry = await _setup(hass)
    for command, target, params, code in (
        ("ignore", HEALTHY, {}, "not_a_zombie"),
        ("disable", HEALTHY, {"confirm": False}, "not_a_zombie"),
        ("unignore", ZOMBIE, {"label_id": "haghs_ignore"}, "not_excluded"),
        ("enable", ZOMBIE, {}, "not_excluded"),
    ):
        response = await _call(client, command, entry, entity_id=target, **params)
        assert response["error"]["code"] == code, command
    lock = action_log.writes_of(hass, entry.entry_id).lock
    await lock.acquire()
    try:
        response = await _call(client, "disable", entry, entity_id=ZOMBIE)
        assert response["error"]["code"] == "busy"
    finally:
        lock.release()
    assert _log(hass, entry) == []
    # The same refusal, confirmed, is an attempt and is logged.
    response = await _call(client, "ignore", entry, entity_id=HEALTHY, confirm=True)
    assert response["error"]["code"] == "not_a_zombie"
    assert [(r["action"], r["result"], r["error_code"]) for r in _log(hass, entry)] == [
        ("ignore", "refused", "not_a_zombie")
    ]


async def test_unignore_names_what_still_excludes_the_entity(
    hass: HomeAssistant, client: Any
) -> None:
    """Another ignore label on the entity or its device keeps it excluded: the preview says so (review round 1, 3b)."""
    entry = await _setup(hass, zombies=(), labels=("haghs_ignore", "away"))
    device = pf._device(hass, "garage")
    pf.zombie(hass, ZOMBIE, device.id, labels={"haghs_ignore", "away"})
    await entry.runtime_data.async_refresh()

    async def preview() -> dict[str, Any]:
        found = (await _call(client, "unignore", entry, entity_id=ZOMBIE, label_id="haghs_ignore"))[
            "result"
        ]["preview"]
        _validate(found, "preview")
        return found

    away = {"label_id": "away", "name": "away"}
    found = await preview()
    assert (found["would_count"], found["still_excluded"]) == (
        False,
        {"kind": "label", "via": "entity", "label": away},
    )
    er.async_get(hass).async_update_entity(ZOMBIE, labels=make_labels(hass, "haghs_ignore"))
    dr.async_get(hass).async_update_device(device.id, labels=make_labels(hass, "away"))
    found = await preview()
    assert (found["would_count"], found["still_excluded"]) == (
        False,
        {"kind": "label", "via": "device", "label": away},
    )
    # Nothing else excludes it: it counts again (unavailable for hours), as before.
    dr.async_get(hass).async_update_device(device.id, labels=set())
    found = await preview()
    assert (found["would_count"], found["still_excluded"]) == (True, None)
    # The write itself is unchanged: exactly the row's label goes.
    er.async_get(hass).async_update_entity(ZOMBIE, labels=make_labels(hass, "haghs_ignore", "away"))
    await _do(client, "unignore", entry, entity_id=ZOMBIE, label_id="haghs_ignore")
    assert _labels(hass) == {"away"}


async def test_the_dialog_takes_the_area_of_the_device_on_older_home_assistant(
    hass: HomeAssistant, client: Any
) -> None:
    """Without `async_get_effective_area_id`: the entity's own area, else its device's (review round 1, 3e)."""
    from homeassistant.helpers import area_registry as ar

    entry = await _setup(hass, zombies=())
    garage = ar.async_get(hass).async_create("Garage")
    attic = ar.async_get(hass).async_create("Attic")
    device = pf._device(hass, "garage")
    dr.async_get(hass).async_update_device(device.id, area_id=garage.id)
    pf.zombie(hass, ZOMBIE, device.id)
    await entry.runtime_data.async_refresh()
    with patch.object(er, "async_get_effective_area_id", None, create=True):
        found = (await _call(client, "disable", entry, entity_id=ZOMBIE))["result"]["preview"]
        assert found["area_name"] == "Garage"
        er.async_get(hass).async_update_entity(ZOMBIE, name="Garage door battery", area_id=attic.id)
        found = (await _call(client, "disable", entry, entity_id=ZOMBIE))["result"]["preview"]
        assert found["area_name"] == "Attic"


# --- Review round 2 (PR #281) -----------------------------------------------------------------------------------


async def test_ignore_is_refused_when_the_label_cannot_be_made(
    hass: HomeAssistant, client: Any
) -> None:
    """The label registry gives no haghs_ignore (`_ensure_default_label` None): refused, nothing written."""
    entry = await _setup(hass, labels=())
    with patch.object(actions_api, "_ensure_default_label", Mock(return_value=None)):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"] == {"code": "no_ignore_label", "message": "no_ignore_label"}
    assert _labels(hass) == set()
    assert entry.options[CONF_IGNORE_LABELS] == []
    assert [(r["action"], r["result"], r["error_code"]) for r in _log(hass, entry)] == [
        ("ignore", "refused", "no_ignore_label")
    ]


@pytest.mark.parametrize("command", ["ignore", "disable"])
async def test_a_zombie_without_a_registry_entry_is_refused_without_english_text(
    hass: HomeAssistant, client: Any, command: str
) -> None:
    """Home Assistant keeps no labels or settings for it: `ha_refused`, the code only (round 2, 3 and 4d)."""
    entry = await _setup(hass)
    er.async_get(hass).async_remove(ZOMBIE)
    assert ZOMBIE in entry.runtime_data.cycle.zombies
    response = await _call(client, command, entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"] == {"code": "ha_refused", "message": "ha_refused"}
    assert _log(hass, entry)[-1]["error_code"] == "ha_refused"


async def test_an_entity_gone_between_check_and_write_is_changed(
    hass: HomeAssistant, client: Any
) -> None:
    """The registry entry the check found is gone when Ignore writes: `changed`, nothing written (round 2, 3)."""
    entry = await _setup(hass)
    checked = er.async_get(hass).async_get(ZOMBIE)
    er.async_get(hass).async_remove(ZOMBIE)
    with patch.object(actions_api, "current_zombie", Mock(return_value=checked)):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"] == {"code": "changed", "message": "changed"}
    assert er.async_get(hass).async_get(ZOMBIE) is None
    assert _log(hass, entry)[-1]["error_code"] == "changed"


async def test_unignore_of_an_entity_without_a_state_does_not_know_if_it_counts(
    hass: HomeAssistant, client: Any
) -> None:
    """No state (not running): `would_count` is None, the dialog promises nothing (round 2, 3)."""
    entry = await _setup(hass, zombies=())
    pf.zombie(hass, ZOMBIE, labels={"haghs_ignore"})
    await entry.runtime_data.async_refresh()
    hass.states.async_remove(ZOMBIE)
    found = (await _call(client, "unignore", entry, entity_id=ZOMBIE, label_id="haghs_ignore"))[
        "result"
    ]["preview"]
    _validate(found, "preview")
    assert (found["would_count"], found["still_excluded"]) == (None, None)


async def test_a_pending_update_never_counts_as_a_zombie_again(hass: HomeAssistant) -> None:
    """`_would_count` is False outside the zombie domains, whatever the state (round 2, 4e).

    The zombie is unavailable: since variant B an unknown sensor is no zombie (Q1d)."""
    coord = past_every_grace(hass)
    hass.states.async_set("update.home_assistant_core_update", "unknown")
    hass.states.async_set(ZOMBIE, "unavailable")
    assert action_parts.counts_after(hass, coord, "update.home_assistant_core_update") is False
    assert action_parts.counts_after(hass, coord, ZOMBIE) is True


async def test_the_ignore_result_says_whether_the_entry_reloads(
    hass: HomeAssistant, client: Any
) -> None:
    """`reloading` is the server's word for the reload note, not a missing rev (round 2, 4a)."""
    entry = await _setup(hass)
    done = await _do(client, "ignore", entry, entity_id=ZOMBIE)
    assert (done["reloading"], isinstance(done["rev"], int)) == (False, True)
    # The recalculation fails after the write: rev is null, but nothing reloads.
    pf.zombie(hass, "sensor.other")
    await entry.runtime_data.async_refresh()
    with patch.object(entry.runtime_data, "async_refresh", Mock(side_effect=RuntimeError("cycle"))):
        done = await _do(client, "ignore", entry, entity_id="sensor.other")
    assert (done["rev"], done["reloading"]) == (None, False)

    fresh = await _setup_second(hass)
    done = await _do(client, "ignore", fresh, entity_id=ZOMBIE)
    assert (done["rev"], done["reloading"]) == (None, True)
    await hass.async_block_till_done()  # the reload runs in the background


async def test_ignore_says_no_reload_when_the_ignore_labels_stay_the_same(
    hass: HomeAssistant, client: Any
) -> None:
    """A stale `haghs_ignore` id in the options (label deleted in HA): the label is made again under the same id,
    the options do not change, nothing reloads, so the result says so and the panel recalculates now."""
    entry = await _setup(hass, labels=(), options={CONF_IGNORE_LABELS: ["haghs_ignore"]})
    done = await _do(client, "ignore", entry, entity_id=ZOMBIE)
    assert (done["reloading"], isinstance(done["rev"], int)) == (False, True)
    assert "haghs_ignore" in er.async_get(hass).async_get(ZOMBIE).labels
    assert entry.options[CONF_IGNORE_LABELS] == ["haghs_ignore"]


async def _setup_second(hass: HomeAssistant) -> MockConfigEntry:
    """A second HAGHS entry without ignore labels (Ignore then adds one and the entry reloads)."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Second",
        data={},
        options={CONF_IGNORE_LABELS: []},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_the_ignore_preview_says_whether_haghs_ignore_is_created_or_reused(
    hass: HomeAssistant, client: Any
) -> None:
    """Created only when no label of that name exists; else reused, and named in the dialog (round 2, 4c)."""
    entry = await _setup(hass, labels=())
    found = (await _call(client, "ignore", entry, entity_id=ZOMBIE))["result"]["preview"]
    _validate(found, "preview")
    assert (found["create_label"], found["label"], found["adds_ignore_label"]) == (
        "haghs_ignore",
        None,
        True,
    )
    existing = lr.async_get(hass).async_create("haghs_ignore")
    found = (await _call(client, "ignore", entry, entity_id=ZOMBIE))["result"]["preview"]
    _validate(found, "preview")
    assert (found["create_label"], found["label"], found["adds_ignore_label"]) == (
        None,
        {"label_id": existing.label_id, "name": "haghs_ignore"},
        True,
    )
    configured = await _setup_second(hass)
    hass.config_entries.async_update_entry(
        configured, options={CONF_IGNORE_LABELS: [existing.label_id]}
    )
    await hass.async_block_till_done()
    found = (await _call(client, "ignore", configured, entity_id=ZOMBIE))["result"]["preview"]
    assert (found["create_label"], found["adds_ignore_label"]) == (None, False)
