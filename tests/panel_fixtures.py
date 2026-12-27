"""Shared panel test data (SPEC D.3): payload fixtures from real coordinator runs, read by Python and the JS tests.

`python tests/panel_fixtures.py --write` rewrites every fixture (it runs the fixture test with
HAGHS_WRITE_PANEL_FIXTURES=1); `tests/test_panel_payloads.py` fails while a fixture differs from what this code
produces. Each fixture is validated against its JSON Schema in `tests/fixtures/panel/schema/`.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from collections.abc import Awaitable, Callable
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import patch

from tests.one_check import FirstSeen

FIXTURES = Path(__file__).parent / "fixtures" / "panel"
SCHEMAS = FIXTURES / "schema"
FROZEN = "2026-12-09T12:00:00+00:00"
WRITE_ENV = "HAGHS_WRITE_PANEL_FIXTURES"
# The Home Assistant version the fixtures are written with (requirements_test.txt). Serialized selectors and
# registry details differ between versions, so other versions (the minimum-version CI job) only validate the
# payloads against the schemas.
_PINS = (Path(__file__).parents[1] / "requirements_test.txt").read_text("utf-8")
FIXTURE_HA_VERSION = re.findall(r"^pytest-homeassistant==(\S+)$", _PINS, re.M)[0]
HAGHS_ENTRY = "haghs_entry"
SOURCE_ENTRY = "source_entry"

# fixture name prefix -> schema file
SCHEMA_OF = {
    "snapshot": "snapshot",
    "exclusions": "snapshot",
    "options": "options",
    "errors": "error",
    "actions": "actions",
}


def schema_for(name: str) -> dict[str, Any]:
    return json.loads(
        (SCHEMAS / f"{SCHEMA_OF[name.split('-', 1)[0]]}.schema.json").read_text("utf-8")
    )


def load_schema(kind: str) -> dict[str, Any]:
    return json.loads((SCHEMAS / f"{kind}.schema.json").read_text("utf-8"))


def normalise(payload: Any, hass: Any) -> Any:
    """JSON round trip with the random device IDs replaced by stable names (entry IDs are fixed already)."""
    from homeassistant.helpers import device_registry as dr

    from tests.factories import device_entries

    text = json.dumps(payload, sort_keys=True)
    for device in device_entries(dr.async_get(hass)):
        name = next(iter(sorted(device.identifiers)))[1]
        text = text.replace(device.id, f"device_{name}")
    return json.loads(text)


# --- Scenarios ------------------------------------------------------------------------------------------------


async def _instance(hass: Any, *, healthy: int, options: dict[str, Any] | None = None) -> Any:
    from pytest_homeassistant.common import MockConfigEntry

    from tests.factories import BACKUP_CONFIRMED_OPTIONS, make_coordinator

    for index in range(healthy):
        hass.states.async_set(f"sensor.healthy_{index:04d}", "1")
    MockConfigEntry(
        domain="test_platform", entry_id=SOURCE_ENTRY, title="Test platform"
    ).add_to_hass(hass)
    coord = make_coordinator(
        hass, options={**BACKUP_CONFIRMED_OPTIONS, **(options or {})}, entry_id=HAGHS_ENTRY
    )
    coord._registries_ready = True
    return coord


def _device(hass: Any, name: str, **kwargs: Any) -> Any:
    from homeassistant.helpers import device_registry as dr

    return dr.async_get(hass).async_get_or_create(
        config_entry_id=kwargs.pop("config_entry_id", SOURCE_ENTRY),
        identifiers={("t", name)},
        name=name.replace("_", " ").title(),
        **kwargs,
    )


def zombie(
    hass: Any, entity_id: str, device_id: str | None = None, hours: float = 2, **update: Any
) -> None:
    """A registered entity that has been unavailable for ``hours``."""
    from homeassistant.const import STATE_UNAVAILABLE
    from homeassistant.helpers import entity_registry as er
    from homeassistant.util import dt as dt_util

    domain, object_id = entity_id.split(".", 1)
    reg = er.async_get(hass)
    entry = reg.async_get_or_create(
        domain,
        "test_platform",
        f"uid_{entity_id}",
        suggested_object_id=object_id,
        device_id=device_id,
        config_entry=hass.config_entries.async_get_entry(
            update.pop("config_entry_id", SOURCE_ENTRY)
        ),
        disabled_by=update.pop("disabled_by", None),
    )
    if update:
        reg.async_update_entity(entry.entity_id, **update)
    hass.states.async_set(entity_id, STATE_UNAVAILABLE)
    state = hass.states.get(entity_id)
    state.last_changed = dt_util.utcnow() - timedelta(hours=hours)


async def cycle(coord: Any, cpu: float = 12.0) -> dict[str, Any]:
    from tests.factories import patch_disk, patch_psi

    with patch_psi(cpu=cpu, memory=0.0, io=0.0), patch_disk():
        coord.data = await coord._async_update_data()
    return coord.data


def pending_update(
    hass: Any, entity_id: str, installed: str, latest: str, coord: Any, days: int = 30
) -> None:
    """A pending update first seen ``days`` ago (so it counts after the grace period)."""
    from homeassistant.util import dt as dt_util

    hass.states.async_set(
        entity_id,
        "on",
        {
            "title": entity_id.split(".", 1)[1].replace("_", " ").title(),
            "installed_version": installed,
            "latest_version": latest,
            "supported_features": 1 | 4 | 8 | 16,  # install, progress, backup, release notes
            "release_url": f"https://example.invalid/{entity_id}",
        },
    )
    FirstSeen(hass, coord.entry_id).set(entity_id, dt_util.utcnow() - timedelta(days=days), latest)


async def scenario_healthy(hass: Any) -> Any:
    coord = await _instance(hass, healthy=20)
    await cycle(coord, cpu=0.0)
    return coord


async def scenario_sample(hass: Any) -> Any:
    """The sketch instance: a smart plug and a lamp offline, one repair, one firmware update waiting."""
    from homeassistant.helpers import area_registry as ar
    from homeassistant.helpers import issue_registry as ir

    coord = await _instance(hass, healthy=60)
    kitchen = ar.async_get(hass).async_create("Kitchen")
    plug = _device(hass, "smart_plug")
    lamp = _device(hass, "desk_lamp")
    from homeassistant.helpers import device_registry as dr

    dr.async_get(hass).async_update_device(plug.id, area_id=kitchen.id)
    for name in ("power", "energy", "voltage"):
        zombie(hass, f"sensor.smart_plug_{name}", plug.id)
    zombie(hass, "light.desk_lamp", lamp.id, hours=30)
    ir.async_create_issue(
        hass,
        "test_platform",
        "broken",
        is_fixable=False,
        severity=ir.IssueSeverity.ERROR,
        translation_key="broken",
    )
    pending_update(hass, "update.zigbee_firmware", "1.2.0", "1.3.0", coord)
    await cycle(coord)
    return coord


async def scenario_cap99(hass: Any) -> Any:
    """One zombie among many and the full config bonus: the application pillar is held at 99."""
    from tests.one_check import HaghsDataUpdateCoordinator

    coord = await _instance(hass, healthy=700)
    zombie(hass, "sensor.lonely_sensor")
    with patch.object(HaghsDataUpdateCoordinator, "_calc_config_audit", return_value=10):
        await cycle(coord, cpu=0.0)
    return coord


async def scenario_incomplete(hass: Any) -> Any:
    """The first cycle failed: neutral result, no gains."""
    from tests.one_check import HaghsDataUpdateCoordinator

    coord = await _instance(hass, healthy=10)
    with patch.object(
        HaghsDataUpdateCoordinator, "_async_update_data_inner", side_effect=RuntimeError("fixture")
    ):
        await cycle(coord)
    return coord


async def scenario_many_zombies(hass: Any) -> Any:
    """1200 zombies on 30 devices in three areas (the snapshot carries all of them)."""
    from homeassistant.helpers import area_registry as ar
    from homeassistant.helpers import device_registry as dr

    coord = await _instance(hass, healthy=300)
    areas = [ar.async_get(hass).async_create(name) for name in ("Attic", "Basement", "Garden")]
    dev_reg = dr.async_get(hass)
    for device_index in range(30):
        device = _device(hass, f"node_{device_index:02d}")
        dev_reg.async_update_device(device.id, area_id=areas[device_index % 3].id)
        for sensor_index in range(40):
            zombie(hass, f"sensor.node_{device_index:02d}_value_{sensor_index:02d}", device.id)
    await cycle(coord)
    return coord


def restart_repair(hass: Any, issue_id: str, name: str, domain: str = "hacs") -> None:
    """The repair HACS and the Marketplace raise for an integration that waits for a restart."""
    from homeassistant.helpers import issue_registry as ir

    ir.async_create_issue(
        hass,
        domain,
        issue_id,
        is_fixable=True,
        severity=ir.IssueSeverity.WARNING,
        translation_key="restart_required",
        translation_placeholders={"name": name},
    )


async def scenario_exclusions(hass: Any) -> Any:
    """Every exclusion kind the snapshot lists (the parent-device label needs HA 2026.11 and has its unit test)."""
    from homeassistant.config_entries import ConfigEntryDisabler
    from homeassistant.helpers import area_registry as ar
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from homeassistant.helpers import issue_registry as ir
    from homeassistant.helpers import label_registry as lr
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.haghs.const import (
        CONF_CONDITIONAL_IGNORE_ENTITY,
        CONF_CONDITIONAL_IGNORE_LABELS,
        CONF_IGNORE_LABELS,
        CONF_IGNORE_PATTERNS,
        CONF_IGNORED_INTEGRATION_ENTRIES,
    )

    labels = lr.async_get(hass)
    ignore = labels.async_create("Ignore").label_id
    away = labels.async_create("Away").label_id
    MockConfigEntry(
        domain="other_platform", entry_id="ignored_entry", title="Old cloud"
    ).add_to_hass(hass)
    MockConfigEntry(
        domain="test_platform",
        entry_id="disabled_entry",
        title="Disabled hub",
        disabled_by=ConfigEntryDisabler.USER,
    ).add_to_hass(hass)
    hass.states.async_set("input_boolean.vacation", "on")
    coord = await _instance(
        hass,
        healthy=40,
        options={
            CONF_IGNORE_LABELS: [ignore],
            CONF_IGNORE_PATTERNS: ["sensor.temp_*"],
            CONF_CONDITIONAL_IGNORE_LABELS: [away],
            CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.vacation",
            CONF_IGNORED_INTEGRATION_ENTRIES: ["ignored_entry"],
        },
    )
    dev_reg = dr.async_get(hass)
    labelled = _device(hass, "labelled_device")
    dev_reg.async_update_device(labelled.id, labels={ignore})
    garage = ar.async_get(hass).async_create("Garage")
    ar.async_get(hass).async_update(garage.id, labels={ignore})
    old = _device(hass, "old_hub")
    dev_reg.async_update_device(old.id, disabled_by=dr.DeviceEntryDisabler.USER)
    zombie(hass, "sensor.labelled_entity", labels={ignore})
    zombie(hass, "sensor.on_labelled_device", labelled.id)
    zombie(hass, "sensor.in_garage", area_id=garage.id)
    zombie(hass, "sensor.away_sensor", labels={away})
    zombie(hass, "sensor.temp_kitchen")
    zombie(hass, "sensor.user_disabled", disabled_by=er.RegistryEntryDisabler.USER)
    zombie(hass, "sensor.integration_disabled", disabled_by=er.RegistryEntryDisabler.INTEGRATION)
    zombie(hass, "sensor.old_hub_one", old.id, disabled_by=er.RegistryEntryDisabler.DEVICE)
    zombie(hass, "sensor.old_hub_two", old.id, disabled_by=er.RegistryEntryDisabler.DEVICE)
    zombie(
        hass,
        "sensor.on_disabled_entry",
        config_entry_id="disabled_entry",
        disabled_by=er.RegistryEntryDisabler.CONFIG_ENTRY,
    )
    er.async_get(hass).async_get_or_create(
        "update", "hassio", "core", suggested_object_id="home_assistant_core_update"
    )
    er.async_get(hass).async_update_entity("update.home_assistant_core_update", labels={ignore})
    pending_update(hass, "update.home_assistant_core_update", "2026.6.0", "2026.11.0", coord)
    pending_update(
        hass, "update.temp_sensor_firmware", "1.0", "1.1", coord
    )  # counted: the pattern is sensor.*
    er.async_get(hass).async_get_or_create(
        "update", "test_platform", "uid_ignored_fw", suggested_object_id="ignored_firmware"
    )
    er.async_get(hass).async_update_entity("update.ignored_firmware", labels={ignore})
    pending_update(hass, "update.ignored_firmware", "1.0", "2.0", coord)
    for number, name in enumerate(("Browser Mod", "Mushroom", "Old Card")):
        restart_repair(hass, f"restart_required_{number}_v1", name)
    ir.async_ignore_issue(hass, "hacs", "restart_required_2_v1", True)
    await cycle(coord)
    return coord


def known_since(hass: Any, entity_id: str, days: int = 100) -> str:
    """The entity was registered ``days`` ago; returns its registry ID."""
    from homeassistant.helpers import entity_registry as er
    from homeassistant.util import dt as dt_util

    entry = er.async_get(hass).async_get(entity_id)
    object.__setattr__(entry, "created_at", dt_util.utcnow() - timedelta(days=days))
    return entry.id


def before_update(coord: Any, versions: dict[str, str], missing: list[str] | None = None) -> None:
    """What the file of `update_watch.py` held when Home Assistant started two hours ago: other versions, and the keys of
    what was missing. HACS and Browser Mod are in use now."""
    from homeassistant.util import dt as dt_util

    now = dt_util.utcnow()
    watch = coord.memory.update_watch
    watch._running = {"core": "2026.12.3", "hacs": "2.0.5", "browser_mod": "2.4.0"}
    watch.take(
        {
            "picture": {
                "versions": {**watch._running, **versions},
                "missing": {(now - timedelta(days=1)).date().isoformat(): missing or []},
                "after_start": [],
                "at": (now - timedelta(hours=3)).isoformat(),
                "backup_at": (now - timedelta(hours=9)).isoformat(),
            },
            "update": None,
        }
    )


async def scenario_update(hass: Any) -> Any:
    """Two hours after an update of Home Assistant a robot has not come back, and the next update is waiting: one repair
    names it, and HACS has an update of its own."""
    from homeassistant.helpers import entity_registry as er
    from homeassistant.helpers import issue_registry as ir

    coord = await _instance(hass, healthy=60)
    robot, lamp = _device(hass, "robot"), _device(hass, "desk_lamp")
    for entity_id, device in (
        ("vacuum.robot", robot),
        ("sensor.robot_battery", robot),
        ("light.desk_lamp", lamp),
    ):
        zombie(hass, entity_id, device.id)
        known_since(hass, entity_id)
    old = er.async_get(hass).async_get("light.desk_lamp").id
    before_update(coord, {"core": "2026.11.4"}, [f"entity|{old}"])
    pending_update(hass, "update.home_assistant_core_update", "2026.12.3", "2027.1.0", coord, 1)
    er.async_get(hass).async_get_or_create(
        "update", "hacs", "browser_mod", suggested_object_id="browser_mod"
    )
    pending_update(hass, "update.browser_mod", "2.4.0", "2.5.0", coord, days=1)
    ir.async_create_issue(
        hass,
        "test_platform",
        "old_option",
        breaks_in_ha_version="2027.1.0",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="old_option",
        translation_placeholders={"name": "Test platform"},
    )
    await cycle(coord)
    return coord


SNAPSHOT_SCENARIOS: dict[str, Callable[[Any], Awaitable[Any]]] = {
    "snapshot-healthy": scenario_healthy,
    "snapshot-sample": scenario_sample,
    "snapshot-cap99": scenario_cap99,
    "snapshot-incomplete": scenario_incomplete,
    "snapshot-many-zombies": scenario_many_zombies,
    "snapshot-update": scenario_update,
    "exclusions-all-kinds": scenario_exclusions,
}
# Written without indentation (about 0.4 MB otherwise).
COMPACT = frozenset({"snapshot-many-zombies"})


def dump(name: str, payload: Any) -> str:
    if name in COMPACT:
        return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n"
    return json.dumps(payload, indent=1, sort_keys=True, ensure_ascii=False) + "\n"


def check_fixture(name: str, payload: Any) -> None:
    """Rewrite the fixture under HAGHS_WRITE_PANEL_FIXTURES=1, else compare it with the payload."""
    import pytest
    from homeassistant.const import __version__ as ha_version

    if ha_version != FIXTURE_HA_VERSION:
        pytest.skip(f"panel fixtures are written with Home Assistant {FIXTURE_HA_VERSION}")
    path = FIXTURES / f"{name}.json"
    if os.environ.get(WRITE_ENV) == "1":
        path.write_text(dump(name, payload), encoding="utf-8")
    assert path.exists(), f"{path.name} is missing: run python tests/panel_fixtures.py --write"
    assert json.loads(path.read_text(encoding="utf-8")) == payload, (
        f"{path.name} is stale: run python tests/panel_fixtures.py --write"
    )


def check_text_fixture(filename: str, text: str) -> None:
    """The same for the text exports (report markdown, zombie CSV): rewrite, else compare byte for byte."""
    import pytest
    from homeassistant.const import __version__ as ha_version

    if ha_version != FIXTURE_HA_VERSION:
        pytest.skip(f"panel fixtures are written with Home Assistant {FIXTURE_HA_VERSION}")
    path = FIXTURES / filename
    if os.environ.get(WRITE_ENV) == "1":
        path.write_bytes(text.encode("utf-8"))
    assert path.exists(), f"{path.name} is missing: run python tests/panel_fixtures.py --write"
    assert path.read_bytes().decode("utf-8") == text, (
        f"{path.name} is stale: run python tests/panel_fixtures.py --write"
    )


# --- History (P3): fixtures and schema in their own subfolders --------------------------------------------------

HISTORY_FIXTURES = FIXTURES / "history"
HISTORY_DAYS = 30
# Every scenario ends here; its first result is up to two days earlier.
HISTORY_END = "2026-12-09T12:00:00+00:00"


async def _history_follow(hass: Any, coord: Any) -> Any:
    from custom_components.haghs.panel import history

    entry = hass.config_entries.async_get_entry(HAGHS_ENTRY)
    found, _stop = await history.async_follow(hass, entry, coord)
    return found


async def _history_cycle(coord: Any, cpu: float = 12.0) -> None:
    """One coordinator cycle with its listeners told (the history is one of them)."""
    await cycle(coord, cpu=cpu)
    coord.async_update_listeners()


async def scenario_history_restart(hass: Any, freezer: Any) -> Any:
    """A zombie, then an update that moves the score; Home Assistant restarts: during the zombie grace the score
    looks better (held back, not recorded); after the settling windows it is equal again: one restart marker."""
    from custom_components.haghs.panel import history_entry
    from tests.factories import make_coordinator

    freezer.move_to("2026-12-07T10:00:00+00:00")
    coord = await _instance(hass, healthy=40)
    zombie(hass, "sensor.garage_door", hours=3)
    await cycle(coord, cpu=0.0)
    found = await _history_follow(hass, coord)
    freezer.move_to("2026-12-08T09:12:00+00:00")
    pending_update(hass, "update.mosquitto", "2.0.18", "2.0.20", coord)
    await _history_cycle(coord, cpu=0.0)
    # The restart: the history is read again from its store, the boot time is new.
    freezer.move_to("2026-12-08T10:00:00+00:00")
    await found.async_flush()
    found.detach()
    hass.data.pop(history_entry.DATA_HISTORY)
    restarted = make_coordinator(hass, entry_id=HAGHS_ENTRY, boot_age_minutes=0)
    restarted._registries_ready = True
    await cycle(restarted, cpu=0.0)
    found = await _history_follow(hass, restarted)
    freezer.move_to("2026-12-08T10:30:00+00:00")
    await _history_cycle(restarted, cpu=0.0)  # still inside the battery grace: held back
    freezer.move_to("2026-12-08T11:05:00+00:00")
    await _history_cycle(restarted, cpu=0.0)  # every window over: equal, the restart marker
    freezer.move_to(HISTORY_END)
    return found


async def scenario_history_exclusion(hass: Any, freezer: Any) -> Any:
    """Four zombies on a plug; the user ignores two in the panel and labels a third in Home Assistant: the rise is
    marked as excluding (the devices are still offline)."""
    from homeassistant.helpers import entity_registry as er
    from homeassistant.helpers import label_registry as lr

    from custom_components.haghs.const import CONF_IGNORE_LABELS
    from custom_components.haghs.panel import action_log

    freezer.move_to("2026-12-09T09:00:00+00:00")
    ignore = lr.async_get(hass).async_create("Ignore").label_id
    coord = await _instance(hass, healthy=300, options={CONF_IGNORE_LABELS: [ignore]})
    plug = _device(hass, "smart_plug")
    for name in ("power", "energy", "voltage", "current"):
        zombie(hass, f"sensor.smart_plug_{name}", plug.id)
    await cycle(coord, cpu=0.0)
    found = await _history_follow(hass, coord)
    freezer.move_to("2026-12-09T11:02:00+00:00")
    log = await action_log.async_get_action_log(hass, HAGHS_ENTRY)
    registry = er.async_get(hass)
    for name in ("power", "energy"):
        registry.async_update_entity(f"sensor.smart_plug_{name}", labels={ignore})
        log.append(
            {
                "id": f"log_{name}",
                "ts": "2026-12-09T11:02:00+00:00",
                "user_id": "admin",
                "action": "ignore",
                "target": f"sensor.smart_plug_{name}",
                "before": None,
                "after": None,
                "result": "ok",
                "error_code": None,
                "undo_of": None,
            }
        )
    registry.async_update_entity("sensor.smart_plug_voltage", labels={ignore})
    await _history_cycle(coord, cpu=0.0)
    freezer.move_to(HISTORY_END)
    return found


def _complete_cycles(
    scenario: Callable[[Any, Any], Awaitable[Any]],
) -> Callable[[Any, Any], Awaitable[Any]]:
    """The history records complete cycles only: a pillar that hits its 10 s timeout on a busy test machine (many
    workers) would leave a cycle out and change the fixture, so the history scenarios wait as long as it takes."""

    async def run(hass: Any, freezer: Any) -> Any:
        from custom_components.haghs import coordinator as coordinator_module

        with patch.object(coordinator_module, "PILLAR_TIMEOUT", 3600.0):
            return await scenario(hass, freezer)

    return run


HISTORY_SCENARIOS: dict[str, Callable[[Any, Any], Awaitable[Any]]] = {
    "history-restart": _complete_cycles(scenario_history_restart),
    "history-exclusion": _complete_cycles(scenario_history_exclusion),
}


def check_history_fixture(name: str, payload: Any) -> None:
    """`check_fixture` for the history fixtures in their subfolder."""
    import pytest
    from homeassistant.const import __version__ as ha_version

    if ha_version != FIXTURE_HA_VERSION:
        pytest.skip(f"panel fixtures are written with Home Assistant {FIXTURE_HA_VERSION}")
    path = HISTORY_FIXTURES / f"{name}.json"
    if os.environ.get(WRITE_ENV) == "1":
        path.parent.mkdir(exist_ok=True)
        path.write_text(dump(name, payload), encoding="utf-8")
    assert path.exists(), f"{path.name} is missing: run python tests/panel_fixtures.py --write"
    assert json.loads(path.read_text(encoding="utf-8")) == payload, (
        f"{path.name} is stale: run python tests/panel_fixtures.py --write"
    )


# The test files whose "fixture" tests --write runs.
FIXTURE_TESTS = (
    "tests/test_panel_payloads.py",
    "tests/test_panel_export_fixtures.py",
    "tests/test_panel_history_fixtures.py",
)
# The export fixtures: the sketch instance (scenario_sample), anonymized and with the real names.
EXPORT_FIXTURES = {
    "report-sample.md": ("report", True),
    "report-sample-names.md": ("report", False),
    "zombies-sample.csv": ("zombies_csv", True),
    "zombies-sample-names.csv": ("zombies_csv", False),
}
# The HAGHS version in the report fixtures (the manifest version changes with every release).
FIXTURE_HAGHS_VERSION = "0.0.0-fixture"


def main(argv: list[str]) -> int:
    if argv != ["--write"]:
        print("usage: python tests/panel_fixtures.py --write", file=sys.stderr)
        return 2
    root = Path(__file__).resolve().parents[1]
    return subprocess.run(
        [sys.executable, "-m", "pytest", *FIXTURE_TESTS, "-k", "fixture"],
        cwd=root,
        env={**os.environ, WRITE_ENV: "1"},
        check=False,
    ).returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
