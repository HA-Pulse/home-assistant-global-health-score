"""Why each zombie is reported (#154): `zombie_count_per_reason` and `zombie_reasons`."""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from unittest.mock import Mock

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.checks.zombies import zombie_reason
from custom_components.haghs.const import (
    CONF_IGNORE_LABELS,
    DOMAIN,
    ZOMBIE_LIST_CAP,
    ZOMBIE_REASONS,
)
from custom_components.haghs.sensor import HaghsSensor
from custom_components.haghs.system import System
from tests.factories import (
    BACKUP_CONFIRMED_ELSEWHERE,
    BACKUP_CONFIRMED_OPTIONS,
    CORE_LAG_V26_UNSET,
    deduction,
    device_entries,
    make_coordinator,
    patch_disk,
    patch_psi,
)

NEW_KEYS = {"zombie_count_per_reason", "zombie_reasons"}
# Added after #154-d by later plans (#134, #93, conditional ignore labels, #123 CPU/RAM source);
# compared exactly below.
ADDED_LATER = (
    set(BACKUP_CONFIRMED_ELSEWHERE)
    | set(CORE_LAG_V26_UNSET)
    | {
        "score_deductions",
        "integration_unhealthy_entries",
        "empty_device_count",
        "empty_devices",
        "rec_empty_devices",
        "conditional_ignore_active",
        "paused_count",
        "paused_entity_count",
        "dead_device_ids",
        "empty_device_ids",
        "cpu_ram_source",
        "rec_cpu_ram_unmeasured",
        "recommendation_keys",
    }
)
FROZEN = "2026-10-24T08:00:00+00:00"  # clock of the dev capture
# Complete results of the same scenarios on dev 1a6de2c before this change, captured on a
# clean checkout of that commit without PR code, clock frozen at FROZEN: 8 zombies (one per
# case), and 113 zombies (list capped). Score, every existing attribute (zombie_since values
# included) and every rec_* flag must stay as they were.
DEV_RESULTS = {
    extra: json.loads(
        (Path(__file__).parent / "data" / f"zombie_reasons_dev_{extra}.json").read_text()
    )
    for extra in (0, 105)
}
# Reworded after the capture (plan HAGHS-20261025-001): the count is config entries, not integrations.
OLD_INTEGRATION_LINE = "🧩 Integrations: 2 integration(s) failed to set up."
NEW_INTEGRATION_LINE = "Integrations: 2 integration entries failed to set up."
# Reworded after the capture (Q9, v2.6.0b3): real singular and plural instead of "(s)", and no leading emoji.
REWORDED_LINES = {
    OLD_INTEGRATION_LINE: NEW_INTEGRATION_LINE,
    "🔧 Config-Audit: 10 bonus point(s) not earned (recorder keeps more than 10 days / no entity filter).": (
        "Config-Audit: 10 bonus points not earned (recorder keeps more than 10 days / no entity filter)."
    ),
    **{
        f"🧟 Hygiene: {count} zombie(s) detected. Check before deleting: unavailable is not the same as unused.": (
            f"Entities: {count - 1} entities do not answer. Check before deleting: unavailable is not the same as unused."
        )
        for count in (
            8,
            113,
        )  # one zombie less since the zombie detection by state (NO_LONGER_A_ZOMBIE)
    },
    **{
        f"🔌 Devices: {count} device(s) with all monitored entities unavailable past the grace period.": (
            f"Devices: {count} devices with all monitored entities unavailable past the grace period."
        )
        for count in (5, 110)
    },
}


# Zombie detection by state (Q1d, variant B): unknown no longer makes a sensor a
# zombie, so the scenario's unknown `sensor.unloaded` (entry not loaded) drops out of the dev
# result: one zombie less, and in the capped case the next extra zombie moves up into the list.
NO_LONGER_A_ZOMBIE = "sensor.unloaded"


def _expected(extra: int) -> dict:
    """The pinned dev result with exactly the reworded recommendation lines replaced and
    NO_LONGER_A_ZOMBIE taken out (score and every other value as pinned)."""
    expected = dict(DEV_RESULTS[extra])
    lines = expected["recommendations"].split("\n")
    assert lines.count(OLD_INTEGRATION_LINE) == 1
    assert sum(line in REWORDED_LINES for line in lines) == len(lines)
    expected["recommendations"] = "\n".join(REWORDED_LINES[line] for line in lines)
    assert NO_LONGER_A_ZOMBIE in expected["zombie_entities"]
    expected["zombie_count"] -= 1
    expected["zombie_count_per_domain"] = {
        **expected["zombie_count_per_domain"],
        "sensor": expected["zombie_count_per_domain"]["sensor"] - 1,
    }
    assert expected["zombie_count_per_integration"]["unloadedint"] == 1
    expected["zombie_count_per_integration"] = {
        key: value
        for key, value in expected["zombie_count_per_integration"].items()
        if key != "unloadedint"
    }
    entities = [e for e in expected["zombie_entities"] if e != NO_LONGER_A_ZOMBIE]
    since = {e: t for e, t in expected["zombie_since"].items() if e != NO_LONGER_A_ZOMBIE}
    if extra:  # the list was capped: the next extra zombie (same time as the others) moves up
        assert len(expected["zombie_entities"]) == ZOMBIE_LIST_CAP
        moved_up = f"light.segment_{ZOMBIE_LIST_CAP - 8:03d}"
        assert moved_up not in entities
        since[moved_up] = since[entities[-1]]
        entities.append(moved_up)
    expected["zombie_entities"] = entities
    expected["zombie_since"] = since
    return expected


EXPECTED_REASONS = {
    "sensor.orphan": "config_entry_missing",
    "sensor.broken": "integration_not_loaded",
    "sensor.retrying": "integration_not_loaded",
    # sensor.unloaded is unknown: no zombie since variant B (Q1d), so it has no reason.
    "sensor.renamed": "not_provided",
    "sensor.offline": "unavailable",
    "sensor.yaml_restored": "not_provided",
    "sensor.yaml_offline": "unavailable",
}


async def _scenario_result(hass, monkeypatch, extra=0, *, long_ids=False):
    """One real case per reason; extra adds capped-case zombies on a loaded integration.

    long_ids gives the extra zombies long entity ids (worst case for attribute size); the
    pinned dev scenarios use the short ids.
    """
    coord = make_coordinator(hass, options=BACKUP_CONFIRMED_OPTIONS)
    coord._registries_ready = True
    devices = dr.async_get(hass)
    registry = er.async_get(hass)
    now = dt_util.utcnow()

    def integration(domain, state):
        entry = MockConfigEntry(domain=domain, title=domain, data={})
        entry.add_to_hass(hass)
        object.__setattr__(entry, "state", state)
        return entry

    def registered(entry, object_id, *, state=STATE_UNAVAILABLE, restored=False, domain="sensor"):
        device_id = None
        if entry is not None:  # real registry entries: device first, entity with device_id
            device_id = devices.async_get_or_create(
                config_entry_id=entry.entry_id,
                identifiers={(entry.domain, object_id)},
                name=object_id,
            ).id
        created = registry.async_get_or_create(
            domain,
            entry.domain if entry is not None else "template",
            f"uid_{object_id}",
            suggested_object_id=object_id,
            config_entry=entry,
            device_id=device_id,
        )
        hass.states.async_set(created.entity_id, state, {"restored": True} if restored else {})
        hass.states.get(created.entity_id).last_changed = now - timedelta(minutes=30)
        return created.entity_id

    removed = integration("oldbridge", ConfigEntryState.LOADED)
    broken = integration("brokenint", ConfigEntryState.SETUP_ERROR)
    retry = integration("retryint", ConfigEntryState.SETUP_RETRY)
    unloaded = integration("unloadedint", ConfigEntryState.NOT_LOADED)
    live = integration("liveint", ConfigEntryState.LOADED)
    registered(removed, "orphan", restored=True)  # missing entry beats restored
    registered(broken, "broken", restored=True)  # not loaded beats restored
    registered(retry, "retrying")
    registered(unloaded, "unloaded", state=STATE_UNKNOWN)
    registered(live, "renamed", restored=True)
    registered(live, "offline")
    registered(None, "yaml_restored", restored=True)
    registered(None, "yaml_offline")
    prefix = (
        "living_room_ceiling_rgbww_led_strip_segment_with_a_very_long_name_"
        if long_ids
        else "segment_"
    )
    for index in range(extra):  # capped case
        registered(live, f"{prefix}{index:03d}", domain="light")
    original = hass.config_entries.async_entries
    monkeypatch.setattr(
        hass.config_entries,
        "async_entries",
        lambda *args, **kwargs: [
            entry for entry in original(*args, **kwargs) if entry.entry_id != removed.entry_id
        ],
    )
    hass.states.async_set("sensor.healthy", "21")
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        hw = await coord._async_calc_hardware()
        app = await coord._async_calc_application()
    result = coord._build_result(hw, app)
    for entry in (removed, broken, retry, unloaded, live):  # nothing to unload at teardown
        object.__setattr__(entry, "state", ConfigEntryState.NOT_LOADED)
    return coord, result


@pytest.mark.parametrize("extra", [0, 105])
async def test_score_and_existing_attributes_are_unchanged(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch, freezer, extra: int
) -> None:
    """Only the two reason keys are added; every other value equals the pinned dev result.

    The clock is frozen at the capture time, so zombie_since values are compared exactly too.
    The pins are stored with sorted keys, so its order is checked against zombie_entities.
    """
    freezer.move_to(FROZEN)
    _, result = await _scenario_result(hass, monkeypatch, extra)
    assert set(result) == set(DEV_RESULTS[extra]) | NEW_KEYS | ADDED_LATER
    added = NEW_KEYS | ADDED_LATER
    expected = _expected(extra)
    # A numbered device says where it belongs since v2.7 (#360).
    expected["dead_devices"] = [
        f"{name} · liveint" if name.startswith("segment_") else name
        for name in expected["dead_devices"]
    ]
    assert {key: value for key, value in result.items() if key not in added} == expected
    assert {key: result[key] for key in BACKUP_CONFIRMED_ELSEWHERE} == BACKUP_CONFIRMED_ELSEWHERE
    assert {key: result[key] for key in CORE_LAG_V26_UNSET} == CORE_LAG_V26_UNSET
    # recommendation_keys (Q9): one key per pinned recommendation line, in order.
    assert result["recommendation_keys"] == [
        "rec_zombies",
        "rec_integration_health",
        "rec_config_audit",
        "rec_dead_devices",
    ]
    # The SETUP_ERROR and SETUP_RETRY entries; NOT_LOADED and LOADED entries are not counted.
    assert result["integration_unhealthy_entries"] == ["brokenint: brokenint", "retryint: retryint"]
    assert (result["empty_device_count"], result["empty_devices"]) == (0, [])
    assert result["rec_empty_devices"] is False
    assert result["conditional_ignore_active"] is False
    assert (result["cpu_ram_source"], result["rec_cpu_ram_unmeasured"]) == ("psi", False)
    by_name = {device.name: device.id for device in device_entries(dr.async_get(hass))}
    assert result["dead_device_ids"] == [
        by_name[name.removesuffix(" · liveint")] for name in result["dead_devices"]
    ]
    assert result["empty_device_ids"] == []
    assert list(result["zombie_since"]) == result["zombie_entities"]
    # 100 - 20 (zombie cap) - 10 (two unhealthy entries) = the pinned application score of 70.
    assert result["score_deductions"] == [
        deduction("zombies", "application", -20, 7 + extra),
        deduction("integrations", "application", -10, 2),
    ]


async def test_every_reason_from_home_assistant_facts(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, result = await _scenario_result(hass, monkeypatch)
    assert result["zombie_reasons"] == {e: EXPECTED_REASONS[e] for e in result["zombie_entities"]}
    assert set(result["zombie_reasons"]) == set(EXPECTED_REASONS)
    assert result["zombie_count_per_reason"] == {
        "config_entry_missing": 1,
        "integration_not_loaded": 2,
        "not_provided": 2,
        "unavailable": 2,
    }
    assert sum(result["zombie_count_per_reason"].values()) == result["zombie_count"]


def test_ranking_is_fixed_and_documented() -> None:
    assert ZOMBIE_REASONS == (
        "config_entry_missing",
        "integration_not_loaded",
        "not_provided",
        "unavailable",
    )


@pytest.mark.parametrize(
    ("entry_state", "restored", "expected"),
    [
        ("missing", True, "config_entry_missing"),  # rank 1 beats rank 3
        ("missing", False, "config_entry_missing"),
        (ConfigEntryState.SETUP_ERROR, True, "integration_not_loaded"),  # rank 2 beats rank 3
        (ConfigEntryState.SETUP_RETRY, False, "integration_not_loaded"),
        (ConfigEntryState.NOT_LOADED, False, "integration_not_loaded"),
        (ConfigEntryState.FAILED_UNLOAD, True, "integration_not_loaded"),
        (ConfigEntryState.LOADED, True, "not_provided"),  # rank 3 beats rank 4
        (ConfigEntryState.LOADED, False, "unavailable"),
        (None, True, "not_provided"),  # no config entry: only rank 3 or 4 apply
        (None, False, "unavailable"),
    ],
)
async def test_highest_applicable_rank_wins(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch, entry_state, restored, expected
) -> None:
    make_coordinator(hass)
    entry = None
    if entry_state is not None:
        entry = MockConfigEntry(domain="someint", data={})
        entry.add_to_hass(hass)
        object.__setattr__(
            entry, "state", ConfigEntryState.LOADED if entry_state == "missing" else entry_state
        )
    entity = er.async_get(hass).async_get_or_create(
        "sensor", "someint", "uid_x", suggested_object_id="x", config_entry=entry
    )
    hass.states.async_set(
        entity.entity_id, STATE_UNAVAILABLE, {"restored": True} if restored else {}
    )
    if entry_state == "missing":
        monkeypatch.setattr(hass.config_entries, "async_entries", Mock(return_value=[]))
    assert zombie_reason(System.of(hass), hass.states.get(entity.entity_id), entity) == expected
    if entry is not None:
        object.__setattr__(entry, "state", ConfigEntryState.NOT_LOADED)


async def test_counts_follow_the_ranking_and_list_only_occurring_reasons(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, result = await _scenario_result(hass, monkeypatch)
    # All four reasons occur here, so the keys are exactly the ranking.
    assert list(result["zombie_count_per_reason"]) == list(ZOMBIE_REASONS)


async def test_only_occurring_reasons_in_ranking_order(hass: HomeAssistant) -> None:
    """Discovery order unavailable-then-restored still yields the ranking order."""
    coord = make_coordinator(hass)
    coord._registries_ready = True
    registry = er.async_get(hass)
    now = dt_util.utcnow()
    for object_id, restored in (("a_offline", False), ("b_restored", True)):
        entity = registry.async_get_or_create(
            "sensor", "template", f"uid_{object_id}", suggested_object_id=object_id
        )
        hass.states.async_set(
            entity.entity_id, STATE_UNAVAILABLE, {"restored": True} if restored else {}
        )
        hass.states.get(entity.entity_id).last_changed = now - timedelta(minutes=30)
    per_reason = coord._calc_zombies()[9]
    assert list(per_reason) == ["not_provided", "unavailable"]
    assert per_reason == {"not_provided": 1, "unavailable": 1}


async def test_capped_with_the_entity_list_and_counts_stay_full(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, result = await _scenario_result(hass, monkeypatch, extra=105)
    assert result["zombie_count"] == 112
    assert list(result["zombie_reasons"]) == result["zombie_entities"]
    assert len(result["zombie_reasons"]) == ZOMBIE_LIST_CAP
    assert sum(result["zombie_count_per_reason"].values()) == 112
    assert result["zombie_count_per_reason"]["unavailable"] == 2 + 105


async def test_ignored_disabled_and_unregistered_get_no_reason(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Excluded entities are absent from zombie_reasons and not counted in zombie_count_per_reason."""
    label = lr.async_get(hass).async_create("Vacation")
    coord = make_coordinator(hass, options={CONF_IGNORE_LABELS: [label.label_id]})
    coord._registries_ready = True
    entry = MockConfigEntry(domain="liveint", data={})
    entry.add_to_hass(hass)
    object.__setattr__(entry, "state", ConfigEntryState.LOADED)
    devices = dr.async_get(hass)
    registry = er.async_get(hass)
    now = dt_util.utcnow()

    def registered(object_id):
        device = devices.async_get_or_create(
            config_entry_id=entry.entry_id, identifiers={("liveint", object_id)}, name=object_id
        )
        created = registry.async_get_or_create(
            "sensor",
            "liveint",
            f"uid_{object_id}",
            suggested_object_id=object_id,
            config_entry=entry,
            device_id=device.id,
        )
        hass.states.async_set(created.entity_id, STATE_UNAVAILABLE)
        hass.states.get(created.entity_id).last_changed = now - timedelta(minutes=30)
        return created.entity_id

    kept = registered("kept")
    labelled = registered("labelled")
    disabled = registered("disabled")
    registry.async_update_entity(labelled, labels={label.label_id})
    registry.async_update_entity(disabled, disabled_by=er.RegistryEntryDisabler.USER)
    hass.states.async_set("sensor.yaml_template", STATE_UNAVAILABLE)
    hass.states.get("sensor.yaml_template").last_changed = now - timedelta(minutes=30)
    result = coord._calc_zombies()
    assert result[10] == {kept: "unavailable"}
    assert result[9] == {"unavailable": 1}
    assert result[5] == 1  # the unregistered entity is reported separately
    object.__setattr__(entry, "state", ConfigEntryState.NOT_LOADED)


async def test_empty_cases_and_sensor(hass: HomeAssistant) -> None:
    coord = make_coordinator(hass)
    coord._registries_ready = True
    assert coord._calc_zombies()[9:] == ({}, {})
    coord._registries_ready = False
    assert coord._calc_zombies()[9:] == ({}, {})
    neutral = coord._neutral_result()
    assert (neutral["zombie_count_per_reason"], neutral["zombie_reasons"]) == ({}, {})
    coord.data = dict(
        neutral,
        zombie_count=1,
        zombie_entities=["sensor.plug"],
        zombie_count_per_reason={"unavailable": 1},
        zombie_reasons={"sensor.plug": "unavailable"},
    )
    attrs = HaghsSensor(coord, hass.config_entries.async_entries(DOMAIN)[0]).extra_state_attributes
    assert attrs["zombie_count_per_reason"] == {"unavailable": 1}
    assert attrs["zombie_reasons"] == {"sensor.plug": "unavailable"}
    assert "zombie_reasons" in HaghsSensor._unrecorded_attributes
    assert "zombie_count_per_reason" not in HaghsSensor._unrecorded_attributes
