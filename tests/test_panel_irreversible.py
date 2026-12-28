"""P7 delete commands (SPEC item 11): `haghs/action/delete_entity` and `haghs/action/delete_device`.

Real WebSocket client, real registries and a loaded HAGHS entry: success, refusal by HA's rules, a changed list,
a wrong confirmation, an error, and admins only. Nothing is deleted without the exact token and list.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import jsonschema
import pytest
from homeassistant import loader
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, MockModule, mock_integration

from custom_components.haghs.panel import action_log, actions, irreversible_plans, removal
from custom_components.haghs.panel import actions_irreversible as irr
from tests import panel_fixtures as pf
from tests.test_panel import _patches
from tests.test_panel_api import _client, _loaded_entry

SOURCE = "source_entry"
REMOVABLE = "removable_entry"


@pytest.fixture
def measured() -> Iterator[None]:
    """PSI and disk patched for the whole test: every action ends with a real recalculation."""
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


async def setup(
    hass: HomeAssistant, hass_ws_client: Any, token: str | None = None
) -> tuple[Any, Any]:
    """A WebSocket client and a loaded HAGHS entry whose zombie check is past every grace window."""
    client = await _client(hass, hass_ws_client, token)
    entry = await _loaded_entry(hass)
    coord = entry.runtime_data
    coord._registries_ready = True
    coord.boot_time = dt_util.utcnow() - timedelta(hours=3)
    MockConfigEntry(domain="test_platform", entry_id=SOURCE, title="Test platform").add_to_hass(
        hass
    )
    return client, entry


def zombie(
    hass: HomeAssistant,
    entity_id: str,
    *,
    device_id: str | None = None,
    restored: bool = True,
    config_entry_id: str = SOURCE,
    platform: str = "test_platform",
    disabled: bool = False,
) -> er.RegistryEntry:
    """A registered entity, unavailable for two hours; ``restored``: only HA's restored state, nobody provides it."""
    domain, object_id = entity_id.split(".", 1)
    entry = er.async_get(hass).async_get_or_create(
        domain,
        platform,
        f"uid_{entity_id}",
        suggested_object_id=object_id,
        device_id=device_id,
        config_entry=hass.config_entries.async_get_entry(config_entry_id),
        disabled_by=er.RegistryEntryDisabler.USER if disabled else None,
    )
    if not disabled:
        hass.states.async_set(entity_id, STATE_UNAVAILABLE, {"restored": True} if restored else {})
        hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(hours=2)
    return entry


async def cycle(entry: Any) -> None:
    await entry.runtime_data.async_refresh()


async def ask(client: Any, entry: Any, kind: str, **params: Any) -> dict[str, Any]:
    await client.send_json_auto_id(
        {"type": f"haghs/action/{kind}", "entry_id": entry.entry_id, **params}
    )
    return await client.receive_json()


async def log_entries(hass: HomeAssistant, entry: Any) -> list[dict[str, Any]]:
    log = await action_log.async_get_action_log(hass, entry.entry_id)
    jsonschema.Draft202012Validator(pf.load_schema("actions")).validate(log.payload())
    return log.entries()


def removable_integration(
    hass: HomeAssistant, answer: Any = True
) -> tuple[MockConfigEntry, AsyncMock]:
    """An integration that implements async_remove_config_entry_device, its entry loaded."""
    remove = (
        AsyncMock(return_value=answer)
        if not isinstance(answer, Exception)
        else AsyncMock(side_effect=answer)
    )
    module = MockModule("removable_platform")
    module.async_remove_config_entry_device = remove
    mock_integration(hass, module)
    config_entry = MockConfigEntry(domain="removable_platform", entry_id=REMOVABLE, title="Hub")
    config_entry.add_to_hass(hass)
    config_entry.mock_state(hass, ConfigEntryState.LOADED)
    config_entry.supports_remove_device = True
    return config_entry, remove


def device(hass: HomeAssistant, name: str, config_entry_id: str = REMOVABLE) -> dr.DeviceEntry:
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=config_entry_id, identifiers={("t", name)}, name=name.title()
    )


# --- delete_entity -----------------------------------------------------------------------------------------------


async def test_delete_entity_ok(hass: HomeAssistant, hass_ws_client, measured) -> None:
    client, entry = await setup(hass, hass_ws_client)
    zombie(hass, "sensor.old_plug_power")
    await cycle(entry)
    rev = entry.runtime_data.result_rev

    preview = await ask(client, entry, "delete_entity", entity_id="sensor.old_plug_power")
    assert preview["success"] is True
    result = preview["result"]
    assert (result["ok"], result["confirm_required"]) == (False, True)
    shown = result["preview"]
    assert [item["entity_id"] for item in shown["items"]] == ["sensor.old_plug_power"]
    assert (shown["count"], shown["confirm"]) == (1, "delete")
    assert shown["expected"] == irreversible_plans.digest(shown["items"])
    assert await log_entries(hass, entry) == []  # a preview is no attempt

    response = await ask(
        client,
        entry,
        "delete_entity",
        entity_id="sensor.old_plug_power",
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["success"] is True, response
    assert response["result"]["ok"] is True
    assert response["result"]["rev"] > rev  # recalculated
    assert er.async_get(hass).async_get("sensor.old_plug_power") is None
    assert (
        hass.states.get("sensor.old_plug_power") is None
    )  # HA drops the restored state with the entry
    assert "sensor.old_plug_power" not in entry.runtime_data.cycle.zombies
    (record,) = await log_entries(hass, entry)
    assert (record["action"], record["target"], record["result"]) == (
        "delete_entity",
        "sensor.old_plug_power",
        "ok",
    )
    assert record["id"] == response["result"]["log_id"]
    (removed,) = record["before"]["items"]
    assert (removed["entity_id"], removed["unique_id"], removed["platform"]) == (
        "sensor.old_plug_power",
        "uid_sensor.old_plug_power",
        "test_platform",
    )


async def test_delete_entity_refused_still_provided(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """A state that is not HA's restored one: an integration still provides it, HA's UI offers no Delete."""
    client, entry = await setup(hass, hass_ws_client)
    zombie(hass, "sensor.flaky", restored=False)
    await cycle(entry)
    response = await ask(
        client, entry, "delete_entity", entity_id="sensor.flaky", confirm="delete", expected="x"
    )
    assert response["error"] == {"code": "not_removable", "message": "still_provided"}
    assert er.async_get(hass).async_get("sensor.flaky") is not None
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"], record["before"]) == (
        "refused",
        "not_removable",
        None,
    )


async def test_delete_entity_refused_when_not_a_zombie(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    er.async_get(hass).async_get_or_create(
        "sensor", "test_platform", "ok", suggested_object_id="fine"
    )
    hass.states.async_set("sensor.fine", "1")
    await cycle(entry)
    response = await ask(
        client, entry, "delete_entity", entity_id="sensor.fine", confirm="delete", expected="x"
    )
    assert response["error"]["code"] == "not_a_zombie"
    assert er.async_get(hass).async_get("sensor.fine") is not None


async def test_delete_entity_changed_list(hass: HomeAssistant, hass_ws_client, measured) -> None:
    client, entry = await setup(hass, hass_ws_client)
    zombie(hass, "sensor.old_plug_power")
    await cycle(entry)
    response = await ask(
        client,
        entry,
        "delete_entity",
        entity_id="sensor.old_plug_power",
        confirm="delete",
        expected="0" * 64,
    )
    assert response["error"]["code"] == "changed"
    assert er.async_get(hass).async_get("sensor.old_plug_power") is not None
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("refused", "changed")


@pytest.mark.parametrize("confirm", [True, "yes", "DELETE", None])
async def test_delete_entity_wrong_confirm_only_previews(
    hass: HomeAssistant, hass_ws_client, measured, confirm: Any
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    zombie(hass, "sensor.old_plug_power")
    await cycle(entry)
    params = {"entity_id": "sensor.old_plug_power", "expected": "x"}
    if confirm is not None:
        params["confirm"] = confirm
    response = await ask(client, entry, "delete_entity", **params)
    assert response["result"]["confirm_required"] is True
    assert er.async_get(hass).async_get("sensor.old_plug_power") is not None
    assert await log_entries(hass, entry) == []


async def test_delete_entity_without_expected_only_previews(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    zombie(hass, "sensor.old_plug_power")
    await cycle(entry)
    response = await ask(
        client, entry, "delete_entity", entity_id="sensor.old_plug_power", confirm="delete"
    )
    assert response["result"]["confirm_required"] is True
    assert er.async_get(hass).async_get("sensor.old_plug_power") is not None


async def test_delete_entity_error(hass: HomeAssistant, hass_ws_client, measured, caplog) -> None:
    client, entry = await setup(hass, hass_ws_client)
    zombie(hass, "sensor.old_plug_power")
    await cycle(entry)
    preview = (await ask(client, entry, "delete_entity", entity_id="sensor.old_plug_power"))[
        "result"
    ]["preview"]
    with patch.object(er.async_get(hass), "async_remove", Mock(side_effect=RuntimeError("boom"))):
        response = await ask(
            client,
            entry,
            "delete_entity",
            entity_id="sensor.old_plug_power",
            confirm="delete",
            expected=preview["expected"],
        )
    assert response["error"] == {"code": "error", "message": "error"}
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("error", "error")
    assert "Panel action delete_entity failed" in caplog.text


async def test_delete_entity_needs_an_admin(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client, hass_read_only_access_token)
    zombie(hass, "sensor.old_plug_power")
    await cycle(entry)
    response = await ask(
        client,
        entry,
        "delete_entity",
        entity_id="sensor.old_plug_power",
        confirm="delete",
        expected="x",
    )
    assert response["error"]["code"] == "unauthorized"
    assert er.async_get(hass).async_get("sensor.old_plug_power") is not None


async def test_delete_entity_of_an_unknown_entry_is_not_found(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    client, _entry = await setup(hass, hass_ws_client)
    await client.send_json_auto_id(
        {"type": "haghs/action/delete_entity", "entry_id": "nope", "entity_id": "sensor.x"}
    )
    assert (await client.receive_json())["error"]["code"] == "not_found"


async def test_delete_entity_with_a_bad_parameter_is_invalid_format(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    response = await ask(client, entry, "delete_entity", entity_id=5)
    assert response["error"]["code"] == "invalid_format"


# --- delete_device -----------------------------------------------------------------------------------------------


async def test_delete_device_ok(hass: HomeAssistant, hass_ws_client, measured) -> None:
    client, entry = await setup(hass, hass_ws_client)
    config_entry, remove = removable_integration(hass)
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    zombie(
        hass,
        "sensor.old_plug_power",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    zombie(
        hass,
        "sensor.old_plug_rssi",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
        disabled=True,
    )
    await cycle(entry)

    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    assert [item["kind"] for item in shown["items"]] == ["device", "entity", "entity", "entity"]
    assert shown["items"][0] == {
        "kind": "device",
        "device_id": plug.id,
        "name": "Old Plug",
        "integration": "removable_platform",
        "integration_title": "Hub",
    }
    # Every entity of the device goes, the disabled one too (HA's registry removes them with the device).
    assert [item["entity_id"] for item in shown["items"][1:]] == [
        "sensor.old_plug_power",
        "sensor.old_plug_rssi",
        "switch.old_plug",
    ]
    assert shown["count"] == 3
    remove.assert_not_awaited()

    response = await ask(
        client,
        entry,
        "delete_device",
        device_id=plug.id,
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["result"]["ok"] is True, response
    remove.assert_awaited_once()
    assert remove.await_args.args[1] is config_entry
    assert dr.async_get(hass).async_get(plug.id) is None
    ent_reg = er.async_get(hass)
    assert [
        ent_reg.async_get(e)
        for e in ("switch.old_plug", "sensor.old_plug_power", "sensor.old_plug_rssi")
    ] == [
        None,
        None,
        None,
    ]
    (record,) = await log_entries(hass, entry)
    assert (record["action"], record["target"], record["result"]) == (
        "delete_device",
        plug.id,
        "ok",
    )
    assert record["before"]["items"] == shown["items"]


async def test_delete_device_keeps_entities_of_another_integration(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """HA only drops their device link; the dialog lists them apart, and they stay."""
    client, entry = await setup(hass, hass_ws_client)
    removable_integration(hass)
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    zombie(hass, "sensor.old_plug_template", device_id=plug.id)
    await cycle(entry)
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    assert [item.get("entity_id") for item in shown["items"]] == [None, "switch.old_plug"]
    assert [item["entity_id"] for item in shown["unlinked"]] == ["sensor.old_plug_template"]
    response = await ask(
        client,
        entry,
        "delete_device",
        device_id=plug.id,
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["result"]["ok"] is True
    kept = er.async_get(hass).async_get("sensor.old_plug_template")
    assert kept is not None
    assert kept.device_id is None


async def test_delete_device_refused_working_entity(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    hub = device(hass, "hub")
    zombie(
        hass,
        "sensor.hub_status",
        device_id=hub.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    er.async_get(hass).async_get_or_create(
        "sensor", "removable_platform", "hub_ok", suggested_object_id="hub_ok", device_id=hub.id
    )
    hass.states.async_set("sensor.hub_ok", "1")
    await cycle(entry)
    response = await ask(
        client, entry, "delete_device", device_id=hub.id, confirm="delete", expected="x"
    )
    assert response["error"] == {"code": "not_removable", "message": "working_entities"}
    remove.assert_not_awaited()
    assert dr.async_get(hass).async_get(hub.id) is not None


async def test_delete_device_refused_when_an_entity_works_again_since_the_cycle(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """MUST (Deniz 2026-12-11, round 4): every entity was a zombie in the last cycle, but one works again since.
    The delete is refused (and no longer offered) before the next cycle: a working entity never goes with its
    device. The entity alone is not offered either (it is provided again)."""
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    plug = device(hass, "old plug")
    for entity_id in ("switch.old_plug", "sensor.old_plug_power"):
        zombie(
            hass,
            entity_id,
            device_id=plug.id,
            config_entry_id=REMOVABLE,
            platform="removable_platform",
        )
    await cycle(entry)
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    expected = shown["expected"]
    hass.states.async_set("switch.old_plug", "on")  # the integration is back, before the next cycle
    response = await ask(
        client, entry, "delete_device", device_id=plug.id, confirm="delete", expected=expected
    )
    assert response["error"] == {"code": "not_removable", "message": "working_entities"}
    remove.assert_not_awaited()
    assert dr.async_get(hass).async_get(plug.id) is not None
    assert er.async_get(hass).async_get("switch.old_plug") is not None
    assert er.async_get(hass).async_get("sensor.old_plug_power") is not None
    assert removal.device_removable(hass, plug.id, entry.runtime_data.cycle.zombies) is False


async def test_delete_device_refused_unsupported(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """MUST (Deniz 2026-12-10): the integration must allow removing the device, as on HA's device page."""
    client, entry = await setup(hass, hass_ws_client)
    config_entry, remove = removable_integration(hass)
    config_entry.supports_remove_device = False
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    # Confirmed, so the refusal is an attempt and logged (a preview's refusal is not, P4's write layer).
    response = await ask(
        client, entry, "delete_device", device_id=plug.id, confirm="delete", expected="any"
    )
    assert response["error"] == {"code": "not_removable", "message": "integration_unsupported"}
    remove.assert_not_awaited()
    assert dr.async_get(hass).async_get(plug.id) is not None
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("refused", "not_removable")


async def test_delete_device_refused_when_the_integration_was_never_set_up(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """HA knows whether an integration supports removal only after its entry was set up: unknown = refused."""
    client, entry = await setup(hass, hass_ws_client)
    plug = device(hass, "old plug", config_entry_id=SOURCE)
    zombie(hass, "switch.old_plug", device_id=plug.id)
    await cycle(entry)
    response = await ask(client, entry, "delete_device", device_id=plug.id)
    assert response["error"] == {"code": "not_removable", "message": "integration_unsupported"}


async def test_delete_device_refused_by_the_integration(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass, answer=False)
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    response = await ask(
        client,
        entry,
        "delete_device",
        device_id=plug.id,
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["error"] == {"code": "not_removable", "message": "integration_refused"}
    remove.assert_awaited_once()
    assert dr.async_get(hass).async_get(plug.id) is not None
    assert er.async_get(hass).async_get("switch.old_plug") is not None


async def test_delete_device_changed_list(hass: HomeAssistant, hass_ws_client, measured) -> None:
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    # Another entity of the device turns up as a zombie after the dialog opened.
    zombie(
        hass,
        "sensor.old_plug_power",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    response = await ask(
        client,
        entry,
        "delete_device",
        device_id=plug.id,
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["error"]["code"] == "changed"
    remove.assert_not_awaited()
    assert dr.async_get(hass).async_get(plug.id) is not None


async def test_delete_device_error(hass: HomeAssistant, hass_ws_client, measured) -> None:
    client, entry = await setup(hass, hass_ws_client)
    removable_integration(hass, answer=RuntimeError("hub offline"))
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    response = await ask(
        client,
        entry,
        "delete_device",
        device_id=plug.id,
        confirm="delete",
        expected=shown["expected"],
    )
    assert response["error"]["code"] == "error"
    assert dr.async_get(hass).async_get(plug.id) is not None
    (record,) = await log_entries(hass, entry)
    # What it was about to remove: the integration may have begun.
    assert (record["result"], record["error_code"]) == ("error", "error")
    assert {item.get("entity_id") for item in record["before"]["items"]} == {
        None,
        "switch.old_plug",
    }


async def test_delete_device_needs_an_admin(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str, measured
) -> None:
    client, entry = await setup(hass, hass_ws_client, hass_read_only_access_token)
    _config_entry, remove = removable_integration(hass)
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    response = await ask(
        client, entry, "delete_device", device_id=plug.id, confirm="delete", expected="x"
    )
    assert response["error"]["code"] == "unauthorized"
    remove.assert_not_awaited()


async def test_delete_device_refused_with_several_config_entries() -> None:
    """Before HA 2026.11 a device could have several entries; removing one leaves the device: not offered."""
    old_style = Mock(spec=["config_entries"], config_entries={"a", "b"})
    with pytest.raises(actions.ActionError) as err:
        removal.device_config_entry_id(old_style)
    assert (err.value.code, err.value.message) == ("not_removable", "several_integrations")
    assert (
        removal.device_config_entry_id(Mock(spec=["config_entries"], config_entries={"a"})) == "a"
    )


async def test_delete_device_refused_when_the_integration_cannot_be_loaded(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """The panel's own translated reason, never an English text from Python."""
    client, entry = await setup(hass, hass_ws_client)
    _config_entry, remove = removable_integration(hass)
    plug = device(hass, "old plug")
    zombie(
        hass,
        "switch.old_plug",
        device_id=plug.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    await cycle(entry)
    shown = (await ask(client, entry, "delete_device", device_id=plug.id))["result"]["preview"]
    missing = AsyncMock(side_effect=loader.IntegrationNotFound("removable_platform"))
    with patch.object(irr.loader, "async_get_integration", missing):
        response = await ask(
            client,
            entry,
            "delete_device",
            device_id=plug.id,
            confirm="delete",
            expected=shown["expected"],
        )
    assert response["error"] == {"code": "not_removable", "message": "integration_missing"}
    missing.assert_awaited_once()
    remove.assert_not_awaited()
    assert dr.async_get(hass).async_get(plug.id) is not None
    (record,) = await log_entries(hass, entry)
    assert (record["result"], record["error_code"]) == ("refused", "not_removable")


# --- the snapshot rows follow the same rules ---------------------------------------------------------------------


async def test_snapshot_rows_follow_the_delete_rules(
    hass: HomeAssistant, hass_ws_client, measured
) -> None:
    """`removable` / `device_removable` per row are HA's own rules, the ones the delete commands check: the menu
    offers exactly what the server accepts."""
    client, entry = await setup(hass, hass_ws_client)
    removable_integration(hass)
    hub = device(hass, "hub")
    zombie(
        hass,
        "switch.hub",
        device_id=hub.id,
        config_entry_id=REMOVABLE,
        platform="removable_platform",
    )
    lamp = device(
        hass, "lamp", config_entry_id=SOURCE
    )  # never set up: HA can't tell it may remove devices
    zombie(hass, "sensor.lamp_power", device_id=lamp.id)
    zombie(hass, "sensor.flaky", restored=False)  # something still provides it
    await cycle(entry)
    await client.send_json_auto_id({"type": "haghs/panel/snapshot", "entry_id": entry.entry_id})
    rows = {
        item["entity_id"]: item
        for item in (await client.receive_json())["result"]["zombies"]["items"]
    }
    assert {
        entity_id: (row["removable"], row["removable_reason"], row["device_removable"])
        for entity_id, row in rows.items()
    } == {
        "switch.hub": (True, None, True),
        "sensor.lamp_power": (True, None, False),
        "sensor.flaky": (False, "still_provided", False),
    }
    for entity_id, row in rows.items():
        response = await ask(client, entry, "delete_entity", entity_id=entity_id)
        assert response["success"] is row["removable"], response
        if row["device_id"] is not None:
            response = await ask(client, entry, "delete_device", device_id=row["device_id"])
            assert response["success"] is row["device_removable"], response
    # Previews (no confirmation): P4's write layer logs no refusal before a confirmed attempt; nothing was removed.
    assert await log_entries(hass, entry) == []
    assert {e.entity_id for e in er.async_get(hass).entities.values()} >= set(rows)
