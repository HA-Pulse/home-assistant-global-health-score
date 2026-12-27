"""The exclusion model (SPEC B): `exclusion_for` names the first reason an entity is not counted, in the order
`_is_ignored` always used, and `_is_ignored` is exactly "there is an exclusion"."""

from __future__ import annotations

from types import SimpleNamespace

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import (
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
)
from custom_components.haghs.exclusions import Exclusion
from tests.factories import HAS_CHILD_DEVICES, make_coordinator


def _label(hass: HomeAssistant, name: str) -> str:
    return lr.async_get(hass).async_create(name).label_id


def _entity(
    hass: HomeAssistant,
    object_id: str,
    disabled_by: er.RegistryEntryDisabler | None = None,
    **update,
) -> er.RegistryEntry:
    reg = er.async_get(hass)
    entry = reg.async_get_or_create(
        "sensor",
        "test_platform",
        f"uid_{object_id}",
        suggested_object_id=object_id,
        disabled_by=disabled_by,
    )
    if update:
        entry = reg.async_update_entity(entry.entity_id, **update)
    return entry


def _device(hass: HomeAssistant, name: str, **kwargs) -> dr.DeviceEntry:
    source = MockConfigEntry(domain="test_platform")
    source.add_to_hass(hass)
    return dr.async_get(hass).async_get_or_create(
        config_entry_id=source.entry_id, identifiers={("t", name)}, **kwargs
    )


def _check(coord, entry: er.RegistryEntry) -> Exclusion | None:
    found = coord.exclusions.find(entry.entity_id, entry)
    assert coord._is_ignored(entry.entity_id, entry) is (found is not None)
    return found


async def test_disabled_kinds(hass: HomeAssistant) -> None:
    coord = make_coordinator(hass)
    user = _entity(hass, "by_user", disabled_by=er.RegistryEntryDisabler.USER)
    integration = _entity(hass, "by_integration", disabled_by=er.RegistryEntryDisabler.INTEGRATION)
    assert _check(coord, user) == Exclusion("disabled_entity", disabled_by="user")
    assert _check(coord, integration) == Exclusion("disabled_entity", disabled_by="integration")
    # Home Assistant derives "device" and "config_entry" from the disabled device or entry; only the value counts.
    for disabler, kind in (
        (er.RegistryEntryDisabler.DEVICE, "disabled_device"),
        (er.RegistryEntryDisabler.CONFIG_ENTRY, "disabled_config_entry"),
    ):
        stub = SimpleNamespace(disabled_by=disabler, labels=set(), device_id=None, area_id=None)
        assert coord.exclusions.find("sensor.stub", stub) == Exclusion(
            kind, disabled_by=disabler.value
        )
        assert coord._is_ignored("sensor.stub", stub) is True


async def test_disabled_comes_before_pattern_and_label(hass: HomeAssistant) -> None:
    label = _label(hass, "Keep out")
    coord = make_coordinator(
        hass, options={CONF_IGNORE_LABELS: [label], CONF_IGNORE_PATTERNS: ["sensor.both*"]}
    )
    entry = _entity(hass, "both", labels={label}, disabled_by=er.RegistryEntryDisabler.USER)
    assert _check(coord, entry) == Exclusion("disabled_entity", disabled_by="user")


async def test_pattern_shows_the_glob(hass: HomeAssistant) -> None:
    label = _label(hass, "Keep out")
    coord = make_coordinator(
        hass, options={CONF_IGNORE_LABELS: [label], CONF_IGNORE_PATTERNS: ["", "sensor.test_*"]}
    )
    entry = _entity(hass, "test_one", labels={label})
    assert _check(coord, entry) == Exclusion("pattern", pattern="sensor.test_*")
    assert coord.exclusions.find("sensor.no_registry_test_x", None) is None
    assert coord.exclusions.find("sensor.test_unregistered", None) == Exclusion(
        "pattern", pattern="sensor.test_*"
    )


async def test_label_on_entity_device_and_area(hass: HomeAssistant) -> None:
    first = _label(hass, "First")
    second = _label(hass, "Second")
    coord = make_coordinator(hass, options={CONF_IGNORE_LABELS: [first, second]})
    # Both labels on the entity: the first configured one is named.
    on_entity = _entity(hass, "own", labels={second, first})
    assert _check(coord, on_entity) == Exclusion("label", "entity", label_id=first)

    device = _device(hass, "plug")
    dr.async_get(hass).async_update_device(device.id, labels={second})
    on_device = _entity(hass, "plug", device_id=device.id)
    assert _check(coord, on_device) == Exclusion(
        "label", "device", label_id=second, target_id=device.id
    )

    area = ar.async_get(hass).async_create("Cellar", labels={first})
    in_area = _entity(hass, "cellar", area_id=area.id)
    assert _check(coord, in_area) == Exclusion("label", "area", label_id=first, target_id=area.id)

    plain = _entity(hass, "plain")
    assert _check(coord, plain) is None


async def test_label_on_parent_device(hass: HomeAssistant) -> None:
    if not HAS_CHILD_DEVICES:
        return
    label = _label(hass, "Hub")
    coord = make_coordinator(hass, options={CONF_IGNORE_LABELS: [label]})
    owner = MockConfigEntry(domain="test_platform")
    owner.add_to_hass(hass)
    reg = dr.async_get(hass)
    hub = reg.async_get_or_create(config_entry_id=owner.entry_id, identifiers={("t", "hub")})
    reg.async_update_device(hub.id, labels={label})
    child = reg.async_get_or_create_child(  # type: ignore[attr-defined]
        config_entry_id=owner.entry_id,
        identifiers={("t", "socket")},
        name="socket",
        parent_device_id=hub.id,
    )
    entry = _entity(hass, "socket", device_id=child.id)
    assert _check(coord, entry) == Exclusion(
        "label", "parent_device", label_id=label, target_id=hub.id
    )


async def test_conditional_label_names_the_helper(hass: HomeAssistant) -> None:
    base = _label(hass, "Base")
    vacation = _label(hass, "Vacation")
    coord = make_coordinator(
        hass,
        options={
            CONF_IGNORE_LABELS: [base],
            CONF_CONDITIONAL_IGNORE_LABELS: [vacation, base],
            CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.vacation",
        },
    )
    entry = _entity(hass, "holiday", labels={vacation})
    base_entry = _entity(hass, "always", labels={base})
    coord._apply_conditional_labels()
    assert _check(coord, entry) is None
    hass.states.async_set("input_boolean.vacation", STATE_ON)
    coord._apply_conditional_labels()
    assert _check(coord, entry) == Exclusion(
        "conditional_label", "entity", label_id=vacation, helper="input_boolean.vacation"
    )
    # A label that is also a base label stays a plain label.
    assert _check(coord, base_entry) == Exclusion("label", "entity", label_id=base)
    # Explicit labels (the base labels, Backup Health #254) never report a conditional label.
    assert coord.exclusions.find(entry.entity_id, entry, for_good=True) is None
