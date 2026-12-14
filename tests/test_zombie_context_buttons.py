"""Zombies: an unavailable button of a working device is no zombie (#316).

Some integrations make a button unavailable on purpose while its action does not fit the device's current state
(Petkit: a litter box's Pause/Continue/Reset only while a cycle runs). Such a button is no zombie while another
enabled entity of its device and integration entry, in a zombie domain and not a button, reports a real reading
(not `unavailable`, not `unknown`, no connectivity sensor `off`) or changed less than the regular grace period ago;
ignored siblings count. It still counts in the denominator. A button without a device or entry, or of a device where
no such entity is left, stays a zombie; an unavailable `event` entity stays a zombie as before. The panel (zombie page, Excluded rows, action preview and target
checks) gives the same answer as the sensor.

New symbols of the change are only reached inside the tests, so the guard tests also run on dev.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import coordinator as coordinator_module
from custom_components.haghs.const import CONF_IGNORE_LABELS
from custom_components.haghs.panel import actions_api, snapshot
from custom_components.haghs.panel.actions import ActionError
from tests import panel_fixtures as pf
from tests.factories import BACKUP_CONFIRMED_OPTIONS, make_coordinator

PAUSE = "button.litter_box_pause"


PETKIT = "petkit_entry"


def _owner(hass: HomeAssistant, entry_id: str = PETKIT) -> MockConfigEntry:
    """A loaded integration entry (a loaded entry keeps the zombie reason `unavailable`)."""
    owner = hass.config_entries.async_get_entry(entry_id)
    if owner is None:
        owner = MockConfigEntry(
            domain="test_platform", entry_id=entry_id, data={}, state=ConfigEntryState.LOADED
        )
        owner.add_to_hass(hass)
    return owner


def _device(hass: HomeAssistant, name: str) -> dr.DeviceEntry:
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=_owner(hass).entry_id, identifiers={("t", name)}, name=name
    )


def _entity(
    hass: HomeAssistant,
    entity_id: str,
    state: str | None,
    *,
    device_id: str | None = None,
    entry_id: str | None = None,
    minutes: float = 30,
    disabled: bool = False,
    attributes: dict[str, Any] | None = None,
) -> None:
    """A registered entity whose state last changed ``minutes`` ago; ``state`` None leaves it without a state. An
    entity of a device belongs to the Petkit entry unless ``entry_id`` names another one."""
    entry_id = entry_id or (PETKIT if device_id is not None else None)
    domain, object_id = entity_id.split(".", 1)
    entry = er.async_get(hass).async_get_or_create(
        domain,
        "test_platform",
        f"uid_{entity_id}",
        suggested_object_id=object_id,
        device_id=device_id,
        config_entry=_owner(hass, entry_id) if entry_id is not None else None,
        disabled_by=er.RegistryEntryDisabler.USER if disabled else None,
    )
    assert entry.entity_id == entity_id
    if state is not None:
        hass.states.async_set(entity_id, state, attributes or {})
        hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=minutes)


def _coordinator(hass: HomeAssistant, **kwargs: Any):
    coord = make_coordinator(hass, **kwargs)
    coord._registries_ready = True
    return coord


def _zombies(coord) -> tuple[list[str], int, int, dict[str, int]]:
    """(zombie list, penalty, count, per domain) of one zombie pass."""
    zombie_list, penalty, count, per_domain, *_ = coord._calc_zombies()
    return zombie_list, penalty, count, per_domain


def _litter_box(hass: HomeAssistant, sibling_state: str | None, **sibling: Any) -> str:
    """A litter box whose Pause button is unavailable for 30 minutes, with one sibling sensor, plus an unrelated
    zombie without a device. Returns the device id."""
    box = _device(hass, "Litter box")
    _entity(hass, PAUSE, STATE_UNAVAILABLE, device_id=box.id)
    _entity(hass, "sensor.litter_box_weight", sibling_state, device_id=box.id, **sibling)
    _entity(hass, "sensor.gone", STATE_UNAVAILABLE)
    return box.id


# 1, 2: the button of a working device is no zombie


@pytest.mark.parametrize("sibling_state", ["on", "4.2"], ids=["on", "value"])
async def test_button_of_a_working_device_is_no_zombie(
    hass: HomeAssistant, sibling_state: str
) -> None:
    """The device still has an entity with a reading: the button is no zombie, the count drops by one (dev: 2) and
    the denominator stays 3 (button, sibling, sensor.gone). An `unknown` sibling: see the round-2 tests."""
    _litter_box(hass, sibling_state)
    coord = _coordinator(hass)
    zombie_list, penalty, count, per_domain = _zombies(coord)
    assert (zombie_list, count, per_domain) == (["sensor.gone"], 1, {"sensor": 1})
    assert coord._zombie_denominator == 3
    assert penalty == coordinator_module.zombie_penalty(1, 3)
    assert PAUSE not in coord._attempt_zombies


async def test_every_context_button_of_the_device_goes(hass: HomeAssistant) -> None:
    """Pause, Continue and Reset of the same box: none is a zombie while the box reports its weight."""
    box = _litter_box(hass, "4.2")
    _entity(hass, "button.litter_box_continue", STATE_UNAVAILABLE, device_id=box)
    _entity(hass, "button.litter_box_reset", STATE_UNAVAILABLE, device_id=box)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == (["sensor.gone"], 1)
    assert coord._zombie_denominator == 5


# 3-6: guards (green on dev too)


async def test_button_of_a_dead_device_stays_a_zombie(hass: HomeAssistant) -> None:
    """The device's only other entity is unavailable too: the button is a zombie, as before."""
    _litter_box(hass, STATE_UNAVAILABLE)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == (
        [PAUSE, "sensor.gone", "sensor.litter_box_weight"],
        3,
    )
    assert per_domain == {"button": 1, "sensor": 2}
    assert coord._zombie_denominator == 3


async def test_button_without_a_device_stays_a_zombie(hass: HomeAssistant) -> None:
    """No device_id: nothing tells that the button belongs to a working device."""
    _entity(hass, "button.restart", STATE_UNAVAILABLE)
    _entity(hass, "sensor.fine", "21.5")
    coord = _coordinator(hass)
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (zombie_list, count, per_domain) == (["button.restart"], 1, {"button": 1})
    assert coord._zombie_denominator == 2


async def test_event_of_a_working_device_stays_a_zombie(hass: HomeAssistant) -> None:
    """Only buttons: an unavailable event entity next to an available sibling is still a zombie."""
    box = _device(hass, "Doorbell")
    _entity(hass, "event.doorbell_press", STATE_UNAVAILABLE, device_id=box.id)
    _entity(hass, "sensor.doorbell_battery", "80", device_id=box.id)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (zombie_list, count, per_domain) == (["event.doorbell_press"], 1, {"event": 1})


@pytest.mark.parametrize("with_state", [False, True], ids=["no_state", "leftover_state"])
async def test_a_disabled_sibling_does_not_make_the_device_available(
    hass: HomeAssistant, with_state: bool
) -> None:
    """A disabled sibling (normally without a state; also with a state left over) is no sign of a working
    device: the button is a zombie."""
    _litter_box(hass, "4.2" if with_state else None, disabled=True)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == ([PAUSE, "sensor.gone"], 2)


async def test_an_unknown_button_and_the_grace_period_keep_their_rules(hass: HomeAssistant) -> None:
    """A fresh unavailable button waits for the grace period and an unknown button is never a zombie, with or
    without a working device."""
    box = _device(hass, "Fountain")
    _entity(hass, "button.fountain_resume", STATE_UNAVAILABLE, device_id=box.id, minutes=2)
    _entity(hass, "button.fountain_reset_filter", STATE_UNKNOWN, device_id=box.id)
    _entity(hass, "button.lonely", STATE_UNAVAILABLE, minutes=2)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == ([], 0)
    assert coord._zombie_denominator == 3


# 7: score and every attribute


async def _full_cycle(hass: HomeAssistant, pause_state: str) -> dict[str, Any]:
    """One complete cycle of a fresh HAGHS entry: 60 healthy sensors, the litter box (Pause in ``pause_state``,
    weight reported) and an unrelated zombie."""
    box = _device(hass, "Litter box")
    if hass.states.get(PAUSE) is None:
        _entity(hass, PAUSE, pause_state, device_id=box.id, minutes=120)
        _entity(hass, "sensor.litter_box_weight", "4.2", device_id=box.id, minutes=120)
        _entity(hass, "sensor.gone", STATE_UNAVAILABLE, minutes=120)
        for index in range(60):
            hass.states.async_set(f"sensor.healthy_{index:04d}", "1")
    else:
        since = hass.states.get(PAUSE).last_changed
        hass.states.async_set(PAUSE, pause_state)
        hass.states.get(PAUSE).last_changed = since
    coord = make_coordinator(hass, options=dict(BACKUP_CONFIRMED_OPTIONS))
    coord._registries_ready = True
    return await pf.cycle(coord)


async def test_score_and_attributes_equal_the_cycle_without_that_zombie(
    hass: HomeAssistant, freezer
) -> None:
    """With the rule the whole result equals the same instance where the Pause button is simply `unknown` (no
    zombie in dev either, same denominator): score, pillars, deductions, recommendations, every attribute."""
    freezer.move_to(pf.FROZEN)
    with_rule = await _full_cycle(hass, STATE_UNAVAILABLE)
    without_zombie = await _full_cycle(hass, STATE_UNKNOWN)
    assert with_rule["zombie_entities"] == ["sensor.gone"]
    assert with_rule == without_zombie


async def test_only_the_zombie_values_differ_from_dev(hass: HomeAssistant, freezer) -> None:
    """The same cycle with the rule switched off (as on dev) differs exactly in the zombie values and the points
    they cost: one zombie more (the button), 20 instead of 12 points of 63 entities, the score and its explanations
    follow; every other attribute is equal."""
    freezer.move_to(pf.FROZEN)
    with_rule = await _full_cycle(hass, STATE_UNAVAILABLE)
    with patch.object(coordinator_module, "context_button", Mock(return_value=False)):
        dev = await _full_cycle(hass, STATE_UNAVAILABLE)
    # The denominator is 63 both times (60 healthy, the button, the weight, sensor.gone).
    assert coordinator_module.zombie_penalty(1, 63) == 12
    assert coordinator_module.zombie_penalty(2, 63) == 20
    assert with_rule["application_score"] == 100 - 12
    since = with_rule["zombie_since"]["sensor.gone"]
    expected_dev = {
        **with_rule,
        "zombie_count": 2,
        "zombie_entities": [PAUSE, "sensor.gone"],
        "zombie_count_per_domain": {"button": 1, "sensor": 1},
        "zombie_count_per_integration": {"test_platform": 2},
        "zombie_count_per_reason": {"unavailable": 2},
        "zombie_reasons": {PAUSE: "unavailable", "sensor.gone": "unavailable"},
        "zombie_since": {PAUSE: since, "sensor.gone": since},
        "application_score": 100 - 20,
        "global_score": 87,
        "score_deductions": [
            {"source": "cpu", "pillar": "hardware", "points": -2.5, "count": None},
            {"source": "zombies", "pillar": "application", "points": -20, "count": 2},
        ],
        "recommendations": with_rule["recommendations"].replace(
            "1 zombie detected", "2 zombies detected"
        ),
    }
    assert with_rule["global_score"] == 91
    assert with_rule["score_deductions"] == [
        {"source": "cpu", "pillar": "hardware", "points": -2.5, "count": None},
        {"source": "zombies", "pillar": "application", "points": -12, "count": 1},
    ]
    assert "1 zombie detected" in with_rule["recommendations"]
    assert dev == expected_dev


# 8: the panel follows the sensor


async def _panel_instance(hass: HomeAssistant, label: str | None = None):
    """The litter box on the panel's test instance (Pause unavailable for two hours, weight reported) and a button
    without a device; with ``label`` both buttons carry the ignore label."""
    options = {CONF_IGNORE_LABELS: [label]} if label else None
    coord = await pf._instance(hass, healthy=20, options=options)
    box = pf._device(hass, "litter_box")
    update = {"labels": {label}} if label else {}
    pf.zombie(hass, PAUSE, device_id=box.id, **update)
    pf.zombie(hass, "button.restart", **update)
    reg = er.async_get(hass)
    reg.async_get_or_create(
        "sensor",
        "test_platform",
        "uid_sensor.litter_box_weight",
        suggested_object_id="litter_box_weight",
        device_id=box.id,
        config_entry=hass.config_entries.async_get_entry(pf.SOURCE_ENTRY),
    )
    hass.states.async_set("sensor.litter_box_weight", "4.2")
    return coord


async def test_the_zombie_page_and_the_action_targets_follow_the_sensor(
    hass: HomeAssistant, freezer
) -> None:
    freezer.move_to(pf.FROZEN)
    coord = await _panel_instance(hass)
    data = await pf.cycle(coord)
    page = {item["entity_id"] for item in snapshot.zombies(hass, coord)["items"]}
    assert data["zombie_entities"] == ["button.restart"]
    assert page == {"button.restart"}
    assert snapshot.zombies(hass, coord)["denominator"] == 23
    # Ignore and Disable only target zombies of the cycle: the context button is none.
    with pytest.raises(ActionError) as refused:
        actions_api._current_zombie(hass, coord, PAUSE)
    assert refused.value.code == "not_a_zombie"
    assert actions_api._current_zombie(hass, coord, "button.restart") == er.async_get(
        hass
    ).async_get("button.restart")


async def test_excluded_rows_and_the_preview_say_would_not_count(
    hass: HomeAssistant, freezer
) -> None:
    """An ignored context button would not count if included (Excluded chip and Unignore preview agree); an
    ignored button without a device would."""
    freezer.move_to(pf.FROZEN)
    label = lr.async_get(hass).async_create("Ignore").label_id
    coord = await _panel_instance(hass, label)
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    rows = {
        row["entity_id"]: row["would_count"]
        for row in snapshot.exclusions(hass, entry, coord, None)["items"]
        if row["kind"] == "label"
    }
    assert rows == {PAUSE: False, "button.restart": True}
    assert actions_api._would_count(hass, coord, PAUSE) is False
    assert actions_api._would_count(hass, coord, "button.restart") is True


async def test_the_preview_is_a_zombie_again_once_the_device_stops(hass: HomeAssistant) -> None:
    """The preview reads the device now: once the weight sensor is unavailable too, the button would count."""
    coord = Mock(
        _past_grace=Mock(return_value=True), _within_regular_grace=Mock(return_value=False)
    )
    _litter_box(hass, "4.2")
    assert actions_api._would_count(hass, coord, PAUSE) is False
    hass.states.async_set("sensor.litter_box_weight", STATE_UNAVAILABLE)
    assert actions_api._would_count(hass, coord, PAUSE) is True


# Review round 1: grace of the siblings, siblings of the same entry and zombie domains only, one device pass per
# preview, ignored siblings count.


async def test_a_sibling_inside_its_grace_keeps_the_button_out(hass: HomeAssistant) -> None:
    """The box drops off the network: its weight sensor is unavailable for 2 minutes (inside the 5-minute grace),
    the Pause button for 30. The button is no zombie yet, in the sensor and in the preview; once the sensor is past
    its grace, the button is a zombie too."""
    _litter_box(hass, STATE_UNAVAILABLE)
    hass.states.get("sensor.litter_box_weight").last_changed = dt_util.utcnow() - timedelta(
        minutes=2
    )
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == (["sensor.gone"], 1)
    assert actions_api._would_count(hass, coord, PAUSE) is False

    hass.states.get("sensor.litter_box_weight").last_changed = dt_util.utcnow() - timedelta(
        minutes=10
    )
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (sorted(zombie_list), count) == (
        [PAUSE, "sensor.gone", "sensor.litter_box_weight"],
        3,
    )
    assert actions_api._would_count(hass, coord, PAUSE) is True


async def test_a_sibling_of_another_integration_entry_does_not_count(hass: HomeAssistant) -> None:
    """Another integration attached an always available sensor to the device (as Battery Notes does): it says
    nothing about the device's own integration, so the button is a zombie."""
    box = _device(hass, "Litter box")
    _entity(hass, PAUSE, STATE_UNAVAILABLE, device_id=box.id)
    _entity(
        hass, "sensor.litter_box_battery_type", "AA", device_id=box.id, entry_id="battery_notes"
    )
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == ([PAUSE], 1)
    assert actions_api._would_count(hass, coord, PAUSE) is True


async def test_a_sibling_of_an_excluded_domain_does_not_count(hass: HomeAssistant) -> None:
    """An `update` entity of the same entry on the device (excluded from the zombie check) does not vouch."""
    box = _device(hass, "Litter box")
    _entity(hass, PAUSE, STATE_UNAVAILABLE, device_id=box.id)
    _entity(hass, "update.litter_box_firmware", "off", device_id=box.id)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == ([PAUSE], 1)


async def test_an_ignored_sibling_still_counts(hass: HomeAssistant) -> None:
    """An ignored sibling still shows that the device is reachable (the rule is about reachability, not scoring):
    the button is no zombie."""
    label = lr.async_get(hass).async_create("Ignore HAGHS").label_id
    _litter_box(hass, "4.2")
    er.async_get(hass).async_update_entity("sensor.litter_box_weight", labels={label})
    coord = _coordinator(hass, options={CONF_IGNORE_LABELS: [label]})
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == (["sensor.gone"], 1)
    assert coord._zombie_denominator == 3


async def test_a_bulk_preview_builds_the_device_set_once(
    hass: HomeAssistant, hass_ws_client
) -> None:
    """Unignore of three ignored context buttons in one bulk preview: one device pass for all rows, and none of
    them would count."""
    from tests.test_panel import _patches
    from tests.test_panel_actions_api import _setup
    from tests.test_panel_api import _client
    from tests.test_panel_q8_support import preview

    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        client = await _client(hass, hass_ws_client)
        entry = await _setup(hass, zombies=())
        box = pf._device(hass, "litter_box")
        buttons = [f"button.litter_box_{name}" for name in ("continue", "pause", "reset")]
        for button in buttons:
            pf.zombie(hass, button, device_id=box.id, labels={"haghs_ignore"})
        er.async_get(hass).async_get_or_create(
            "sensor",
            "test_platform",
            "uid_sensor.litter_box_weight",
            suggested_object_id="litter_box_weight",
            device_id=box.id,
            config_entry=hass.config_entries.async_get_entry(pf.SOURCE_ENTRY),
        )
        hass.states.async_set("sensor.litter_box_weight", "4.2")
        devices = Mock(wraps=coordinator_module.devices_with_available_entity)
        with patch.object(coordinator_module, "devices_with_available_entity", devices):
            found = await preview(client, entry, "undo", buttons)
    assert [(row["entity_id"], row["action"], row["would_count"]) for row in found["eligible"]] == [
        (button, "unignore", False) for button in buttons
    ]
    assert found["would_count"] == 0
    assert devices.call_count == 1


async def test_without_a_config_entry_nothing_vouches(hass: HomeAssistant) -> None:
    """A button and a sibling on a device, both registered without an integration entry: no entry to compare, so
    the button stays a zombie."""
    box = _device(hass, "Litter box")
    registry = er.async_get(hass)
    for entity_id, state in ((PAUSE, STATE_UNAVAILABLE), ("sensor.litter_box_weight", "4.2")):
        domain, object_id = entity_id.split(".", 1)
        registry.async_get_or_create(
            domain, "test_platform", f"uid_{entity_id}", suggested_object_id=object_id
        )
        registry.async_update_entity(entity_id, device_id=box.id)
        hass.states.async_set(entity_id, state)
        hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=30)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, _per_domain = _zombies(coord)
    assert (zombie_list, count) == ([PAUSE], 1)


# Review round 2: a sibling vouches only with a real reading (not `unknown`, no connectivity `off`) or a change
# inside the regular grace (never the battery window); buttons never vouch; one `now` per preview.


def _box_with(hass: HomeAssistant, entity_id: str, state: str, **sibling: Any) -> None:
    """The Pause button unavailable for 30 minutes and one sibling of the same entry."""
    box = _device(hass, "Litter box")
    _entity(hass, PAUSE, STATE_UNAVAILABLE, device_id=box.id)
    _entity(hass, entity_id, state, device_id=box.id, **sibling)


async def test_an_unknown_sibling_past_the_grace_does_not_vouch(hass: HomeAssistant) -> None:
    """A cloud device that went offline: its sensor reads `unknown` for 30 minutes. That is no reading, so the
    button is a zombie."""
    _box_with(hass, "sensor.litter_box_weight", STATE_UNKNOWN)
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count) == ([PAUSE], 1)


@pytest.mark.parametrize(("online", "zombie"), [("off", True), ("on", False)])
async def test_a_connectivity_sensor_vouches_only_while_on(
    hass: HomeAssistant, online: str, zombie: bool
) -> None:
    """The device's online sensor (connectivity) reading `off` for 30 minutes says the device is offline: the
    button is a zombie; reading `on` it vouches."""
    _box_with(
        hass, "binary_sensor.litter_box_online", online, attributes={"device_class": "connectivity"}
    )
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count) == (([PAUSE], 1) if zombie else ([], 0))


async def test_a_battery_sibling_uses_the_regular_grace(hass: HomeAssistant) -> None:
    """A battery sensor unavailable for 10 minutes: past the regular 5 minutes, so it no longer vouches, although
    its own battery window (60 minutes) has not ended."""
    _box_with(
        hass,
        "sensor.litter_box_battery",
        STATE_UNAVAILABLE,
        minutes=10,
        attributes={"device_class": "battery"},
    )
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count) == ([PAUSE], 1)


async def test_another_button_does_not_vouch(hass: HomeAssistant) -> None:
    """Another button of the device that turned unavailable 2 minutes ago says nothing about the device: the Pause
    button is a zombie (the fresh one waits for its own grace)."""
    _box_with(hass, "button.litter_box_reset", STATE_UNAVAILABLE, minutes=2)
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count) == ([PAUSE], 1)


async def test_an_unknown_sibling_that_just_changed_still_vouches(hass: HomeAssistant) -> None:
    """A sensor that turned `unknown` 2 minutes ago is inside the regular grace: it still vouches, the button is
    no zombie yet."""
    _box_with(hass, "sensor.litter_box_weight", STATE_UNKNOWN, minutes=2)
    zombie_list, _penalty, count, _per_domain = _zombies(_coordinator(hass))
    assert (zombie_list, count) == ([], 0)


@pytest.mark.parametrize(
    ("button_seconds", "sibling_seconds"),
    [(299, 1800), (1800, 299)],
    ids=["target_inside_grace", "sibling_inside_grace"],
)
async def test_a_bulk_preview_uses_one_now_like_the_cycle(
    hass: HomeAssistant, hass_ws_client, freezer, button_seconds: int, sibling_seconds: int
) -> None:
    """One second inside the 5-minute grace at the start: either the Pause button itself (unavailable for 299
    seconds, its only sibling for 30 minutes), or its only sibling (unavailable for 299 seconds, so it still vouches,
    while the button is past its own grace). The cycle at this moment does not count the button. A bulk preview that
    takes longer (the clock moves 2 seconds while it checks) still judges the target and its siblings at the one
    moment it started, so its Unignore row agrees: it would not count. With a clock per row the sibling would be past
    its grace and the second case would count."""
    from custom_components.haghs.panel import actions_bulk
    from tests.test_panel import _patches
    from tests.test_panel_actions_api import _setup
    from tests.test_panel_api import _client
    from tests.test_panel_q8_support import preview

    psi_sync, psi_async, disk = (
        _patches()
    )  # the clock stays frozen at the start (the client's token is valid)
    with psi_sync, psi_async, disk:
        client = await _client(hass, hass_ws_client)
        entry = await _setup(hass, zombies=())
        box = pf._device(hass, "litter_box")
        pf.zombie(hass, PAUSE, device_id=box.id, labels={"haghs_ignore"})
        hass.states.get(PAUSE).last_changed = dt_util.utcnow() - timedelta(seconds=button_seconds)
        pf.zombie(hass, "sensor.litter_box_weight", device_id=box.id)
        hass.states.get("sensor.litter_box_weight").last_changed = dt_util.utcnow() - timedelta(
            seconds=sibling_seconds
        )
        cycle_list, *_ = _coordinator(hass)._calc_zombies()
        check = actions_bulk._Bulk.check

        async def slow_check(bulk_self: Any, context: Any) -> str:
            freezer.tick(timedelta(seconds=2))
            return await check(bulk_self, context)

        with patch.object(actions_bulk._Bulk, "check", slow_check):
            found = await preview(client, entry, "undo", [PAUSE])
    assert PAUSE not in cycle_list
    assert [(row["entity_id"], row["would_count"]) for row in found["eligible"]] == [(PAUSE, False)]


async def test_the_excluded_page_uses_the_regular_grace_of_the_siblings(
    hass: HomeAssistant, freezer
) -> None:
    """The ignored Pause button's only sibling turned unavailable 2 minutes ago: inside the regular grace it still
    vouches, so the Excluded row says it would not count; 10 minutes ago it no longer does, and the row says it
    would count. The button without a device would count both times."""
    freezer.move_to(pf.FROZEN)
    label = lr.async_get(hass).async_create("Ignore").label_id
    coord = await _panel_instance(hass, label)
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)

    def rows() -> dict[str, bool]:
        return {
            row["entity_id"]: row["would_count"]
            for row in snapshot.exclusions(hass, entry, coord, None)["items"]
            if row["kind"] == "label"
        }

    hass.states.async_set("sensor.litter_box_weight", STATE_UNAVAILABLE)
    weight = hass.states.get("sensor.litter_box_weight")
    weight.last_changed = dt_util.utcnow() - timedelta(minutes=2)
    assert rows() == {PAUSE: False, "button.restart": True}
    weight.last_changed = dt_util.utcnow() - timedelta(minutes=10)
    assert rows() == {PAUSE: True, "button.restart": True}


# Review round 4: a button the integration no longer provides (state only restored) stays a zombie.


async def test_a_restored_button_of_a_working_device_stays_a_zombie(hass: HomeAssistant) -> None:
    """Home Assistant restored the Pause button's state (`restored: True`, the integration no longer provides it)
    while the box still reports its weight: it stays a zombie with the reason `not_provided`, in the sensor and in
    the preview. The Continue button, which the integration provides and greys out, still goes."""
    box = _litter_box(hass, "4.2")
    hass.states.async_set(PAUSE, STATE_UNAVAILABLE, {"restored": True})
    hass.states.get(PAUSE).last_changed = dt_util.utcnow() - timedelta(minutes=30)
    _entity(hass, "button.litter_box_continue", STATE_UNAVAILABLE, device_id=box)
    coord = _coordinator(hass)
    zombie_list, _penalty, count, per_domain = _zombies(coord)
    assert (sorted(zombie_list), count, per_domain) == (
        [PAUSE, "sensor.gone"],
        2,
        {"button": 1, "sensor": 1},
    )
    assert coord._attempt_zombies[PAUSE]["reason"] == "not_provided"
    assert "button.litter_box_continue" not in coord._attempt_zombies
    preview_coord = Mock(
        _past_grace=Mock(return_value=True), _within_regular_grace=Mock(return_value=False)
    )
    assert actions_api._would_count(hass, preview_coord, PAUSE) is True
    assert actions_api._would_count(hass, preview_coord, "button.litter_box_continue") is False
