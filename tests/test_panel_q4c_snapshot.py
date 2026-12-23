"""Q4c: the snapshot parts behind the panel's list pages (repairs, counted updates, dead and empty devices).

Each list shows exactly what the last cycle counted or reported (the coordinator's lists, capped as it caps them,
with its full counts), read-only; building them changes no score, no counted entity and no sensor attribute.
"""

from __future__ import annotations

import copy
import json
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import patch

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import issue_registry as ir
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import DOMAIN, REPAIR_LIST_CAP
from custom_components.haghs.panel import snapshot
from tests import panel_fixtures as pf

ROOT = Path(__file__).parent.parent
Q4C_KEYS = (
    "panel_repairs_title",
    "panel_cap_repairs",
    "panel_repairs_empty",
    "panel_severity_critical",
    "panel_severity_error",
    "panel_severity_warning",
    "panel_updates_title",
    "panel_updates_counted",
    "panel_updates_counted_sub",
    "panel_updates_waiting",
    "panel_updates_waiting_sub",
    "panel_updates_all",
    "panel_updates_empty",
    "panel_updates_busy",
    "panel_updates_open_failed",
    "panel_devices_title",
    "panel_devices_dead",
    "panel_cap_dead",
    "panel_devices_dead_none",
    "panel_devices_empty",
    "panel_cap_empty",
    "panel_devices_empty_none",
    "panel_devices_sub",
    "panel_list_not_checked",
)


def _part(hass: HomeAssistant, coord: Any, key: str) -> Any:
    """One part of the whole snapshot (None when the snapshot has no such part)."""
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    return snapshot.build_snapshot(hass, entry, coord).get(key)


def _issue(
    hass: HomeAssistant, domain: str, issue_id: str, severity: ir.IssueSeverity, **kw
) -> None:
    ir.async_create_issue(
        hass,
        domain,
        issue_id,
        is_fixable=False,
        severity=severity,
        translation_key=kw.pop("translation_key", issue_id),
        **kw,
    )


async def test_repairs_list_what_the_cycle_counted_most_severe_first(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=10)
    _issue(hass, "zha", "old_firmware", ir.IssueSeverity.WARNING)
    _issue(
        hass,
        "hue",
        "bridge/offline",
        ir.IssueSeverity.CRITICAL,
        translation_key="bridge_offline",
        translation_placeholders={"name": "Living room"},
    )
    _issue(hass, "met", "api_key", ir.IssueSeverity.ERROR)
    _issue(hass, DOMAIN, "own", ir.IssueSeverity.ERROR)  # HAGHS's own repairs never count
    _issue(hass, "zha", "ignored", ir.IssueSeverity.ERROR)
    ir.async_ignore_issue(hass, "zha", "ignored", True)  # dismissed by the user: not counted
    await pf.cycle(coord)
    found = _part(hass, coord, "repairs")
    assert found is not None, "the snapshot lists the repairs"
    assert found == {
        "total": 3,
        "truncated": False,
        "items": [
            {
                "domain": "hue",
                "issue_id": "bridge/offline",
                "translation_key": "bridge_offline",
                "translation_placeholders": {"name": "Living room"},
                "severity": "critical",
            },
            {
                "domain": "met",
                "issue_id": "api_key",
                "translation_key": "api_key",
                "translation_placeholders": {},
                "severity": "error",
            },
            {
                "domain": "zha",
                "issue_id": "old_firmware",
                "translation_key": "old_firmware",
                "translation_placeholders": {},
                "severity": "warning",
            },
        ],
    }
    assert found["total"] == coord.data["repair_count"]
    # An issue removed since the cycle keeps its row (it counted), without HA's details.
    ir.async_delete_issue(hass, "met", "api_key")
    gone = next(item for item in _part(hass, coord, "repairs")["items"] if item["domain"] == "met")
    assert gone == {
        "domain": "met",
        "issue_id": "api_key",
        "translation_key": None,
        "translation_placeholders": {},
        "severity": None,
    }


async def test_repairs_keep_the_coordinators_cap_and_full_count(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=10)
    for index in range(REPAIR_LIST_CAP + 4):
        _issue(hass, "zha", f"issue_{index:03d}", ir.IssueSeverity.WARNING)
    await pf.cycle(coord)
    found = _part(hass, coord, "repairs")
    assert found is not None, "the snapshot lists the repairs"
    assert (found["total"], len(found["items"]), found["truncated"]) == (
        REPAIR_LIST_CAP + 4,
        REPAIR_LIST_CAP,
        True,
    )
    assert [item["issue_id"] for item in found["items"]] == [
        identifier.split("/", 1)[1] for identifier in coord.data["repairs"]
    ]


async def test_devices_list_dead_and_empty_devices_with_name_and_area(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=10)
    coord._boot_time = dt_util.utcnow() - timedelta(
        hours=2
    )  # past the start grace of the empty-device check
    garage = ar.async_get(hass).async_create("Garage")
    plug = pf._device(hass, "plug")
    dr.async_get(hass).async_update_device(plug.id, area_id=garage.id, name_by_user="Garage plug")
    pf.zombie(hass, "sensor.plug_power", plug.id)
    # An empty device counts only while its integration entry is loaded (nothing is really loaded in this test).
    owner = MockConfigEntry(domain="test_platform", data={})
    owner.add_to_hass(hass)
    object.__setattr__(owner, "state", ConfigEntryState.LOADED)
    bridge = pf._device(hass, "old_bridge", config_entry_id=owner.entry_id)
    try:
        await pf.cycle(coord)
    finally:
        object.__setattr__(owner, "state", ConfigEntryState.NOT_LOADED)
    found = _part(hass, coord, "devices")
    assert found is not None, "the snapshot lists the devices"
    assert found["dead"] == {
        "total": 1,
        "truncated": False,
        "items": [
            {
                "device_id": plug.id,
                "name": "Garage plug",
                "area_id": garage.id,
                "area_name": "Garage",
            }
        ],
    }
    assert found["empty"]["items"] == [
        {"device_id": bridge.id, "name": "Old Bridge", "area_id": None, "area_name": None}
    ]
    assert [item["device_id"] for item in found["dead"]["items"]] == coord.data["dead_device_ids"]
    assert [item["device_id"] for item in found["empty"]["items"]] == coord.data["empty_device_ids"]


async def test_devices_keep_the_cap_and_a_device_gone_since_the_cycle(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=0)
    coord.data = {
        "dead_devices": ["Plug", "Lamp"],
        "dead_device_ids": ["gone_1", "gone_2"],
        "dead_device_count": 130,
        "empty_devices": [],
        "empty_device_ids": [],
        "empty_device_count": 0,
    }
    with patch.object(dr, "async_get_effective_area_id", create=True, return_value=None) as area:
        found = _part(hass, coord, "devices")
        assert found is not None, "the snapshot lists the devices"
    area.assert_not_called()  # no device in the registry: nothing to resolve
    assert found["dead"] == {
        "total": 130,
        "truncated": True,
        "items": [
            {"device_id": "gone_1", "name": "Plug", "area_id": None, "area_name": None},
            {"device_id": "gone_2", "name": "Lamp", "area_id": None, "area_name": None},
        ],
    }
    assert found["empty"] == {"total": 0, "truncated": False, "items": []}


async def test_device_area_without_the_effective_area_helper(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=0)
    hall = ar.async_get(hass).async_create("Hall")
    lamp = pf._device(hass, "lamp")
    dr.async_get(hass).async_update_device(lamp.id, area_id=hall.id)
    coord.data = {"empty_device_ids": [lamp.id], "empty_devices": ["Lamp"], "empty_device_count": 1}
    with patch.object(snapshot.dr, "async_get_effective_area_id", None, create=True):
        found = _part(hass, coord, "devices")
        assert found is not None, "the snapshot lists the devices"
    assert found["empty"]["items"][0]["area_name"] == "Hall"


async def test_lists_are_empty_without_a_result(hass: HomeAssistant) -> None:
    coord = await pf._instance(hass, healthy=0)
    empty = {"total": 0, "truncated": False, "items": []}
    assert _part(hass, coord, "repairs") == empty
    assert _part(hass, coord, "devices") == {"dead": empty, "empty": empty}


async def test_updates_say_whether_home_assistant_can_install_them(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    pf.pending_update(hass, "update.firmware", "1.0", "1.1", coord)
    pf.pending_update(hass, "update.addon", "2.0", "2.1", coord)
    state = hass.states.get("update.addon")
    hass.states.async_set("update.addon", "on", {**state.attributes, "supported_features": 0})
    await pf.cycle(coord)
    found = {item["entity_id"]: item for item in _part(hass, coord, "updates")}
    installable = {entity_id: item.get("installable") for entity_id, item in found.items()}
    assert (installable["update.firmware"], installable["update.addon"]) == (
        True,
        False,
    )


async def test_the_lists_change_no_score_count_or_attribute(hass: HomeAssistant, freezer) -> None:
    """Building the snapshot with its new lists leaves the result (every sensor attribute) as it was."""
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_sample(hass)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    before = copy.deepcopy(coord.data)
    zombies_before = copy.deepcopy(coord.cycle_zombies)
    updates_before = dict(coord.cycle_updates)
    found = snapshot.build_snapshot(hass, entry, coord)
    assert {"repairs", "devices"} <= found.keys()
    assert found["repairs"]["total"] == 1
    assert found["devices"]["dead"]["total"] == 2
    assert coord.data == before
    assert (coord.cycle_zombies, coord.cycle_updates) == (zombies_before, updates_before)


def _common(name: str) -> dict[str, str]:
    path = ROOT / "custom_components/haghs" / name
    return json.loads(path.read_text(encoding="utf-8"))["common"]


def test_the_list_page_texts_exist_in_every_language() -> None:
    strings = _common("strings.json")
    english = _common("translations/en.json")
    german = _common("translations/de.json")
    shipped = (ROOT / "custom_components/haghs/panel/frontend/texts.js").read_text(encoding="utf-8")
    for key in Q4C_KEYS:
        assert key in strings, key
        assert strings[key] == english[key], key
        assert german[key], key
        # b6 (owner decision B-20261216-104400): the German page title of the updates list is "Updates" too.
        if key != "panel_updates_title":
            assert german[key] != english[key], key
        for language in ("pt-BR", "ja"):
            assert _common(f"translations/{language}.json")[key] == english[key], (language, key)
        assert f"  {key}: {json.dumps(english[key], ensure_ascii=False)},\n" in shipped, key
    assert german["panel_severity_critical"] == "Kritisch"
    assert german["panel_repairs_title"] == "Reparaturen"
    assert german["panel_updates_title"] == "Updates"
    assert german["panel_devices_title"] == "Auffällige Geräte"
