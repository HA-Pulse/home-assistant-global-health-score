"""Tests for dead-device detection (#120).

A dead device has at least one monitored registered entity, and all of its
monitored entities are unavailable past the zombie grace window. The detector is
informational: it adds no score penalty, the entity-level zombie points
stay authoritative.
"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs import recommendations
from custom_components.haghs.checks import devices as devices_check
from custom_components.haghs.const import CONFIG_AUDIT_MAX_BONUS
from tests.factories import device_check, make_coordinator, make_labels
from tests.one_check import (
    REC_DEAD_DEVICES,
    REC_DEAD_DEVICES_ONE,
    _ApplicationResult,
    _HardwareResult,
)


def _make_device(hass: HomeAssistant, name: str):
    """Create a device with a stable identifier and a display name."""
    owner = MockConfigEntry(domain="test_platform", data={})
    owner.add_to_hass(hass)
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=owner.entry_id,
        identifiers={("test_dead_devices", name)},
        name=name,
    )


def _make_entity(
    hass: HomeAssistant,
    device_id: str,
    object_id: str,
    *,
    unavailable_age_minutes: int | None = 30,
    device_class: str | None = None,
) -> str:
    """Create a registered entity on *device_id* and return its entity_id.

    unavailable_age_minutes=None creates a live entity. An integer creates an
    unavailable entity whose last_changed is backdated accordingly.
    """
    entry = er.async_get(hass).async_get_or_create(
        "sensor",
        "test_platform",
        f"uid_{object_id}",
        suggested_object_id=object_id,
        device_id=device_id,
    )
    if unavailable_age_minutes is None:
        hass.states.async_set(entry.entity_id, "42")
    else:
        attrs = {"device_class": device_class} if device_class else {}
        hass.states.async_set(entry.entity_id, STATE_UNAVAILABLE, attrs)
        hass.states.get(entry.entity_id).last_changed = dt_util.utcnow() - timedelta(
            minutes=unavailable_age_minutes
        )
    return entry.entity_id


async def test_dead_device_detected(hass: HomeAssistant) -> None:
    """A device with all entities unavailable past the grace is flagged."""
    device = _make_device(hass, "dead_plug")
    _make_entity(hass, device.id, "dead_plug_power")
    _make_entity(hass, device.id, "dead_plug_energy")

    coord = make_coordinator(hass)
    dead_list, dead_count = device_check(coord._calc_dead_devices())

    assert dead_count == 1
    assert dead_list == ["dead_plug"]


async def test_only_disabled_entities_do_not_flag_device(hass: HomeAssistant) -> None:
    """Disabled unavailable entries cannot establish a dead device."""
    device = _make_device(hass, "disabled_only")
    registry = er.async_get(hass)
    for index in range(2):
        entity_id = _make_entity(hass, device.id, f"disabled_only_{index}")
        registry.async_update_entity(entity_id, disabled_by=er.RegistryEntryDisabler.USER)

    coord = make_coordinator(hass)

    assert device_check(coord._calc_dead_devices()) == ([], 0)


@pytest.mark.parametrize("disabled_state", ["42", STATE_UNKNOWN])
async def test_disabled_entity_does_not_prevent_dead_device(
    hass: HomeAssistant, disabled_state: str
) -> None:
    """Disabled live or unknown entries cannot mask an enabled outage."""
    device = _make_device(hass, "enabled_outage")
    _make_entity(hass, device.id, "enabled_outage_dead")
    disabled_id = _make_entity(
        hass, device.id, "enabled_outage_disabled", unavailable_age_minutes=None
    )
    hass.states.async_set(disabled_id, disabled_state)
    registry = er.async_get(hass)
    coord = make_coordinator(hass)

    assert device_check(coord._calc_dead_devices()) == ([], 0)

    registry.async_update_entity(disabled_id, disabled_by=er.RegistryEntryDisabler.USER)

    assert device_check(coord._calc_dead_devices()) == (["enabled_outage"], 1)


async def test_dead_device_with_live_entity_not_flagged(hass: HomeAssistant) -> None:
    """One live entity keeps the whole device off the list."""
    device = _make_device(hass, "half_alive")
    _make_entity(hass, device.id, "half_alive_dead")
    _make_entity(hass, device.id, "half_alive_live", unavailable_age_minutes=None)

    coord = make_coordinator(hass)

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_grace_window_suppresses_fresh_outage(hass: HomeAssistant) -> None:
    """A short outage below the 5-minute window does not flag the device."""
    device = _make_device(hass, "recent_outage")
    _make_entity(hass, device.id, "recent_outage_a", unavailable_age_minutes=1)
    _make_entity(hass, device.id, "recent_outage_b", unavailable_age_minutes=1)

    coord = make_coordinator(hass)

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_battery_grace_window_applies(hass: HomeAssistant) -> None:
    """Battery-class entities use the extended 60-minute window."""
    device = _make_device(hass, "battery_dev")
    _make_entity(
        hass,
        device.id,
        "battery_dev_a",
        unavailable_age_minutes=30,
        device_class="battery",
    )
    _make_entity(hass, device.id, "battery_dev_b", unavailable_age_minutes=30)

    coord = make_coordinator(hass)
    assert device_check(coord._calc_dead_devices()) == ([], 0)

    # Past the 60-minute battery window the device is flagged.
    hass.states.get("sensor.battery_dev_a").last_changed = dt_util.utcnow() - timedelta(minutes=70)
    assert device_check(coord._calc_dead_devices()) == (["battery_dev"], 1)


async def test_device_ignore_label_suppresses(hass: HomeAssistant) -> None:
    """An ignore label on the device mutes it."""
    device = _make_device(hass, "ignored_device")
    _make_entity(hass, device.id, "ignored_device_a")
    dr.async_get(hass).async_update_device(device.id, labels=make_labels(hass, "haghs_ignore"))

    coord = make_coordinator(hass, options={"ignore_labels": ["haghs_ignore"]})

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_ignore_pattern_suppresses_when_all_entities_match(
    hass: HomeAssistant,
) -> None:
    """Patterns that cover every entity mute the device as well."""
    device = _make_device(hass, "patterned")
    _make_entity(hass, device.id, "pattern_x")
    _make_entity(hass, device.id, "pattern_y")

    coord = make_coordinator(hass, options={"ignore_patterns": ["sensor.pattern_*"]})

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_live_ignored_entity_prevents_flag(hass: HomeAssistant) -> None:
    """A live (but ignored) entity means the device is not fully dead."""
    device = _make_device(hass, "mixed")
    _make_entity(hass, device.id, "mixed_dead")
    live_id = _make_entity(hass, device.id, "mixed_live", unavailable_age_minutes=None)
    er.async_get(hass).async_update_entity(live_id, labels=make_labels(hass, "haghs_ignore"))

    coord = make_coordinator(hass, options={"ignore_labels": ["haghs_ignore"]})

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_devices_without_entities_ignored(hass: HomeAssistant) -> None:
    """Empty devices belong to #93, not to this feature."""
    _make_device(hass, "empty_device")

    coord = make_coordinator(hass)

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_dead_devices_skipped_during_startup(hass: HomeAssistant) -> None:
    """During HA startup the detector defers like the zombie check."""
    device = _make_device(hass, "startup_device")
    _make_entity(hass, device.id, "startup_device_a")
    hass.set_state(CoreState.starting)

    coord = make_coordinator(hass)

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_list_cap_keeps_full_count(hass: HomeAssistant, monkeypatch) -> None:
    """The name list is capped, the count stays complete."""
    monkeypatch.setattr(devices_check, "DEAD_DEVICE_LIST_CAP", 1)
    for index in range(2):
        device = _make_device(hass, f"cap_{index}")
        _make_entity(hass, device.id, f"cap_{index}_a")

    coord = make_coordinator(hass)
    dead_list, dead_count = device_check(coord._calc_dead_devices())

    assert dead_count == 2
    assert len(dead_list) == 1


async def test_dead_devices_add_no_score_penalty(hass: HomeAssistant) -> None:
    """The marker must not change the score: zombie points stay authoritative."""
    device = _make_device(hass, "score_device")
    _make_entity(hass, device.id, "score_device_a")

    coord = make_coordinator(hass)
    app = await coord._async_calc_application()

    assert app.dead_device_count == 1
    assert app.zombie_count == 1
    # 100 - p_zombie (ratio 1/1 -> capped 20), no other penalties, no bonus.
    assert app.app_score == 80


def test_dead_device_recommendation_and_flag(hass: HomeAssistant) -> None:
    """The flag pairs with the rendered recommendation text."""
    coord = make_coordinator(hass)
    hw = _HardwareResult()
    app = _ApplicationResult(
        config_bonus=CONFIG_AUDIT_MAX_BONUS,
        dead_device_count=1,
        dead_device_list=["flagged"],
    )

    advice = coord._build_recommendations(hw, app)
    assert REC_DEAD_DEVICES_ONE.format(count=1) in advice
    assert coord._build_rec_flags(hw, app)["rec_dead_devices"] is True


def test_neutral_result_has_dead_device_keys(hass: HomeAssistant) -> None:
    """The neutral result carries the new attributes and a False flag."""
    coord = make_coordinator(hass)

    result = coord._neutral_result()

    assert result["dead_device_count"] == 0
    assert result["dead_devices"] == []
    assert result["rec_dead_devices"] is False


async def test_registry_entry_without_state_is_skipped(hass: HomeAssistant) -> None:
    """Registry entries without a state neither count nor block the device."""
    device = _make_device(hass, "no_state")
    _make_entity(hass, device.id, "no_state_dead")
    # Second entry exists in the registry but never appeared in the state
    # machine (e.g. a platform that did not load).
    er.async_get(hass).async_get_or_create(
        "sensor",
        "test_platform",
        "uid_no_state_ghost",
        suggested_object_id="no_state_ghost",
        device_id=device.id,
    )

    coord = make_coordinator(hass)
    dead_list, dead_count = device_check(coord._calc_dead_devices())

    assert dead_count == 1
    assert dead_list == ["no_state"]


async def test_vanished_device_is_skipped(hass: HomeAssistant, monkeypatch) -> None:
    """A device lookup that returns None between the passes is tolerated."""
    device = _make_device(hass, "vanished")
    _make_entity(hass, device.id, "vanished_a")

    monkeypatch.setattr(
        dr,
        "async_get",
        lambda _hass: SimpleNamespace(async_get=lambda _device_id: None),
    )

    coord = make_coordinator(hass)

    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_device_ignore_uses_label_id_not_display_name(hass: HomeAssistant) -> None:
    """A renamed label excludes by its ID, including after device assignment."""
    labels = lr.async_get(hass)
    label = labels.async_create("haghs_ignore_2")
    label = labels.async_update(label.label_id, name="haghs_ignore")
    assert label.label_id == "haghs_ignore_2"
    assert label.name == "haghs_ignore"

    device = _make_device(hass, "renamed_label_device")
    _make_entity(hass, device.id, "renamed_label_entity")
    coord = make_coordinator(hass, options={"ignore_labels": [label.label_id]})
    assert device_check(coord._calc_dead_devices()) == (["renamed_label_device"], 1)

    dr.async_get(hass).async_update_device(device.id, labels={label.label_id})
    assert device_check(coord._calc_dead_devices()) == ([], 0)

    wrong_id_coord = make_coordinator(hass, options={"ignore_labels": [label.name]})
    assert device_check(wrong_id_coord._calc_dead_devices()) == (["renamed_label_device"], 1)


async def test_device_label_not_selected_does_not_exclude(hass: HomeAssistant) -> None:
    """A device label alone is not an exclusion without matching options."""
    label = lr.async_get(hass).async_create("haghs_ignore")
    device = _make_device(hass, "unselected_label_device")
    _make_entity(hass, device.id, "unselected_label_entity")
    dr.async_get(hass).async_update_device(device.id, labels={label.label_id})

    coord = make_coordinator(hass, options={"ignore_labels": []})
    assert device_check(coord._calc_dead_devices()) == (["unselected_label_device"], 1)


async def test_dead_entity_without_device_is_not_dead_device(hass: HomeAssistant) -> None:
    """A registered unavailable entity without a device cannot add a dead device."""
    label = lr.async_get(hass).async_create("haghs_ignore")
    labeled_device = _make_device(hass, "unrelated_labeled_device")
    dr.async_get(hass).async_update_device(labeled_device.id, labels={label.label_id})
    entity = er.async_get(hass).async_get_or_create(
        "sensor",
        "test_platform",
        "uid_orphan_dead_entity",
        suggested_object_id="orphan_dead_entity",
    )
    assert entity.device_id is None
    hass.states.async_set(entity.entity_id, STATE_UNAVAILABLE)
    hass.states.get(entity.entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=30)

    coord = make_coordinator(hass, options={"ignore_labels": [label.label_id]})
    assert device_check(coord._calc_dead_devices()) == ([], 0)


async def test_label_on_other_device_does_not_exclude(hass: HomeAssistant) -> None:
    """Only entities associated with the labeled device inherit its exclusion."""
    label = lr.async_get(hass).async_create("haghs_ignore")
    labeled_device = _make_device(hass, "labeled_device")
    other_device = _make_device(hass, "other_device")
    _make_entity(hass, labeled_device.id, "labeled_device_dead_entity")
    other_entity_id = _make_entity(hass, other_device.id, "other_device_dead_entity")
    dr.async_get(hass).async_update_device(labeled_device.id, labels={label.label_id})
    assert er.async_get(hass).async_get(other_entity_id).device_id == other_device.id

    coord = make_coordinator(hass, options={"ignore_labels": [label.label_id]})
    assert device_check(coord._calc_dead_devices()) == (["other_device"], 1)


@pytest.mark.parametrize(
    ("scenario", "entities", "expected_unlabeled_count"),
    [
        ("scene_only", (("scene", STATE_UNKNOWN),), 0),
        ("tts_only", (("tts", STATE_UNKNOWN),), 0),
        ("sensor_unknown", (("sensor", STATE_UNKNOWN),), 0),
        ("scene_unavailable", (("scene", STATE_UNAVAILABLE),), 0),
        ("tts_unavailable", (("tts", STATE_UNAVAILABLE),), 0),
        (
            "mixed_unknown",
            (("sensor", STATE_UNAVAILABLE), ("select", STATE_UNKNOWN)),
            0,
        ),
        (
            "unmonitored_live",
            (("sensor", STATE_UNAVAILABLE), ("scene", "ready")),
            1,
        ),
        (
            "hue_scene_selector",
            (("scene", STATE_UNKNOWN), ("select", STATE_UNKNOWN)),
            0,
        ),
        (
            "offline_hardware",
            (("light", STATE_UNAVAILABLE), ("sensor", STATE_UNAVAILABLE)),
            1,
        ),
    ],
)
@pytest.mark.parametrize("ignored", [False, True])
async def test_143_dead_device_unknown_domain_hypotheses(
    hass: HomeAssistant,
    scenario: str,
    entities: tuple[tuple[str, str], ...],
    expected_unlabeled_count: int,
    ignored: bool,
) -> None:
    """Probe reported idle states and device-label exclusion separately."""
    label = lr.async_get(hass).async_create("Diagnostic device exclusion")
    device = _make_device(hass, scenario)
    registry = er.async_get(hass)
    for index, (domain, state_value) in enumerate(entities):
        entry = registry.async_get_or_create(
            domain,
            "test_platform",
            f"uid_143_{scenario}_{index}",
            suggested_object_id=f"issue_143_{scenario}_{index}",
            device_id=device.id,
        )
        hass.states.async_set(entry.entity_id, state_value)
        hass.states.get(entry.entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=30)

    if ignored:
        dr.async_get(hass).async_update_device(device.id, labels={label.label_id})

    coord = make_coordinator(hass, options={"ignore_labels": [label.label_id]})
    actual = device_check(coord._calc_dead_devices())
    expected_count = 0 if ignored else expected_unlabeled_count
    expected_names = [scenario] if expected_count else []

    assert actual == (expected_names, expected_count), (
        f"{scenario}, ignored={ignored}: actual={actual}, "
        f"expected={(expected_names, expected_count)}"
    )


def test_dead_device_recommendation_wording() -> None:
    """The English sources describe only monitored entities past grace."""
    expected = (
        "Devices: {count} devices with all monitored entities unavailable past the grace period."
    )
    assert REC_DEAD_DEVICES == expected
    root = Path(__file__).parents[1] / "custom_components" / "haghs"
    for relative_path in ("strings.json", "translations/en.json"):
        data = json.loads((root / relative_path).read_text())
        assert data["common"]["rec_dead_devices"] == expected


@pytest.mark.parametrize("count", [0, 2])
@pytest.mark.parametrize("translated", [False, True])
async def test_dead_device_translation_and_fallback(
    hass: HomeAssistant, monkeypatch, count: int, translated: bool
) -> None:
    """Translation lookup, fallback and the flag agree with the count."""
    template = "Geräte: {count} mit allen überwachten Entitäten nicht verfügbar."

    async def translations(*args, **kwargs) -> dict[str, str]:
        return {"component.haghs.common.rec_dead_devices": template} if translated else {}

    monkeypatch.setattr(recommendations, "async_get_translations", translations)
    coord = make_coordinator(hass)
    coord._rec_translations = await coord._async_load_rec_translations()
    hw = _HardwareResult()
    app = _ApplicationResult(config_bonus=CONFIG_AUDIT_MAX_BONUS, dead_device_count=count)
    expected = template if translated else REC_DEAD_DEVICES
    assert coord._build_recommendations(hw, app) == (
        [expected.format(count=count)] if count else []
    )
    assert coord._build_rec_flags(hw, app)["rec_dead_devices"] is bool(count)


async def test_area_ignore_dead_device_results_preserve_full_outage_rule(
    hass: HomeAssistant,
) -> None:
    """An ignored live entity still prevents a partial outage being called dead."""
    label = lr.async_get(hass).async_create("Dead device area exclusion")
    assert label.label_id != label.name
    areas = ar.async_get(hass)
    ignored = areas.async_create("Dead ignored room", labels={label.label_id})
    control = areas.async_create("Dead control room")
    ignored_device = _make_device(hass, "area_dead_ignored")
    _make_entity(hass, ignored_device.id, "area_dead_ignored_entity")
    devices = dr.async_get(hass)
    devices.async_update_device(ignored_device.id, area_id=ignored.id)
    control_device = _make_device(hass, "area_dead_control")
    control_id = _make_entity(hass, control_device.id, "area_dead_control_entity")
    devices.async_update_device(control_device.id, area_id=ignored.id)
    registry = er.async_get(hass)
    registry.async_update_entity(control_id, original_name="Area dead control", area_id=control.id)
    partial = _make_device(hass, "area_partial")
    _make_entity(hass, partial.id, "area_partial_dead")
    live_id = _make_entity(hass, partial.id, "area_partial_live", unavailable_age_minutes=None)
    registry.async_update_entity(live_id, original_name="Area partial live", area_id=ignored.id)
    coord = make_coordinator(hass, options={"ignore_labels": [label.label_id]})
    for labels, expected in (
        ({label.label_id}, (["area_dead_control"], 1)),
        (set(), (["area_dead_control", "area_dead_ignored"], 2)),
        ({label.label_id}, (["area_dead_control"], 1)),
    ):
        areas.async_update(ignored.id, labels=labels)
        actual = device_check(coord._calc_dead_devices())
        assert actual == expected, f"actual={actual}, expected={expected}"


async def test_a_group_with_a_device_of_its_own_is_no_dead_device(hass: HomeAssistant) -> None:
    """A Zigbee group whose lamps have no power: the lamps are listed, their group is none."""
    lamp = _make_device(hass, "lamp")
    member = _make_entity(hass, lamp.id, "lamp_light")
    group = _make_device(hass, "group")
    entity_id = _make_entity(hass, group.id, "group_light")
    hass.states.async_set(entity_id, STATE_UNAVAILABLE, {"group_entities": [member]})
    hass.states.get(entity_id).last_changed = dt_util.utcnow() - timedelta(minutes=30)
    coord = make_coordinator(hass)
    assert device_check(coord._calc_dead_devices()) == (["lamp"], 1)
