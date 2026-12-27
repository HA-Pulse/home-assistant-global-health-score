"""Tests for the zombie pillar calculation."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.const import EVENT_HOMEASSISTANT_STARTED, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import (
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    DATA_BOOT_TIME,
    DOMAIN,
)
from custom_components.haghs.exclusions import compile_patterns
from tests.factories import make_labels
from tests.one_check import HaghsDataUpdateCoordinator


def _set_unavailable(
    hass: HomeAssistant,
    entity_id: str,
    age_minutes: int,
    device_class: str | None,
) -> None:
    """Set an entity to STATE_UNAVAILABLE with last_changed in the past.

    The grace period in _calc_zombies skips entities changed less than 5
    minutes ago (60 minutes for device_class=battery), so age_minutes must
    exceed the relevant window for the entity to be counted.
    """
    attrs = {"device_class": device_class} if device_class is not None else {}
    hass.states.async_set(entity_id, STATE_UNAVAILABLE, attrs)
    state = hass.states.get(entity_id)
    state.last_changed = dt_util.utcnow() - timedelta(minutes=age_minutes)


def _make_zombie(
    hass: HomeAssistant,
    entity_id: str,
    age_minutes: int = 30,
    *,
    device_class: str | None = None,
) -> None:
    """Create a *registered* zombie (entity-registry entry exists).

    A registry entry is created if missing so the entity counts as a real
    zombie. Entities without a registry entry are reported separately as
    unregistered since #98 (see _make_unregistered).
    """
    entity_registry = er.async_get(hass)
    if entity_registry.async_get(entity_id) is None:
        domain, object_id = entity_id.split(".", 1)
        entity_registry.async_get_or_create(
            domain,
            "test_platform",
            f"uid_{entity_id}",
            suggested_object_id=object_id,
        )
    _set_unavailable(hass, entity_id, age_minutes, device_class)


def _make_unregistered(
    hass: HomeAssistant,
    entity_id: str,
    age_minutes: int = 30,
    *,
    device_class: str | None = None,
) -> None:
    """Create an *unregistered* entity: state without a registry entry (#98).

    Valid HA entities such as YAML-defined templates, Utility Meter or
    Riemann Sum integrators have no registry entry; they must not count as
    zombies and must not affect the score.
    """
    _set_unavailable(hass, entity_id, age_minutes, device_class)


def _coordinator_with_boot_age(
    hass: HomeAssistant,
    entry: MockConfigEntry,
    boot_age_minutes: int = 60,
) -> HaghsDataUpdateCoordinator:
    """Create a coordinator with a boot-time baseline N minutes in the past.

    By default we simulate "HA booted an hour ago" so any state with
    last_changed in the last hour is treated as post-boot and the natural
    15-minute grace period applies.
    """
    hass.data.setdefault(DOMAIN, {})[DATA_BOOT_TIME] = dt_util.utcnow() - timedelta(
        minutes=boot_age_minutes
    )
    return HaghsDataUpdateCoordinator(hass, entry)


# ============================================================================
# Denominator semantics (#9)
# ============================================================================


async def test_denominator_uses_zombie_domains_only(hass: HomeAssistant) -> None:
    """Ratio is computed against the entities outside ZOMBIE_EXCLUDED_DOMAINS, not total states.

    Pre-fix: 1 zombie / 56 total states ≈ 1.8 % → p_zombie ≈ 13.
    Post-fix: 1 zombie / 6 zombie-domain sensors ≈ 16.7 % → p_zombie capped at 20.
    """
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(5):
        hass.states.async_set(f"sensor.healthy_{i}", "100")
    _make_zombie(hass, "sensor.zombie_one")
    for i in range(50):
        hass.states.async_set(f"automation.test_{i}", "on")

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1
    assert p_zombie == 20


async def test_denominator_zero_when_no_zombie_domain_states(
    hass: HomeAssistant,
) -> None:
    """An instance with no entities outside ZOMBIE_EXCLUDED_DOMAINS yields p_zombie = 0."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(20):
        hass.states.async_set(f"automation.x_{i}", "on")
    for i in range(10):
        hass.states.async_set(f"script.y_{i}", "off")

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0


async def test_denominator_ignores_non_zombie_domains(hass: HomeAssistant) -> None:
    """Adding many non-zombie-domain states does not lower the penalty."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(10):
        hass.states.async_set(f"sensor.ok_{i}", "100")
    _make_zombie(hass, "sensor.zombie_one")
    _make_zombie(hass, "sensor.zombie_two")

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie_baseline, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 2
    # Ratio = 2 / 12 ≈ 16.7 % → ceil(16.7 * 7) = 117 → capped at 20.
    assert p_zombie_baseline == 20

    # Inflate the instance with 200 non-zombie-domain entities.
    for i in range(200):
        hass.states.async_set(f"automation.bulk_{i}", "on")
    _zombie_list, p_zombie_after, _zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert p_zombie_after == p_zombie_baseline


# ============================================================================
# Grace periods (#10 + existing 15-minute window)
# ============================================================================


async def test_grace_period_still_active(hass: HomeAssistant) -> None:
    """Entities unavailable for less than 5 minutes are still ignored."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(5):
        hass.states.async_set(f"sensor.healthy_{i}", "100")
    _make_zombie(hass, "sensor.recent", age_minutes=2)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0


async def test_restart_grace_skips_recently_restored_state(
    hass: HomeAssistant,
) -> None:
    """A 2-hour-old last_changed is ignored within 5 min of HA boot.

    Reproduces #10: after a restart, last_changed is restored from the
    recorder and predates the boot. Without this fix the entity would be
    flagged as a zombie immediately.
    """
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(5):
        hass.states.async_set(f"sensor.healthy_{i}", "100")
    _make_zombie(hass, "sensor.restored", age_minutes=120)

    coordinator = _coordinator_with_boot_age(hass, entry, boot_age_minutes=2)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0


async def test_restart_grace_releases_after_15_minutes(hass: HomeAssistant) -> None:
    """After 5 min post-boot, restored zombies are flagged again."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(5):
        hass.states.async_set(f"sensor.healthy_{i}", "100")
    _make_zombie(hass, "sensor.restored", age_minutes=120)

    coordinator = _coordinator_with_boot_age(hass, entry, boot_age_minutes=30)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1
    assert p_zombie > 0


async def test_post_boot_grace_uses_last_changed(hass: HomeAssistant) -> None:
    """For entities that went unavailable after boot, last_changed wins."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(5):
        hass.states.async_set(f"sensor.healthy_{i}", "100")
    # HA booted 60 min ago, sensor went unavailable 5 min ago. Effective
    # baseline is the (newer) last_changed, so the standard grace applies.
    _make_zombie(hass, "sensor.recent_after_boot", age_minutes=2)

    coordinator = _coordinator_with_boot_age(hass, entry, boot_age_minutes=60)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0


# ============================================================================
# Registry-race fix (#13)
# ============================================================================


async def test_zombies_skipped_during_startup(hass: HomeAssistant) -> None:
    """During HA startup, zombie detection returns empty even with matches."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(3):
        hass.states.async_set(f"sensor.healthy_{i}", "100")
    _make_zombie(hass, "sensor.battery", age_minutes=60)

    hass.set_state(CoreState.starting)
    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0
    assert coordinator._registries_ready is False


async def test_zombies_detected_after_started_event(hass: HomeAssistant) -> None:
    """After EVENT_HOMEASSISTANT_STARTED fires, zombie detection resumes."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(3):
        hass.states.async_set(f"sensor.healthy_{i}", "100")
    _make_zombie(hass, "sensor.battery", age_minutes=60)

    hass.set_state(CoreState.starting)
    coordinator = _coordinator_with_boot_age(hass, entry)

    _zombie_list, _p, count_pre, _per_domain, *_ = coordinator._calc_zombies()
    assert count_pre == 0

    hass.set_state(CoreState.running)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STARTED)
    await hass.async_block_till_done()

    assert coordinator._registries_ready is True
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()
    assert zombie_count == 1
    assert p_zombie > 0
    assert coordinator.data["zombie_count"] == 1, "calculated at the start, not one interval later"
    await coordinator.async_shutdown()


async def test_registries_ready_immediately_when_already_running(
    hass: HomeAssistant,
) -> None:
    """If HA is already running at coordinator init, no listener is needed."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    # The hass fixture is in CoreState.running by default.
    coordinator = _coordinator_with_boot_age(hass, entry)

    assert coordinator._registries_ready is True


# ============================================================================
# Unregistered entities (#98)
# ============================================================================


async def test_unregistered_entity_not_counted_as_zombie(
    hass: HomeAssistant,
) -> None:
    """An entity without a registry entry is reported separately (#98).

    YAML-defined entities (templates, Utility Meter, Riemann Sum, ...) are
    valid HA entities without a registry entry. They must not count as
    zombies and must not reduce the score.
    """
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_unregistered(hass, "sensor.ghost", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    (
        zombie_list,
        p_zombie,
        zombie_count,
        zombie_per_domain,
        unregistered_list,
        unregistered_count,
        unregistered_per_domain,
        _zombie_per_integration,
        _zombie_since,
        _zombie_per_reason,
        _zombie_reasons,
    ) = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0
    assert zombie_list == []
    assert zombie_per_domain == {}
    assert unregistered_count == 1
    assert unregistered_list == ["sensor.ghost"]
    assert unregistered_per_domain == {"sensor": 1}


async def test_registered_zombie_counted_with_plain_id(hass: HomeAssistant) -> None:
    """A registered entity is a real zombie and keeps its plain id."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.real", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    (
        zombie_list,
        _p,
        zombie_count,
        _per_domain,
        _u_list,
        unregistered_count,
        _u_pd,
        _z_pi,
        _z_since,
        _z_pr,
        _z_r,
    ) = coordinator._calc_zombies()

    assert zombie_count == 1
    assert zombie_list == ["sensor.real"]
    assert unregistered_count == 0


async def test_unregistered_ignored_by_pattern(hass: HomeAssistant) -> None:
    """Ignore patterns also exclude unregistered entities."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_IGNORE_PATTERNS: ["sensor.ghost_*"]},
    )
    entry.add_to_hass(hass)

    _make_unregistered(hass, "sensor.ghost_one", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _z_list, _p, _z_count, _z_pd, u_list, u_count, _u_pd, _z_pi, _z_since, _z_pr, _z_r = (
        coordinator._calc_zombies()
    )

    assert u_count == 0
    assert u_list == []


async def test_unregistered_per_domain_breakdown(hass: HomeAssistant) -> None:
    """Unregistered entities are grouped per domain, separate from zombies."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_unregistered(hass, "sensor.u_one", age_minutes=60)
    _make_unregistered(hass, "sensor.u_two", age_minutes=60)
    _make_unregistered(hass, "lock.u_three", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _z_list, _p, _z_count, z_pd, _u_list, u_count, u_pd, _z_pi, _z_since, _z_pr, _z_r = (
        coordinator._calc_zombies()
    )

    assert u_count == 3
    assert u_pd == {"sensor": 2, "lock": 1}
    assert z_pd == {}


async def test_mixed_zombie_and_unregistered_classified_separately(
    hass: HomeAssistant,
) -> None:
    """Zombies and unregistered entities land in their own buckets."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.real_zombie", age_minutes=60)
    _make_unregistered(hass, "sensor.yaml_entity", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    z_list, p_zombie, z_count, z_pd, u_list, u_count, u_pd, _z_pi, _z_since, _z_pr, _z_r = (
        coordinator._calc_zombies()
    )

    assert z_count == 1
    assert z_list == ["sensor.real_zombie"]
    assert z_pd == {"sensor": 1}
    assert p_zombie > 0
    assert u_count == 1
    assert u_list == ["sensor.yaml_entity"]
    assert u_pd == {"sensor": 1}


async def test_unregistered_list_capped_but_count_is_full(
    hass: HomeAssistant,
) -> None:
    """unregistered_entities is capped; the count stays full."""
    from custom_components.haghs.const import UNREGISTERED_LIST_CAP

    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(UNREGISTERED_LIST_CAP + 3):
        _make_unregistered(hass, f"sensor.u_bulk_{i}", age_minutes=30)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _z_list, _p, _z_count, _z_pd, u_list, u_count, _u_pd, _z_pi, _z_since, _z_pr, _z_r = (
        coordinator._calc_zombies()
    )

    assert len(u_list) == UNREGISTERED_LIST_CAP
    assert u_count == UNREGISTERED_LIST_CAP + 3


async def test_unregistered_warning_logged_once_per_entity(hass: HomeAssistant, caplog) -> None:
    """The 'unregistered entity' warning is emitted at most once per id."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_unregistered(hass, "sensor.ghost_one", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)

    with caplog.at_level("WARNING"):
        coordinator._calc_zombies()
        coordinator._calc_zombies()
        coordinator._calc_zombies()

    occurrences = caplog.text.count("Detected unregistered entity")
    assert occurrences == 1


async def test_unregistered_warning_logged_per_distinct_entity(hass: HomeAssistant, caplog) -> None:
    """Distinct unregistered entities each produce one warning."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_unregistered(hass, "sensor.ghost_a", age_minutes=60)
    _make_unregistered(hass, "sensor.ghost_b", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)

    with caplog.at_level("WARNING"):
        coordinator._calc_zombies()

    assert "sensor.ghost_a" in caplog.text
    assert "sensor.ghost_b" in caplog.text


# ============================================================================
# Pattern-based ignore (#64)
# ============================================================================


def test_compile_patterns_returns_empty_for_none_or_empty() -> None:
    """An absent or empty pattern list compiles to an empty list."""
    assert compile_patterns(None) == []
    assert compile_patterns([]) == []
    assert compile_patterns([""]) == []


def test_compile_patterns_translates_glob() -> None:
    """Valid glob patterns compile to regex objects that match entity ids."""
    compiled = compile_patterns(["sensor.docker_*", "binary_sensor.test_?"])
    assert len(compiled) == 2
    assert compiled[0].regex.match("sensor.docker_cpu")
    assert compiled[0].regex.match("sensor.docker_mem")
    assert not compiled[0].regex.match("sensor.other_cpu")
    assert compiled[1].regex.match("binary_sensor.test_1")
    assert not compiled[1].regex.match("binary_sensor.test_12")


async def test_pattern_match_excludes_zombie(hass: HomeAssistant) -> None:
    """An entity matching a configured glob is not counted as a zombie."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_IGNORE_PATTERNS: ["sensor.docker_*"]},
    )
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.docker_cpu", age_minutes=60)
    _make_zombie(hass, "sensor.docker_mem", age_minutes=60)
    _make_zombie(hass, "sensor.other", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1
    assert zombie_list == ["sensor.other"]


async def test_pattern_match_excludes_registered_entity(hass: HomeAssistant) -> None:
    """Patterns also work for registered entities (no label needed)."""
    entity_registry = er.async_get(hass)
    entity_registry.async_get_or_create(
        "sensor", "docker_platform", "unique_1", suggested_object_id="docker_cpu"
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_IGNORE_PATTERNS: ["sensor.docker_*"]},
    )
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.docker_cpu", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0


async def test_label_and_pattern_combined(hass: HomeAssistant) -> None:
    """Label + pattern are evaluated together; either match excludes."""
    entity_registry = er.async_get(hass)
    label_entry = entity_registry.async_get_or_create(
        "sensor", "p", "labelled", suggested_object_id="labelled"
    )
    entity_registry.async_update_entity(
        label_entry.entity_id, labels=make_labels(hass, "haghs_ignore")
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_IGNORE_LABELS: ["haghs_ignore"],
            CONF_IGNORE_PATTERNS: ["sensor.torque_*"],
        },
    )
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.labelled", age_minutes=60)
    _make_zombie(hass, "sensor.torque_speed", age_minutes=60)
    _make_zombie(hass, "sensor.real", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1
    assert zombie_list == ["sensor.real"]


# ============================================================================
# hass.data persistence
# ============================================================================


async def test_boot_time_persists_across_coordinator_reloads(
    hass: HomeAssistant,
) -> None:
    """Reloading the integration must not reset the boot-time baseline."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    first = HaghsDataUpdateCoordinator(hass, entry)
    second = HaghsDataUpdateCoordinator(hass, entry)

    assert first.boot_time == second.boot_time
    assert hass.data[DOMAIN][DATA_BOOT_TIME] == first.boot_time


# ============================================================================
# Battery grace (#62)
# ============================================================================


async def test_battery_zombie_within_60min_window_skipped(
    hass: HomeAssistant,
) -> None:
    """A battery-class sensor unavailable for 30 min is still inside its grace.

    Reproduces #62: Zigbee/Homematic battery devices often re-poll on a
    multi-minute cycle, so the standard 5 min window flagged them as zombies.
    """
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.battery_30m", age_minutes=30, device_class="battery")

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0


async def test_battery_zombie_after_60min_window_counted(
    hass: HomeAssistant,
) -> None:
    """After the extended battery window expires, the entity is flagged."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.battery_61m", age_minutes=61, device_class="battery")

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1
    assert p_zombie > 0


async def test_non_battery_zombie_still_uses_15min_window(
    hass: HomeAssistant,
) -> None:
    """The extended window applies only to device_class=battery."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.temp_30m", age_minutes=30, device_class="temperature")

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1
    assert p_zombie > 0


# ============================================================================
# Disabled entity exclusion (community feedback)
# ============================================================================


async def test_disabled_entity_is_not_a_zombie(hass: HomeAssistant) -> None:
    """An entity disabled via the registry is excluded without needing a label.

    Reproduces the community report: disabling an entity in
    'Settings > Devices & Services' should be enough; users should not
    have to also add the haghs_ignore label.
    """
    entity_registry = er.async_get(hass)
    entry_obj = entity_registry.async_get_or_create(
        "sensor",
        "test_platform",
        "unique_disabled",
        suggested_object_id="disabled_sensor",
    )
    entity_registry.async_update_entity(
        entry_obj.entity_id,
        disabled_by=er.RegistryEntryDisabler.USER,
    )

    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, entry_obj.entity_id, age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0


async def test_hidden_entity_is_still_tracked(hass: HomeAssistant) -> None:
    """hidden_by is intentionally NOT an ignore signal — only disabled_by is."""
    entity_registry = er.async_get(hass)
    entry_obj = entity_registry.async_get_or_create(
        "sensor",
        "test_platform",
        "unique_hidden",
        suggested_object_id="hidden_sensor",
    )
    entity_registry.async_update_entity(
        entry_obj.entity_id,
        hidden_by=er.RegistryEntryHider.USER,
    )

    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, entry_obj.entity_id, age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p_zombie, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1


# ============================================================================
# Multi-label support (Phase A)
# ============================================================================


async def test_multiple_ignore_labels_match_any(hass: HomeAssistant) -> None:
    """An entity carrying any of the configured ignore labels is excluded."""
    entity_registry = er.async_get(hass)
    labelled_a = entity_registry.async_get_or_create(
        "sensor", "p", "ml_a", suggested_object_id="ml_a"
    )
    entity_registry.async_update_entity(
        labelled_a.entity_id, labels=make_labels(hass, "haghs_ignore")
    )
    labelled_b = entity_registry.async_get_or_create(
        "sensor", "p", "ml_b", suggested_object_id="ml_b"
    )
    entity_registry.async_update_entity(labelled_b.entity_id, labels=make_labels(hass, "vacation"))

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={CONF_IGNORE_LABELS: ["haghs_ignore", "vacation"]},
    )
    entry.add_to_hass(hass)

    _make_zombie(hass, labelled_a.entity_id, age_minutes=60)
    _make_zombie(hass, labelled_b.entity_id, age_minutes=60)
    _make_zombie(hass, "sensor.real", age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1
    assert zombie_list == ["sensor.real"]


async def test_empty_ignore_labels_list_acts_as_no_label(
    hass: HomeAssistant,
) -> None:
    """An empty ignore_labels list does not exclude anything."""
    entity_registry = er.async_get(hass)
    labelled = entity_registry.async_get_or_create(
        "sensor", "p", "ml_empty", suggested_object_id="labelled"
    )
    entity_registry.async_update_entity(
        labelled.entity_id, labels=make_labels(hass, "haghs_ignore")
    )

    entry = MockConfigEntry(domain=DOMAIN, data={CONF_IGNORE_LABELS: []})
    entry.add_to_hass(hass)

    _make_zombie(hass, labelled.entity_id, age_minutes=60)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1


# ============================================================================
# Domain coverage + per-domain breakdown + cap (Z2M expansion)
# ============================================================================


async def test_newly_included_domains_are_detected(hass: HomeAssistant) -> None:
    """Entities in domains added during the Z2M expansion become zombies."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, "cover.living_room_blinds", age_minutes=30)
    _make_zombie(hass, "lock.front_door", age_minutes=30)
    _make_zombie(hass, "select.fan_mode", age_minutes=30)
    _make_zombie(hass, "number.target_temperature", age_minutes=30)
    _make_zombie(hass, "valve.garden_irrigation", age_minutes=30)
    _make_zombie(hass, "humidifier.bedroom", age_minutes=30)
    _make_zombie(hass, "siren.alarm", age_minutes=30)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 7
    assert per_domain == {
        "cover": 1,
        "lock": 1,
        "select": 1,
        "number": 1,
        "valve": 1,
        "humidifier": 1,
        "siren": 1,
    }


async def test_button_unknown_state_is_never_a_zombie(hass: HomeAssistant) -> None:
    """Buttons default to state=unknown and must not be flagged as zombies.

    Regression guard: if someone adds `button` to the domains where unknown
    counts (ZOMBIE_UNKNOWN_DOMAINS), every freshly-installed Zigbee/MQTT
    button would become a false positive. Since variant B an unavailable
    button counts, so the state here is the button's default, unknown.
    """
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    _make_zombie(hass, "button.unpressed_zigbee_button", age_minutes=60)
    hass.states.async_set("button.unpressed_zigbee_button", STATE_UNKNOWN)
    hass.states.get("button.unpressed_zigbee_button").last_changed = dt_util.utcnow() - timedelta(
        minutes=60
    )

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, p_zombie, zombie_count, per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0
    assert p_zombie == 0
    assert per_domain == {}


async def test_zombie_list_capped_but_count_and_per_domain_are_full(
    hass: HomeAssistant,
) -> None:
    """zombie_entities is capped at ZOMBIE_LIST_CAP; count + per_domain are not."""
    from custom_components.haghs.const import ZOMBIE_LIST_CAP

    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(ZOMBIE_LIST_CAP + 25):
        _make_zombie(hass, f"sensor.bulk_{i}", age_minutes=30)

    coordinator = _coordinator_with_boot_age(hass, entry)
    zombie_list, _p, zombie_count, per_domain, *_ = coordinator._calc_zombies()

    assert len(zombie_list) == ZOMBIE_LIST_CAP
    assert zombie_count == ZOMBIE_LIST_CAP + 25
    assert per_domain == {"sensor": ZOMBIE_LIST_CAP + 25}


async def test_per_domain_only_counts_actual_zombies(hass: HomeAssistant) -> None:
    """Healthy entities and entities still inside the grace window do not count."""
    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)

    for i in range(3):
        hass.states.async_set(f"cover.healthy_{i}", "open")
    _make_zombie(hass, "cover.recent", age_minutes=2)
    _make_zombie(hass, "cover.gone", age_minutes=30)
    _make_zombie(hass, "lock.also_gone", age_minutes=30)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 2
    assert per_domain == {"cover": 1, "lock": 1}


# ============================================================================
# Configurable grace periods
# ============================================================================


async def test_custom_zombie_grace_minutes_shortens_window(
    hass: HomeAssistant,
) -> None:
    """A user-set 5-minute zombie grace flags a 10-min-old zombie."""
    from custom_components.haghs.const import CONF_ZOMBIE_GRACE_MINUTES

    entry = MockConfigEntry(domain=DOMAIN, data={CONF_ZOMBIE_GRACE_MINUTES: 5})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.aggressive", age_minutes=10)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 1


async def test_custom_zombie_grace_minutes_extends_window(
    hass: HomeAssistant,
) -> None:
    """A user-set 30-minute zombie grace skips a 20-min-old zombie."""
    from custom_components.haghs.const import CONF_ZOMBIE_GRACE_MINUTES

    entry = MockConfigEntry(domain=DOMAIN, data={CONF_ZOMBIE_GRACE_MINUTES: 30})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.tolerant", age_minutes=20)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    assert zombie_count == 0


async def test_custom_battery_grace_minutes_used_for_battery_class(
    hass: HomeAssistant,
) -> None:
    """The battery grace knob applies to device_class=battery only."""
    from custom_components.haghs.const import CONF_BATTERY_GRACE_MINUTES

    entry = MockConfigEntry(domain=DOMAIN, data={CONF_BATTERY_GRACE_MINUTES: 120})
    entry.add_to_hass(hass)

    _make_zombie(hass, "sensor.battery_90m", age_minutes=90, device_class="battery")
    _make_zombie(hass, "sensor.normal_90m", age_minutes=90)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    # Battery sensor still inside its custom 120 min window; normal sensor
    # passes the default 5 min window and is flagged.
    assert zombie_count == 1


async def test_default_grace_values_match_constants(
    hass: HomeAssistant,
) -> None:
    """A coordinator with no overrides uses the documented default windows."""
    from custom_components.haghs.const import (
        DEFAULT_BATTERY_GRACE_MINUTES,
        DEFAULT_ZOMBIE_GRACE_MINUTES,
    )

    entry = MockConfigEntry(domain=DOMAIN, data={})
    entry.add_to_hass(hass)
    coordinator = _coordinator_with_boot_age(hass, entry)

    assert coordinator._zombie_grace_seconds == DEFAULT_ZOMBIE_GRACE_MINUTES * 60
    assert coordinator._battery_grace_seconds == DEFAULT_BATTERY_GRACE_MINUTES * 60


async def test_battery_grace_can_be_set_below_zombie_grace(
    hass: HomeAssistant,
) -> None:
    """Option C: both knobs are independent. Battery < zombie is allowed."""
    from custom_components.haghs.const import (
        CONF_BATTERY_GRACE_MINUTES,
        CONF_ZOMBIE_GRACE_MINUTES,
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        data={
            CONF_ZOMBIE_GRACE_MINUTES: 60,
            CONF_BATTERY_GRACE_MINUTES: 10,
        },
    )
    entry.add_to_hass(hass)

    # 30 minutes is past battery (10) but inside zombie (60).
    _make_zombie(hass, "sensor.battery_30m", age_minutes=30, device_class="battery")
    _make_zombie(hass, "sensor.normal_30m", age_minutes=30)

    coordinator = _coordinator_with_boot_age(hass, entry)
    _zombie_list, _p, zombie_count, _per_domain, *_ = coordinator._calc_zombies()

    # Only the battery sensor: 30 > 10, while normal sensor is still inside
    # its 60 min window.
    assert zombie_count == 1


async def test_area_ignore_zombie_results_follow_effective_area(hass: HomeAssistant) -> None:
    """Keep an own-area control on the same device and observe label changes."""
    label = lr.async_get(hass).async_create("Zombie area exclusion")
    assert label.label_id != label.name
    areas = ar.async_get(hass)
    ignored = areas.async_create("Zombie ignored room", labels={label.label_id})
    control = areas.async_create("Zombie control room")
    entry = MockConfigEntry(domain=DOMAIN, data={CONF_IGNORE_LABELS: [label.label_id]})
    entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("test", "area_zombies")}
    )
    dr.async_get(hass).async_update_device(device.id, area_id=ignored.id)
    registry = er.async_get(hass)
    for object_id in ("area_zombie_ignored", "area_zombie_control"):
        registry.async_get_or_create(
            "sensor",
            "test_platform",
            object_id,
            suggested_object_id=object_id,
            device_id=device.id,
            original_name=object_id,
        )
        _make_zombie(hass, f"sensor.{object_id}", age_minutes=30)
    registry.async_update_entity("sensor.area_zombie_control", area_id=control.id)
    coord = _coordinator_with_boot_age(hass, entry)
    for labels, expected_ids, expected_count in (
        ({label.label_id}, ["sensor.area_zombie_control"], 1),
        (set(), ["sensor.area_zombie_control", "sensor.area_zombie_ignored"], 2),
        ({label.label_id}, ["sensor.area_zombie_control"], 1),
    ):
        areas.async_update(ignored.id, labels=labels)
        result = coord._calc_zombies()
        actual = (sorted(result[0]), result[2], result[3], result[4], result[5])
        expected = (expected_ids, expected_count, {"sensor": expected_count}, [], 0)
        assert actual == expected, f"actual={actual}, expected={expected}"
