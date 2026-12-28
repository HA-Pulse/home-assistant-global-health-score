"""The panel snapshot's parts (SPEC D.2) beyond the fixtures: gains, names, groups, exclusions, coverage, updates."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock, patch

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.haghs.checks.devices import DevicesCheck, Named
from custom_components.haghs.checks.zombies import Zombie, ZombiesCheck
from custom_components.haghs.const import CONF_IGNORED_INTEGRATION_ENTRIES
from custom_components.haghs.exclusions import Exclusion
from custom_components.haghs.panel import action_log, excluded, labels, snapshot
from custom_components.haghs.scoring import Component, ScoreInputs
from tests import panel_fixtures as pf
from tests.factories import deduction
from tests.one_check import HaghsDataUpdateCoordinator, app_terms, changed


def _inputs(**app: Any) -> ScoreInputs:
    return ScoreInputs(
        components=(Component("cpu", 90.0), Component("ram", 100.0), Component("disk", 100.0)),
        app=app_terms(**app),
    )


def test_formula_line() -> None:
    assert (
        snapshot.formula_line(96.666, 84, 89)
        == "(96.67 \N{MULTIPLICATION SIGN} 0.4) + (84 \N{MULTIPLICATION SIGN} 0.6) \N{RIGHTWARDS ARROW} 89"
    )
    assert (
        snapshot.formula_line(100.0, 99, 99)
        == "(100 \N{MULTIPLICATION SIGN} 0.4) + (99 \N{MULTIPLICATION SIGN} 0.6) \N{RIGHTWARDS ARROW} 99"
    )
    assert (
        snapshot.formula_line(97.5, 70, 81)
        == "(97.5 \N{MULTIPLICATION SIGN} 0.4) + (70 \N{MULTIPLICATION SIGN} 0.6) \N{RIGHTWARDS ARROW} 81"
    )


def test_gains_skip_the_formula_terms_and_hold_the_bonus() -> None:
    inputs = _inputs(repair_count=1, backup_missing_penalty=10, config_bonus=5)
    found = snapshot.gains(
        inputs,
        [
            deduction("cpu", "hardware", -3.3),
            deduction("backup_missing", "application", -10),
            deduction("repairs", "application", -5, 1),
            deduction("config_bonus", "application", 5),
            deduction("cap_99", "application", -1),
            deduction("something_new", "application", -2),
        ],
    )
    assert [(r["source"], r["gain"], r["fix"], r["volatile"]) for r in found["rows"]] == [
        ("backup_missing", 6, "/config/backup", False),
        ("repairs", 3, "/config/repairs", False),
        ("cpu", 2, "/config/hardware", True),
    ]
    assert found["held"] == [{"source": "config_bonus", "pillar": "application", "points": 5}]
    assert (found["together"]["gain"], found["together"]["score_after"]) == (8, 100)
    assert snapshot.gains(ScoreInputs(complete=False), [deduction("cpu", "hardware", -3)]) == {
        "rows": [],
        "together": None,
        "held": [],
    }


def test_names_prefer_what_home_assistant_shows() -> None:
    state = SimpleNamespace(attributes={"friendly_name": "Kitchen plug"})
    entry = SimpleNamespace(name=None, original_name="Plug")
    assert labels.shown_name(state, entry, "sensor.plug") == "Kitchen plug"
    assert labels.shown_name(None, entry, "sensor.plug") == "Plug"
    assert labels.shown_name(SimpleNamespace(attributes={}), None, "sensor.plug") == "sensor.plug"


def test_area_without_the_effective_area_helper(hass: HomeAssistant) -> None:
    """Home Assistant before the helper existed: the entity's area, else its device's."""
    device = SimpleNamespace(area_id="garage")
    with patch.object(er, "async_get_effective_area_id", None, create=True):
        assert labels.area_id_of(hass, SimpleNamespace(area_id=None), device) == "garage"
        assert labels.area_id_of(hass, SimpleNamespace(area_id="attic"), device) == "attic"
        assert labels.area_id_of(hass, SimpleNamespace(area_id=None), None) is None
    assert labels.area_id_of(hass, None, device) is None


def test_undo_without_a_device_or_entry() -> None:
    assert excluded._undo(Exclusion("disabled_device"), None) == {
        "kind": "none",
        "reason": "disabled_device",
    }
    assert excluded._undo(Exclusion("disabled_config_entry"), None) == {
        "kind": "none",
        "reason": "disabled_config_entry",
    }
    assert excluded._undo(Exclusion("label", "parent_device", target_id="hub"), None) == {
        "kind": "link",
        "path": "/config/devices/device/hub",
    }


async def test_zombie_items_and_groups(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=60)
    plug = pf._device(hass, "plug")
    pf.zombie(hass, "sensor.plug_power", plug.id)
    pf.zombie(hass, "sensor.plug_energy", plug.id)
    hub = pf._device(hass, "hub")
    pf.zombie(hass, "sensor.hub_status", hub.id)
    er.async_get(hass).async_get_or_create(
        "sensor", "test_platform", "uid_hub_ok", suggested_object_id="hub_ok", device_id=hub.id
    )
    hass.states.async_set("sensor.hub_ok", "1")
    await pf.cycle(coord)
    found = snapshot.zombies(hass, coord)
    by_id = {item["entity_id"]: item for item in found["items"]}
    # HA's own rules (P7): the source entry was never set up, so HA does not know it can remove devices.
    assert by_id["sensor.plug_power"]["device_removable"] is False
    assert by_id["sensor.hub_status"]["device_removable"] is False  # a working entity on the device
    # The test writes a plain unavailable state (not HA's restored one): something still provides it for HA.
    assert {(item["removable"], item["removable_reason"]) for item in found["items"]} == {
        (False, "still_provided")
    }
    assert [(g["name"], g["count"]) for g in found["groups"]["device"]] == [("Plug", 2), ("Hub", 1)]

    now = dt_util.utcnow()
    coord.cycle = changed(
        coord,
        ZombiesCheck,
        found=(
            *coord.cycle.zombies.values(),
            Zombie("sensor.gone", "test", None, now, "unavailable"),
            Zombie("sensor.unknown_reason", "test", None, now),
        ),
    )
    coord.score_inputs = ScoreInputs(complete=False)
    found = snapshot.zombies(hass, coord)
    by_id = {item["entity_id"]: item for item in found["items"]}
    assert (by_id["sensor.gone"]["removable"], by_id["sensor.gone"]["removable_reason"]) == (
        False,
        "still_provided",
    )
    assert by_id["sensor.unknown_reason"]["removable_reason"] == "reason_unknown"
    assert by_id["sensor.gone"]["device_removable"] is False
    assert {(g["gain"], g["blocked_by"]) for g in found["groups"]["device"]} == {(None, None)}


async def test_exclusions_mark_what_haghs_set_and_cap_the_list(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf.scenario_exclusions(hass)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    log = action_log.ActionLog(hass, pf.HAGHS_ENTRY)
    await log.async_load()
    log.append(
        {
            "id": "1",
            "ts": pf.FROZEN,
            "action": "disable",
            "result": "ok",
            "target": "sensor.user_disabled",
        }
    )
    found = excluded.exclusions(hass, entry, coord, log)
    set_by = {item["name"]: item["set_by"] for item in found["items"]}
    assert set_by["sensor.user_disabled"] == "haghs"
    assert {value for name, value in set_by.items() if name != "sensor.user_disabled"} == {
        "home_assistant"
    }
    total = len(found["items"])
    special = (
        "disabled_device",
        "disabled_config_entry",
        "ignored_integration_entry",
        "core_lag_ignored",
        "ignored_restart",
    )
    with patch.object(excluded, "EXCLUSION_ITEMS_CAP", 5):
        capped = excluded.exclusions(hass, entry, coord, None)
    assert (len(capped["items"]), capped["truncated"]) == (5, True)
    assert sum(capped["counts"].values()) == total  # counts stay complete
    # The cap cuts single-entity rows only: grouped and special rows come first.
    assert sorted(item["kind"] for item in capped["items"]) == sorted(special)


async def test_unregistered_entities_never_would_count(hass: HomeAssistant, freezer) -> None:
    """An unregistered state only shows as unregistered (#98): removing its pattern costs no points."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5, options={"ignore_patterns": ["sensor.legacy_*"]})
    pf.zombie(hass, "sensor.legacy_registered")
    hass.states.async_set("sensor.legacy_unregistered", "unavailable")
    hass.states.get("sensor.legacy_unregistered").last_changed = hass.states.get(
        "sensor.legacy_registered"
    ).last_changed
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    rows = {
        row["name"]: row["would_count"]
        for row in excluded.exclusions(hass, entry, coord, None)["items"]
    }
    assert rows == {"sensor.legacy_registered": True, "sensor.legacy_unregistered": False}


async def test_exclusions_skip_what_is_gone(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(
        hass, healthy=5, options={CONF_IGNORED_INTEGRATION_ENTRIES: ["deleted"]}
    )
    await pf.cycle(coord)
    coord.data = {
        **coord.data,
        "rec_core_lag_ignored": True,
    }  # the Core update entity left since the cycle
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    assert excluded.exclusions(hass, entry, coord, None) == {
        "counts": {},
        "items": [],
        "truncated": False,
        "unneeded": {"count": 0, "days": 30},
    }


async def test_coverage_tiles(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    hass.states.async_set("binary_sensor.rpi_power_status", "on")
    from tests.factories import patch_disk, patch_psi

    with patch_psi(cpu=0.0, memory=0.0, io=None), patch_disk():
        coord.data = await coord._async_update_data()
    tiles = {tile["check"]: tile for tile in snapshot.coverage(coord)}
    assert tiles["io"] == {
        "check": "io",
        "status": "not_measured",
        "detail": None,
        "reason_key": "io_not_measured",
    }
    assert tiles["power"]["status"] == "measured"
    # an informational check that failed in this cycle
    coord.cycle = changed(coord, DevicesCheck, dead=Named(ok=False))
    assert snapshot.coverage(coord)[-3] == {
        "check": "dead_devices",
        "status": "failed",
        "detail": None,
        "reason_key": None,
    }
    assert tiles["zombies"]["status"] == "measured"

    # Zombie detection waiting for the start: only the zombie tile is deferred.
    coord._registries_ready = False
    with patch_psi(cpu=0.0, memory=0.0, io=None), patch_disk():
        coord.data = await coord._async_update_data()
    tiles = {tile["check"]: tile for tile in snapshot.coverage(coord)}
    assert tiles["cpu"]["status"] == "measured"
    assert tiles["zombies"] == {
        "check": "zombies",
        "status": "deferred",
        "detail": None,
        "reason_key": "start",
    }

    # The application pillar fell back: its tiles fail, the hardware tiles stay measured.
    coord._registries_ready = True
    with (
        patch_psi(cpu=0.0, memory=0.0, io=None),
        patch_disk(),
        patch.object(
            HaghsDataUpdateCoordinator, "_calc_config_audit", side_effect=RuntimeError("pillar")
        ),
    ):
        coord.data = await coord._async_update_data()
    status = {tile["check"]: tile["status"] for tile in snapshot.coverage(coord)}
    assert {
        status[c] for c in ("zombies", "integrations", "backup", "updates", "database", "repairs")
    } == {"failed"}
    assert (status["cpu"], status["disk"]) == ("measured", "measured")

    # The hardware pillar fell back: its tiles fail, the application tiles stay measured.
    with (
        patch_psi(cpu=0.0, memory=0.0, io=None),
        patch_disk(),
        patch.object(
            HaghsDataUpdateCoordinator, "_async_calc_hardware", side_effect=RuntimeError("pillar")
        ),
    ):
        coord.data = await coord._async_update_data()
    status = {tile["check"]: tile["status"] for tile in snapshot.coverage(coord)}
    assert {status[c] for c in ("cpu", "ram", "io", "disk")} == {"failed"}
    assert status["integrations"] == "measured"

    # No result yet: everything that needs one is deferred.
    coord.data = None
    status = {tile["check"]: tile["status"] for tile in snapshot.coverage(coord)}
    assert {status[c] for c in ("cpu", "zombies", "integrations")} == {"deferred"}


async def test_coverage_follows_the_result_shown(hass: HomeAssistant, freezer) -> None:
    """Every tile of a pillar fails with its pillar, and the zombie tile keeps the start deferral of the result
    shown even once the registries are ready (code review on PR 277)."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    coord.stale_watch_labels = {"watch"}
    hass.states.async_set("binary_sensor.rpi_power_status", "on")
    await pf.cycle(coord)
    status = {tile["check"]: tile["status"] for tile in snapshot.coverage(coord)}
    late = ("stale", "dead_devices", "empty_devices", "zombie_reasons")
    assert {status[c] for c in (*late, "power")} == {"measured"}

    with patch.object(
        HaghsDataUpdateCoordinator, "_calc_config_audit", side_effect=RuntimeError("pillar")
    ):
        await pf.cycle(coord)
    status = {tile["check"]: tile["status"] for tile in snapshot.coverage(coord)}
    assert {status[c] for c in late} == {"failed"}
    assert status["power"] == "measured"

    with patch.object(
        HaghsDataUpdateCoordinator, "_async_calc_hardware", side_effect=RuntimeError("pillar")
    ):
        await pf.cycle(coord)
    status = {tile["check"]: tile["status"] for tile in snapshot.coverage(coord)}
    assert status["power"] == "failed"
    assert {status[c] for c in late} == {"measured"}

    with patch.object(
        HaghsDataUpdateCoordinator, "_build_rec_flags", side_effect=RuntimeError("late failure")
    ):
        await pf.cycle(coord)
    status = {tile["check"]: tile["status"] for tile in snapshot.coverage(coord)}
    assert {status[c] for c in (*late, "power")} == {"failed"}

    coord._registries_ready = False
    await pf.cycle(coord)
    coord._registries_ready = True  # ready now, but the result shown still waited for the start
    tiles = {tile["check"]: tile for tile in snapshot.coverage(coord)}
    assert tiles["zombies"] == {
        "check": "zombies",
        "status": "deferred",
        "detail": None,
        "reason_key": "start",
    }
    await pf.cycle(coord)
    tiles = {tile["check"]: tile for tile in snapshot.coverage(coord)}
    assert tiles["zombies"]["status"] == "measured"


async def test_an_integration_health_entity_would_count_like_any_other(
    hass: HomeAssistant, freezer
) -> None:
    """Its name no longer decides (v2.7), here neither."""
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5, options={"ignore_patterns": ["sensor.excluded_*"]})
    pf.zombie(hass, "sensor.excluded_plug")
    pf.zombie(hass, "sensor.excluded_integration_health")
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    rows = {
        row["name"]: row["would_count"]
        for row in excluded.exclusions(hass, entry, coord, None)["items"]
    }
    assert rows == {"sensor.excluded_plug": True, "sensor.excluded_integration_health": True}


async def test_updates_and_backup(hass: HomeAssistant, freezer) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await pf._instance(hass, healthy=5)
    pf.pending_update(hass, "update.home_assistant_core_update", "2026.11.0", "2026.12.0", coord)
    await pf.cycle(coord)
    (core,) = snapshot.updates(hass, coord)
    assert (core["core"], core["counted"], core["supports_backup"]) == (True, True, True)
    hass.states.async_remove("update.home_assistant_core_update")
    assert snapshot.updates(hass, coord) == []

    assert snapshot.backup(hass, coord)["can_start"] is False
    hass.services.async_register("backup", "create_automatic", Mock(return_value=None))
    assert snapshot.backup(hass, coord) == {
        "status": coord.data.get("backup_status"),
        "can_start": True,
        "reason": None,
    }


async def test_snapshot_of_a_coordinator_without_a_result(hass: HomeAssistant) -> None:
    coord = await pf._instance(hass, healthy=0)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    found = snapshot.build_snapshot(hass, entry, coord)
    assert (found["complete"], found["rev"], found["computed_at"]) == (False, 0, None)
    assert found["scores"] == {"global": 100, "hardware": 100, "application": 100}
    assert dr.async_get(hass) is not None
