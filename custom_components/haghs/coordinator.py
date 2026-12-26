"""HAGHS coordinator."""

from __future__ import annotations

import asyncio
import fnmatch
import logging
import os
import re
import shutil
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

import psutil
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import (
    EVENT_HOMEASSISTANT_STARTED,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    EntityCategory,
)
from homeassistant.core import CoreState, Event, HomeAssistant, State, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import (
    device_registry as dr,
)
from homeassistant.helpers import (
    entity_registry as er,
)
from homeassistant.helpers import (
    issue_registry as ir,
)
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.recorder import get_instance as get_recorder_instance
from homeassistant.helpers.storage import Store
from homeassistant.helpers.translation import async_get_translations
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from .const import (
    BACKUP_ADDON_ENTITY,
    BACKUP_LAST_SUCCESS_KEY,
    BACKUP_MAX_AGE_HOURS,
    BACKUP_MISSING_LEAD_DAYS,
    BACKUP_MISSING_STORE_VERSION,
    BACKUP_NEXT_KEY,
    BACKUP_PENALTY,
    BACKUP_PLATFORM,
    BACKUP_STARTUP_GRACE_MINUTES,
    CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    CONF_BACKUP_EXTERNAL_SENSOR,
    CONF_BACKUP_OUTSIDE_HA,
    CONF_BATTERY_GRACE_MINUTES,
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_CPU_SENSOR,
    CONF_DB_SENSOR,
    CONF_IGNORE_LABELS,
    CONF_IGNORE_PATTERNS,
    CONF_IGNORED_INTEGRATION_ENTRIES,
    CONF_RAM_SENSOR,
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STALE_WATCH_LABELS,
    CONF_STORAGE_TYPE,
    CONF_UPDATE_INTERVAL,
    CONF_ZOMBIE_GRACE_MINUTES,
    CONFIG_AUDIT_MAX_BONUS,
    CPU_RAM_SOURCE_NONE,
    CPU_RAM_SOURCE_PARTIAL,
    CPU_RAM_SOURCE_PSI,
    CPU_RAM_SOURCE_SENSORS,
    DATA_BACKUP_MISSING_LOADED,
    DATA_BACKUP_MISSING_SAVE_BLOCKED,
    DATA_BACKUP_MISSING_SINCE,
    DATA_BACKUP_MISSING_STORE,
    DATA_BACKUP_MISSING_UNREADABLE,
    DATA_BOOT_TIME,
    DATA_OUTAGES,
    DATA_UPDATE_FIRST_SEEN,
    DATA_UPDATE_FIRST_SEEN_LOADED,
    DATA_UPDATE_FIRST_SEEN_SAVE_BLOCKED,
    DATA_UPDATE_FIRST_SEEN_STORE,
    DATA_UPDATE_SEEN_VERSION,
    DEAD_DEVICE_LIST_CAP,
    DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS,
    DEFAULT_BATTERY_GRACE_MINUTES,
    DEFAULT_STALE_THRESHOLD_HOURS,
    DEFAULT_STORAGE_TYPE,
    DEFAULT_UPDATE_INTERVAL,
    DEFAULT_ZOMBIE_GRACE_MINUTES,
    DOMAIN,
    EMPTY_DEVICE_LIST_CAP,
    INTEGRATION_UNHEALTHY_LIST_CAP,
    REC_FLAG_KEYS,
    REC_TEMPLATES,
    RECORDER_GOOD_KEEP_DAYS,
    REPAIR_LIST_CAP,
    STALE_LIST_CAP,
    UNREGISTERED_LIST_CAP,
    UPDATE_FIRST_SEEN_NO_BACKUP_KEY,
    UPDATE_FIRST_SEEN_STORE_VERSION,
    UPDATE_GRACE_DAYS,
    ZOMBIE_LIST_CAP,
    ZOMBIE_REASONS,
    IssueIds,
    backup_missing_store_key,
    entry_issue_id,
    entry_store_key,
)
from .exclusions import Exclusion, ExclusionContext, IgnorePattern, exclusion_for
from .exclusions import parent_of as _parent_of
from .outages import Outage, Outages
from .pauses import Pauses
from .scoring import (
    AppTerms,
    Component,
    ScoreInputs,
    application_totals,
    global_score,
    hardware_score,
    integration_points,
    repair_penalty,
    stale_penalty,
    update_penalty,
    zombie_penalty,
)

if TYPE_CHECKING:  # type only; not needed at runtime
    from homeassistant.core import EventStateChangedData

_LOGGER = logging.getLogger(__name__)

# Failure-streak name of the CPU/RAM repair sync in ``_failed_informational`` (#217).
REPAIR_SYNC = "repair sync"
# Failure-streak name of the "no backup detected" repair sync (#254).
BACKUP_REPAIR_SYNC = "backup repair sync"

PLATFORMS: list[str] = ["sensor"]

# Size constants
_GB = 1024**3

# Timeout for each scoring sub-calculation (seconds).
PILLAR_TIMEOUT: float = 10.0
FIRST_SEEN_SAVE_DELAY = 10  # seconds; one write for a burst of changes
# Disabled without a user decision (#254): such a backup sensor is no source, not "switched off".
_NOT_BY_USER = (er.RegistryEntryDisabler.HASS, er.RegistryEntryDisabler.INTEGRATION)


def _disabled_not_by_user(hass: HomeAssistant, entity_entry: er.RegistryEntry | None) -> bool:
    """Whether Home Assistant or an integration disabled the entity, not the user (#254).

    An entity disabled through its device counts as the user's only when the user disabled the
    device; an integration may disable a device itself.
    """
    if entity_entry is None or entity_entry.disabled_by is None:
        return False
    if entity_entry.disabled_by in _NOT_BY_USER:
        return True
    if entity_entry.disabled_by is er.RegistryEntryDisabler.DEVICE:
        device = (
            dr.async_get(hass).async_get(entity_entry.device_id)
            if entity_entry.device_id is not None
            else None
        )
        return device is None or device.disabled_by is not dr.DeviceEntryDisabler.USER
    return False


# Default HA SQLite database filename
HA_DB_NAME = "home-assistant_v2.db"

# PSI (Pressure Stall Information) paths — Linux only
PSI_CPU_PATH = "/proc/pressure/cpu"
PSI_MEMORY_PATH = "/proc/pressure/memory"
PSI_IO_PATH = "/proc/pressure/io"

# Regex to extract 'some avg10=X.XX' from PSI files
_PSI_SOME_AVG10_RE = re.compile(r"some\s+avg10=(\d+\.?\d*)")

# Zombie detection by state (variant B, v2.6.0).
#
# `unavailable` is a zombie state in every domain except these: user logic
# (a broken automation, script or scene is a Home Assistant repair),
# HA-internal entities, helpers, groups (they mirror their members, a double
# count), Assist services and `update` (the update pillar covers it). The same
# domains stay out of the denominator. Two exceptions inside the counted domains:
# an unavailable button of a working device (`context_button`, #316) and a
# configuration entity reading `unknown` on one (`context_config_entity`, b6).
ZOMBIE_EXCLUDED_DOMAINS: frozenset[str] = frozenset(
    [
        "automation",
        "script",
        "scene",
        "person",
        "zone",
        "sun",
        "input_boolean",
        "input_button",
        "input_datetime",
        "input_number",
        "input_select",
        "input_text",
        "counter",
        "timer",
        "schedule",
        "group",
        "conversation",
        "ai_task",
        "stt",
        "tts",
        "wake_word",
        "update",
    ]
)

# `unknown` is a zombie state only in these device domains: once connected
# they always report a state. Elsewhere (sensor, binary_sensor, button,
# event, select, number, ...) `unknown` is a normal value: no reading yet,
# never pressed, no event since the start.
ZOMBIE_UNKNOWN_DOMAINS: frozenset[str] = frozenset(
    [
        "alarm_control_panel",
        "climate",
        "cover",
        "device_tracker",
        "fan",
        "humidifier",
        "lawn_mower",
        "light",
        "lock",
        "media_player",
        "remote",
        "siren",
        "switch",
        "vacuum",
        "valve",
        "water_heater",
    ]
)


def zombie_domain(domain: str) -> bool:
    """Whether entities of the domain can be zombies (and count in the zombie denominator)."""
    return domain not in ZOMBIE_EXCLUDED_DOMAINS


def zombie_state(domain: str, state: str) -> bool:
    """Whether the state is a zombie state in its domain (before grace, registry and ignore checks)."""
    if not zombie_domain(domain):
        return False
    if state == STATE_UNAVAILABLE:
        return True
    return state == STATE_UNKNOWN and domain in ZOMBIE_UNKNOWN_DOMAINS


# (device id, config entry id) of a device with a sibling of that integration entry that vouches for it
# (`devices_with_available_entity`, #316).
DeviceEntry = tuple[str, str]


def reports_a_reading(state: State) -> bool:
    """The entity reports a real reading (#316): neither `unavailable` nor `unknown`, and no connectivity
    binary_sensor reading `off` (both mean the device is offline)."""
    if state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
        return False
    return not (
        state.domain == "binary_sensor"
        and state.attributes.get("device_class") == "connectivity"
        and state.state == STATE_OFF
    )


def devices_with_available_entity(
    hass: HomeAssistant,
    ent_reg: er.EntityRegistry,
    recently_changed: Callable[[State], bool] | None = None,
) -> set[DeviceEntry]:
    """(device id, config entry id) of every device with an entity of that entry that vouches for it (#316).

    One pass over the state machine. A sibling vouches when it is a registered, enabled entity with a config entry,
    in a zombie domain (an `update` entity or a helper never does) but not a button (another context button says
    nothing about the device), and it either reports a real reading (`reports_a_reading`) or changed less than the
    regular zombie grace period ago (`recently_changed`, the coordinator's `_within_regular_grace`), so a short
    outage does not turn a long-unavailable context button into a zombie at once. Each sibling counts for its own
    entry only, so an entity another integration attached to the device (for example Battery Notes) does not count
    for the device's buttons. Ignored and hidden siblings count: the rule is about reachability, not about scoring.
    The same set serves configuration entities reading `unknown` (`context_config_entity`, b6): such an entity is no
    reading, so once its regular grace has passed it vouches neither for itself nor for another one of its device;
    inside that grace it vouches like any sibling that just changed (the short-outage window, at most the regular
    grace period).
    """
    found: set[DeviceEntry] = set()
    for state in hass.states.async_all():
        if not zombie_domain(state.domain) or state.domain == "button":
            continue
        if not reports_a_reading(state) and (
            recently_changed is None or not recently_changed(state)
        ):
            continue
        entry = ent_reg.async_get(state.entity_id)
        if (
            entry is None
            or entry.device_id is None
            or entry.config_entry_id is None
            or entry.disabled_by is not None
        ):
            continue
        found.add((entry.device_id, entry.config_entry_id))
    return found


def available_devices_once(
    hass: HomeAssistant,
    ent_reg: er.EntityRegistry,
    recently_changed: Callable[[State], bool] | None = None,
) -> Callable[[], set[DeviceEntry]]:
    """`devices_with_available_entity`, computed on the first call only and then reused.

    For one check run (a cycle, a snapshot, one preview): the pass runs only when an unavailable
    button or an `unknown` configuration entity with a device needs it (`context_entity`), and at
    most once.
    """
    cache: list[set[DeviceEntry]] = []

    def devices() -> set[DeviceEntry]:
        if not cache:
            cache.append(devices_with_available_entity(hass, ent_reg, recently_changed))
        return cache[0]

    return devices


def context_button(
    state: State,
    device_id: str | None,
    config_entry_id: str | None,
    available_devices: Collection[DeviceEntry] | Callable[[], Collection[DeviceEntry]],
) -> bool:
    """An unavailable button whose device still has a sibling of the same integration entry
    that vouches for it (`devices_with_available_entity`, #316): no zombie.

    Some integrations make a button unavailable on purpose while its action does not fit the
    device's current state (a litter box's Pause while no cycle runs). A button without a device
    or config entry, or whose device has no vouching sibling of its entry, stays a zombie.
    `available_devices` is the result of `devices_with_available_entity`, or a function returning
    it (`available_devices_once`; called only for an unavailable button with a device and entry).
    Buttons never vouch, so the button never vouches for its own device. The button still counts
    in the zombie denominator. A state Home Assistant only restored (`restored: True`, the
    integration no longer provides the button) is no context button: it stays a zombie with the
    reason "not provided".
    """
    if (
        state.domain != "button"
        or state.state != STATE_UNAVAILABLE
        or state.attributes.get("restored") is True
        or device_id is None
        or config_entry_id is None
    ):
        return False
    devices = available_devices() if callable(available_devices) else available_devices
    return (device_id, config_entry_id) in devices


def context_config_entity(
    state: State,
    entity_category: EntityCategory | None,
    device_id: str | None,
    config_entry_id: str | None,
    available_devices: Collection[DeviceEntry] | Callable[[], Collection[DeviceEntry]],
) -> bool:
    """A configuration entity (registry `entity_category` config) reading `unknown` whose device still has a
    sibling of the same integration entry that vouches for it (`devices_with_available_entity`, b6): no zombie.

    Some integrations leave a configuration switch of a working device `unknown` until it reports again (a
    speaker's crossfade toggle after a Home Assistant restart, while the speaker plays). Only `unknown`: an
    `unavailable` configuration entity stays a zombie (the integration cannot reach it). Only `config`:
    diagnostic and primary entities keep the domain rule. A configuration entity without a device or config
    entry, or whose device has no vouching sibling of its entry, stays a zombie. A state Home Assistant only
    restored (the integration no longer provides the entity) reads `unavailable` and so stays a zombie with the
    reason "not provided"; the `restored: True` check is a guard should such a state ever read `unknown`. It still
    counts in the zombie denominator. `available_devices` as in `context_button` (called only for such an entity
    with a device and entry).
    """
    if (
        entity_category != EntityCategory.CONFIG
        or state.state != STATE_UNKNOWN
        or state.attributes.get("restored") is True
        or device_id is None
        or config_entry_id is None
    ):
        return False
    devices = available_devices() if callable(available_devices) else available_devices
    return (device_id, config_entry_id) in devices


def context_entity(
    state: State,
    entity_entry: er.RegistryEntry | None,
    available_devices: Collection[DeviceEntry] | Callable[[], Collection[DeviceEntry]],
) -> bool:
    """A zombie state that is context of a working device, not a zombie: an unavailable button (`context_button`,
    #316) or a configuration entity reading `unknown` (`context_config_entity`, b6). The one check the sensor, the
    panel's zombie and Excluded lists and the actions' previews share; an entity without a registry entry is
    neither."""
    if entity_entry is None:
        return False
    return context_button(
        state, entity_entry.device_id, entity_entry.config_entry_id, available_devices
    ) or context_config_entity(
        state,
        entity_entry.entity_category,
        entity_entry.device_id,
        entity_entry.config_entry_id,
        available_devices,
    )


# Domains the dead-device check looks at (informational, no score impact).
#
# Selection rule: any domain whose entities represent a physical device or
# integration channel. Helpers (input_*, counter, timer), user-defined logic
# (automation, script, scene), HA-internal entities (person, zone, sun) and
# domains whose default state is `unknown` until first interaction (button,
# event) are left out. This was the zombie domain set before v2.6.0.
DEAD_DEVICE_DOMAINS: frozenset[str] = frozenset(
    [
        "alarm_control_panel",
        "binary_sensor",
        "camera",
        "climate",
        "cover",
        "device_tracker",
        "fan",
        "humidifier",
        "lawn_mower",
        "light",
        "lock",
        "media_player",
        "number",
        "remote",
        "select",
        "sensor",
        "siren",
        "switch",
        "text",
        "vacuum",
        "valve",
        "water_heater",
    ]
)


@dataclass
class _PsiData:
    """Pressure Stall Information (some avg10 values).

    None means the file could not be read (unsupported platform / old kernel).
    """

    cpu: float | None = None
    memory: float | None = None
    io: float | None = None

    @property
    def available(self) -> bool:
        """Return True if at least CPU and memory PSI data was read."""
        return self.cpu is not None and self.memory is not None


@dataclass
class _HardwareResult:
    """Result of the hardware pillar calculation."""

    hardware_score: float = 100.0
    cpu: float = 0.0
    ram: float = 0.0
    io: float = 0.0
    disk: float = 0.0
    disk_total: int = 0
    disk_free: int = 0
    p_cpu: int = 0
    p_ram: int = 0
    p_io: int = 0
    p_power: int = 0
    psi_available: bool = False
    cpu_used_psi: bool = False
    ram_used_psi: bool = False
    # #123: where CPU and RAM come from; "none"/"partial" means a value was not measured and left out.
    # None while the pillar has no measurement (neutral first result, hardware fallback).
    cpu_ram_source: str | None = None
    # What moved the pillar away from 100, for `score_deductions` (empty in the neutral result).
    deductions: list[dict[str, Any]] = field(default_factory=list)
    # The components the score was averaged from (the panel's gain engine; empty in the neutral result).
    components: tuple[Component, ...] = ()


def _points(value: float) -> int | float:
    """Points of one `score_deductions` entry: one decimal, a whole number without the decimal."""
    rounded = round(value, 1)
    return int(rounded) if rounded.is_integer() else rounded


def _skipped_version(attributes: Mapping[str, Any]) -> str | None:
    """The version the user skipped on an update entity (its ``skipped_version`` attribute), or None.

    Home Assistant keeps the attribute only while it equals ``latest_version`` (it clears it once a newer
    version is offered or the skipped one is installed) and then reports the entity as "off".
    """
    skipped = attributes.get("skipped_version")
    return skipped if skipped is None or isinstance(skipped, str) else str(skipped)


def _backup_missing_dates(since: str) -> tuple[str, str]:
    """The local dates of "no backup detected" (#254): since when, and from when it costs points."""
    seen = dt_util.parse_datetime(since)
    if seen is None:
        return since, since
    due = seen + timedelta(days=BACKUP_MISSING_LEAD_DAYS)
    return dt_util.as_local(seen).date().isoformat(), dt_util.as_local(due).date().isoformat()


def _deductions(pillar: str, entries: list[tuple[str, float, int | None]]) -> list[dict[str, Any]]:
    """The `score_deductions` entries of one pillar, in the given order, without entries of 0 points."""
    result: list[dict[str, Any]] = []
    for source, value, count in entries:
        points = _points(value)
        if points:
            result.append({"source": source, "pillar": pillar, "points": points, "count": count})
    return result


@dataclass
class _StaleResult:
    """Complete counts and bounded current reporting findings."""

    candidate_count: int = 0
    candidates: list[str] = field(default_factory=list)
    watch_count: int = 0
    watch_entities: list[str] = field(default_factory=list)
    penalty: int = 0


@dataclass
class _ApplicationResult:
    """Result of the application pillar calculation."""

    app_score: int = 100
    stale: _StaleResult = field(default_factory=_StaleResult)
    zombie_count: int = 0
    zombie_list: list[str] = field(default_factory=list)
    zombie_per_domain: dict[str, int] = field(default_factory=dict)
    zombie_per_integration: dict[str, int] = field(default_factory=dict)
    zombie_since: dict[str, str] = field(default_factory=dict)
    zombie_per_reason: dict[str, int] = field(default_factory=dict)
    zombie_reasons: dict[str, str] = field(default_factory=dict)
    unregistered_count: int = 0
    unregistered_list: list[str] = field(default_factory=list)
    unregistered_per_domain: dict[str, int] = field(default_factory=dict)
    db_mb: float = 0.0
    db_limit_mb: float = 1000.0
    update_count: int = 0
    pending_updates: list[str] = field(default_factory=list)
    config_bonus: int = 0
    p_backup: int = 0
    backup: _BackupResult = field(default_factory=lambda: _BackupResult())
    p_core_lag: int = 0
    # #256: Core is 3 or more months behind, but the Core update entity is ignored (label or pattern): no points.
    core_lag_ignored: bool = False
    # C-2: Core is 3 or more months behind, but the user skipped the offered version in Home Assistant
    # (skipped_version == latest_version): that version, no points.
    core_lag_skipped: str | None = None
    p_zombie: int = 0
    integration_unhealthy_count: int = 0
    integration_unhealthy_list: list[str] = field(default_factory=list)
    repair_count: int = 0
    repair_list: list[str] = field(default_factory=list)
    p_repairs: int = 0
    dead_device_count: int = 0
    dead_device_list: list[str] = field(default_factory=list)
    dead_device_ids: list[str] = field(default_factory=list)
    empty_device_count: int = 0
    empty_device_list: list[str] = field(default_factory=list)
    empty_device_ids: list[str] = field(default_factory=list)
    # What moved the pillar away from 100, for `score_deductions` (empty in the neutral result).
    deductions: list[dict[str, Any]] = field(default_factory=list)
    # The terms the score was computed from (the panel's gain engine; None in the neutral result).
    terms: AppTerms | None = None


@dataclass
class _BackupResult:
    """Backup Health (#218): penalty, where the signal comes from and why."""

    p_backup: int = 0
    source: str = "none"  # addon / core / both / external / none
    # ok / stale / not_configured / unknown / no_source / user_confirmed; "unavailable" only in
    # the neutral fallback of a failed application calculation
    status: str = "unavailable"
    last_success: str | None = None  # ISO 8601, built-in integration only
    age_hours: int | None = None
    max_age_hours: int | None = None
    unverified: bool = False  # no schedule, no source, or no successful backup known
    # No backup detected (#254): when HAGHS first saw it (ISO 8601); the deduction starts
    # BACKUP_MISSING_LEAD_DAYS later.
    missing_since: str | None = None
    missing_due: bool = False  # the deduction for "no backup detected" applies (not published)
    # The cause the built-in backups name (not_configured / unknown) for the recommendation; None
    # while starting or when the silence is not theirs (#254).
    reason: str | None = None
    # The external backup sensor (#254), None without the option.
    external_last_success: str | None = None
    external_age_hours: int | None = None
    external_max_age_hours: int | None = None


# A HAGHS config entry carries its coordinator as runtime_data (set in async_setup_entry).
type HaghsConfigEntry = ConfigEntry[HaghsDataUpdateCoordinator]

# The guarded score pillars (_safe_calc), in the order the fallback attribute and advice name them.
_PILLARS = ("hardware", "application")


class _RecLine(str):
    """One rendered recommendation line that remembers the template key it came from.

    A plain ``str`` everywhere else (comparisons, joining); ``key`` is the template key without the
    ``_one`` suffix. The `recommendations` text and the `recommendation_keys` list are both built from
    the same lines (_recommendation_attributes), so they cannot drift apart.
    """

    key: str

    def __new__(cls, key: str, text: str) -> _RecLine:
        # str() would turn anything into text ("None"); a broken translation must fail like joining it did.
        if not isinstance(text, str):
            raise TypeError(f"recommendation text for {key} is {type(text).__name__}, not str")
        line = super().__new__(cls, text)
        line.key = key
        return line


def _recommendation_attributes(lines: list[_RecLine]) -> dict[str, Any]:
    """The `recommendations` text (one line each) and the `recommendation_keys` in the same order."""
    return {
        "recommendations": "\n".join(lines),
        "recommendation_keys": [line.key for line in lines],
    }


@dataclass(frozen=True)
class _DeviceList:
    """Result of a device check: capped names, the full count, and ``ids`` in the same order as ``names``.

    The informational fallback is the empty result; the dashboard cards link each name through its id.
    """

    names: list[str] = field(default_factory=list)
    count: int = 0
    ids: list[str] = field(default_factory=list)

    @classmethod
    def from_pairs(cls, pairs: list[tuple[str, str]], count: int) -> _DeviceList:
        """Build the result from ``(name, device_id)`` pairs, already capped and sorted."""
        return cls([name for name, _ in pairs], count, [device_id for _, device_id in pairs])


def _device_entries(dev_reg: dr.DeviceRegistry) -> list[dr.DeviceEntry]:
    """All device entries without the deprecated mapping access of ``devices``.

    Newer HA versions yield the entries when ``devices`` is iterated and report its use
    as a mapping (``.values()``, lookups); older versions yield device ids, resolved here
    with ``async_get``.
    """
    entries = []
    for item in dev_reg.devices:
        entry = dev_reg.async_get(item) if isinstance(item, str) else item
        if entry is not None:
            entries.append(entry)
    return entries


def _device_config_entry_ids(device: dr.DeviceEntry) -> set[str]:
    """Config entries of a device across HA versions.

    Newer HA versions (2026.9 at the latest) give a device one config entry (``config_entry_id``); the old
    ``config_entries`` set is a deprecated shim there. Older versions only have the set.
    """
    if hasattr(device, "config_entry_id"):
        return {device.config_entry_id} if device.config_entry_id else set()
    legacy = device.config_entries  # deprecated-fallback: HA < 2026.9 has no config_entry_id
    return set(legacy or ())


def _parent_device_ids(dev_reg: dr.DeviceRegistry, devices: list[dr.DeviceEntry]) -> set[str]:
    """Ids of devices other devices hang off: ``via_device_id`` targets and parents of child devices.

    Child devices (HA 2026.11+) live in ``dev_reg.child_devices`` with ``parent_device_id``; older
    versions have no such collection, then only ``via_device_id`` counts, as before. A child device has
    no ``via_device_id``: HA logs a deprecation warning when an integration reads it (#214), so it is
    never read on children.
    """
    parents = {vid for d in devices if (vid := getattr(d, "via_device_id", None))}
    parents |= {
        pid for c in _child_device_entries(dev_reg) if (pid := getattr(c, "parent_device_id", None))
    }
    return parents


def _child_device_entries(dev_reg: dr.DeviceRegistry) -> list[Any]:
    """Child devices (HA 2026.11+, ``dev_reg.child_devices``); an empty list on older versions.

    Like ``devices`` in older versions, the collection may yield ids: they are resolved here.
    """
    children = []
    for item in getattr(dev_reg, "child_devices", ()) or ():
        child = dev_reg.async_get(item) if isinstance(item, str) else item
        if child is not None:
            children.append(child)
    return children


async def async_report_unreadable_first_seen_store(
    hass: HomeAssistant, entry_id: str, store_path: str, err: Exception
) -> bool:
    """Keep a copy of an unreadable first-seen store, warn once and raise the entry's repair.

    Returns whether a copy was kept; without one the caller must never overwrite the file.
    HAGHS's own repairs do not count in the score, and a failing repair never stops the caller
    (#217).
    """
    backup = f"{store_path}.unreadable.{dt_util.utcnow().strftime('%Y%m%dT%H%M%SZ')}"
    try:
        await hass.async_add_executor_job(shutil.copy2, store_path, backup)
    except OSError as copy_err:
        # One traceback shows both: the copy error, with the load error as its context.
        if copy_err.__context__ is None:
            copy_err.__context__ = err
        _LOGGER.warning(
            "HAGHS: Stored update first-seen times unreadable and no copy could be kept (%s);"
            " pending updates start a new 7-day window and saving is paused for this run (%s)",
            copy_err,
            store_path,
            exc_info=copy_err,
        )
        kept = False
        translation_key = UPDATE_FIRST_SEEN_NO_BACKUP_KEY
        placeholders = {"store_path": store_path}
    else:
        _LOGGER.warning(
            "HAGHS: Stored update first-seen times unreadable; pending updates start a new"
            " 7-day window; copy kept at %s",
            backup,
            exc_info=err,
        )
        kept = True
        translation_key = IssueIds.UPDATE_FIRST_SEEN_UNREADABLE
        placeholders = {"backup_path": backup}
    try:
        ir.async_create_issue(
            hass,
            DOMAIN,
            entry_issue_id(IssueIds.UPDATE_FIRST_SEEN_UNREADABLE, entry_id),
            is_fixable=True,
            is_persistent=True,
            severity=ir.IssueSeverity.WARNING,
            translation_key=translation_key,
            translation_placeholders=placeholders,
        )
    except Exception:
        # The repair is a notice only: its failure must not stop the update cycle (#217).
        _LOGGER.warning(
            "HAGHS: Could not raise the repair for the unreadable update first-seen times",
            exc_info=True,
        )
    return kept


def _is_composite(device: dr.DeviceEntry) -> bool:
    """A merged (composite) device or one split from it (HA 2026.10+); never on older versions."""
    return bool(
        getattr(device, "composite_device_id", None)
        or getattr(device, "has_composite_identifiers", False)
        or getattr(device, "is_composite_device", False)
    )


@dataclass
class _RecorderInfo:
    """Recorder configuration data — prepared for Phase 3 scoring."""

    keep_days: int | None = None
    entity_filter_active: bool = False
    available: bool = False


def _compile_patterns(raw: list[str] | None) -> list[re.Pattern[str]]:
    """Translate user-supplied glob patterns to compiled regex objects.

    Invalid patterns are dropped with a warning rather than raising — a single
    typo must not break zombie or update detection for the whole instance.
    """
    if not raw:
        return []
    compiled: list[re.Pattern[str]] = []
    for pattern in raw:
        if not pattern:
            continue
        try:
            compiled.append(re.compile(fnmatch.translate(pattern)))
        except re.error as err:
            # Defense-in-depth: fnmatch.translate escapes most malformed
            # glob input (e.g. unclosed character classes) so re.compile
            # rarely raises in practice, but we keep the guard in case
            # CPython's translation rules change in a future release.
            _LOGGER.warning(
                "HAGHS: Invalid ignore pattern %r (%s) — skipping",
                pattern,
                err,
            )
    return compiled


def _compile_pattern_list(raw: list[str] | None) -> list[IgnorePattern]:
    """The valid ignore patterns, each with the glob the user wrote (the panel shows it)."""
    return [
        IgnorePattern(glob, regex)
        for glob in raw or []
        if glob
        for regex in _compile_patterns([glob])
    ]


class HaghsDataUpdateCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Coordinator that calculates the Global Health Score."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        """Initialize the coordinator."""
        # Options take priority over data for runtime-configurable fields
        opts: dict = {**entry.data, **entry.options}

        interval_sec = int(opts.get(CONF_UPDATE_INTERVAL, DEFAULT_UPDATE_INTERVAL))
        super().__init__(
            hass,
            _LOGGER,
            name=DOMAIN,
            update_interval=timedelta(seconds=interval_sec),
        )
        self.cpu_id: str | None = opts.get(CONF_CPU_SENSOR)
        self.ram_id: str | None = opts.get(CONF_RAM_SENSOR)
        self._entry_id: str = entry.entry_id
        # Last state of the non-blocking "CPU/RAM not measured" repair (None: not set in this run yet).
        self._cpu_ram_issue: bool | None = None
        self.db_sensor_id: str | None = opts.get(CONF_DB_SENSOR) or None
        self.stale_threshold_hours: int = opts.get(
            CONF_STALE_THRESHOLD_HOURS, DEFAULT_STALE_THRESHOLD_HOURS
        )
        self.stale_watch_labels: set[str] = set(opts.get(CONF_STALE_WATCH_LABELS) or [])
        self._base_ignore_labels: list[str] = list(opts.get(CONF_IGNORE_LABELS) or [])
        self.ignore_labels: list[str] = list(self._base_ignore_labels)
        # Conditional ignore labels count only while this helper entity is "on".
        self._conditional_labels: list[str] = list(opts.get(CONF_CONDITIONAL_IGNORE_LABELS) or [])
        self._conditional_entity: str | None = opts.get(CONF_CONDITIONAL_IGNORE_ENTITY) or None
        self._conditional_active: bool = False
        # Informational checks whose failure was already warned about (warn once per failure streak).
        self._failed_informational: set[str] = set()
        self._ignored_integration_entries: set[str] = set(
            opts.get(CONF_IGNORED_INTEGRATION_ENTRIES) or []
        )
        # Entries counted as unhealthy in the last published result (_commit_cycle_facts): one of them keeps
        # counting while Home Assistant retries it (SETUP_IN_PROGRESS), so a cycle during a retry attempt does not
        # drop it.
        self._counted_integration_entries: set[str] = set()
        # "Off on purpose, until it is back" (v2.6): set in the panel, read before the first calculation.
        self.pauses = Pauses(hass, entry.entry_id)
        self._ignore_pattern_list: list[IgnorePattern] = _compile_pattern_list(
            opts.get(CONF_IGNORE_PATTERNS)
        )
        self._ignore_patterns: list[re.Pattern[str]] = [p.regex for p in self._ignore_pattern_list]
        self._storage_type: str = opts.get(CONF_STORAGE_TYPE, DEFAULT_STORAGE_TYPE)
        # Backup Health v2.6 (#254): backups made outside Home Assistant.
        self._backup_external: str | None = opts.get(CONF_BACKUP_EXTERNAL_SENSOR) or None
        self._backup_external_max_age_hours: int = (
            int(opts.get(CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS, DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS))
            * 24
        )
        self._backup_outside_ha: bool = bool(opts.get(CONF_BACKUP_OUTSIDE_HA, False))
        # The "no backup detected" time the repair shows; not synced yet after a (re)load, so the
        # first update creates or deletes it either way.
        self._backup_issue: str | None = None
        self._backup_issue_synced = False
        # The last time this coordinator saw ok, stale or confirmed: the start of "no backup detected".
        self._backup_confirmed_at: datetime | None = None
        self._backup_silent_from: datetime | None = None  # first cycle without a backup (#254)

        # Resolved recommendation templates for the configured language.
        # Empty until the first update cycle; the const.py defaults always
        # apply as the final fallback.
        self._rec_translations: dict[str, str] = {}
        # Pillars that fell back to their neutral result in the current update attempt; reset
        # only at the start of _async_update_data, filled only by _safe_calc, read only through
        # _pillar_failed and _failed_pillars.
        self._pillar_fallbacks: set[str] = set()

        # Grace windows are user-configurable in the Options Flow. Both
        # values are stored in minutes for friendlier UX, multiplied to
        # seconds here once at init so the hot path stays cheap.
        self._zombie_grace_seconds: int = (
            int(opts.get(CONF_ZOMBIE_GRACE_MINUTES, DEFAULT_ZOMBIE_GRACE_MINUTES)) * 60
        )
        self._battery_grace_seconds: int = (
            int(opts.get(CONF_BATTERY_GRACE_MINUTES, DEFAULT_BATTERY_GRACE_MINUTES)) * 60
        )

        # Paths for auto-detection (resolved once at init)
        self._db_path: str = hass.config.path(HA_DB_NAME)
        self._config_dir: str = hass.config.config_dir

        # Recorder info — populated on each update cycle (Phase 3 ready)
        self.recorder_info: _RecorderInfo = _RecorderInfo()

        # Boot-time baseline for zombie grace. Stored in hass.data so it
        # survives integration reloads and reflects the actual HA boot rather
        # than the latest reload. setdefault preserves an existing value.
        hass_data = hass.data.setdefault(DOMAIN, {})
        self._boot_time = hass_data.setdefault(DATA_BOOT_TIME, dt_util.utcnow())
        # What was missing before the restart goes on with its old time (v2.6.1).
        outages = hass_data.setdefault(DATA_OUTAGES, {})
        if entry.entry_id not in outages:
            outages[entry.entry_id] = Outages(hass, entry.entry_id)
        self._outages: Outages = outages[entry.entry_id]

        # First-seen timestamps for pending update entities (#26). Kept per
        # HAGHS config entry (#217) in hass.data, so they survive reloads of the
        # entry, and in the entry's own Store, so the grace window also
        # survives Home Assistant restarts (loaded once per run before the
        # first update, saved when an entry changes).
        self._update_first_seen: dict[str, datetime] = hass_data.setdefault(
            DATA_UPDATE_FIRST_SEEN, {}
        ).setdefault(entry.entry_id, {})
        self._update_seen_version: dict[str, str | None] = hass_data.setdefault(
            DATA_UPDATE_SEEN_VERSION, {}
        ).setdefault(entry.entry_id, {})
        # Set by every _calc_updates (#256): the Core lag of this cycle is ignored by label or pattern.
        self._core_lag_ignored = False
        # Set by every _calc_updates (C-2): the Core version the user skipped while Core lags 3 or more months.
        self._core_lag_skipped: str | None = None
        # Set by every _calc_zombies: the entities in the zombie domains (the zombie penalty's denominator).
        self._zombie_denominator = 0
        # The inputs of the last result, for the panel's gain engine; complete=False until a full cycle.
        self.score_inputs = ScoreInputs(complete=False)
        # The facts of the last result the panel shows in full (the attributes stay capped): every zombie with
        # since and reason, the zombie denominator, every pending update with whether it counts. Not in any
        # attribute or the recorder. Each attempt collects them in the _attempt_* fields; a result takes them over
        # (_commit_cycle_facts), so a failed attempt never mixes its lists with the kept result.
        self.cycle_zombies: dict[str, dict[str, str | None]] = {}
        self.cycle_zombie_denominator = 0
        self.cycle_updates: dict[str, bool] = {}
        # b6: when each pending update of the result that does not count yet starts to count (first seen +
        # UPDATE_GRACE_DAYS), taken with the same result as cycle_updates so the two never disagree (panel only).
        self.cycle_update_counts_from: dict[str, datetime] = {}
        # The failed integration entries the result counted (entry ID -> title, else domain), read with the count.
        self.cycle_failed_entries: dict[str, str] = {}
        # Whether the result's zombie detection waited for the start (the registries may be ready by now).
        self.cycle_zombies_deferred = False
        self._attempt_zombies_deferred = False
        # Which hardware components the result measured, and which pillars fell back (for the coverage tiles).
        self.cycle_measured: dict[str, bool] = {}
        self.cycle_fallbacks: frozenset[str] = frozenset()
        self._attempt_zombies: dict[str, dict[str, str | None]] = {}
        self._attempt_updates: dict[str, bool] = {}
        self._attempt_update_counts_from: dict[str, datetime] = {}
        self._attempt_failed_entries: dict[str, str] = {}
        # Counts every new result, so an open panel knows when to read again; and when it was computed.
        self.result_rev = 0
        self.result_at: datetime | None = None
        # When the cycle of the last complete result started (the panel history matches actions from there).
        self.result_started_at: datetime | None = None
        self._attempt_started_at: datetime | None = None
        # The hardware pillar of the result before it is rounded down for the attribute (the panel's formula line).
        self.result_hardware = 100.0
        # When "no backup detected" was first seen (#254), per entry and kept across reloads and restarts.
        self._backup_missing_since: dict[str, datetime] = hass_data.setdefault(
            DATA_BACKUP_MISSING_SINCE, {}
        )
        self._backup_missing_store: Store[dict[str, str]] = hass_data.setdefault(
            DATA_BACKUP_MISSING_STORE, {}
        ).setdefault(
            entry.entry_id,
            Store(hass, BACKUP_MISSING_STORE_VERSION, backup_missing_store_key(entry.entry_id)),
        )
        self._first_seen_store: Store[dict[str, dict[str, str | None]]] = hass_data.setdefault(
            DATA_UPDATE_FIRST_SEEN_STORE, {}
        ).setdefault(
            entry.entry_id,
            Store(hass, UPDATE_FIRST_SEEN_STORE_VERSION, entry_store_key(entry.entry_id)),
        )

        # Track unregistered entities (no entity-registry entry) so we warn
        # at most once per entity per coordinator instance instead of every
        # refresh.
        self._logged_unregistered_entities: set[str] = set()

        # Registry-race guard: if HAGHS first runs while HA is still in the
        # 'starting' state, the entity registry (and therefore label
        # assignments) may not yet be loaded from storage, which would cause
        # labelled-but-unavailable entities to be misreported as zombies on
        # the first refresh after boot.
        #
        # Use `state == CoreState.running` instead of `hass.is_running`, which
        # returns True for both `starting` and `running` and would defeat the
        # deferral during the startup window we actually care about (#13).
        self._registries_ready: bool = hass.state == CoreState.running
        if not self._registries_ready:
            hass.bus.async_listen_once(
                EVENT_HOMEASSISTANT_STARTED,
                self._async_registries_ready,
            )

    def _apply_conditional_labels(self) -> None:
        """Set the effective ignore labels for this cycle.

        The conditional labels join the configured ignore labels only while the
        helper entity is exactly "on". "off", "unavailable", "unknown" or a missing
        entity (deleted or renamed helper) leave them out, so nothing is hidden by an
        unknown state.
        """
        state = self.hass.states.get(self._conditional_entity) if self._conditional_entity else None
        self._conditional_active = bool(
            self._conditional_labels and state is not None and state.state == STATE_ON
        )
        extra = [
            label for label in self._conditional_labels if label not in self._base_ignore_labels
        ]
        self.ignore_labels = self._base_ignore_labels + (extra if self._conditional_active else [])

    @callback
    def async_track_conditional_entity(self) -> Callable[[], None]:
        """Refresh as soon as the helper entity changes; returns the unsubscribe callback."""
        if not (self._conditional_entity and self._conditional_labels):
            return lambda: None

        @callback
        def _changed(_event: Event[EventStateChangedData]) -> None:
            self.hass.async_create_task(self.async_request_refresh())

        return async_track_state_change_event(self.hass, [self._conditional_entity], _changed)

    @callback
    def _async_registries_ready(self, _event: Event) -> None:
        """Mark registries as loaded once HA finishes startup, and calculate at once: what was missing before the
        restart counts from here on, not up to one update interval later."""
        self._registries_ready = True
        self.hass.async_create_task(self.async_request_refresh(), "haghs first cycle after start")

    def _is_ignored(
        self,
        entity_id: str,
        entity_entry: er.RegistryEntry | None,
        labels: list[str] | None = None,
        *,
        pauses: bool = True,
    ) -> bool:
        """Return True if an entity should be excluded from health checks.

        Five exclusion sources, checked in cheapest-first order:
          1. Disabled in the entity registry (user clicked "Disable entity"
             or the integration disabled it). Clear user-intent signal that
             takes precedence over the other checks.
          2. Glob patterns on entity_id (no registry lookup required)
          3. Any of the configured ignore labels on the entity's registry entry
          4. Any of the configured ignore labels on the entity's device, or on
             that device's parent when it is a child device (#219)
          5. Any of the configured ignore labels on the effective entity area

        Note: ``hidden_by`` is intentionally not treated as ignore. Hidden
        entities are still functional; the user only hid them from
        auto-generated dashboards. To exclude them from HAGHS the user
        should disable the entity or apply one of the ignore labels.

        Multiple ignore labels can be configured. Toggling them on/off at
        runtime is done via the ``homeassistant.add_label_to_entity`` and
        ``homeassistant.remove_label_from_entity`` service actions provided by
        the Spook custom integration (Home Assistant itself has no label
        service), not via a HAGHS-specific service.

        ``labels`` replaces the active ignore labels (Backup Health #254 checks the
        configured ones without the conditional labels). ``pauses=False`` leaves the pauses out: Backup Health reads
        a paused backup sensor as before and the Core lag counts, so a pause never hides that backups are missing or
        that Home Assistant itself is outdated.
        """
        return self.exclusion_for(entity_id, entity_entry, labels, pauses=pauses) is not None

    def _counts_without_pause(self, entity_entry: er.RegistryEntry) -> bool | None:
        """Whether the entity would count without the pauses, so its reading can end one. An update entity says nothing
        about its device, and one the user ignores can have a value while the device is off, for example the time it was
        last seen. None: never; False: only a conditional label hides it now."""
        if not zombie_domain(entity_entry.domain):
            return None
        entity_id = entity_entry.entity_id
        if not self._is_ignored(entity_id, entity_entry, pauses=False):
            return True
        return (
            None if self._is_ignored(entity_id, entity_entry, self._base_ignore_labels) else False
        )

    def exclusion_for(
        self,
        entity_id: str,
        entity_entry: er.RegistryEntry | None,
        labels: list[str] | None = None,
        *,
        pauses: bool = True,
    ) -> Exclusion | None:
        """Why the entity is not counted (`exclusions.exclusion_for`), or None when it is.

        A pause (v2.6) comes last, and only for the active rules: a check with explicit ``labels`` asks what the user
        configured for good."""
        found = exclusion_for(self.hass, entity_id, entity_entry, self._exclusion_context(labels))
        if found is None and labels is None and pauses:
            pause = self.pauses.covering(entity_entry)
            if pause is not None:
                return Exclusion("paused", target_id=pause.target, extra={"pause": pause.kind})
        return found

    def _exclusion_context(self, labels: list[str] | None = None) -> ExclusionContext:
        """The labels and patterns of this cycle; explicit ``labels`` replace the active ignore labels."""
        if labels is not None:
            return ExclusionContext(labels=labels, patterns=self._ignore_pattern_list)
        conditional = (
            frozenset(set(self._conditional_labels) - set(self._base_ignore_labels))
            if self._conditional_active
            else frozenset()
        )
        return ExclusionContext(
            labels=self.ignore_labels,
            patterns=self._ignore_pattern_list,
            conditional=conditional,
            helper=self._conditional_entity,
        )

    # ------------------------------------------------------------------
    # Main update — orchestrates sub-calculations with safety net
    # ------------------------------------------------------------------

    async def _async_update_data(self) -> dict[str, Any]:
        """Fetch data and calculate the health score.

        Total safety net: no matter what fails, the update cycle must
        never raise (#103). On failure the last valid result is kept so
        the sensor never loses its value; on the very first update a
        neutral result is returned. Every failure is logged with a full
        traceback so silent stalls become diagnosable.
        """
        self._pillar_fallbacks.clear()
        self._attempt_started_at = dt_util.utcnow()
        try:
            self._apply_conditional_labels()
            return await self._async_update_data_inner()
        except Exception:
            _LOGGER.exception("HAGHS: update cycle failed — keeping last result")
            self.score_inputs = ScoreInputs(complete=False)
            self.result_rev += 1
            self.result_at = dt_util.utcnow()
            result = dict(self.data) if self.data else self._neutral_result()
            result.update(self._failure_attributes())
            result["update_cycle_failed"] = True
            result["rec_update_failed"] = True
            # Do not reuse failed result, flag or advice builders. Text lookup
            # and formatting may themselves be the cause of the outer failure.
            try:
                warnings = self._failure_recommendations()
                warnings.append(_RecLine("rec_update_failed", self._rec("rec_update_failed")))
                result.update(_recommendation_attributes(warnings))
            except Exception:
                pillars = result["pillar_fallbacks"]
                warnings = []
                if pillars:
                    warnings.append(
                        _RecLine(
                            "rec_pillar_fallback",
                            REC_TEMPLATES["rec_pillar_fallback"].format(
                                pillars=", ".join(
                                    REC_TEMPLATES[f"pillar_{name}"] for name in pillars
                                )
                            ),
                        )
                    )
                warnings.append(_RecLine("rec_update_failed", REC_TEMPLATES["rec_update_failed"]))
                result.update(_recommendation_attributes(warnings))
            return result

    async def _async_update_data_inner(self) -> dict[str, Any]:
        """Run the guarded sub-calculations and assemble the result.

        Each pillar runs in its own guarded coroutine.  On timeout or
        exception the affected pillar falls back to a neutral score
        (100 / no penalty) and a warning is logged.
        """
        await self._async_load_update_first_seen()
        await self._async_load_backup_missing()
        await self.pauses.async_load()
        await self._outages.async_load(reports_a_reading)
        if self._registries_ready:  # before that, nothing has a state yet that could say "back"
            self.pauses.end_returned(
                dt_util.utcnow(),
                self._zombie_grace_seconds,
                reports_a_reading,
                lambda state: zombie_state(state.domain, state.state),
                self._counts_without_pause,
                _device_config_entry_ids,
                self._ignored_integration_entries,
            )
        # Recorder info — read before app pillar so config audit can use it
        self.recorder_info = self._read_recorder_info()

        hw = await self._safe_calc(
            "hardware",
            self._async_calc_hardware(),
            _HardwareResult(),
        )
        self._sync_cpu_ram_issue(hw)

        app = await self._safe_calc(
            "application",
            self._async_calc_application(),
            _ApplicationResult(),
        )
        self._sync_backup_issue(app)

        self._rec_translations = await self._async_load_rec_translations()
        return self._build_result(hw, app)

    def _build_result(
        self,
        hw: _HardwareResult,
        app: _ApplicationResult,
    ) -> dict[str, Any]:
        """Assemble the final result dict from the two pillar results."""
        score = global_score(hw.hardware_score, app.app_score)

        advice = self._build_recommendations(hw, app)
        rec_flags = self._build_rec_flags(hw, app)

        result = {
            "global_score": score,
            "hardware_score": int(hw.hardware_score),
            "application_score": app.app_score,
            "score_deductions": hw.deductions + app.deductions,
            "zombie_count": app.zombie_count,
            "zombie_entities": app.zombie_list,
            "zombie_count_per_domain": app.zombie_per_domain,
            "zombie_count_per_integration": app.zombie_per_integration,
            "zombie_since": app.zombie_since,
            "zombie_count_per_reason": app.zombie_per_reason,
            "zombie_reasons": app.zombie_reasons,
            "unregistered_count": app.unregistered_count,
            "unregistered_entities": app.unregistered_list,
            "unregistered_count_per_domain": app.unregistered_per_domain,
            "dead_device_count": app.dead_device_count,
            "dead_devices": app.dead_device_list,
            "dead_device_ids": app.dead_device_ids,
            "empty_device_count": app.empty_device_count,
            "empty_devices": app.empty_device_list,
            "empty_device_ids": app.empty_device_ids,
            "backup_source": app.backup.source,
            "backup_status": app.backup.status,
            "backup_last_success": app.backup.last_success,
            "backup_age_hours": app.backup.age_hours,
            "backup_max_age_hours": app.backup.max_age_hours,
            "backup_missing_since": app.backup.missing_since,
            "backup_external_last_success": app.backup.external_last_success,
            "backup_external_age_hours": app.backup.external_age_hours,
            "backup_external_max_age_hours": app.backup.external_max_age_hours,
            "db_size_mb": round(app.db_mb, 1),
            "psi_available": hw.psi_available,
            "cpu_ram_source": hw.cpu_ram_source,
            "recorder_keep_days": self.recorder_info.keep_days,
            "recorder_filter_active": self.recorder_info.entity_filter_active,
            "conditional_ignore_active": self._conditional_active,
            "integration_unhealthy_count": app.integration_unhealthy_count,
            "integration_unhealthy_entries": app.integration_unhealthy_list,
            "config_audit_bonus": app.config_bonus,
            "repair_count": app.repair_count,
            "repairs": app.repair_list,
            "pending_updates": app.pending_updates,
            **_recommendation_attributes(
                advice or [_RecLine("rec_all_clear", self._rec("rec_all_clear"))]
            ),
            **self._failure_attributes(),
            **rec_flags,
            **self._stale_attributes(app.stale),
        }
        # The panel's view of this result, taken over only once the result is complete (a failure above keeps the
        # last result and its facts together).
        self.score_inputs = self._score_inputs(hw, app, score)
        self._commit_cycle_facts(applied=not self._pillar_failed("application"), hw=hw)
        self.result_hardware = hw.hardware_score
        self.result_rev += 1
        self.result_at = dt_util.utcnow()
        self.result_started_at = self._attempt_started_at
        return result

    def _stale_attributes(self, stale: _StaleResult) -> dict[str, Any]:
        """Expose current findings and the effective reporting threshold."""
        return {
            "stale_candidate_count": stale.candidate_count,
            "stale_candidates": stale.candidates,
            "stale_watch_count": stale.watch_count,
            "stale_watch_entities": stale.watch_entities,
            "stale_penalty": stale.penalty,
            "stale_threshold_hours": self.stale_threshold_hours,
        }

    def _score_inputs(
        self, hw: _HardwareResult, app: _ApplicationResult, score: int
    ) -> ScoreInputs:
        """The inputs of this result for the gain engine; incomplete when a pillar fell back, or when the inputs do
        not give this very score again (then no gain could be trusted)."""
        if (
            not hw.components
            or app.terms is None
            or self._pillar_fallbacks
            # Zombies deferred during the start: gains would leave them out. The attempt's own flag, not the
            # registries' state now: they may have become ready while this attempt ran (P1b review).
            or self._attempt_zombies_deferred
        ):
            return ScoreInputs(complete=False)
        inputs = ScoreInputs(components=hw.components, power_penalty=hw.p_power, app=app.terms)
        if (inputs.hardware, inputs.application, inputs.score) != (
            hw.hardware_score,
            app.app_score,
            score,
        ):
            _LOGGER.debug("HAGHS: score inputs do not reproduce the score; gains are not shown")
            return ScoreInputs(complete=False)
        return inputs

    def _commit_cycle_facts(self, *, applied: bool, hw: _HardwareResult | None = None) -> None:
        """The zombie, update and failed-entry lists of this attempt go with its result; none when the application pillar fell
        back or the result is the neutral one (the attributes show no zombies then either). Also the measured
        hardware components and the pillars that fell back."""
        self.cycle_measured = {c.name: c.measured for c in (hw.components if hw else ())}
        self.cycle_fallbacks = frozenset(self._pillar_fallbacks)
        if applied:
            self.cycle_zombies = self._attempt_zombies
            self.cycle_zombie_denominator = self._zombie_denominator
            self.cycle_updates = self._attempt_updates
            self.cycle_update_counts_from = self._attempt_update_counts_from
            self.cycle_failed_entries = self._attempt_failed_entries
            self.cycle_zombies_deferred = self._attempt_zombies_deferred
        else:
            self.cycle_zombies, self.cycle_zombie_denominator, self.cycle_updates = {}, 0, {}
            self.cycle_update_counts_from = {}
            self.cycle_failed_entries = {}
            self.cycle_zombies_deferred = False
        # What the next cycle carries over during a retry attempt: the entries this result counts (none when the
        # application pillar fell back, as the result counts none then).
        self._counted_integration_entries = set(self.cycle_failed_entries)

    def _pillar_failed(self, name: str) -> bool:
        """Whether *name* fell back to its neutral result in the current update attempt."""
        return name in self._pillar_fallbacks

    def _failed_pillars(self) -> list[str]:
        """The pillars that fell back in the current update attempt, in display order."""
        return [name for name in _PILLARS if self._pillar_failed(name)]

    def _failure_attributes(self) -> dict[str, Any]:
        """Describe only the pillar failures observed in this attempt."""
        pillars = self._failed_pillars()
        return {
            "pillar_fallback_count": len(pillars),
            "pillar_fallbacks": pillars,
            "update_cycle_failed": False,
            "rec_pillar_fallback": bool(pillars),
            "rec_update_failed": False,
        }

    def _failure_recommendations(self) -> list[_RecLine]:
        """Render the affected pillars with the normal translation lookup."""
        pillars = self._failure_attributes()["pillar_fallbacks"]
        if not pillars:
            return []
        return [
            _RecLine(
                "rec_pillar_fallback",
                self._rec("rec_pillar_fallback").format(
                    pillars=", ".join(self._rec(f"pillar_{name}") for name in pillars)
                ),
            )
        ]

    def _neutral_result(self) -> dict[str, Any]:
        """Neutral result for the very first failed update.

        Built inline without calling the (potentially failing) scoring
        sub-components: both pillars default to their neutral state and
        every recommendation flag is False.
        """
        hw = _HardwareResult()
        app = _ApplicationResult()
        score = global_score(hw.hardware_score, app.app_score)
        self.score_inputs = ScoreInputs(complete=False)
        self._commit_cycle_facts(applied=False)
        self.result_hardware = hw.hardware_score
        self.result_rev += 1
        self.result_at = dt_util.utcnow()
        return {
            "global_score": score,
            "hardware_score": int(hw.hardware_score),
            "application_score": app.app_score,
            "score_deductions": hw.deductions + app.deductions,
            "zombie_count": app.zombie_count,
            "zombie_entities": app.zombie_list,
            "zombie_count_per_domain": app.zombie_per_domain,
            "zombie_count_per_integration": app.zombie_per_integration,
            "zombie_since": app.zombie_since,
            "zombie_count_per_reason": app.zombie_per_reason,
            "zombie_reasons": app.zombie_reasons,
            "unregistered_count": app.unregistered_count,
            "unregistered_entities": app.unregistered_list,
            "unregistered_count_per_domain": app.unregistered_per_domain,
            "dead_device_count": app.dead_device_count,
            "dead_devices": app.dead_device_list,
            "dead_device_ids": app.dead_device_ids,
            "empty_device_count": app.empty_device_count,
            "empty_devices": app.empty_device_list,
            "empty_device_ids": app.empty_device_ids,
            "backup_source": app.backup.source,
            "backup_status": app.backup.status,
            "backup_last_success": app.backup.last_success,
            "backup_age_hours": app.backup.age_hours,
            "backup_max_age_hours": app.backup.max_age_hours,
            "backup_missing_since": app.backup.missing_since,
            "backup_external_last_success": app.backup.external_last_success,
            "backup_external_age_hours": app.backup.external_age_hours,
            "backup_external_max_age_hours": app.backup.external_max_age_hours,
            "db_size_mb": round(app.db_mb, 1),
            "psi_available": hw.psi_available,
            "cpu_ram_source": hw.cpu_ram_source,
            "recorder_keep_days": self.recorder_info.keep_days,
            "recorder_filter_active": self.recorder_info.entity_filter_active,
            "conditional_ignore_active": False,
            "integration_unhealthy_count": app.integration_unhealthy_count,
            "integration_unhealthy_entries": app.integration_unhealthy_list,
            "config_audit_bonus": app.config_bonus,
            "repair_count": app.repair_count,
            "repairs": app.repair_list,
            "pending_updates": app.pending_updates,
            **_recommendation_attributes([]),
            "pillar_fallbacks": [],
            "pillar_fallback_count": 0,
            "update_cycle_failed": False,
            **{key: False for key in REC_FLAG_KEYS},
            **self._stale_attributes(app.stale),
        }

    async def _safe_calc(
        self,
        name: str,
        coro: Any,
        fallback: Any,
    ) -> Any:
        """Run *coro* with a timeout; return *fallback* on any failure."""
        try:
            return await asyncio.wait_for(coro, timeout=PILLAR_TIMEOUT)
        except TimeoutError:
            self._pillar_fallbacks.add(name)
            _LOGGER.warning(
                "HAGHS: %s calculation timed out after %ss — using neutral score",
                name,
                PILLAR_TIMEOUT,
            )
            return fallback
        except Exception:
            self._pillar_fallbacks.add(name)
            _LOGGER.warning(
                "HAGHS: %s calculation failed — using neutral score",
                name,
                exc_info=True,
            )
            return fallback

    # ------------------------------------------------------------------
    # PSI (Pressure Stall Information) reader
    # ------------------------------------------------------------------

    async def _async_read_psi(self) -> _PsiData:
        """Read Linux PSI data from /proc/pressure via executor.

        Returns _PsiData with None fields for any file that cannot be read
        (Windows, old kernels, containers without /proc mounted).
        """
        return await self.hass.async_add_executor_job(self._read_psi_sync)

    @staticmethod
    def _read_psi_sync() -> _PsiData:
        """Synchronous PSI reader — runs in the executor thread pool."""
        return _PsiData(
            cpu=HaghsDataUpdateCoordinator._parse_psi_file(PSI_CPU_PATH),
            memory=HaghsDataUpdateCoordinator._parse_psi_file(PSI_MEMORY_PATH),
            io=HaghsDataUpdateCoordinator._parse_psi_file(PSI_IO_PATH),
        )

    @staticmethod
    def _parse_psi_file(path: str) -> float | None:
        """Parse 'some avg10' from a single PSI file.  Returns None on failure."""
        try:
            with open(path, encoding="utf-8") as fh:
                content = fh.read()
            match = _PSI_SOME_AVG10_RE.search(content)
            if match:
                return float(match.group(1))
            return None
        except (OSError, ValueError):
            return None

    # ------------------------------------------------------------------
    # Hardware pillar (40 %)
    # ------------------------------------------------------------------

    async def _async_calc_hardware(self) -> _HardwareResult:
        """Calculate the hardware pillar score.

        Data sources — with smart fallback:
          CPU:  PSI /proc/pressure/cpu some avg10  → fallback: CONF_CPU_SENSOR
          RAM:  PSI /proc/pressure/memory some avg10  → fallback: CONF_RAM_SENSOR
          I/O:  PSI /proc/pressure/io some avg10  (PSI-only, no fallback)
          Disk: psutil.disk_usage (always auto-detected)

        PSI values measure stall time (% of time tasks waited for a resource).
        Classic sensor values measure utilization (% of resource in use).
        These require separate threshold tiers because their scales differ
        fundamentally.
        """
        # Try PSI first (non-blocking via executor)
        psi = await self._async_read_psi()
        use_psi = psi.available

        # A value without PSI and without a selected sensor is not measured: it is left out of the pillar,
        # never counted as 0 % load (#123).
        cpu_measured = psi.cpu is not None or bool(self.cpu_id)
        ram_measured = psi.memory is not None or bool(self.ram_id)

        # -- CPU --
        cpu, p_cpu = 0.0, 0
        if psi.cpu is not None:
            cpu = psi.cpu
            p_cpu = self._psi_cpu_penalty(cpu)
        elif cpu_measured:
            cpu = self._get_float(self.cpu_id)
            if cpu > 100:
                _LOGGER.warning(
                    "HAGHS: CPU sensor '%s' returned %.1f — expected 0-100%%. "
                    "Please select a sensor that reports CPU usage in percent",
                    self.cpu_id,
                    cpu,
                )
                cpu = min(cpu, 100.0)
            p_cpu = self._classic_cpu_penalty(cpu)
        score_cpu = 100 - p_cpu

        # -- RAM --
        ram, p_ram = 0.0, 0
        if psi.memory is not None:
            ram = psi.memory
            p_ram = self._psi_memory_penalty(ram)
        elif ram_measured:
            ram = self._get_float(self.ram_id)
            if ram > 100:
                _LOGGER.warning(
                    "HAGHS: RAM sensor '%s' returned %.1f — expected 0-100%%. "
                    "Please select a sensor that reports memory usage in percent",
                    self.ram_id,
                    ram,
                )
                ram = min(ram, 100.0)
            p_ram = self._classic_ram_penalty(ram)
        score_ram = 100 - p_ram

        # -- I/O (PSI-only — no classic fallback) --
        io_val = psi.io if psi.io is not None else 0.0
        p_io = 0
        if psi.io is not None:
            p_io = self._psi_io_penalty(psi.io)
        score_io = 100 - p_io

        # -- Disk: always auto-detected via psutil — smart thresholds --
        disk_usage = await self._async_get_disk_usage()
        if disk_usage is not None:
            disk_total = disk_usage.total
            disk_free = disk_usage.free
            disk_pct = disk_usage.percent

            if self._storage_type in ("sd-card", "emmc"):
                # SD-Card / eMMC logic: critical < 3 GB free, warning < 5 GB free
                if disk_free < 3 * _GB:
                    score_disk = 0.0
                elif disk_free < 5 * _GB:
                    score_disk = 50.0
                else:
                    score_disk = 100.0
            else:
                # SSD logic: warning < 10% free
                free_pct = (disk_free / disk_total) * 100 if disk_total > 0 else 100
                if free_pct < 10:
                    score_disk = max(0.0, free_pct * 10)
                else:
                    score_disk = 100.0
        else:
            disk_total = 0
            disk_free = 0
            disk_pct = 0.0
            score_disk = 100.0

        # -- Power Supply (RPi auto-detection) --
        p_power = 0
        power_state = self.hass.states.get("binary_sensor.rpi_power_status")
        if power_state and power_state.state == "on":
            p_power = 20

        # -- Final hardware score --
        # The average of the measured components: CPU and RAM when measured, I/O when PSI provides it, Disk
        # always. With everything measured that is (CPU + RAM + I/O + Disk) / 4, without I/O / 3.
        # Power penalty is applied as a flat deduction (not averaged)
        parts = (
            Component("cpu", score_cpu, cpu_measured),
            Component("ram", score_ram, ram_measured),
            Component("io", score_io, psi.io is not None),
            Component("disk", score_disk, True),
        )
        components = [part.score for part in parts if part.measured]
        hardware_final = hardware_score(components, p_power)
        # score_deductions: every averaged component costs its gap to 100 divided by the number averaged; power is
        # flat; floor_0 is what the clamp at 0 gave back (0 unless power pushed the pillar below 0).
        averaged = [
            (name, score)
            for name, score, used in (
                ("cpu", score_cpu, cpu_measured),
                ("ram", score_ram, ram_measured),
                ("io", score_io, psi.io is not None),
                ("disk", score_disk, True),
            )
            if used
        ]
        deductions = _deductions(
            "hardware",
            [
                *((name, -(100 - score) / len(averaged), None) for name, score in averaged),
                ("power", -p_power, None),
                ("floor_0", hardware_final - (sum(components) / len(components) - p_power), None),
            ],
        )
        if psi.cpu is not None and psi.memory is not None:
            cpu_ram_source = CPU_RAM_SOURCE_PSI
        elif cpu_measured and ram_measured:
            cpu_ram_source = CPU_RAM_SOURCE_SENSORS
        elif cpu_measured or ram_measured:
            cpu_ram_source = CPU_RAM_SOURCE_PARTIAL
        else:
            cpu_ram_source = CPU_RAM_SOURCE_NONE

        if use_psi:
            _LOGGER.debug(
                "HAGHS: Using PSI data — cpu=%.2f memory=%.2f io=%s",
                psi.cpu,
                psi.memory,
                psi.io,
            )
        else:
            _LOGGER.debug("HAGHS: PSI not available — using sensor fallback")

        return _HardwareResult(
            hardware_score=hardware_final,
            cpu=cpu,
            ram=ram,
            io=io_val,
            disk=disk_pct,
            disk_total=disk_total,
            disk_free=disk_free,
            p_cpu=p_cpu,
            p_ram=p_ram,
            p_io=p_io,
            p_power=p_power,
            psi_available=use_psi,
            cpu_used_psi=psi.cpu is not None,
            ram_used_psi=psi.memory is not None,
            cpu_ram_source=cpu_ram_source,
            deductions=deductions,
            components=parts,
        )

    # -- CPU penalty tiers -------------------------------------------------

    @staticmethod
    def _classic_cpu_penalty(cpu: float) -> int:
        """Tiered penalty for classic CPU usage sensor (utilization %).

        Classic sensors report how busy the CPU is.  25% is normal for an
        active system, so penalties only start above that threshold.
        """
        if cpu <= 25:
            return 0
        if cpu <= 40:
            return 10
        if cpu <= 60:
            return 25
        if cpu <= 80:
            return 50
        return 80

    @staticmethod
    def _psi_cpu_penalty(psi_val: float) -> int:
        """Tiered penalty for PSI CPU pressure (stall time %).

        PSI measures how long tasks waited for CPU.  Even 5% stall time
        is noticeable — automation latency increases measurably.
        """
        if psi_val <= 5:
            return 0
        if psi_val <= 15:
            return 10
        if psi_val <= 30:
            return 25
        if psi_val <= 50:
            return 50
        return 80

    # -- RAM penalty tiers -------------------------------------------------

    @staticmethod
    def _classic_ram_penalty(ram: float) -> int:
        """Tiered penalty for classic RAM usage sensor (utilization %).

        HA + Supervisor typically consume 60-70% of RAM.  Penalties start
        at 70% with a linear ramp to leave headroom for spikes.
        """
        if ram < 70:
            return 0
        if ram < 80:
            return int((ram - 70) * 3.33)  # 0 → 33
        if ram < 90:
            return int(33 + (ram - 80) * 3.37)  # 33 → 67
        return 80

    @staticmethod
    def _psi_memory_penalty(psi_val: float) -> int:
        """Tiered penalty for PSI memory pressure (stall time %).

        Memory stalls are more critical than CPU stalls because they can
        trigger the OOM killer.  Thresholds are tighter than CPU.
        """
        if psi_val <= 5:
            return 0
        if psi_val <= 10:
            return 10
        if psi_val <= 25:
            return 25
        if psi_val <= 40:
            return 50
        return 80

    # -- I/O penalty tiers -------------------------------------------------

    @staticmethod
    def _psi_io_penalty(psi_val: float) -> int:
        """Tiered penalty for PSI I/O pressure (stall time %).

        I/O stalls directly affect recorder writes, automation execution,
        and restart times.  Thresholds match CPU PSI.
        """
        if psi_val <= 5:
            return 0
        if psi_val <= 15:
            return 10
        if psi_val <= 30:
            return 25
        if psi_val <= 50:
            return 50
        return 80

    async def _async_get_disk_usage(self) -> Any | None:
        """Return full psutil disk_usage result, or None on failure."""
        try:
            return await self.hass.async_add_executor_job(psutil.disk_usage, self._config_dir)
        except (OSError, FileNotFoundError):
            _LOGGER.warning(
                "HAGHS: Could not read disk usage for %s — assuming healthy",
                self._config_dir,
            )
            return None

    # ------------------------------------------------------------------
    # Application pillar (60 %)
    # ------------------------------------------------------------------

    async def _async_calc_application(self) -> _ApplicationResult:
        """Calculate the application pillar score."""
        if (
            self._registries_ready
        ):  # in the same step as the checks: the start may end during the hardware pillar
            self._update_outages()
        stale = self._calc_stale_entities()
        # A. ZOMBIES + UNREGISTERED ENTITIES (#98)
        (
            zombie_list,
            p_zombie,
            zombie_count,
            zombie_per_domain,
            unregistered_list,
            unregistered_count,
            unregistered_per_domain,
            zombie_per_integration,
            zombie_since,
            zombie_per_reason,
            zombie_reasons,
        ) = self._calc_zombies()

        # B. INTEGRATION HEALTH
        # The counted entries for the panel history, read in the same step as the count (no await between).
        self._attempt_failed_entries = {
            entry.entry_id: entry.title or entry.domain for entry in self._unhealthy_entries()
        }
        integration_unhealthy_count = self._count_unhealthy_integrations()
        integration_unhealthy_list = self._list_unhealthy_integrations()
        # One problem, one price: an entry's zombies are set against its own points.
        entry_zombies = self.zombies_per_failed_entry(
            self._attempt_zombies, self._attempt_failed_entries
        )
        p_integration = integration_points(
            integration_unhealthy_count,
            [own for _entry_id, own in entry_zombies],
            zombie_count,
            self._zombie_denominator,
        )

        # C. MAINTENANCE — DB size auto-detected (blocking I/O → executor)
        db_mb, p_db, db_limit_mb = await self._async_calc_maintenance()

        # D. UPDATES and BACKUP HEALTH (#218)
        backup = self._calc_backup()
        p_backup, update_count, p_updates, p_core_lag, pending_updates = self._calc_updates(backup)

        # E. CONFIG AUDIT — bonus for good recorder configuration
        config_bonus = self._calc_config_audit()

        # F. REPAIRS (#97) — open repair issues of other integrations
        p_repairs, repair_count, repair_list = self._calc_repairs()

        # G. DEAD DEVICES (#120) — informational, no score impact
        dead = self._informational("dead devices", self._calc_dead_devices, _DeviceList())

        # H. EMPTY DEVICES (#93) — informational, no score impact
        empty = self._informational("empty devices", self._calc_empty_devices, _DeviceList())

        # Hard cap: a perfect 100 must always reflect zero detected issues.
        # On large instances the ratio-based p_zombie can be small enough
        # that config_bonus fully offsets it, which would otherwise hide
        # existing zombies behind a 100 score. Open repairs block the cap
        # too: the bonus must never mask a broken integration.
        raw, clamped, app_final = application_totals(
            (p_zombie, p_integration, p_backup, p_updates, p_db, p_repairs, stale.penalty),
            config_bonus,
            zombie_count > 0 or repair_count > 0 or stale.watch_count > 0,
        )

        # score_deductions: the terms of `raw`, then what the clamp to 0..100 and the hard cap at 99 changed.
        # p_updates holds the Core lag; the updates entry is the rest, so the min(35) cap stays there.
        deductions = _deductions(
            "application",
            [
                ("zombies", -p_zombie, zombie_count),
                ("integrations", -p_integration, integration_unhealthy_count),
                ("backup_missing" if backup.missing_due else "backup", -p_backup, None),
                ("updates", -(p_updates - p_core_lag), update_count),
                ("core_lag", -p_core_lag, None),
                ("database", -p_db, None),
                ("repairs", -p_repairs, repair_count),
                ("stale", -stale.penalty, stale.watch_count),
                ("config_bonus", config_bonus, None),
                ("cap_100", min(0, 100 - raw), None),
                ("cap_99", app_final - clamped, None),
                ("floor_0", max(0, -raw), None),
            ],
        )

        return _ApplicationResult(
            app_score=app_final,
            deductions=deductions,
            stale=stale,
            zombie_count=zombie_count,
            zombie_list=zombie_list,
            zombie_per_domain=zombie_per_domain,
            zombie_per_integration=zombie_per_integration,
            zombie_since=zombie_since,
            zombie_per_reason=zombie_per_reason,
            zombie_reasons=zombie_reasons,
            unregistered_count=unregistered_count,
            unregistered_list=unregistered_list,
            unregistered_per_domain=unregistered_per_domain,
            db_mb=db_mb,
            db_limit_mb=db_limit_mb,
            update_count=update_count,
            pending_updates=pending_updates,
            config_bonus=config_bonus,
            p_backup=p_backup,
            backup=backup,
            p_core_lag=p_core_lag,
            core_lag_ignored=self._core_lag_ignored,
            core_lag_skipped=self._core_lag_skipped,
            p_zombie=p_zombie,
            integration_unhealthy_count=integration_unhealthy_count,
            integration_unhealthy_list=integration_unhealthy_list,
            repair_count=repair_count,
            repair_list=repair_list,
            p_repairs=p_repairs,
            dead_device_count=dead.count,
            dead_device_list=dead.names,
            dead_device_ids=dead.ids,
            empty_device_count=empty.count,
            empty_device_list=empty.names,
            empty_device_ids=empty.ids,
            terms=AppTerms(
                zombie_count=zombie_count,
                zombie_denominator=self._zombie_denominator,
                integration_count=integration_unhealthy_count,
                backup_penalty=p_backup,
                update_count=update_count,
                core_lag_penalty=p_core_lag,
                database_penalty=p_db,
                repair_count=repair_count,
                stale_watch_count=stale.watch_count,
                config_bonus=config_bonus,
                entry_zombies=entry_zombies,
            ),
        )

    # ------------------------------------------------------------------
    # Application sub-calculations
    # ------------------------------------------------------------------

    def _calc_stale_entities(self) -> _StaleResult:
        """Inspect state reports locally after registry loading."""
        if not self._registries_ready:
            return _StaleResult()
        registry = er.async_get(self.hass)
        now = dt_util.utcnow()
        threshold = timedelta(hours=self.stale_threshold_hours)
        candidates: list[str] = []
        watched: list[str] = []
        for state in self.hass.states.async_all():
            if state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                continue
            entry = registry.async_get(state.entity_id)
            if self._is_ignored(state.entity_id, entry) or (
                entry is not None and entry.platform == DOMAIN
            ):
                continue
            reported = getattr(state, "last_reported", None)
            if not isinstance(reported, datetime) or reported.utcoffset() is None:
                continue
            if now - reported > threshold:
                if state.domain in {"sensor", "binary_sensor"}:
                    candidates.append(state.entity_id)
                if entry is not None and self.stale_watch_labels.intersection(entry.labels):
                    watched.append(state.entity_id)
        candidates.sort()
        watched.sort()
        return _StaleResult(
            candidate_count=len(candidates),
            candidates=candidates[:STALE_LIST_CAP],
            watch_count=len(watched),
            watch_entities=watched[:STALE_LIST_CAP],
            penalty=stale_penalty(len(watched)),
        )

    def _update_outages(self) -> None:
        """Bring the outages that outlive a restart up to date with the states of this cycle.

        Registered entities only. An excluded one counts here as well: a device is dead only when all its entities
        are. A context button or setting (`context_entity`) does not: it gets the full grace period should it count
        one day. A failure leaves the grace periods as they were before v2.6.1 and never touches the calculation.
        """
        try:
            ent_reg = er.async_get(self.hass)
            now = dt_util.utcnow()
            silent = {
                entry.id: (state, entry)
                for state in self.hass.states.async_all()
                if zombie_domain(state.domain)
                and not reports_a_reading(state)
                and (entry := ent_reg.async_get(state.entity_id)) is not None
            }
            self._outages.resume({key: state for key, (state, _entry) in silent.items()})
            available_devices = available_devices_once(
                self.hass, ent_reg, lambda state: self._within_regular_grace(state, now)
            )
            outages: dict[str, Outage] = {}
            for key, (state, entry) in silent.items():
                if (
                    zombie_state(state.domain, state.state)
                    and self._past_grace(state, now)
                    and not context_entity(state, entry, available_devices)
                ):
                    outages[key] = Outage(self._effective_seen(state), True, state.last_changed)
                elif (
                    state.domain != "button"
                    and entry.device_id is not None
                    and not self._within_regular_grace(state, now)
                ):
                    outages[key] = Outage(self._silent_since(state), False, state.last_changed)
            self._outages.keep(outages)
        except Exception:
            level = logging.DEBUG if "outages" in self._failed_informational else logging.WARNING
            self._failed_informational.add("outages")
            _LOGGER.log(
                level,
                "HAGHS: Could not keep what is missing for the next restart; the score is not affected",
                exc_info=True,
            )
        else:
            self._failed_informational.discard("outages")

    def _effective_seen(self, state: State) -> datetime:
        """Unavailable/unknown at least since: last_changed, floored at the boot time, unless HAGHS knows from before
        the restart that it counted already (`Outages`).

        Shared by the grace period and the zombie_since attribute (#154), so
        both always use the same baseline.
        """
        entity_entry = er.async_get(self.hass).async_get(state.entity_id)
        if entity_entry is not None and (
            since := self._outages.counted_since(entity_entry.id, state)
        ):
            return since
        return max(state.last_changed, self._boot_time)

    def _silent_since(self, state: State) -> datetime:
        """Without a reading at least since, for the question whether the entity still vouches for its device (#316)."""
        entity_entry = er.async_get(self.hass).async_get(state.entity_id)
        if entity_entry is not None and (
            since := self._outages.silent_since(entity_entry.id, state)
        ):
            return since
        return max(state.last_changed, self._boot_time)

    def _past_grace(self, state: State, now: datetime) -> bool:
        """Return True if *state* has been stale longer than the grace window.

        Grace period: skip entities that changed less than the window ago.
        last_changed values older than the recorded boot time were restored
        from the recorder and are not a reliable baseline, so treat boot
        time as the floor; an outage HAGHS counted before the restart goes on.
        Battery-class entities use a separate, typically longer window
        (configurable in the Options Flow).
        """
        effective_seen = self._effective_seen(state)
        grace_seconds = (
            self._battery_grace_seconds
            if state.attributes.get("device_class") == "battery"
            else self._zombie_grace_seconds
        )
        return (now - effective_seen).total_seconds() >= grace_seconds

    def _within_regular_grace(self, state: State, now: datetime) -> bool:
        """The state changed less than the regular zombie grace period ago, with the boot floor of
        `_past_grace` and never the battery window: a sibling that still vouches for its device (#316)."""
        return (now - self._silent_since(state)).total_seconds() < self._zombie_grace_seconds

    def _calc_zombies(
        self,
    ) -> tuple[
        list[str],
        int,
        int,
        dict[str, int],
        list[str],
        int,
        dict[str, int],
        dict[str, int],
        dict[str, str],
        dict[str, int],
        dict[str, str],
    ]:
        """Detect zombie and unregistered entities, respecting ignore labels.

        Zombies: entities in a zombie state for their domain (`zombie_state`:
        unavailable outside ZOMBIE_EXCLUDED_DOMAINS, unknown only in
        ZOMBIE_UNKNOWN_DOMAINS) longer than the grace period, with an
        entity-registry entry. An unavailable button of a device that still has
        a vouching sibling of the same integration entry is none
        (`context_button`, #316), and so is a configuration entity reading
        `unknown` on such a device (`context_config_entity`, b6); both stay in
        the denominator. These affect the score.

        Unregistered entities (#98): valid HA entities (YAML templates,
        Utility Meter, Riemann Sum, ...) without a registry entry. They are
        not an operational problem: reported for information only, they do
        not affect the score.

        Returns (zombie_list_capped, p_zombie, zombie_count, zombie_per_domain,
        unregistered_list_capped, unregistered_count, unregistered_per_domain,
        zombie_per_integration, zombie_since, zombie_per_reason, zombie_reasons).
        Both lists are capped because the HA state machine caps an attribute
        payload at 16 KB; the counts, the per-domain dicts, the per-integration
        dict (keyed by the registry platform, #154) and the per-reason dict
        always reflect the full numbers.
        """
        # Defer detection until HA is fully running. Otherwise the entity
        # registry may not yet be loaded from storage and ignore labels would
        # be missing, producing false positives right after boot (#13).
        self._zombie_denominator = 0
        self._attempt_zombies = {}
        self._attempt_zombies_deferred = not self._registries_ready
        if not self._registries_ready:
            _LOGGER.debug("HAGHS: HA still starting up — deferring zombie detection")
            return [], 0, 0, {}, [], 0, {}, {}, {}, {}, {}

        ent_reg = er.async_get(self.hass)
        now = dt_util.utcnow()
        zombie_list: list[str] = []
        zombie_per_domain: dict[str, int] = {}
        zombie_per_integration: dict[str, int] = {}
        zombie_since: dict[str, str] = {}
        zombie_reasons: dict[str, str] = {}
        reasons_ok = True  # informational: a failure empties only the reasons
        unregistered_list: list[str] = []
        unregistered_per_domain: dict[str, int] = {}
        # Denominator only counts entities that could ever be flagged as zombies,
        # so an instance with many automations/scripts/etc. is not artificially
        # diluted. Counted in the same pass as detection.
        zombie_domain_total = 0

        def recently_changed(sibling: State) -> bool:
            return self._within_regular_grace(sibling, now)

        # Devices that still have a vouching sibling (#316): one complete pass,
        # run on the first context-entity decision below (`context_entity`), if any.
        available_devices = available_devices_once(self.hass, ent_reg, recently_changed)

        for state in self.hass.states.async_all():
            if not zombie_domain(state.domain):
                continue
            zombie_domain_total += 1
            if not zombie_state(state.domain, state.state):
                continue

            # Grace period: skip entities that changed less than the window
            # ago (see _past_grace for the baseline rules).
            if not self._past_grace(state, now):
                continue

            entity_id = state.entity_id
            if "integration_health" in entity_id:
                continue

            entity_entry = ent_reg.async_get(entity_id)
            if self._is_ignored(entity_id, entity_entry):
                continue
            if context_entity(state, entity_entry, available_devices):
                continue  # a context button (#316) or configuration entity (b6) of a working device

            if entity_entry is None:
                # Unregistered entity (#98): exists in the state machine but
                # has no entity registry entry, so it cannot be managed in
                # the HA UI. Valid for YAML-defined entities; informational
                # only, no score impact. Warn once per id (#6).
                if entity_id not in self._logged_unregistered_entities:
                    _LOGGER.warning(
                        "HAGHS: Detected unregistered entity '%s'. "
                        "It exists in the state machine but has no entity "
                        "registry entry, so it cannot be managed via the "
                        "HA UI. It is reported for information only and "
                        "does not affect the score.",
                        entity_id,
                    )
                    self._logged_unregistered_entities.add(entity_id)
                unregistered_per_domain[state.domain] = (
                    unregistered_per_domain.get(state.domain, 0) + 1
                )
                unregistered_list.append(entity_id)
            else:
                zombie_per_domain[state.domain] = zombie_per_domain.get(state.domain, 0) + 1
                zombie_per_integration[entity_entry.platform] = (
                    zombie_per_integration.get(entity_entry.platform, 0) + 1
                )
                zombie_list.append(entity_id)
                zombie_since[entity_id] = self._effective_seen(state).isoformat()
                if reasons_ok:
                    try:
                        zombie_reasons[entity_id] = self._zombie_reason(state, entity_entry)
                    except Exception:
                        reasons_ok = False
                        zombie_reasons = {}
                        self._warn_informational("zombie reasons")

        zombie_count = len(zombie_list)
        if reasons_ok:
            self._failed_informational.discard("zombie reasons")
        zombie_per_reason: dict[str, int] = {}
        for reason in ZOMBIE_REASONS:  # fixed ranking order, only reasons that occur
            count = sum(1 for value in zombie_reasons.values() if value == reason)
            if count:
                zombie_per_reason[reason] = count
        unregistered_count = len(unregistered_list)

        # Ratio-based penalty: percentage of zombies relative to the entities
        # outside ZOMBIE_EXCLUDED_DOMAINS only. Factor 7 + ceil ensures zombies
        # are visible on all instance sizes. Unregistered entities do not
        # contribute (#98).
        p_zombie = zombie_penalty(zombie_count, zombie_domain_total)
        self._zombie_denominator = zombie_domain_total
        self._attempt_zombies = {
            entity_id: {
                "since": zombie_since[entity_id],
                "reason": zombie_reasons.get(entity_id) if reasons_ok else None,
            }
            for entity_id in zombie_list
        }

        # Cap the lists for state attributes (counts + per_domain stay full).
        return (
            zombie_list[:ZOMBIE_LIST_CAP],
            p_zombie,
            zombie_count,
            zombie_per_domain,
            unregistered_list[:UNREGISTERED_LIST_CAP],
            unregistered_count,
            unregistered_per_domain,
            dict(sorted(zombie_per_integration.items())),
            # Same entries and order as the capped zombie list (#154).
            {entity_id: zombie_since[entity_id] for entity_id in zombie_list[:ZOMBIE_LIST_CAP]},
            zombie_per_reason,
            {
                entity_id: zombie_reasons[entity_id]
                for entity_id in zombie_list[:ZOMBIE_LIST_CAP]
                if reasons_ok
            },
        )

    def _informational(self, name: str, calc: Callable[[], Any], empty: Any) -> Any:
        """Run an informational check isolated: a failure empties only its own attributes.

        Informational checks (dead devices, empty devices, zombie reasons) carry no
        points, so an exception there must not take the application pillar down.
        """
        try:
            result = calc()
        except Exception:
            self._warn_informational(name)
            return empty
        self._failed_informational.discard(name)
        return result

    def _warn_informational(self, name: str) -> None:
        """WARNING with traceback once per failure streak, DEBUG while it keeps failing."""
        if name in self._failed_informational:
            _LOGGER.debug("HAGHS: %s check still failing", name, exc_info=True)
            return
        self._failed_informational.add(name)
        _LOGGER.warning(
            "HAGHS: %s check failed; its attributes stay empty and the score is not affected",
            name,
            exc_info=True,
        )

    def _zombie_reason(self, state: State, entity_entry: er.RegistryEntry) -> str:
        """Why a zombie is reported, from Home Assistant facts only (#154).

        The first rule in ZOMBIE_REASONS that applies wins: a missing config
        entry, then an entry that is not loaded, then a state HA only restored
        (no running integration provides the entity), else plainly unavailable.
        Only the first is a strong hint of an orphaned entity.
        """
        if entity_entry.config_entry_id is not None:
            config_entry = self.hass.config_entries.async_get_entry(entity_entry.config_entry_id)
            if config_entry is None:
                return ZOMBIE_REASONS[0]
            if config_entry.state is not ConfigEntryState.LOADED:
                return ZOMBIE_REASONS[1]
        if state.attributes.get("restored") is True:
            return ZOMBIE_REASONS[2]
        return ZOMBIE_REASONS[3]

    def _calc_dead_devices(self) -> _DeviceList:
        """Detect devices with every monitored entity unavailable past grace.

        A "dead device" has at least one registered entity in DEAD_DEVICE_DOMAINS
        and all of its monitored entities (with a state, not disabled) are
        unavailable beyond their respective grace windows. Unknown states
        do not count as outages. Devices without monitored entities are out of scope
        (#93). Informational only: no score impact, the entity-level zombie
        points stay authoritative (#120).

        Ignore semantics: ignored entities still count for the fact that
        *every monitored* entity is unavailable, so the rendered text cannot lie. The
        device stays silent when no non-ignored entity is left (device
        label, all entities ignored via labels or patterns).

        Returns (dead_list_capped, dead_count); the list carries device
        display names and is capped for the state-attribute payload, ``ids``
        the device ids in the same order (sorted by name, then id).
        """
        # Same deferral as the zombie check: the registries may not be
        # loaded yet and ignore labels would be missing (#13).
        if not self._registries_ready:
            return _DeviceList()

        ent_reg = er.async_get(self.hass)
        dev_reg = dr.async_get(self.hass)
        now = dt_util.utcnow()

        # Candidate pass: devices with at least one monitored entity past
        # grace that is currently unavailable.
        candidate_ids: set[str] = set()
        for state in self.hass.states.async_all():
            if state.domain not in DEAD_DEVICE_DOMAINS or state.state != STATE_UNAVAILABLE:
                continue
            entity_entry = ent_reg.async_get(state.entity_id)
            if entity_entry is None or entity_entry.device_id is None:
                continue
            if not self._past_grace(state, now):
                continue
            candidate_ids.add(entity_entry.device_id)

        # Full pass per candidate: every relevant entity must be dead and
        # at least one of them must not be ignored.
        dead_pairs: list[tuple[str, str]] = []
        for device_id in candidate_ids:
            entries = er.async_entries_for_device(
                ent_reg, device_id, include_disabled_entities=False
            )
            relevant = 0
            dead = 0
            ignored = 0
            for entry in entries:
                entity_state = self.hass.states.get(entry.entity_id)
                if entity_state is None or entity_state.domain not in DEAD_DEVICE_DOMAINS:
                    continue
                relevant += 1
                if self._is_ignored(entry.entity_id, entry):
                    ignored += 1
                if entity_state.state == STATE_UNAVAILABLE and self._past_grace(entity_state, now):
                    dead += 1
            if relevant == 0 or dead < relevant or ignored >= relevant:
                continue
            device_entry = dev_reg.async_get(device_id)
            if device_entry is None:
                continue
            dead_pairs.append(
                (device_entry.name_by_user or device_entry.name or device_entry.id, device_id)
            )

        dead_pairs.sort()
        return _DeviceList.from_pairs(dead_pairs[:DEAD_DEVICE_LIST_CAP], len(dead_pairs))

    def _calc_empty_devices(self) -> _DeviceList:
        """Detect devices without any entity (#93, "registry cruft").

        Only Home Assistant facts, no name rules. A device counts when it has
        no entity in the entity registry (disabled ones included), is not
        disabled, is not a service entry, no other device points to it via
        ``via_device_id`` (hubs, bridges, coordinators), it has no child
        devices, it is not a composite or split-composite device (one report
        fewer rather than a wrong one) and every one of its
        config entries is loaded (a failing or loading integration may not
        have created its entities yet). Devices with an ignore label on the
        device or on its area are skipped; entity-id patterns cannot apply
        because there is no entity. Child devices (HA 2026.11+) are checked by
        the same facts; a child of a disabled parent is skipped, and ignore
        labels on the parent or on the child's effective area (its own, else
        the parent's) apply (#219). Startup is deferred like the zombie check,
        plus one zombie grace period after the boot. Informational only.

        Returns (empty_list_capped, empty_count) with device display names, and
        ``ids`` in the same order (sorted by name, then id).
        """
        if not self._registries_ready:
            return _DeviceList()
        if (dt_util.utcnow() - self._boot_time).total_seconds() < self._zombie_grace_seconds:
            return _DeviceList()

        ent_reg = er.async_get(self.hass)
        dev_reg = dr.async_get(self.hass)
        area_reg = ar.async_get(self.hass)
        devices = _device_entries(dev_reg)
        parents = _parent_device_ids(dev_reg, devices)
        ignore = set(self.ignore_labels)

        found: list[tuple[str, str]] = []
        for device in devices:
            if (
                device.disabled_by is not None
                or device.entry_type is not None
                or device.id in parents
                or _is_composite(device)
            ):
                continue
            if self._has_no_entity_and_counts(
                device, ent_reg, area_reg, ignore, set(device.labels or ()), device.area_id
            ):
                found.append((device.name_by_user or device.name or device.id, device.id))

        # Child devices (HA 2026.11+, #219): the same facts, read without the fields a child
        # does not have (``entry_type``, ``via_device_id``, composite markers; see #214). A
        # child of a disabled parent is skipped; the parent's labels and area count for it.
        effective_area = getattr(dr, "async_get_effective_area_id", None)
        for child in _child_device_entries(dev_reg):
            parent = _parent_of(dev_reg, child)
            if child.disabled_by is not None or (
                parent is not None and parent.disabled_by is not None
            ):
                continue
            labels = set(child.labels or ()) | set(parent.labels if parent is not None else ())
            if effective_area is not None:
                area_id = effective_area(self.hass, child)
            else:
                area_id = child.area_id or (parent.area_id if parent is not None else None)
            if self._has_no_entity_and_counts(child, ent_reg, area_reg, ignore, labels, area_id):
                found.append((child.name_by_user or child.name or child.id, child.id))

        found.sort()
        return _DeviceList.from_pairs(found[:EMPTY_DEVICE_LIST_CAP], len(found))

    def _has_no_entity_and_counts(
        self,
        device: Any,
        ent_reg: er.EntityRegistry,
        area_reg: ar.AreaRegistry,
        ignore: set[str],
        labels: set[str],
        area_id: str | None,
    ) -> bool:
        """Empty-device facts shared by main and child devices (#93, #219).

        Every config entry exists and is loaded, the device has no entity (disabled ones
        included) and neither ``labels`` nor the labels of ``area_id`` carry an ignore label.
        """
        entry_ids = _device_config_entry_ids(device)
        if not entry_ids:
            return False
        entries = [self.hass.config_entries.async_get_entry(entry_id) for entry_id in entry_ids]
        if any(entry is None or entry.state is not ConfigEntryState.LOADED for entry in entries):
            return False
        if er.async_entries_for_device(ent_reg, device.id, include_disabled_entities=True):
            return False
        if ignore:
            if ignore & labels:
                return False
            area = area_reg.async_get_area(area_id) if area_id else None
            if area is not None and ignore & set(area.labels or ()):
                return False
        return True

    def _unhealthy_entries(self) -> Iterator[ConfigEntry]:
        """Yield the config entries in an unhealthy state that are not ignored or paused.

        Home Assistant sets an entry to SETUP_IN_PROGRESS for every retry attempt and back to
        SETUP_RETRY (or SETUP_ERROR) when it fails again. An entry counted in the last published result that
        is in SETUP_IN_PROGRESS now is such an attempt and keeps counting, so a cycle that runs during the
        attempt does not lower the count for one interval. An entry not counted before (first setup,
        start of Home Assistant, reload of a healthy entry) does not count while it sets up.
        """
        unhealthy_states = {
            ConfigEntryState.SETUP_ERROR,
            ConfigEntryState.SETUP_RETRY,
            ConfigEntryState.FAILED_UNLOAD,
        }
        return (
            entry
            for entry in self.hass.config_entries.async_entries()
            if (
                entry.state in unhealthy_states
                or (
                    entry.state is ConfigEntryState.SETUP_IN_PROGRESS
                    and entry.entry_id in self._counted_integration_entries
                )
            )
            and entry.entry_id not in self._ignored_integration_entries
            and self.pauses.get("entry", entry.entry_id) is None
        )

    def _count_unhealthy_integrations(self) -> int:
        """Return the number of config entries in an unhealthy state."""
        return sum(1 for _ in self._unhealthy_entries())

    def _list_unhealthy_integrations(self) -> list[str]:
        """Return the counted entries as sorted "domain: title" labels (#134), capped.

        The domain alone cannot tell two entries of the same integration apart,
        hence the title; an entry without a title is listed by its domain.
        """
        labels = sorted(
            f"{entry.domain}: {entry.title}" if entry.title else entry.domain
            for entry in self._unhealthy_entries()
        )
        return labels[:INTEGRATION_UNHEALTHY_LIST_CAP]

    def zombies_per_failed_entry(
        self, entity_ids: Iterable[str], failed: Iterable[str]
    ) -> tuple[tuple[str, int], ...]:
        """How many of these zombies belong to each of the failed integration entries, without entries that have
        none (`scoring.integration_points`)."""
        ent_reg = er.async_get(self.hass)
        counts = dict.fromkeys(failed, 0)
        for entity_id in entity_ids:
            entry = ent_reg.async_get(entity_id)
            if entry is not None and entry.config_entry_id in counts:
                counts[entry.config_entry_id] += 1
        return tuple((entry_id, own) for entry_id, own in counts.items() if own)

    async def _async_calc_maintenance(self) -> tuple[float, int, float]:
        """Calculate DB penalty with dynamic limit based on entity count."""
        db_mb = await self._async_get_db_size_mb()
        total_entities = len(self.hass.states.async_all())
        db_limit_mb = 1000 + (total_entities * 2.5)

        p_db = 0
        if db_mb < db_limit_mb:
            p_db = 0
        elif db_mb < db_limit_mb * 2.5:
            p_db = 10
        else:
            p_db = 30

        return db_mb, p_db, db_limit_mb

    async def _async_get_db_size_mb(self) -> float:
        """Return the HA database size in MB.

        If an external DB sensor is configured, its state is used directly
        (expected to report size in MB).  Otherwise falls back to measuring
        the local SQLite file via os.path.getsize.
        Returns 0.0 if no measurement is available (external DB without
        sensor, or missing SQLite file).
        """
        # External DB sensor override
        if self.db_sensor_id:
            val = self._get_float(self.db_sensor_id)
            if val > 0:
                _LOGGER.debug(
                    "HAGHS: Using external DB sensor '%s' — %.1f MB",
                    self.db_sensor_id,
                    val,
                )
                return val
            _LOGGER.debug(
                "HAGHS: External DB sensor '%s' returned %.1f — skipping DB penalty",
                self.db_sensor_id,
                val,
            )
            return 0.0

        # Default: local SQLite file
        try:
            size_bytes: int = await self.hass.async_add_executor_job(os.path.getsize, self._db_path)
            return size_bytes / (1024 * 1024)
        except OSError:
            _LOGGER.debug(
                "HAGHS: SQLite DB not found at %s — assuming external database",
                self._db_path,
            )
            return 0.0

    async def _async_load_update_first_seen(self) -> None:
        """Merge the stored first-seen times once per Home Assistant run.

        Each entry is {"since": ISO UTC, "version": offered latest_version}.
        Entries already known in this run win. Invalid data (not a mapping,
        not an update entity id, unparsable or future times, a version that
        is not a string or null) is skipped entry by entry; those updates
        start their window now. Without a store (first start after updating
        HAGHS) every pending update starts now.
        """
        # One load per entry and run (#217): reloads of the entry await the
        # same task before their first update calculation.
        tasks = self.hass.data[DOMAIN].setdefault(DATA_UPDATE_FIRST_SEEN_LOADED, {})
        task = tasks.get(self._entry_id)
        if task is None:
            task = tasks[self._entry_id] = self.hass.async_create_task(
                self._async_merge_update_first_seen(), "haghs update first-seen load"
            )
        await asyncio.shield(task)

    async def _async_merge_update_first_seen(self) -> None:
        """Read the store once and merge it into the shared first-seen dicts."""
        try:
            stored = await self._first_seen_store.async_load()
        except Exception as err:
            # Any store failure (I/O, a store from a newer HAGHS, a broken
            # envelope) must not break the update cycle (#103). It must not stay
            # silent either: copy the file before anything can overwrite it,
            # warn once (this runs once per Home Assistant run) and raise a repair.
            await self._async_report_unreadable_first_seen_store(err)
            return
        if stored is None:
            return
        now = dt_util.utcnow()
        skipped = 0
        for entity_id, value in stored.items() if isinstance(stored, dict) else ():
            since = value.get("since") if isinstance(value, dict) else None
            version = value.get("version") if isinstance(value, dict) else None
            seen = dt_util.parse_datetime(since) if isinstance(since, str) else None
            if (
                not isinstance(entity_id, str)
                or not entity_id.startswith("update.")
                or seen is None
                or seen.tzinfo is None
                or seen > now
                or not (version is None or isinstance(version, str))
            ):
                skipped += 1
                continue
            if entity_id not in self._update_first_seen:
                self._update_first_seen[entity_id] = seen
                self._update_seen_version[entity_id] = version
        if skipped or not isinstance(stored, dict):
            _LOGGER.debug(
                "HAGHS: Skipped invalid stored update first-seen data (%s entries)", skipped
            )

    async def _async_report_unreadable_first_seen_store(self, err: Exception) -> None:
        """Report the entry's unreadable store; without a copy, saving stays paused for this run."""
        kept = await async_report_unreadable_first_seen_store(
            self.hass, self._entry_id, self._first_seen_store.path, err
        )
        if not kept:
            self.hass.data[DOMAIN].setdefault(DATA_UPDATE_FIRST_SEEN_SAVE_BLOCKED, set()).add(
                self._entry_id
            )

    def _first_seen_data(self) -> dict[str, dict[str, str | None]]:
        """The first-seen times as stored (ISO 8601, UTC) with their offered version."""
        return {
            entity_id: {
                "since": seen.isoformat(),
                "version": self._update_seen_version.get(entity_id),
            }
            for entity_id, seen in self._update_first_seen.items()
        }

    async def _async_load_backup_missing(self) -> None:
        """Read the stored "no backup detected" time (#254) once per entry and Home Assistant run.

        A time already known in this run wins. An unreadable store, or a stored time that is
        unparsable, naive, in the future or of the wrong shape, is reported once (warning and a
        repair, as the lead time starts anew and a due deduction may come later); an unreadable
        store also pauses saving for this run, so the file is never overwritten.
        """
        tasks = self.hass.data[DOMAIN].setdefault(DATA_BACKUP_MISSING_LOADED, {})
        task = tasks.get(self._entry_id)
        if task is None:
            task = tasks[self._entry_id] = self.hass.async_create_task(
                self._async_merge_backup_missing(), "haghs backup missing load"
            )
        await asyncio.shield(task)

    async def _async_merge_backup_missing(self) -> None:
        """Read the store once and merge it into the shared per-entry times."""
        try:
            stored = await self._backup_missing_store.async_load()
        except Exception:
            self.hass.data[DOMAIN].setdefault(DATA_BACKUP_MISSING_SAVE_BLOCKED, set()).add(
                self._entry_id
            )
            _LOGGER.warning(
                "HAGHS: Could not read the stored backup lead time at %s; the %s days start"
                " again and the file is left as it is until the next restart",
                self._backup_missing_store.path,
                BACKUP_MISSING_LEAD_DAYS,
                exc_info=True,
            )
            self._report_backup_missing_unreadable()
            return
        if not stored:
            return  # no store yet, or a backup was detected when it was last saved
        since = stored.get("since") if isinstance(stored, dict) else None
        try:
            seen = dt_util.parse_datetime(since) if isinstance(since, str) else None
        except ValueError:  # the date pattern matches, the date does not exist (month 13)
            seen = None
        if seen is None or seen.tzinfo is None or seen > dt_util.utcnow():
            _LOGGER.warning(
                "HAGHS: Skipped invalid stored backup lead time %r at %s; the %s days start again",
                stored,
                self._backup_missing_store.path,
                BACKUP_MISSING_LEAD_DAYS,
            )
            self._report_backup_missing_unreadable()
            return
        self._backup_missing_since.setdefault(self._entry_id, seen)

    def _report_backup_missing_unreadable(self) -> None:
        """Show that the stored backup time was lost (#254): the 14 days start again from now."""
        self.hass.data[DOMAIN].setdefault(DATA_BACKUP_MISSING_UNREADABLE, set()).add(self._entry_id)
        try:
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                entry_issue_id(IssueIds.BACKUP_MISSING_UNREADABLE, self._entry_id),
                is_fixable=False,
                is_persistent=False,
                severity=ir.IssueSeverity.WARNING,
                translation_key=IssueIds.BACKUP_MISSING_UNREADABLE,
                translation_placeholders={
                    "path": str(self._backup_missing_store.path),
                    "days": str(BACKUP_MISSING_LEAD_DAYS),
                },
            )
        except Exception:
            _LOGGER.warning(
                "HAGHS: Could not create the repair for the stored backup time", exc_info=True
            )

    def _clear_backup_missing_unreadable(self) -> None:
        """A backup was seen: the lost stored time no longer matters (#254)."""
        reported = self.hass.data[DOMAIN].get(DATA_BACKUP_MISSING_UNREADABLE, set())
        if self._entry_id not in reported:
            return
        reported.discard(self._entry_id)
        ir.async_delete_issue(
            self.hass,
            DOMAIN,
            entry_issue_id(IssueIds.BACKUP_MISSING_UNREADABLE, self._entry_id),
        )

    def _schedule_backup_missing_save(self) -> None:
        """Save the "no backup detected" time soon, unless saving is paused for this run."""
        if self._entry_id in self.hass.data[DOMAIN].get(DATA_BACKUP_MISSING_SAVE_BLOCKED, set()):
            return
        self._backup_missing_store.async_delay_save(
            self._backup_missing_data, FIRST_SEEN_SAVE_DELAY
        )

    def _backup_missing_data(self) -> dict[str, str]:
        """The stored "no backup detected" time (ISO 8601, UTC); empty while a backup is detected."""
        since = self._backup_missing_since.get(self._entry_id)
        return {"since": since.isoformat()} if since is not None else {}

    def _calc_backup(self) -> _BackupResult:
        """Backup Health from the add-on and the built-in backup integration (#218).

        The add-on's ``binary_sensor.backups_stale`` counts while it is ``on`` or ``off``.
        The built-in integration's sensors (last success, next scheduled run) are found in
        the entity registry by platform and unique id; the check runs only when both are
        readable, so disabling or ignoring either (ignore label or pattern) switches it
        off. While a schedule is set, an automatic backup is stale when the last
        successful one is older than 8 days (Deniz, 2026-11-11; the public sensors carry
        no schedule interval). No successful automatic backup known: a recommendation only,
        no deduction. Stale from any source costs the points once.

        v2.6 (#254): an external backup sensor (the option's timestamp sensor or
        input_datetime) is checked against its maximum age like a third source. The switch
        for backups made outside Home Assistant, or a backup source the user switched off
        (disabled, configured ignore label or pattern), is user_confirmed. Every other state
        without ok or stale (no source, no schedule, a source that cannot say) is "no backup
        detected": once it has lasted BACKUP_STARTUP_GRACE_MINUTES the repair shows, and the
        points count BACKUP_MISSING_LEAD_DAYS after the last ok, stale or confirmed state HAGHS
        saw (Deniz, 2026-12-09). It does not start while Home Assistant is starting; a stored
        time and a deduction already due go on until a backup is seen. A silent external sensor
        is not covered by another switched-off source, only by the switch or by switching off
        that sensor itself; nor is a missing schedule of readable built-in backups.
        """
        ent_reg = er.async_get(self.hass)
        now = dt_util.utcnow()

        # A backup source switched off by the user (disabled, configured ignore label or pattern;
        # the v2.5 way to say "I back up elsewhere") counts like the switch below (#254). Hidden
        # only by an active conditional label, or disabled by Home Assistant or the integration
        # itself: not read, like a missing sensor.
        switched_off: list[str] = []

        def read(entity_id: str | None) -> State | None:
            if entity_id is None:
                return None
            entity_entry = ent_reg.async_get(entity_id)
            state = self.hass.states.get(entity_id)
            if not self._is_ignored(entity_id, entity_entry, pauses=False):
                return state
            if state is None and entity_entry is None:
                return None  # a broad pattern alone is no source
            if state is not None and state.attributes.get("restored", False):
                return None  # left by an integration that is gone: no source, not switched off
            disabled_by = entity_entry.disabled_by if entity_entry is not None else None
            if (disabled_by is not None and not _disabled_not_by_user(self.hass, entity_entry)) or (
                disabled_by is None
                and self._is_ignored(entity_id, entity_entry, self._base_ignore_labels)
            ):
                switched_off.append(entity_id)
            return None

        def as_time(state: State | None) -> datetime | None:
            if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                return None
            value = dt_util.parse_datetime(state.state)
            if value is None or value.tzinfo is None:
                return None
            return value

        def core(key: str) -> State | None:
            return read(ent_reg.async_get_entity_id("sensor", BACKUP_PLATFORM, key))

        addon = read(BACKUP_ADDON_ENTITY)
        addon_present = addon is not None and addon.state in (STATE_ON, STATE_OFF)
        addon_stale = addon_present and addon is not None and addon.state == STATE_ON

        success_state = core(BACKUP_LAST_SUCCESS_KEY)
        next_state = core(BACKUP_NEXT_KEY)
        core_present = success_state is not None and next_state is not None
        last_success = as_time(success_state) if core_present else None
        if last_success is not None and last_success > now + timedelta(minutes=5):
            last_success = None  # a time in the future (clock moved back) is not trusted
        # Whole hours, the same value as the attribute, so stale means age_hours > max_age_hours.
        age_hours = (
            max(0, int((now - last_success).total_seconds() // 3600))
            if last_success is not None
            else None
        )

        core_status: str | None = None
        if core_present and next_state is not None:
            if next_state.state == STATE_UNKNOWN:
                core_status = "not_configured"  # HA's schedule is "never"
            elif last_success is None or as_time(next_state) is None:
                # Unavailable, or no successful automatic backup yet: never a stale deduction from
                # a sensor that cannot say whether a schedule is set (Deniz, 2026-11-11).
                core_status = "unknown"
            elif age_hours is not None and age_hours > BACKUP_MAX_AGE_HOURS:
                core_status = "stale"
            else:
                core_status = "ok"

        ext_present = self._external_backup_present()
        ext_time = self._external_backup_time(read(self._backup_external)) if ext_present else None
        ha_switched_off = bool(switched_off)  # the external sensor included
        if ext_time is not None and ext_time > now + timedelta(minutes=5):
            ext_time = None  # a time in the future is not trusted
        ext_age = (
            max(0, int((now - ext_time).total_seconds() // 3600)) if ext_time is not None else None
        )
        ext_status: str | None = None
        if ext_present:
            if ext_age is None:
                ext_status = "unknown"
            elif ext_age > self._backup_external_max_age_hours:
                ext_status = "stale"
            else:
                ext_status = "ok"

        source = {
            (True, True): "both",
            (True, False): "addon",
            (False, True): "core",
            (False, False): "external" if ext_present else "none",
        }[(addon_present, core_present)]
        if addon_stale or core_status == "stale" or ext_status == "stale":
            status = "stale"
        elif core_status == "ok" or addon_present or ext_status == "ok":
            status = "ok"  # a working add-on or external backup covers an instance without automatic backups
        elif self._backup_outside_ha or (
            # A switched-off source confirms only while no other source names a cause: the
            # built-in backups readable without a schedule or a successful backup, or a silent
            # external sensor the user did not switch off itself.
            ha_switched_off
            and core_status is None
            and (ext_status != "unknown" or self._backup_external in switched_off)
        ):
            status = "user_confirmed"
        else:
            # The built-in backups name the cause first (no schedule); then a silent external sensor.
            status = core_status or ("unknown" if ext_status == "unknown" else "no_source")
        starting = (now - self._boot_time).total_seconds() < BACKUP_STARTUP_GRACE_MINUTES * 60
        if (
            starting
            and status == "user_confirmed"
            and not self._backup_outside_ha
            and self._backup_missing_since.get(self._entry_id) is not None
        ):
            # While the other sensors still load, a switched-off source may only look like the
            # last one: it does not end a stored time then, the sources cannot say yet.
            status = "unknown"
        confirmed = status in ("ok", "stale", "user_confirmed")
        missing_since = self._track_backup_missing(confirmed, starting, now)
        missing_due = (
            not confirmed
            and missing_since is not None
            and now - missing_since >= timedelta(days=BACKUP_MISSING_LEAD_DAYS)
        )
        # Only the built-in backups name a cause, and not while the sensors may still load.
        reason = (
            core_status
            if not starting
            and status == core_status
            and core_status in ("not_configured", "unknown")
            else None
        )
        return _BackupResult(
            p_backup=BACKUP_PENALTY if status == "stale" or missing_due else 0,
            source=source,
            status=status,
            last_success=last_success.isoformat() if last_success is not None else None,
            age_hours=age_hours,
            max_age_hours=BACKUP_MAX_AGE_HOURS if core_present else None,
            # Set with its recommendation: the cause the built-in backups name, or the time.
            unverified=not confirmed and (reason is not None or missing_since is not None),
            reason=reason,
            missing_since=missing_since.isoformat() if missing_since is not None else None,
            missing_due=missing_due,
            external_last_success=ext_time.isoformat() if ext_time is not None else None,
            external_age_hours=ext_age,
            external_max_age_hours=self._backup_external_max_age_hours if ext_present else None,
        )

    def _external_backup_present(self) -> bool:
        """Whether the external backup sensor from the options counts as a source (#254).

        It counts while it has a state or a registry entry; without a state (still loading,
        disabled or ignored by the user) it cannot say. It is no source when it does not exist
        (deleted), when Home Assistant or its integration disabled it, while only an active
        conditional label hides it, or when its state is only restored by Home Assistant (its
        integration is gone or not loaded).
        """
        if self._backup_external is None:
            return False
        entity_entry = er.async_get(self.hass).async_get(self._backup_external)
        state = self.hass.states.get(self._backup_external)
        if _disabled_not_by_user(self.hass, entity_entry):
            return False
        if self._is_ignored(
            self._backup_external, entity_entry, pauses=False
        ) and not self._is_ignored(self._backup_external, entity_entry, self._base_ignore_labels):
            return False  # hidden only by an active conditional label: not read, like a missing one
        if state is not None:
            return not state.attributes.get("restored", False)
        return entity_entry is not None

    @staticmethod
    def _external_backup_time(state: State | None) -> datetime | None:
        """The last backup time of the external sensor (#254), or None when it cannot say.

        A timestamp sensor carries an ISO 8601 time with offset; an input_datetime with a date
        carries the epoch seconds in its ``timestamp`` attribute (a time-only helper has no date).
        """
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None
        if state.domain == "input_datetime":
            stamp = state.attributes.get("timestamp")
            if not state.attributes.get("has_date") or not isinstance(stamp, (int, float)):
                return None
            if isinstance(stamp, bool):
                return None
            return dt_util.utc_from_timestamp(stamp)
        try:
            value = dt_util.parse_datetime(state.state)
        except ValueError:  # the date pattern matches, the date does not exist (month 13)
            return None
        if value is None or value.tzinfo is None:
            return None
        return value

    def _track_backup_missing(
        self, confirmed: bool, starting: bool, now: datetime
    ) -> datetime | None:
        """Since when no backup was detected (#254); None while ok, stale or confirmed.

        The time is the last moment HAGHS saw ok, stale or confirmed in this run (otherwise the
        first time it saw no backup), kept per entry across reloads and restarts in its own
        store; a restart does not reset it. It starts only after BACKUP_STARTUP_GRACE_MINUTES
        without a backup counted from the end of the start grace, so a sensor that is briefly
        unavailable or slow to load (an add-on update, a reload, a restart) raises no repair; a
        stored time goes on, and a working or confirmed backup ends it at any time.
        """
        since = self._backup_missing_since.get(self._entry_id)
        if confirmed:
            self._backup_confirmed_at = now
            self._backup_silent_from = None
            self._clear_backup_missing_unreadable()
            if since is not None:
                del self._backup_missing_since[self._entry_id]
                self._schedule_backup_missing_save()
            return None
        if since is not None or starting:
            return since  # a stored time goes on; a silence during the start does not count
        if self._backup_silent_from is None:
            self._backup_silent_from = now
        if now - self._backup_silent_from < timedelta(minutes=BACKUP_STARTUP_GRACE_MINUTES):
            return None
        since = self._backup_confirmed_at or self._backup_silent_from
        self._backup_missing_since[self._entry_id] = since
        self._schedule_backup_missing_save()
        return since

    def update_counts_from(self, entity_id: str) -> datetime | None:
        """When a pending update that the last result did not count starts to count (#26): the time HAGHS first saw
        its offered version plus UPDATE_GRACE_DAYS, in UTC, as of that result (so it always agrees with
        ``cycle_updates``); None for a counted or unknown update. Read-only: the panel shows it for the updates that
        wait in the grace period; counting stays with ``_calc_updates``."""
        return self.cycle_update_counts_from.get(entity_id)

    def _calc_updates(
        self, backup: _BackupResult | None = None
    ) -> tuple[int, int, int, int, list[str]]:
        """Calculate update and core-lag penalties; the backup penalty comes from ``backup``.

        ``backup`` is this cycle's ``_calc_backup()`` result (computed once per cycle);
        without it the backup check runs here.

        Returns (p_backup, update_count, p_updates, p_core_lag, pending_updates).
        Update entities with the ignore label or matching an ignore pattern
        are excluded from counting and penalties. Pending updates appear in
        pending_updates immediately but only contribute to update_count after
        UPDATE_GRACE_DAYS (#26). Core lag threshold: >= 3 months behind. An ignored
        Core update entity (label or pattern, the same check as the pending updates)
        costs no Core lag points; it sets ``_core_lag_ignored`` instead (#256). A Core
        version the user skipped in Home Assistant (``skipped_version`` equals
        ``latest_version``) costs no Core lag points either; it sets
        ``_core_lag_skipped`` to that version instead (C-2). The ignore rule wins when
        both apply; a newer offered version counts again.
        """
        p_backup = (backup if backup is not None else self._calc_backup()).p_backup

        ent_reg = er.async_get(self.hass)
        now = dt_util.utcnow()
        grace = timedelta(days=UPDATE_GRACE_DAYS)
        update_count = 0
        pending_updates: list[str] = []
        currently_pending: set[str] = set()
        changed = False
        self._attempt_updates = {}
        self._attempt_update_counts_from = {}

        for state in self.hass.states.async_all():
            if state.domain != "update" or state.state != "on":
                continue
            entity_entry = ent_reg.async_get(state.entity_id)
            if self._is_ignored(state.entity_id, entity_entry):
                continue

            currently_pending.add(state.entity_id)
            version = state.attributes.get("latest_version")
            version = version if version is None or isinstance(version, str) else str(version)
            if (
                state.entity_id not in self._update_first_seen
                or self._update_seen_version.get(state.entity_id) != version
            ):
                # New pending update, or a newer offered version: a new window.
                self._update_first_seen[state.entity_id] = now
                self._update_seen_version[state.entity_id] = version
                changed = True
            first_seen = self._update_first_seen[state.entity_id]
            name = state.attributes.get("friendly_name", state.entity_id)
            pending_updates.append(name)
            counted = now - first_seen >= grace
            self._attempt_updates[state.entity_id] = counted
            if counted:
                update_count += 1
            else:
                # b6: when it starts to count, for the panel (not used for counting).
                self._attempt_update_counts_from[state.entity_id] = (
                    dt_util.as_utc(first_seen) + grace
                )

        # Prune entries for updates that are done (installed or skipped: state
        # "off"), ignored, or gone (no state and no registry entry). An update
        # entity that is not ready yet (no state but registered, unavailable,
        # unknown) keeps its stored window: right after a restart many update
        # entities appear only after HAGHS's first refresh.
        for stale_id in list(self._update_first_seen):
            if stale_id in currently_pending:
                continue
            state = self.hass.states.get(stale_id)
            entity_entry = ent_reg.async_get(stale_id)
            # Disabled counts as ignored.
            ignored = self._is_ignored(stale_id, entity_entry, pauses=False)
            if not ignored and state is None and entity_entry is not None:
                continue  # registered, no state yet: not ready
            if (
                not ignored
                and state is not None
                and state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN, STATE_ON)
            ):
                continue  # not ready, or on: paused, so after the pause or its Undo it counts as before
            del self._update_first_seen[stale_id]
            self._update_seen_version.pop(stale_id, None)
            changed = True
        if changed and self._entry_id not in self.hass.data[DOMAIN].get(
            DATA_UPDATE_FIRST_SEEN_SAVE_BLOCKED, set()
        ):
            self._first_seen_store.async_delay_save(self._first_seen_data, FIRST_SEEN_SAVE_DELAY)

        p_core_lag = 0
        self._core_lag_ignored = False
        self._core_lag_skipped = None
        core_entity_id = self._detect_core_update_entity()
        core_state = self.hass.states.get(core_entity_id) if core_entity_id else None
        if core_entity_id and core_state:
            current: str | None = core_state.attributes.get("installed_version")
            latest: str | None = core_state.attributes.get("latest_version")
            if current and latest and "." in current and "." in latest:
                try:
                    cur_parts = [int(x) for x in current.split(".")[:2]]
                    lat_parts = [int(x) for x in latest.split(".")[:2]]
                    if ((lat_parts[0] * 12) + lat_parts[1]) - (
                        (cur_parts[0] * 12) + cur_parts[1]
                    ) >= 3:
                        # A pause waits until something is back; it never hides an outdated Core.
                        if self._is_ignored(
                            core_entity_id, ent_reg.async_get(core_entity_id), pauses=False
                        ):
                            self._core_lag_ignored = True
                        elif _skipped_version(core_state.attributes) == latest:
                            self._core_lag_skipped = latest
                        else:
                            p_core_lag = 20
                except (ValueError, IndexError):
                    pass

        p_updates = update_penalty(update_count, p_core_lag)
        return p_backup, update_count, p_updates, p_core_lag, pending_updates

    # ------------------------------------------------------------------
    # Config Audit — bonus for good recorder configuration
    # ------------------------------------------------------------------

    def _calc_config_audit(self) -> int:
        """Calculate config audit bonus based on recorder configuration.

        Awards bonus points (reduces net penalty) for good practices:
          +5  if the recorder keeps at most RECORDER_GOOD_KEEP_DAYS days (HA's
              default; HA always sets purge_keep_days, so "configured" alone
              would reward every installation)
          +5  if a user include/exclude entity filter is active (HA leaves
              the filter at None without one)
        Max bonus: 10.
        """
        bonus = 0
        if self.recorder_info.available:
            keep_days = self.recorder_info.keep_days
            if keep_days is not None and keep_days <= RECORDER_GOOD_KEEP_DAYS:
                bonus += 5
            if self.recorder_info.entity_filter_active:
                bonus += 5
        return bonus

    # ------------------------------------------------------------------
    # Repairs — open repair issues from other integrations (#97)
    # ------------------------------------------------------------------

    def _calc_repairs(self) -> tuple[int, int, list[str]]:
        """Count open repair issues and derive the penalty (#97).

        Counts every issue in HA's issue registry that is active, not
        dismissed by the user (native "Ignore" in the repairs UI) and owned
        by another integration. HAGHS's own repairs are excluded: they
        describe the integration's own prerequisites and would make the
        score depend on HAGHS' own diagnosis.

        Returns (penalty, full count, capped "domain/issue_id" list).
        """
        try:
            registry = ir.async_get(self.hass)
            identifiers = sorted(
                f"{entry.domain}/{entry.issue_id}"
                for entry in registry.issues.values()
                if entry.active and entry.dismissed_version is None and entry.domain != DOMAIN
            )
        except Exception:
            _LOGGER.warning("HAGHS: Failed to read the issue registry", exc_info=True)
            return 0, 0, []

        penalty = repair_penalty(len(identifiers))
        return penalty, len(identifiers), identifiers[:REPAIR_LIST_CAP]

    # ------------------------------------------------------------------
    # Recorder info reader
    # ------------------------------------------------------------------

    def _read_recorder_info(self) -> _RecorderInfo:
        """Read recorder configuration through Home Assistant's recorder helper (#236).

        Safe access — returns empty _RecorderInfo if recorder is not loaded
        or not available (e.g. external database without recorder component).
        """
        try:
            try:
                recorder = get_recorder_instance(self.hass)
            except KeyError:
                _LOGGER.debug("HAGHS: Recorder not set up; config audit without recorder data")
                return _RecorderInfo()

            keep_days = getattr(recorder, "keep_days", None)
            entity_filter = getattr(recorder, "entity_filter", None)

            return _RecorderInfo(
                keep_days=keep_days,
                entity_filter_active=entity_filter is not None,
                available=True,
            )
        except Exception:
            _LOGGER.warning(
                "HAGHS: Failed to read recorder info — skipping",
                exc_info=True,
            )
            return _RecorderInfo()

    # ------------------------------------------------------------------
    # Dynamic core update entity detection
    # ------------------------------------------------------------------

    def _detect_core_update_entity(self) -> str | None:
        """Dynamically find the HA Core update entity.

        Searches the update domain for an entity that represents
        Home Assistant Core.  Works across Supervised, Docker, and K8s setups.

        Detection strategy (first match wins):
          1. entity_id contains 'home_assistant_core'
          2. title attribute contains 'Home Assistant Core' (case-insensitive)
        """
        for state in self.hass.states.async_all("update"):
            eid = state.entity_id
            if "home_assistant_core" in eid:
                return eid
            title = state.attributes.get("title", "")
            if title and "home assistant core" in title.lower():
                return eid
        _LOGGER.debug("HAGHS: No HA Core update entity found — core lag check skipped")
        return None

    # ------------------------------------------------------------------
    # Recommendations builder
    # ------------------------------------------------------------------

    async def _async_load_rec_translations(self) -> dict[str, str]:
        """Resolve the recommendation templates for the configured language.

        Reads the "common" translation category of this integration and
        strips the cache key prefix. Missing keys, missing language files
        and errors all leave the dict empty; _rec() then falls back to the
        const.py defaults.
        """
        try:
            raw = await async_get_translations(
                self.hass,
                self.hass.config.language,
                "common",
                integrations=[DOMAIN],
            )
        except Exception:
            _LOGGER.warning("HAGHS: Failed to load translations", exc_info=True)
            return {}
        prefix = f"component.{DOMAIN}.common."
        return {
            key.removeprefix(prefix): value for key, value in raw.items() if key.startswith(prefix)
        }

    def _rec(self, key: str) -> str:
        """Return the template for *key*: translated if present, else English."""
        return self._rec_translations.get(key, REC_TEMPLATES[key])

    def _rec_count(self, key: str, count: int) -> str:
        """Return the template for *key* in the form for *count*: `<key>_one` for exactly 1, else `<key>`.

        HA's translations are plain str.format() templates and cannot choose a plural form themselves.
        """
        return self._rec(f"{key}_one" if count == 1 else key)

    def _build_recommendations(
        self,
        hw: _HardwareResult,
        app: _ApplicationResult,
    ) -> list[_RecLine]:
        """Build human-readable recommendation strings, each with its template key.

        Templates resolve via HA translations (category "common"); the
        const.py defaults are the final fallback.
        """
        advice: list[_RecLine] = []

        def add(key: str, text: str) -> None:
            advice.append(_RecLine(key, text))

        if app.stale.watch_count > 0:
            add(
                "rec_stale",
                self._rec_count("rec_stale", app.stale.watch_count).format(
                    count=app.stale.watch_count,
                    hours=self.stale_threshold_hours,
                    penalty=app.stale.penalty,
                ),
            )
        if hw.p_cpu > 0:
            cpu_key = "rec_cpu_load_psi" if hw.cpu_used_psi else "rec_cpu_load_classic"
            add(cpu_key, self._rec(cpu_key).format(cpu_pct=hw.cpu))
        if hw.p_ram > 0:
            ram_key = "rec_ram_pressure_psi" if hw.ram_used_psi else "rec_ram_pressure_classic"
            add(ram_key, self._rec(ram_key).format(ram_pct=hw.ram))
        if self._cpu_ram_unmeasured(hw):
            add("rec_cpu_ram_unmeasured", self._rec("rec_cpu_ram_unmeasured"))
        if hw.p_io > 0:
            add("rec_io_pressure", self._rec("rec_io_pressure").format(io_pct=hw.io))
        if self._is_disk_low_sd(hw):
            add(
                "rec_disk_sd_low",
                self._rec("rec_disk_sd_low").format(
                    free_gb=hw.disk_free / _GB,
                    storage_type=self._storage_type,
                ),
            )
        elif self._is_disk_low_ssd(hw):
            add(
                "rec_disk_ssd_low", self._rec("rec_disk_ssd_low").format(free_gb=hw.disk_free / _GB)
            )
        if app.db_mb > app.db_limit_mb:
            add(
                "rec_db_over_limit",
                self._rec("rec_db_over_limit").format(
                    db_gb=app.db_mb / 1000,
                    limit_gb=app.db_limit_mb / 1000,
                ),
            )
        if hw.p_power > 0:
            add("rec_power_unstable", self._rec("rec_power_unstable"))
        if app.p_backup > 0 and not app.backup.missing_due:
            add("rec_backup_stale", self._rec("rec_backup_stale"))
        if app.backup.unverified:
            # The reason (no schedule, no successful backup known), then since when and from when
            # it costs points (#254, Deniz 2026-12-09).
            reason = {
                "not_configured": "rec_backup_no_schedule",
                "unknown": "rec_backup_unknown",
            }.get(app.backup.reason or "")
            if reason is not None:
                add(reason, self._rec(reason))
            if app.backup.missing_since is not None:
                since, due = _backup_missing_dates(app.backup.missing_since)
                add(
                    "rec_backup_missing",
                    self._rec("rec_backup_missing").format(
                        date=since, due=due, points=BACKUP_PENALTY
                    ),
                )
        if app.update_count > 0:
            add(
                "rec_updates_pending",
                self._rec_count("rec_updates_pending", app.update_count).format(
                    count=app.update_count
                ),
            )
        if app.p_zombie > 0:
            add(
                "rec_zombies",
                self._rec_count("rec_zombies", app.zombie_count).format(count=app.zombie_count),
            )
        if app.p_core_lag > 0:
            add("rec_core_lag", self._rec("rec_core_lag"))
        if app.core_lag_ignored:
            add("rec_core_lag_ignored", self._rec("rec_core_lag_ignored"))
        if app.core_lag_skipped is not None:
            add(
                "rec_core_lag_skipped",
                self._rec("rec_core_lag_skipped").format(version=app.core_lag_skipped),
            )
        if app.integration_unhealthy_count > 0:
            add(
                "rec_integration_health",
                self._rec_count("rec_integration_health", app.integration_unhealthy_count).format(
                    count=app.integration_unhealthy_count
                ),
            )
        missing_bonus = CONFIG_AUDIT_MAX_BONUS - app.config_bonus
        if missing_bonus > 0 and not self._pillar_failed("application"):
            add("rec_config_audit", self._rec("rec_config_audit").format(missing=missing_bonus))
        if app.p_repairs > 0:
            add(
                "rec_repairs",
                self._rec_count("rec_repairs", app.repair_count).format(count=app.repair_count),
            )
        if app.dead_device_count > 0:
            add(
                "rec_dead_devices",
                self._rec_count("rec_dead_devices", app.dead_device_count).format(
                    count=app.dead_device_count
                ),
            )
        if app.empty_device_count > 0:
            add(
                "rec_empty_devices",
                self._rec_count("rec_empty_devices", app.empty_device_count).format(
                    count=app.empty_device_count
                ),
            )
        return advice + self._failure_recommendations()

    def _is_disk_low_sd(self, hw: _HardwareResult) -> bool:
        """Return True if the SD-card / eMMC low-disk threshold is met."""
        return (
            self._storage_type in ("sd-card", "emmc")
            and hw.disk_total > 0
            and hw.disk_free < 5 * _GB
        )

    def _is_disk_low_ssd(self, hw: _HardwareResult) -> bool:
        """Return True if the SSD low-disk threshold (<10 % free) is met."""
        if self._storage_type != "ssd" or hw.disk_total <= 0:
            return False
        return (hw.disk_free / hw.disk_total) * 100 < 10

    def _build_rec_flags(
        self,
        hw: _HardwareResult,
        app: _ApplicationResult,
    ) -> dict[str, bool]:
        """Mirror _build_recommendations as a flat dict of boolean attributes.

        Dashboards and external integrations should read these via state_attr
        instead of parsing the rendered recommendations string. Keep the keys
        in sync with REC_FLAG_KEYS in const.py.
        """
        return {
            "rec_cpu_load": hw.p_cpu > 0,
            "rec_ram_pressure": hw.p_ram > 0,
            "rec_io_pressure": hw.p_io > 0,
            "rec_disk_low": self._is_disk_low_sd(hw) or self._is_disk_low_ssd(hw),
            "rec_db_over_limit": app.db_mb > app.db_limit_mb,
            "rec_power_unstable": hw.p_power > 0,
            "rec_backup_stale": app.p_backup > 0 and not app.backup.missing_due,
            "rec_updates_pending": app.update_count > 0,
            "rec_zombie": app.zombie_count > 0,
            "rec_core_lag": app.p_core_lag > 0,
            "rec_integration_health": app.integration_unhealthy_count > 0,
            "rec_config_audit": (CONFIG_AUDIT_MAX_BONUS - app.config_bonus) > 0
            and not self._pillar_failed("application"),
            "rec_repairs": app.p_repairs > 0,
            "rec_dead_devices": app.dead_device_count > 0,
            "rec_empty_devices": app.empty_device_count > 0,
            "rec_stale": app.stale.watch_count > 0,
            "rec_pillar_fallback": bool(self._failed_pillars()),
            "rec_update_failed": False,
            "rec_cpu_ram_unmeasured": self._cpu_ram_unmeasured(hw),
            "rec_backup_unverified": app.backup.unverified,
            "rec_core_lag_ignored": app.core_lag_ignored,
            "rec_core_lag_skipped": app.core_lag_skipped is not None,
        }

    def _sync_cpu_ram_issue(self, hw: _HardwareResult) -> None:
        """Keep the non-blocking repair in step with the measured state; touch it only on a change (#123).

        Each HAGHS entry has its own repair (#217). A failing issue registry must not stop the
        update cycle: one WARNING per failure streak, and the remembered state changes only after
        a successful sync, so the next cycle tries again.
        """
        if self._pillar_failed("hardware"):
            return
        missing = self._cpu_ram_unmeasured(hw)
        if missing == self._cpu_ram_issue:
            # Nothing to sync: a failure streak is over, so the next failure warns again.
            self._failed_informational.discard(REPAIR_SYNC)
            return
        issue_id = entry_issue_id(IssueIds.FALLBACK_MISSING, self._entry_id)
        try:
            if missing:
                ir.async_create_issue(
                    self.hass,
                    DOMAIN,
                    issue_id,
                    data={"entry_id": self._entry_id},
                    is_fixable=True,
                    is_persistent=False,
                    severity=ir.IssueSeverity.WARNING,
                    translation_key=IssueIds.FALLBACK_MISSING,
                )
            else:
                ir.async_delete_issue(self.hass, DOMAIN, issue_id)
        except Exception:
            if REPAIR_SYNC not in self._failed_informational:
                self._failed_informational.add(REPAIR_SYNC)
                _LOGGER.warning(
                    "HAGHS: Could not update its CPU/RAM repair; the score is not affected and"
                    " the next update tries again",
                    exc_info=True,
                )
            else:
                _LOGGER.debug("HAGHS: CPU/RAM repair update still failing", exc_info=True)
            return
        self._failed_informational.discard(REPAIR_SYNC)
        self._cpu_ram_issue = missing

    def _sync_backup_issue(self, app: _ApplicationResult) -> None:
        """Keep the "no backup detected" repair (#254) in step: shown with the time, it names the day the points start.

        Like the CPU/RAM repair: one per entry, touched only on a change, a failing issue registry
        warns once per failure streak and is retried on the next update.
        """
        if self._pillar_failed("application"):
            return
        since = app.backup.missing_since
        # The local dates belong to the key: a new time zone rewrites them.
        key = f"{since}|{_backup_missing_dates(since)}" if since is not None else None
        if self._backup_issue_synced and key == self._backup_issue:
            self._failed_informational.discard(BACKUP_REPAIR_SYNC)
            return
        issue_id = entry_issue_id(IssueIds.BACKUP_MISSING, self._entry_id)
        try:
            if since is not None:
                seen, starts = _backup_missing_dates(since)
                ir.async_create_issue(
                    self.hass,
                    DOMAIN,
                    issue_id,
                    is_fixable=False,
                    is_persistent=False,
                    severity=ir.IssueSeverity.WARNING,
                    translation_key=IssueIds.BACKUP_MISSING,
                    translation_placeholders={
                        "since": seen,
                        "date": starts,
                        "points": str(BACKUP_PENALTY),
                    },
                )
            else:
                ir.async_delete_issue(self.hass, DOMAIN, issue_id)
        except Exception:
            if BACKUP_REPAIR_SYNC not in self._failed_informational:
                self._failed_informational.add(BACKUP_REPAIR_SYNC)
                _LOGGER.warning(
                    "HAGHS: Could not update its backup repair; the score is not affected and"
                    " the next update tries again",
                    exc_info=True,
                )
            else:
                _LOGGER.debug("HAGHS: Backup repair update still failing", exc_info=True)
            return
        self._failed_informational.discard(BACKUP_REPAIR_SYNC)
        self._backup_issue = key
        self._backup_issue_synced = True

    def _cpu_ram_unmeasured(self, hw: _HardwareResult) -> bool:
        """CPU or RAM left out of a measured hardware pillar (not for the neutral fallback)."""
        return hw.cpu_ram_source in (
            CPU_RAM_SOURCE_PARTIAL,
            CPU_RAM_SOURCE_NONE,
        ) and not self._pillar_failed("hardware")

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _get_float(self, entity_id: str | None) -> float:
        """Safely read a float value from an entity state."""
        if not entity_id:
            return 0.0
        state = self.hass.states.get(entity_id)
        if not state or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
            return 0.0
        try:
            return float(state.state)
        except (ValueError, TypeError):
            return 0.0
