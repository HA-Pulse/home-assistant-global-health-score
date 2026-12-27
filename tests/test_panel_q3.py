"""Panel action logic, package Q3 (v2.6.0b3): the write layer's rollback, undo matching and delete guards.

- 4-4: an Ignore that created the label haghs_ignore and then failed takes everything it wrote back (the label on
  the entity, and the label itself while nothing else uses it); a rollback that fails itself only adds a WARNING,
  the action log keeps the original failure.
- 4-14: an Unignore is the undo (`undo_of`) only of the ignore of the same label on the same entity.
- 7-8: Delete entity / Delete device refuse a zombie that was ignored since the cycle the user saw, and a cycle whose
  zombie list was incomplete; nothing is deleted.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from dataclasses import replace
from datetime import timedelta
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.checks.zombies import ZombiesCheck
from custom_components.haghs.const import _CONFIG_VERSION, CONF_IGNORE_LABELS, DOMAIN
from tests.one_check import changed
from tests.test_panel import _patches
from tests.test_panel_actions_api import ZOMBIE, _call, _do, _labels, _log, _setup
from tests.test_panel_api import _client
from tests.test_panel_irreversible import (
    REMOVABLE,
    SOURCE,
    ask,
    cycle,
    device,
    log_entries,
    removable_integration,
    zombie,
)


@pytest.fixture
def measured() -> Iterator[None]:
    """PSI and disk patched for the whole test: every action ends with a real recalculation."""
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client: Any, measured: None) -> Any:
    return await _client(hass, hass_ws_client)


# --- 4-4: a failed Ignore takes back what it created ---------------------------------------------------------


def _haghs_ignore(hass: HomeAssistant) -> list[str]:
    return [
        label_id
        for label_id, label in lr.async_get(hass).labels.items()
        if label.name == "haghs_ignore"
    ]


async def test_a_failed_ignore_deletes_the_label_it_created(
    hass: HomeAssistant, client: Any
) -> None:
    """No ignore label yet: Ignore creates haghs_ignore, the ignore labels cannot be updated, the label goes again."""
    entry = await _setup(hass, labels=())
    kitchen = lr.async_get(hass).async_create("kitchen")
    er.async_get(hass).async_update_entity(ZOMBIE, labels={kitchen.label_id})
    with patch.object(
        hass.config_entries, "async_update_entry", Mock(side_effect=RuntimeError("options"))
    ):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "error"
    assert _labels(hass) == {kitchen.label_id}
    assert _haghs_ignore(hass) == []  # created by this action, used by nothing: gone again
    assert set(lr.async_get(hass).labels) == {kitchen.label_id}
    record = _log(hass, entry)[-1]
    assert (record["action"], record["result"], record["error_code"], record["after"]) == (
        "ignore",
        "error",
        "error",
        None,
    )

    # Something else carries the new label by the time the action fails (here: a device): the label stays.
    plug = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("t", "plug")}, name="Plug"
    )

    def used_then_failed(*_args: Any, **_kwargs: Any) -> None:
        (label_id,) = _haghs_ignore(hass)
        dr.async_get(hass).async_update_device(plug.id, labels={label_id})
        raise RuntimeError("options")

    with patch.object(
        hass.config_entries, "async_update_entry", Mock(side_effect=used_then_failed)
    ):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "error"
    assert _labels(hass) == {kitchen.label_id}
    (kept,) = _haghs_ignore(hass)
    assert dr.async_get(hass).async_get(plug.id).labels == {kept}


async def test_an_ignore_that_created_the_label_for_an_entity_gone_meanwhile_deletes_it(
    hass: HomeAssistant, client: Any
) -> None:
    """The label is created first, then the entity turns out gone (`changed`): the new label goes again."""
    entry = await _setup(hass, labels=())
    checked = er.async_get(hass).async_get(ZOMBIE)
    er.async_get(hass).async_remove(ZOMBIE)
    with patch(
        "custom_components.haghs.panel.actions_api._current_zombie", Mock(return_value=checked)
    ):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"] == {"code": "changed", "message": "changed"}
    assert _haghs_ignore(hass) == []
    assert entry.options[CONF_IGNORE_LABELS] == []
    assert _log(hass, entry)[-1]["error_code"] == "changed"


async def test_a_failed_rollback_warns_and_the_log_keeps_the_original_failure(
    hass: HomeAssistant, client: Any, caplog: pytest.LogCaptureFixture
) -> None:
    """Home Assistant refuses the ignore labels (`ha_refused`); giving the entity its labels back fails too. The
    answer and the action log say `ha_refused`, a WARNING names the entity, and the label it still carries stays."""
    entry = await _setup(hass, labels=())
    registry = er.async_get(hass)
    real_update = registry.async_update_entity
    calls: list[dict[str, Any]] = []

    def first_write_then_fail(entity_id: str, **kwargs: Any) -> Any:
        calls.append(kwargs)
        if len(calls) == 1:
            return real_update(entity_id, **kwargs)
        raise RuntimeError("registry")

    caplog.set_level(logging.WARNING)
    with (
        patch.object(
            hass.config_entries,
            "async_update_entry",
            Mock(side_effect=HomeAssistantError("options")),
        ),
        patch.object(registry, "async_update_entity", Mock(side_effect=first_write_then_fail)),
    ):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "ha_refused"
    assert len(calls) == 2  # the write and the failed rollback
    record = _log(hass, entry)[-1]
    assert (record["result"], record["error_code"]) == ("refused", "ha_refused")
    (label_id,) = _haghs_ignore(hass)  # still on the entity: not deleted
    assert _labels(hass) == {label_id}
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert any(ZOMBIE in r.getMessage() and r.exc_info for r in warnings)


# --- 4-14: undo_of matches the label ---------------------------------------------------------------------------


async def test_unignore_is_the_undo_only_of_the_ignore_of_the_same_label(
    hass: HomeAssistant, client: Any
) -> None:
    entry = await _setup(hass, labels=("haghs_ignore", "other"))
    await _do(client, "ignore", entry, entity_id=ZOMBIE, label_id="other")
    ignored = _log(hass, entry)[-1]
    assert (ignored["action"], ignored["after"]["label_id"]) == ("ignore", "other")
    # The user adds haghs_ignore by hand; the Excluded row now names that label first.
    er.async_get(hass).async_update_entity(ZOMBIE, labels={"other", "haghs_ignore"})
    await entry.runtime_data.async_refresh()

    await _do(client, "unignore", entry, entity_id=ZOMBIE, label_id="haghs_ignore")
    first = _log(hass, entry)[-1]
    assert (first["action"], first["result"], first["undo_of"]) == ("unignore", "ok", None)

    await _do(client, "unignore", entry, entity_id=ZOMBIE, label_id="other")
    second = _log(hass, entry)[-1]
    assert (second["action"], second["result"], second["undo_of"]) == (
        "unignore",
        "ok",
        ignored["id"],
    )
    assert _labels(hass) == set()


# --- 7-8: Delete refuses what was ignored since the cycle, and an incomplete cycle ------------------------------


async def _labelled_setup(hass: HomeAssistant, hass_ws_client: Any) -> tuple[Any, Any, str]:
    """As the P7 tests, with one ignore label set up (not on anything yet)."""
    client = await _client(hass, hass_ws_client)
    label_id = lr.async_get(hass).async_create("haghs_ignore").label_id
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Home",
        data={},
        options={CONF_IGNORE_LABELS: [label_id]},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    coord = entry.runtime_data
    coord._registries_ready = True
    coord.boot_time = dt_util.utcnow() - timedelta(hours=3)
    MockConfigEntry(domain="test_platform", entry_id=SOURCE, title="Test platform").add_to_hass(
        hass
    )
    return client, entry, label_id


def _plug(hass: HomeAssistant) -> dr.DeviceEntry:
    removable_integration(hass)
    plug = device(hass, "old plug")
    for entity_id in ("switch.old_plug", "sensor.old_plug_power"):
        zombie(
            hass,
            entity_id,
            device_id=plug.id,
            config_entry_id=REMOVABLE,
            platform="removable_platform",
        )
    return plug


async def test_delete_entity_is_refused_when_the_entity_was_ignored_since_the_cycle(
    hass: HomeAssistant, hass_ws_client: Any, measured: Any
) -> None:
    client, entry, label_id = await _labelled_setup(hass, hass_ws_client)
    zombie(hass, "sensor.old_plug_power")
    await cycle(entry)
    shown = (await ask(client, entry, "delete_entity", entity_id="sensor.old_plug_power"))[
        "result"
    ]["preview"]
    er.async_get(hass).async_update_entity("sensor.old_plug_power", labels={label_id})

    response = await ask(
        client,
        entry,
        "delete_entity",
        entity_id="sensor.old_plug_power",
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["error"] == {"code": "not_a_zombie", "message": "not_a_zombie"}
    assert er.async_get(hass).async_get("sensor.old_plug_power") is not None
    (record,) = await log_entries(hass, entry)
    assert (record["action"], record["result"], record["error_code"]) == (
        "delete_entity",
        "refused",
        "not_a_zombie",
    )


@pytest.mark.parametrize("where", ["entity", "device"])
async def test_delete_device_is_refused_when_a_zombie_or_the_device_was_ignored_since_the_cycle(
    hass: HomeAssistant, hass_ws_client: Any, measured: Any, where: str
) -> None:
    client, entry, label_id = await _labelled_setup(hass, hass_ws_client)
    plug = _plug(hass)
    await cycle(entry)
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    if where == "entity":
        er.async_get(hass).async_update_entity("switch.old_plug", labels={label_id})
    else:
        dr.async_get(hass).async_update_device(plug.id, labels={label_id})

    response = await ask(
        client,
        entry,
        "delete_device",
        device_id=plug.id,
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["error"]["code"] == "not_a_zombie"
    assert dr.async_get(hass).async_get(plug.id) is not None
    assert er.async_get(hass).async_get("switch.old_plug") is not None
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("refused", "not_a_zombie")


def _deferred(coord: Any) -> None:
    coord.cycle = changed(
        coord, ZombiesCheck, deferred=True
    )  # the zombie check waited for the start


def _application_fell_back(coord: Any) -> None:
    coord.cycle = replace(coord.cycle, fallbacks=frozenset({"application"}))


def _cycle_failed(coord: Any) -> None:
    coord.data = {**coord.data, "update_cycle_failed": True}


@pytest.mark.parametrize("incomplete", [_deferred, _application_fell_back, _cycle_failed])
@pytest.mark.parametrize("kind", ["delete_entity", "delete_device"])
async def test_delete_is_refused_when_the_cycle_of_the_zombie_row_was_incomplete(
    hass: HomeAssistant, hass_ws_client: Any, measured: Any, incomplete: Any, kind: str
) -> None:
    client, entry, _label = await _labelled_setup(hass, hass_ws_client)
    plug = _plug(hass)
    await cycle(entry)
    params = (
        {"entity_id": "sensor.old_plug_power"}
        if kind == "delete_entity"
        else {"device_id": plug.id}
    )
    shown = (await ask(client, entry, kind, **params))["result"]["preview"]
    incomplete(entry.runtime_data)

    response = await ask(
        client, entry, kind, **params, confirm="delete", expected=shown["expected"]
    )
    assert response["error"] == {"code": "incomplete", "message": "incomplete"}
    assert er.async_get(hass).async_get("sensor.old_plug_power") is not None
    assert dr.async_get(hass).async_get(plug.id) is not None
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("refused", "incomplete")
