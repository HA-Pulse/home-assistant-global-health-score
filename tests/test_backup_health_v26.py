"""Backup Health v2.6 (#254): no backup detected, the external backup sensor and backups made outside HA.

No backup detected (status ``no_source``, ``not_configured`` or ``unknown``): once it has lasted 5 minutes, a
recommendation and a repair, 30 points 14 days after the last working backup HAGHS saw (or the first silent cycle);
the time is kept per entry across restarts in its own store. The external
backup sensor is a third source with its own maximum age. The switch "backups are made outside Home Assistant",
or a backup source switched off by the user (disabled, ignore label or pattern), is ``user_confirmed``: no
deduction. Nothing new starts in the first 5 minutes after a start; a stored time goes on.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import label_registry as lr
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed

from custom_components.haghs import async_remove_entry, async_unload_entry
from custom_components.haghs.checks.hardware.psi import Psi
from custom_components.haghs.config_flow import HaghsOptionsFlowHandler
from custom_components.haghs.const import (
    BACKUP_ADDON_ENTITY,
    BACKUP_STARTUP_GRACE_MINUTES,
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_BACKUP_OUTSIDE_HA,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    CONF_STORAGE_TYPE,
    DATA_KEPT,
    DOMAIN,
    IssueIds,
    backup_missing_store_key,
    entry_issue_id,
)
from custom_components.haghs.sensor import HaghsSensor
from tests.factories import deduction, make_coordinator, patch_disk, patch_psi
from tests.one_check import (
    REC_BACKUP_MISSING,
    REC_BACKUP_NO_SCHEDULE,
    REC_BACKUP_STALE,
    REC_BACKUP_UNKNOWN,
    HaghsDataUpdateCoordinator,
    _ApplicationResult,
    _HardwareResult,
    backup_missing,
    set_backup_missing,
)
from tests.test_backup_health_core import ENTITY_IDS, _core

NOW = "2026-11-27T12:00:00+00:00"
ENTRY = "haghs_backup_entry"
KEY = backup_missing_store_key(ENTRY)
EXTERNAL = "sensor.nas_last_backup"


@pytest.fixture(autouse=True)
def _frozen(freezer) -> None:
    freezer.move_to(NOW)


def _coordinator(
    hass: HomeAssistant, options: dict | None = None, boot_age_minutes: int = 120
) -> HaghsDataUpdateCoordinator:
    return make_coordinator(
        hass, options=options, boot_age_minutes=boot_age_minutes, entry_id=ENTRY
    )


def _summary(result) -> tuple:
    return (result.p_backup, result.source, result.status, result.unverified)


def _ago(hours: float) -> str:
    return (dt_util.utcnow() - timedelta(hours=hours)).isoformat()


def _stored(data) -> dict:
    return {"version": 1, "minor_version": 1, "key": KEY, "data": data}


def _settled(coord: HaghsDataUpdateCoordinator):
    """A cycle now and one 5 minutes later: a silence that lasts starts at its first cycle."""
    coord._calc_backup()
    with patch.object(
        dt_util,
        "utcnow",
        return_value=dt_util.utcnow() + timedelta(minutes=BACKUP_STARTUP_GRACE_MINUTES),
    ):
        return coord._calc_backup()


async def _flush(hass: HomeAssistant, freezer) -> None:
    """Let the delayed store write run."""
    freezer.tick(timedelta(seconds=11))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()


# --- no backup detected: lead time and deduction ---------------------------------------------------------------


async def test_no_source_deducts_14_days_after_it_was_first_seen(hass) -> None:
    coord = _coordinator(hass)
    first = _settled(coord)
    assert _summary(first) == (0, "none", "no_source", True)
    assert (first.missing_since, first.missing_due) == (NOW, False)
    with patch.object(
        dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(days=14, seconds=-1)
    ):
        assert _summary(coord._calc_backup()) == (0, "none", "no_source", True)
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(days=14)):
        due = coord._calc_backup()
    assert _summary(due) == (30, "none", "no_source", True)
    assert (due.missing_since, due.missing_due) == (NOW, True)


async def test_no_schedule_is_no_backup_detected_too(hass) -> None:
    _core(hass, success=-900, next_run="unknown")
    coord = _coordinator(hass)
    assert _summary(coord._calc_backup()) == (0, "core", "not_configured", True)
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(days=15)):
        due = coord._calc_backup()
    assert _summary(due) == (30, "core", "not_configured", True)
    assert due.missing_since == NOW


async def test_a_detected_backup_ends_the_lead_time(hass) -> None:
    coord = _coordinator(hass)
    assert _settled(coord).missing_since == NOW
    _core(hass, success=-10, next_run=14)
    ok = coord._calc_backup()
    assert _summary(ok) == (0, "core", "ok", False)
    assert ok.missing_since is None
    assert backup_missing(hass, ENTRY) is None


async def test_nothing_starts_in_the_first_5_minutes(hass) -> None:
    coord = _coordinator(hass, boot_age_minutes=4)
    starting = coord._calc_backup()
    assert _summary(starting) == (0, "none", "no_source", False)
    assert starting.missing_since is None
    assert backup_missing(hass, ENTRY) is None
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(minutes=2)):
        early = coord._calc_backup()  # the start is over, the silence lasts from here
    assert (early.unverified, early.missing_since) == (False, None)
    # A sensor slow to load during the start raises nothing: the 5 minutes follow the start.
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(minutes=6)):
        still = coord._calc_backup()
    assert (still.unverified, still.missing_since) == (False, None)
    after_start = dt_util.utcnow() + timedelta(minutes=2)
    with patch.object(
        dt_util,
        "utcnow",
        return_value=after_start + timedelta(minutes=BACKUP_STARTUP_GRACE_MINUTES),
    ):
        started = coord._calc_backup()
    assert (started.unverified, started.missing_since) == (True, after_start.isoformat())


async def test_a_short_silence_raises_no_repair(hass) -> None:
    _core(hass, success=-10, next_run=14)
    coord = _coordinator(hass)
    assert coord._calc_backup().status == "ok"
    last_ok = dt_util.utcnow()
    _core(hass, success="unavailable", next_run="unavailable")  # an update or a reload
    with patch.object(dt_util, "utcnow", return_value=last_ok + timedelta(minutes=1)):
        blip = coord._calc_backup()
        coord._sync_backup_issue(_ApplicationResult(backup=blip))
    assert (_summary(blip), blip.missing_since) == ((0, "core", "unknown", True), None)
    assert _issue(hass) is None
    assert backup_missing(hass, ENTRY) is None
    with patch.object(
        dt_util,
        "utcnow",
        return_value=last_ok + timedelta(minutes=1 + BACKUP_STARTUP_GRACE_MINUTES),
    ):
        lasting = coord._calc_backup()
        coord._sync_backup_issue(_ApplicationResult(backup=lasting))
    assert lasting.missing_since == last_ok.isoformat()  # from the last ok seen
    assert _issue(hass) is not None


async def test_a_silence_that_ends_in_time_starts_nothing(hass) -> None:
    _core(hass, success=-10, next_run=14)
    coord = _coordinator(hass)
    coord._calc_backup()
    _core(hass, success="unavailable", next_run="unavailable")
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(minutes=1)):
        coord._calc_backup()
    _core(hass, success=-10, next_run=14)
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(minutes=2)):
        assert coord._calc_backup().status == "ok"
    _core(hass, success="unavailable", next_run="unavailable")
    # A new silence counts its 5 minutes from its own first cycle.
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(minutes=6)):
        assert coord._calc_backup().missing_since is None


async def test_a_due_deduction_keeps_counting_during_the_start(hass) -> None:
    since = dt_util.utcnow() - timedelta(days=20)
    set_backup_missing(hass, ENTRY, since)
    missing = _coordinator(hass, boot_age_minutes=4)._calc_backup()
    assert _summary(missing) == (30, "none", "no_source", True)  # no jump of 30 points on a restart
    assert (missing.missing_since, missing.missing_due) == (since.isoformat(), True)
    _core(hass, success=-10, next_run=14)  # the sensors report while Home Assistant is starting
    found = _coordinator(hass, boot_age_minutes=4)._calc_backup()
    assert (_summary(found), found.missing_since) == ((0, "core", "ok", False), None)
    # A working backup seen during the start ends the stored time at once.
    assert backup_missing(hass, ENTRY) is None
    _core(hass, success="unavailable", next_run="unavailable")
    silent = _settled(_coordinator(hass, boot_age_minutes=6))
    assert (silent.p_backup, silent.missing_since) == (0, NOW)  # the 14 days start anew


async def test_the_switch_ends_a_due_deduction_during_the_start(hass) -> None:
    since = dt_util.utcnow() - timedelta(days=20)
    set_backup_missing(hass, ENTRY, since)
    result = _coordinator(
        hass, options={CONF_BACKUP_OUTSIDE_HA: True}, boot_age_minutes=4
    )._calc_backup()
    assert (_summary(result), result.missing_since) == ((0, "none", "user_confirmed", False), None)


async def test_a_switched_off_source_does_not_end_the_time_while_the_others_load(hass) -> None:
    since = dt_util.utcnow() - timedelta(days=20)
    set_backup_missing(hass, ENTRY, since)
    hass.states.async_set(BACKUP_ADDON_ENTITY, "off")
    _core(hass, success=None, next_run=None)  # registered, still loading
    options = {CONF_IGNORE_PATTERNS: ["binary_sensor.backups_*"]}
    coord = _coordinator(hass, options=options, boot_age_minutes=4)
    starting = coord._calc_backup()
    assert (_summary(starting), starting.missing_since) == (
        (30, "none", "unknown", True),
        since.isoformat(),  # no reset on a restart, and no jump of 30 points
    )
    assert backup_missing(hass, ENTRY) == since
    _core(hass, success=-900, next_run="unknown")  # loaded: no schedule
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(minutes=2)):
        loaded = coord._calc_backup()
    assert (_summary(loaded), loaded.missing_since) == (
        (30, "core", "not_configured", True),
        since.isoformat(),
    )


async def test_a_switched_off_source_alone_still_confirms_after_the_start(hass) -> None:
    since = dt_util.utcnow() - timedelta(days=20)
    set_backup_missing(hass, ENTRY, since)
    hass.states.async_set(BACKUP_ADDON_ENTITY, "off")
    options = {CONF_IGNORE_PATTERNS: ["binary_sensor.backups_*"]}
    result = _coordinator(hass, options=options)._calc_backup()
    assert (_summary(result), result.missing_since) == ((0, "none", "user_confirmed", False), None)


async def test_a_time_not_yet_due_does_not_deduct_during_the_start(hass) -> None:
    since = dt_util.utcnow() - timedelta(days=3)
    set_backup_missing(hass, ENTRY, since)
    coord = _coordinator(hass, boot_age_minutes=4)
    result = coord._calc_backup()
    # The stored time is known: the repair and the dated recommendation show during the start too.
    assert _summary(result) == (0, "none", "no_source", True)
    assert (result.missing_since, result.missing_due) == (since.isoformat(), False)
    app = _ApplicationResult(config_bonus=10, backup=result)
    assert coord._build_recommendations(_HardwareResult(), app) == [
        REC_BACKUP_MISSING.format(
            date=dt_util.as_local(since).date().isoformat(),
            due=dt_util.as_local(since + timedelta(days=14)).date().isoformat(),
            points=30,
        )
    ]


async def test_the_14_days_count_from_the_last_ok_seen(hass) -> None:
    _core(hass, success=-10, next_run=14)
    coord = _coordinator(hass)
    assert coord._calc_backup().status == "ok"
    last_ok = dt_util.utcnow()
    _core(hass, success="unavailable", next_run="unavailable")
    with patch.object(dt_util, "utcnow", return_value=last_ok + timedelta(hours=3)):
        coord._calc_backup()
    with patch.object(dt_util, "utcnow", return_value=last_ok + timedelta(hours=3, minutes=5)):
        silent = coord._calc_backup()
    assert (silent.status, silent.missing_since) == ("unknown", last_ok.isoformat())
    with patch.object(dt_util, "utcnow", return_value=last_ok + timedelta(days=14)):
        assert _summary(coord._calc_backup()) == (30, "core", "unknown", True)


@pytest.mark.parametrize(
    ("success", "next_run", "status"),
    [
        ("unavailable", "unavailable", "unknown"),  # the integration does not load
        ("unknown", 21, "unknown"),  # scheduled, but no backup ever succeeded
        (-900, "unknown", "not_configured"),
    ],
)
async def test_a_silent_or_failing_source_counts_toward_the_14_days(
    hass, success, next_run, status
) -> None:
    _core(hass, success=success, next_run=next_run)
    coord = _coordinator(hass)
    lead = _settled(coord)
    assert (_summary(lead), lead.missing_since) == ((0, "core", status, True), NOW)
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(days=14)):
        assert _summary(coord._calc_backup()) == (30, "core", status, True)


async def test_stale_and_no_backup_detected_never_cost_twice(hass) -> None:
    hass.states.async_set(BACKUP_ADDON_ENTITY, "on")
    _core(hass, success=-900, next_run=10)
    hass.states.async_set(EXTERNAL, _ago(24 * 30))
    result = _coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL})._calc_backup()
    assert _summary(result) == (30, "both", "stale", False)
    assert result.missing_since is None


# --- backups made outside Home Assistant ------------------------------------------------------------------------


@pytest.mark.parametrize("schedule", [None, "never"])
async def test_the_switch_confirms_backups_outside_home_assistant(hass, schedule) -> None:
    if schedule == "never":
        _core(hass, success=-900, next_run="unknown")
    result = _coordinator(hass, options={CONF_BACKUP_OUTSIDE_HA: True})._calc_backup()
    source = "core" if schedule else "none"
    assert _summary(result) == (0, source, "user_confirmed", False)
    assert result.missing_since is None
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(days=30)):
        assert (
            _coordinator(hass, options={CONF_BACKUP_OUTSIDE_HA: True})._calc_backup().p_backup == 0
        )


async def test_the_switch_does_not_hide_a_stale_backup(hass) -> None:
    _core(hass, success=-300, next_run=10)
    result = _coordinator(hass, options={CONF_BACKUP_OUTSIDE_HA: True})._calc_backup()
    assert _summary(result) == (30, "core", "stale", False)


async def test_a_disabled_backup_sensor_is_switched_off_by_the_user(hass) -> None:
    _core(hass, success=-10, next_run=14)
    er.async_get(hass).async_update_entity(
        ENTITY_IDS["next_scheduled_automatic_backup"],
        disabled_by=er.RegistryEntryDisabler.USER,
    )
    result = _coordinator(hass)._calc_backup()
    assert _summary(result) == (0, "none", "user_confirmed", False)
    assert result.missing_since is None


async def test_an_ignore_label_on_a_backup_sensor_is_switched_off_by_the_user(hass) -> None:
    _core(hass, success=-10, next_run=14)
    label = lr.async_get(hass).async_create("Backups elsewhere")
    er.async_get(hass).async_update_entity(
        ENTITY_IDS["last_successful_automatic_backup"], labels={label.label_id}
    )
    result = _coordinator(hass, options={CONF_IGNORE_LABELS: [label.label_id]})._calc_backup()
    assert _summary(result) == (0, "none", "user_confirmed", False)


async def test_an_ignore_pattern_on_the_add_on_is_switched_off_by_the_user(hass) -> None:
    hass.states.async_set(BACKUP_ADDON_ENTITY, "off")
    options = {CONF_IGNORE_PATTERNS: ["binary_sensor.backups_*"]}
    assert _summary(_coordinator(hass, options=options)._calc_backup()) == (
        0,
        "none",
        "user_confirmed",
        False,
    )


@pytest.mark.parametrize(
    "disabler", [er.RegistryEntryDisabler.INTEGRATION, er.RegistryEntryDisabler.HASS]
)
async def test_a_sensor_disabled_without_the_user_is_no_source(hass, disabler) -> None:
    _core(hass, success=-10, next_run=14)
    er.async_get(hass).async_update_entity(
        ENTITY_IDS["next_scheduled_automatic_backup"], disabled_by=disabler
    )
    result = _settled(_coordinator(hass))
    assert _summary(result) == (0, "none", "no_source", True)
    assert result.missing_since == NOW


@pytest.mark.parametrize(
    ("device_disabler", "expected"),
    [
        (dr.DeviceEntryDisabler.INTEGRATION, (0, "none", "no_source", True)),
        (dr.DeviceEntryDisabler.USER, (0, "none", "user_confirmed", False)),
        # Its integration entry is disabled, and only a user can do that.
        (dr.DeviceEntryDisabler.CONFIG_ENTRY, (0, "none", "user_confirmed", False)),
    ],
)
async def test_a_sensor_disabled_with_its_device_counts_by_who_disabled_the_device(
    hass, device_disabler, expected
) -> None:
    _core(hass, success=-10, next_run=14)
    source = MockConfigEntry(
        domain="backup",
        disabled_by=ConfigEntryDisabler.USER
        if device_disabler is dr.DeviceEntryDisabler.CONFIG_ENTRY
        else None,
    )
    source.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=source.entry_id, identifiers={("backup", "manager")}
    )
    dr.async_get(hass).async_update_device(device.id, disabled_by=device_disabler)
    er.async_get(hass).async_update_entity(
        ENTITY_IDS["next_scheduled_automatic_backup"],
        device_id=device.id,
        disabled_by=er.RegistryEntryDisabler.DEVICE,
    )
    entity = er.async_get(hass).async_get(ENTITY_IDS["next_scheduled_automatic_backup"])
    assert entity.disabled_by is not None
    assert _summary(_settled(_coordinator(hass))) == expected


async def test_a_silent_external_sensor_is_not_covered_by_another_switched_off_source(
    hass,
) -> None:
    _core(hass, success=-10, next_run=14)
    er.async_get(hass).async_update_entity(
        ENTITY_IDS["next_scheduled_automatic_backup"], disabled_by=er.RegistryEntryDisabler.USER
    )
    er.async_get(hass).async_get_or_create(
        "sensor", "proxmoxve", "last_backup", suggested_object_id="nas_last_backup"
    )
    hass.states.async_set(EXTERNAL, "unavailable")
    options = {CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL}
    silent = _settled(_coordinator(hass, options=options))
    assert (_summary(silent), silent.missing_since) == ((0, "external", "unknown", True), NOW)
    # The user switched off the external sensor itself: confirmed.
    er.async_get(hass).async_update_entity(EXTERNAL, disabled_by=er.RegistryEntryDisabler.USER)
    off = _coordinator(hass, options=options)._calc_backup()
    assert (_summary(off), off.missing_since) == ((0, "external", "user_confirmed", False), None)


async def test_a_switched_off_add_on_does_not_hide_a_missing_schedule(hass) -> None:
    hass.states.async_set(BACKUP_ADDON_ENTITY, "off")
    _core(hass, success=-900, next_run="unknown")
    options = {CONF_IGNORE_PATTERNS: ["binary_sensor.*"]}
    result = _settled(_coordinator(hass, options=options))
    assert (_summary(result), result.missing_since) == ((0, "core", "not_configured", True), NOW)


async def test_a_restored_add_on_state_is_no_source_and_not_switched_off(hass) -> None:
    er.async_get(hass).async_get_or_create(
        "binary_sensor", "hassio", "backups_stale", suggested_object_id="backups_stale"
    )
    hass.states.async_set(BACKUP_ADDON_ENTITY, "unavailable", {"restored": True})
    options = {CONF_IGNORE_PATTERNS: ["binary_sensor.backups_*"]}
    result = _settled(_coordinator(hass, options=options))
    assert (_summary(result), result.missing_since) == ((0, "none", "no_source", True), NOW)


async def test_an_external_sensor_hidden_by_a_conditional_label_is_not_read(hass) -> None:
    er.async_get(hass).async_get_or_create(
        "sensor", "proxmoxve", "last_backup", suggested_object_id="nas_last_backup"
    )
    label = lr.async_get(hass).async_create("Vacation")
    er.async_get(hass).async_update_entity(EXTERNAL, labels={label.label_id})
    hass.states.async_set(EXTERNAL, _ago(24))
    helper = "input_boolean.vacation"
    hass.states.async_set(helper, "on")
    options = {
        CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL,
        CONF_CONDITIONAL_IGNORE_LABELS: [label.label_id],
        CONF_CONDITIONAL_IGNORE_ENTITY: helper,
    }
    coord = _coordinator(hass, options=options)
    coord._apply_conditional_labels()
    hidden = _settled(coord)
    assert (_summary(hidden), hidden.external_max_age_hours) == (
        (0, "none", "no_source", True),
        None,
    )


async def test_a_conditional_label_counts_like_a_sensor_not_read(hass) -> None:
    _core(hass, success=-10, next_run=14)
    label = lr.async_get(hass).async_create("Vacation")
    er.async_get(hass).async_update_entity(
        ENTITY_IDS["last_successful_automatic_backup"], labels={label.label_id}
    )
    helper = "input_boolean.vacation"
    options = {
        CONF_CONDITIONAL_IGNORE_LABELS: [label.label_id],
        CONF_CONDITIONAL_IGNORE_ENTITY: helper,
    }
    since = dt_util.utcnow() - timedelta(days=3)
    set_backup_missing(hass, ENTRY, since)
    hass.states.async_set(helper, "on")
    coord = _coordinator(hass, options=options)
    coord._apply_conditional_labels()
    hidden = coord._calc_backup()
    assert (_summary(hidden), hidden.missing_since) == (
        (0, "none", "no_source", True),
        since.isoformat(),  # not confirmed: the time goes on, no reset
    )
    hass.states.async_set(helper, "off")
    coord._apply_conditional_labels()
    seen = coord._calc_backup()
    assert (_summary(seen), seen.missing_since) == ((0, "core", "ok", False), None)


@pytest.mark.parametrize(
    ("state", "attributes"),
    [("unavailable", {}), ("unavailable", {"restored": True}), ("unknown", {})],
)
async def test_an_add_on_that_cannot_say_counts_toward_the_14_days(hass, state, attributes) -> None:
    hass.states.async_set(BACKUP_ADDON_ENTITY, state, attributes)
    result = _settled(_coordinator(hass))
    assert (_summary(result), result.missing_since) == ((0, "none", "no_source", True), NOW)
    entry = hass.config_entries.async_get_entry(ENTRY)
    hass.config_entries.async_update_entry(entry, options={CONF_BACKUP_OUTSIDE_HA: True})
    switched = _coordinator(hass)._calc_backup()
    assert (_summary(switched), switched.missing_since) == (
        (0, "none", "user_confirmed", False),
        None,
    )


async def test_a_broad_pattern_without_any_backup_entity_is_no_source(hass) -> None:
    options = {CONF_IGNORE_PATTERNS: ["binary_sensor.*", "sensor.*"]}
    result = _settled(_coordinator(hass, options=options))
    assert _summary(result) == (0, "none", "no_source", True)
    assert result.missing_since == NOW


# --- the external backup sensor ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("days", "age_hours", "expected"),
    [(7, 168, (0, "external", "ok", False)), (9, 216, (30, "external", "stale", False))],
)
async def test_external_timestamp_sensor_against_its_maximum_age(
    hass, days, age_hours, expected
) -> None:
    hass.states.async_set(EXTERNAL, _ago(24 * days), {"device_class": "timestamp"})
    result = _coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL})._calc_backup()
    assert _summary(result) == expected
    assert (
        result.external_last_success,
        result.external_age_hours,
        result.external_max_age_hours,
    ) == (_ago(24 * days), age_hours, 192)
    assert result.missing_since is None


async def test_external_maximum_age_follows_the_option(hass) -> None:
    hass.states.async_set(EXTERNAL, _ago(25))
    options = {CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL, CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 1}
    result = _coordinator(hass, options=options)._calc_backup()
    assert (_summary(result), result.external_max_age_hours) == (
        (30, "external", "stale", False),
        24,
    )


@pytest.mark.parametrize(
    "state",
    [
        "unknown",
        "unavailable",
        "2026-11-20T10:00:00",
        "not a time",
        "2026-11-27T12:20:00+00:00",
        "2026-13-01T00:00:00+00:00",  # the pattern matches, the date does not exist
    ],
)
async def test_an_external_sensor_that_cannot_say_counts_toward_the_14_days(hass, state) -> None:
    hass.states.async_set(EXTERNAL, state)
    coord = _coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL})
    result = _settled(coord)
    assert _summary(result) == (0, "external", "unknown", True)
    assert (result.external_last_success, result.external_age_hours, result.missing_since) == (
        None,
        None,
        NOW,
    )
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(days=14)):
        assert coord._calc_backup().p_backup == 30


async def test_the_switch_wins_over_an_external_sensor_that_cannot_say(hass) -> None:
    hass.states.async_set(EXTERNAL, "unknown")
    since = dt_util.utcnow() - timedelta(days=20)
    set_backup_missing(hass, ENTRY, since)
    options = {CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL, CONF_BACKUP_OUTSIDE_HA: True}
    result = _coordinator(hass, options=options)._calc_backup()
    assert (_summary(result), result.missing_since) == (
        (0, "external", "user_confirmed", False),
        None,
    )


@pytest.mark.parametrize("disabled", [False, True])
async def test_a_registered_external_sensor_without_a_state_cannot_say(hass, disabled) -> None:
    entry = er.async_get(hass).async_get_or_create(
        "sensor", "proxmoxve", "last_backup", suggested_object_id="nas_last_backup"
    )
    assert entry.entity_id == EXTERNAL
    if disabled:
        er.async_get(hass).async_update_entity(EXTERNAL, disabled_by=er.RegistryEntryDisabler.USER)
    result = _settled(_coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL}))
    if disabled:  # switched off by the user, like a built-in backup sensor
        assert (_summary(result), result.missing_since) == (
            (0, "external", "user_confirmed", False),
            None,
        )
    else:
        assert _summary(result) == (0, "external", "unknown", True)
        assert (result.missing_since, result.external_max_age_hours) == (NOW, 192)


async def test_no_schedule_names_the_cause_before_a_silent_external_sensor(hass) -> None:
    _core(hass, success=-900, next_run="unknown")
    hass.states.async_set(EXTERNAL, "unavailable")
    result = _settled(_coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL}))
    assert (_summary(result), result.missing_since) == ((0, "core", "not_configured", True), NOW)


@pytest.mark.parametrize("case", ["restored", "integration", "hass"])
async def test_an_orphaned_or_system_disabled_external_sensor_is_no_source(hass, case) -> None:
    er.async_get(hass).async_get_or_create(
        "sensor", "proxmoxve", "last_backup", suggested_object_id="nas_last_backup"
    )
    if case == "restored":
        hass.states.async_set(EXTERNAL, "unavailable", {"restored": True})
    else:
        disabler = {
            "integration": er.RegistryEntryDisabler.INTEGRATION,
            "hass": er.RegistryEntryDisabler.HASS,
        }[case]
        er.async_get(hass).async_update_entity(EXTERNAL, disabled_by=disabler)
    result = _settled(_coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL}))
    assert _summary(result) == (0, "none", "no_source", True)
    assert (result.missing_since, result.external_max_age_hours) == (NOW, None)


async def test_a_missing_external_sensor_is_no_source(hass) -> None:
    result = _settled(_coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL}))
    assert _summary(result) == (0, "none", "no_source", True)
    assert (result.missing_since, result.external_max_age_hours) == (NOW, None)


async def test_external_time_up_to_5_minutes_ahead_is_trusted(hass) -> None:
    hass.states.async_set(EXTERNAL, "2026-11-27T12:04:00+00:00")
    result = _coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL})._calc_backup()
    assert (_summary(result), result.external_age_hours) == ((0, "external", "ok", False), 0)


@pytest.mark.parametrize(
    ("attributes", "expected"),
    [
        ({"has_date": True, "has_time": True}, (0, "external", "ok", False)),
        ({"has_date": False, "has_time": True}, (0, "external", "unknown", True)),
        ({"has_date": True, "timestamp": True}, (0, "external", "unknown", True)),
        ({"has_date": True, "timestamp": "1"}, (0, "external", "unknown", True)),
    ],
)
async def test_external_input_datetime_reads_its_timestamp(hass, attributes, expected) -> None:
    stamp = (dt_util.utcnow() - timedelta(days=2)).timestamp()
    helper = "input_datetime.last_nas_backup"
    hass.states.async_set(helper, "2026-11-25 12:00:00", {"timestamp": stamp, **attributes})
    result = _settled(_coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: helper}))
    assert _summary(result) == expected
    if expected[2] == "ok":
        assert result.external_age_hours == 48


async def test_a_fresh_external_backup_covers_a_missing_schedule(hass) -> None:
    _core(hass, success=-900, next_run="unknown")
    hass.states.async_set(EXTERNAL, _ago(30))
    result = _coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL})._calc_backup()
    assert _summary(result) == (0, "core", "ok", False)
    assert result.missing_since is None


async def test_a_stale_external_backup_costs_next_to_a_fresh_automatic_one(hass) -> None:
    _core(hass, success=-10, next_run=14)
    hass.states.async_set(EXTERNAL, _ago(24 * 10))
    result = _coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL})._calc_backup()
    assert _summary(result) == (30, "core", "stale", False)


# --- the store ----------------------------------------------------------------------------------------------------


async def test_the_time_survives_a_restart(hass, hass_storage, freezer) -> None:
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    assert _settled(coord).missing_since == NOW
    await _flush(hass, freezer)
    assert hass_storage[KEY]["data"] == {"since": NOW}
    hass.data.pop(DOMAIN)  # a new Home Assistant run
    freezer.tick(timedelta(days=14))
    restarted = _coordinator(hass)
    await restarted._async_load_backup_missing()
    due = restarted._calc_backup()
    assert (due.p_backup, due.missing_since, due.missing_due) == (30, NOW, True)


async def test_a_detected_backup_clears_the_store(hass, hass_storage, freezer) -> None:
    hass_storage[KEY] = _stored({"since": "2026-11-01T00:00:00+00:00"})
    _core(hass, success=-10, next_run=14)
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    assert coord._calc_backup().missing_since is None
    await _flush(hass, freezer)
    assert hass_storage[KEY]["data"] == {}
    hass.data.pop(DOMAIN)
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    assert backup_missing(hass, ENTRY) is None


@pytest.mark.parametrize(
    "data",
    [
        {"since": "not a time"},
        {"since": "2026-13-40T00:00:00+00:00"},  # the pattern matches, the date does not exist
        {"since": "2026-11-01T00:00:00"},  # no time zone
        {"since": "2026-12-30T00:00:00+00:00"},  # in the future
        {"since": 5},
        ["2026-11-01T00:00:00+00:00"],
    ],
)
async def test_invalid_stored_data_starts_the_lead_time_anew(
    hass, hass_storage, caplog, data
) -> None:
    hass_storage[KEY] = _stored(data)
    coord = _coordinator(hass)
    with caplog.at_level(logging.WARNING, logger="custom_components.haghs"):
        await coord._async_load_backup_missing()
    assert caplog.text.count("Skipped invalid stored backup lead time") == 1
    assert "the 14 days start again" in caplog.text
    assert _unreadable_issue(hass).translation_placeholders == {
        "path": hass.config.path(".storage", KEY),
        "days": "14",
    }
    assert _settled(coord).missing_since == NOW


async def test_a_damaged_file_is_replaced_and_warns_once(
    hass, hass_storage, caplog, freezer
) -> None:
    """Also when a backup is there and so nothing has to be remembered. Before v2.7 every restart warned again."""
    hass_storage[KEY] = _stored({"since": "not a time"})
    _core(hass, success=-10, next_run=14)
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    assert _unreadable_issue(hass) is not None
    assert coord._calc_backup().status == "ok"
    await _flush(hass, freezer)
    assert hass_storage[KEY]["data"] == {}
    hass.data.pop(DOMAIN)  # a new Home Assistant run
    caplog.clear()
    await _coordinator(hass)._async_load_backup_missing()
    assert "Skipped invalid stored backup lead time" not in caplog.text


async def test_the_repair_of_a_lost_time_is_back_when_the_entry_is_enabled_again(
    hass, hass_storage
) -> None:
    """Disabling the entry takes its repairs along; the time is still lost when it is enabled again."""
    hass_storage[KEY] = _stored({"since": "not a time"})
    await _coordinator(hass)._async_load_backup_missing()
    issue = entry_issue_id(IssueIds.BACKUP_MISSING_UNREADABLE, ENTRY)
    ir.async_delete_issue(hass, DOMAIN, issue)
    _coordinator(hass)
    assert _unreadable_issue(hass) is not None


async def test_an_impossible_date_of_the_built_in_sensor_costs_nothing(hass) -> None:
    """Month 13 matches the pattern of a date. Before v2.7 the whole application score failed over it."""
    _core(hass, success=-10, next_run=14)
    hass.states.async_set(
        ENTITY_IDS["last_successful_automatic_backup"], "2026-13-01T00:00:00+00:00"
    )
    result = _settled(_coordinator(hass))
    assert _summary(result) == (0, "core", "unknown", True)


async def test_a_time_known_in_this_run_wins_over_the_store(hass, hass_storage) -> None:
    known = dt_util.utcnow() - timedelta(days=3)
    set_backup_missing(hass, ENTRY, known)
    hass_storage[KEY] = _stored({"since": "2026-11-01T00:00:00+00:00"})
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    assert coord._calc_backup().missing_since == known.isoformat()


async def test_the_store_is_read_once_per_run(hass, hass_storage) -> None:
    hass_storage[KEY] = _stored({"since": "2026-11-20T00:00:00+00:00"})
    with patch.object(
        Store, "async_load", autospec=True, return_value={"since": "2026-11-20T00:00:00+00:00"}
    ) as load:
        await _coordinator(hass)._async_load_backup_missing()
        await _coordinator(hass)._async_load_backup_missing()  # a reload of the entry
    assert load.call_count == 1


async def test_an_unreadable_store_warns_and_is_never_overwritten(
    hass, hass_storage, caplog, freezer
) -> None:
    hass_storage[KEY] = _stored({"since": "2026-11-20T00:00:00+00:00"})
    coord = _coordinator(hass)
    with (
        patch.object(Store, "async_load", side_effect=OSError("disk")),
        caplog.at_level(logging.WARNING),
    ):
        await coord._async_load_backup_missing()
    assert caplog.text.count("Could not read the stored backup lead time") == 1
    assert "the 14 days start again" in caplog.text
    issue = _unreadable_issue(hass)
    assert (issue.translation_key, issue.severity, issue.is_fixable, issue.is_persistent) == (
        "backup_missing_unreadable",
        ir.IssueSeverity.WARNING,
        False,
        False,
    )
    assert coord.memory.backup.blocked is True
    assert _settled(coord).missing_since == NOW  # the 14 days start again
    await _flush(hass, freezer)
    assert hass_storage[KEY]["data"] == {"since": "2026-11-20T00:00:00+00:00"}


def _unreadable_issue(hass: HomeAssistant):
    return ir.async_get(hass).async_get_issue(
        DOMAIN, entry_issue_id(IssueIds.BACKUP_MISSING_UNREADABLE, ENTRY)
    )


async def test_a_seen_backup_ends_the_unreadable_repair(hass, hass_storage) -> None:
    hass_storage[KEY] = _stored({"since": "not a time"})
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    _settled(coord)
    assert _unreadable_issue(hass) is not None  # still silent: the repair stays
    _core(hass, success=-10, next_run=14)
    assert coord._calc_backup().status == "ok"
    assert _unreadable_issue(hass) is None


async def test_a_readable_store_raises_no_unreadable_repair(hass, hass_storage) -> None:
    hass_storage[KEY] = _stored({"since": "2026-11-20T00:00:00+00:00"})
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    assert coord._calc_backup().missing_since == "2026-11-20T00:00:00+00:00"
    assert _unreadable_issue(hass) is None


async def test_a_failing_issue_registry_does_not_stop_the_load(hass, hass_storage, caplog) -> None:
    hass_storage[KEY] = _stored({"since": 5})
    coord = _coordinator(hass)
    with patch.object(ir, "async_create_issue", side_effect=RuntimeError("registry")):
        await coord._async_load_backup_missing()
    assert "Could not create the repair for the stored backup time" in caplog.text
    assert _settled(coord).missing_since == NOW


async def test_removing_the_entry_removes_its_store(hass, hass_storage, freezer) -> None:
    coord = _coordinator(hass)
    await coord._async_load_backup_missing()
    _settled(coord)
    await _flush(hass, freezer)
    assert KEY in hass_storage
    coord.memory.backup._report_unreadable()
    await async_remove_entry(hass, hass.config_entries.async_get_entry(ENTRY))
    assert KEY not in hass_storage
    assert _unreadable_issue(hass) is None
    assert ENTRY not in hass.data[DOMAIN][DATA_KEPT]


# --- the repair -------------------------------------------------------------------------------------------------


def _issue(hass: HomeAssistant):
    return ir.async_get(hass).async_get_issue(
        DOMAIN, entry_issue_id(IssueIds.BACKUP_MISSING, ENTRY)
    )


async def test_the_repair_shows_with_the_day_the_points_start(hass) -> None:
    coord = _coordinator(hass)
    coord._sync_backup_issue(_ApplicationResult(backup=_settled(coord)))
    issue = _issue(hass)
    assert issue is not None
    since = dt_util.as_local(dt_util.utcnow()).date().isoformat()
    starts = dt_util.as_local(dt_util.utcnow() + timedelta(days=14)).date().isoformat()
    assert (issue.translation_key, issue.translation_placeholders, issue.severity) == (
        "backup_missing",
        {"since": since, "date": starts, "points": "30"},
        ir.IssueSeverity.WARNING,
    )
    assert not issue.is_fixable
    _core(hass, success=-10, next_run=14)
    coord._sync_backup_issue(_ApplicationResult(backup=coord._calc_backup()))
    assert _issue(hass) is None


async def test_a_reload_after_the_switch_removes_the_repair(hass) -> None:
    coord = _coordinator(hass)
    coord._sync_backup_issue(_ApplicationResult(backup=_settled(coord)))
    assert _issue(hass) is not None
    entry = hass.config_entries.async_get_entry(ENTRY)
    hass.config_entries.async_update_entry(entry, options={CONF_BACKUP_OUTSIDE_HA: True})
    reloaded = _coordinator(hass)  # a new coordinator, as after the reload of the options
    backup = reloaded._calc_backup()
    assert backup.missing_since is None
    reloaded._sync_backup_issue(_ApplicationResult(backup=backup))
    assert _issue(hass) is None


async def test_a_new_time_zone_rewrites_the_dates_of_the_repair(hass) -> None:
    since = dt_util.parse_datetime("2026-11-26T23:30:00+00:00")
    set_backup_missing(hass, ENTRY, since)
    coord = _coordinator(hass)
    await hass.config.async_set_time_zone("UTC")
    coord._sync_backup_issue(_ApplicationResult(backup=coord._calc_backup()))
    assert _issue(hass).translation_placeholders["since"] == "2026-11-26"
    await hass.config.async_set_time_zone("Europe/Berlin")
    coord._sync_backup_issue(_ApplicationResult(backup=coord._calc_backup()))
    assert _issue(hass).translation_placeholders["since"] == "2026-11-27"


async def test_disabling_the_entry_removes_its_repair(hass) -> None:
    coord = _coordinator(hass)
    coord._sync_backup_issue(_ApplicationResult(backup=_settled(coord)))
    coord.memory.backup._report_unreadable()
    entry = hass.config_entries.async_get_entry(ENTRY)
    with patch.object(hass.config_entries, "async_unload_platforms", return_value=True) as unload:
        assert await async_unload_entry(hass, entry) is True  # a reload (options saved)
        assert _issue(hass) is not None
        assert _unreadable_issue(hass) is not None
        entry.disabled_by = ConfigEntryDisabler.USER
        assert await async_unload_entry(hass, entry) is True
    assert unload.await_count == 2
    assert (_issue(hass), _unreadable_issue(hass)) == (None, None)


async def test_no_repair_during_the_start(hass) -> None:
    coord = _coordinator(hass, boot_age_minutes=4)
    coord._sync_backup_issue(_ApplicationResult(backup=coord._calc_backup()))
    assert _issue(hass) is None


async def test_a_failing_issue_registry_warns_once_and_retries(hass, caplog) -> None:
    coord = _coordinator(hass)
    app = _ApplicationResult(backup=_settled(coord))
    with patch.object(ir, "async_create_issue", side_effect=RuntimeError("registry")):
        coord._sync_backup_issue(app)
        coord._sync_backup_issue(app)
    warned = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert sum("Could not update its repair backup_missing" in text for text in warned) == 1
    coord._sync_backup_issue(app)
    assert _issue(hass) is not None


# --- recommendations, flags, score_deductions --------------------------------------------------------------------


def _missing_line() -> str:
    since = dt_util.as_local(dt_util.utcnow()).date().isoformat()
    due = dt_util.as_local(dt_util.utcnow() + timedelta(days=14)).date().isoformat()
    return REC_BACKUP_MISSING.format(date=since, due=due, points=30)


async def test_recommendation_and_flags_before_and_after_the_14_days(hass) -> None:
    coord = _coordinator(hass)
    lead = _ApplicationResult(config_bonus=10, backup=_settled(coord))
    line = _missing_line()
    assert line.startswith(
        "Backups: Backup source silent since 2026-11-27; 30 points from 2026-12-11."
    )
    assert coord._build_recommendations(_HardwareResult(), lead) == [line]
    flags = coord._build_rec_flags(_HardwareResult(), lead)
    assert (flags["rec_backup_stale"], flags["rec_backup_unverified"]) == (False, True)
    with patch.object(dt_util, "utcnow", return_value=dt_util.utcnow() + timedelta(days=14)):
        backup = coord._calc_backup()
    due = _ApplicationResult(config_bonus=10, p_backup=backup.p_backup, backup=backup)
    assert coord._build_recommendations(_HardwareResult(), due) == [line]
    flags = coord._build_rec_flags(_HardwareResult(), due)
    assert (flags["rec_backup_stale"], flags["rec_backup_unverified"]) == (False, True)


@pytest.mark.parametrize(
    ("success", "next_run", "reason"),
    [(-900, "unknown", REC_BACKUP_NO_SCHEDULE), ("unknown", 21, REC_BACKUP_UNKNOWN)],
)
async def test_the_reason_comes_before_the_dated_line(hass, success, next_run, reason) -> None:
    _core(hass, success=success, next_run=next_run)
    coord = _coordinator(hass)
    app = _ApplicationResult(config_bonus=10, backup=_settled(coord))
    assert coord._build_recommendations(_HardwareResult(), app) == [reason, _missing_line()]


async def test_a_silent_external_sensor_does_not_blame_home_assistant(hass) -> None:
    hass.states.async_set(EXTERNAL, "unavailable")
    coord = _coordinator(hass, options={CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL})
    backup = _settled(coord)
    assert (backup.status, backup.reason) == ("unknown", None)
    app = _ApplicationResult(config_bonus=10, backup=backup)
    assert coord._build_recommendations(_HardwareResult(), app) == [_missing_line()]


async def test_no_reason_line_while_the_sensors_may_still_load(hass) -> None:
    _core(hass, success="unavailable", next_run="unavailable")
    since = dt_util.utcnow() - timedelta(days=3)
    set_backup_missing(hass, ENTRY, since)
    coord = _coordinator(hass, boot_age_minutes=4)
    backup = coord._calc_backup()
    assert (backup.status, backup.reason, backup.unverified) == ("unknown", None, True)
    app = _ApplicationResult(config_bonus=10, backup=backup)
    assert REC_BACKUP_UNKNOWN not in coord._build_recommendations(_HardwareResult(), app)


async def test_no_line_in_the_first_5_minutes(hass) -> None:
    coord = _coordinator(hass, boot_age_minutes=4)
    app = _ApplicationResult(config_bonus=10, backup=coord._calc_backup())
    assert coord._build_recommendations(_HardwareResult(), app) == []


async def test_a_stale_backup_keeps_its_recommendation(hass) -> None:
    _core(hass, success=-300, next_run=10)
    coord = _coordinator(hass)
    backup = coord._calc_backup()
    app = _ApplicationResult(config_bonus=10, p_backup=backup.p_backup, backup=backup)
    assert coord._build_recommendations(_HardwareResult(), app) == [REC_BACKUP_STALE]
    assert coord._build_rec_flags(_HardwareResult(), app)["rec_backup_stale"] is True


async def _cycle(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator | None = None) -> dict:
    coord = coord or _coordinator(hass)
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        return await coord._async_update_data()


async def test_score_deductions_name_the_missing_backup(hass, freezer) -> None:
    coord = _coordinator(hass)
    first = await _cycle(hass, coord)
    assert first["backup_missing_since"] is None  # not after one cycle
    freezer.tick(timedelta(minutes=BACKUP_STARTUP_GRACE_MINUTES))
    lead = await _cycle(hass, coord)
    assert not any(entry["source"].startswith("backup") for entry in lead["score_deductions"])
    assert lead["backup_missing_since"] == NOW
    freezer.tick(timedelta(days=14, minutes=-BACKUP_STARTUP_GRACE_MINUTES))
    due = await _cycle(hass, coord)
    backup = [entry for entry in due["score_deductions"] if entry["source"].startswith("backup")]
    assert backup == [deduction("backup_missing", "application", -30)]
    assert due["application_score"] == lead["application_score"] - 30


async def test_score_deductions_keep_backup_for_a_stale_backup(hass) -> None:
    _core(hass, success=-300, next_run=10)
    result = await _cycle(hass)
    backup = [entry for entry in result["score_deductions"] if entry["source"].startswith("backup")]
    assert backup == [deduction("backup", "application", -30)]


async def test_the_new_attributes_of_a_full_cycle(hass) -> None:
    hass.states.async_set(EXTERNAL, _ago(50))
    options = {CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL, CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 3}
    coord = _coordinator(hass, options=options)
    with patch_psi(cpu=1.0, memory=1.0, io=1.0), patch_disk():
        result = await coord._async_update_data()
    assert {key: result[key] for key in result if key.startswith("backup_")} == {
        "backup_source": "external",
        "backup_status": "ok",
        "backup_last_success": None,
        "backup_age_hours": None,
        "backup_max_age_hours": None,
        "backup_missing_since": None,
        "backup_external_last_success": _ago(50),
        "backup_external_age_hours": 50,
        "backup_external_max_age_hours": 72,
    }


def test_lists_and_times_stay_out_of_the_recorder() -> None:
    unrecorded = HaghsSensor._unrecorded_attributes
    assert {
        "backup_missing_since",
        "backup_external_last_success",
        "backup_external_age_hours",
    } <= unrecorded
    assert "backup_external_max_age_hours" not in unrecorded


# --- options ----------------------------------------------------------------------------------------------------


async def _submit(hass: HomeAssistant, values: dict):
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)
    with patch(
        "custom_components.haghs.checks.hardware.psi.read_psi", return_value=Psi(0.5, 0.5, 0.5)
    ):
        flow = HaghsOptionsFlowHandler(entry)
        flow.hass = hass
        return await flow.async_step_init({CONF_STORAGE_TYPE: "sd-card", **values})


async def test_options_store_the_external_sensor_and_whole_days(hass) -> None:
    result = await _submit(
        hass,
        {
            CONF_BACKUP_EXTERNAL_SENSOR: EXTERNAL,
            CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: 14.0,
            CONF_BACKUP_OUTSIDE_HA: True,
        },
    )
    assert result["type"] == FlowResultType.CREATE_ENTRY
    data = result["data"]
    assert (
        data[CONF_BACKUP_EXTERNAL_SENSOR],
        data[CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS],
        data[CONF_BACKUP_OUTSIDE_HA],
    ) == (EXTERNAL, 14, True)
    assert type(data[CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS]) is int


async def test_options_clear_the_external_sensor(hass) -> None:
    result = await _submit(hass, {})
    assert result["type"] == FlowResultType.CREATE_ENTRY
    assert result["data"][CONF_BACKUP_EXTERNAL_SENSOR] is None


@pytest.mark.parametrize("value", [0, 61, 1.5, True, "8"])
async def test_options_refuse_an_invalid_maximum_age(hass, value) -> None:
    result = await _submit(hass, {CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: value})
    assert result["type"] == FlowResultType.FORM
    assert result["errors"] == {CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS: "invalid_backup_max_age"}


async def test_options_refuse_a_sensor_of_another_domain(hass) -> None:
    result = await _submit(hass, {CONF_BACKUP_EXTERNAL_SENSOR: "light.kitchen"})
    assert result["type"] == FlowResultType.FORM
    assert result["errors"] == {CONF_BACKUP_EXTERNAL_SENSOR: "invalid_backup_sensor"}
