"""When something counts as missing: the rules the zombie check, the memory across restarts, the pauses and the panel share.

A state says whether an entity is missing (`zombie_state`), the device behind it whether that is on purpose
(`context_entity`, #316), and the grace period since when it counts (`Grace`).
"""

from __future__ import annotations

from collections.abc import Callable, Collection
from datetime import datetime
from typing import Protocol

from homeassistant.const import (
    ATTR_ASSUMED_STATE,
    ATTR_GROUP_ENTITIES,
    ATTR_RESTORED,
    CONF_ENTITIES,
    STATE_OFF,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    EntityCategory,
    UnitOfTime,
)
from homeassistant.core import State
from homeassistant.helpers import entity_registry as er

from .const import (
    CONF_BATTERY_GRACE_MINUTES,
    CONF_ZOMBIE_GRACE_MINUTES,
    DEFAULT_BATTERY_GRACE_MINUTES,
    DEFAULT_ZOMBIE_GRACE_MINUTES,
)
from .options import OPTIONS_FLOW, OptionSpec, Settings, number
from .system import System

OPTIONS = (
    GRACE_MINUTES := OptionSpec(
        CONF_ZOMBIE_GRACE_MINUTES,
        "zombies_stale",
        number(1, 240, UnitOfTime.MINUTES),
        order=120,
        default=DEFAULT_ZOMBIE_GRACE_MINUTES,
        flows=OPTIONS_FLOW,
    ),
    BATTERY_GRACE_MINUTES := OptionSpec(
        CONF_BATTERY_GRACE_MINUTES,
        "zombies_stale",
        number(1, 240, UnitOfTime.MINUTES),
        order=130,
        default=DEFAULT_BATTERY_GRACE_MINUTES,
        flows=OPTIONS_FLOW,
    ),
)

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

GROUP_PLATFORM = "group"


def zombie_domain(domain: str) -> bool:
    """Whether entities of the domain can be zombies (and count in the zombie denominator)."""
    return domain not in ZOMBIE_EXCLUDED_DOMAINS


def zombie_state(state: State) -> bool:
    """Whether the state is a zombie state in its domain (before grace, registry and ignore checks).

    An entity that says itself that it only assumes its state (`assumed_state`: a radio blind, a switch without
    feedback) hears nothing from its device. `unknown` means that nobody has used it since the start, for good if
    nobody does, so it is no zombie. `unavailable` stays one.
    """
    if not zombie_domain(state.domain):
        return False
    if state.state == STATE_UNAVAILABLE:
        return True
    return (
        state.state == STATE_UNKNOWN
        and state.domain in ZOMBIE_UNKNOWN_DOMAINS
        and state.attributes.get(ATTR_ASSUMED_STATE) is not True
    )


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
    system: System, recently_changed: Callable[[State], bool] | None = None
) -> set[DeviceEntry]:
    """(device id, config entry id) of every device with an entity of that entry that vouches for it (#316).

    One pass over the state machine. A sibling vouches when it is a registered, enabled entity with a config entry,
    in a zombie domain (an `update` entity or a helper never does) but not a button (another context button says
    nothing about the device), and it either reports a real reading (`reports_a_reading`) or changed less than the
    regular zombie grace period ago (`recently_changed`, `Grace.within_regular`), so a short
    outage does not turn a long-unavailable context button into a zombie at once. Each sibling counts for its own
    entry only, so an entity another integration attached to the device (for example Battery Notes) does not count
    for the device's buttons. Ignored and hidden siblings count: the rule is about reachability, not about scoring.
    The same set serves configuration entities reading `unknown` (`context_config_entity`, b6): such an entity is no
    reading, so once its regular grace has passed it vouches neither for itself nor for another one of its device;
    inside that grace it vouches like any sibling that just changed (the short-outage window, at most the regular
    grace period).
    """
    found: set[DeviceEntry] = set()
    for state in system.states:
        if not zombie_domain(state.domain) or state.domain == "button":
            continue
        if not reports_a_reading(state) and (
            recently_changed is None or not recently_changed(state)
        ):
            continue
        entry = system.entity(state.entity_id)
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
    system: System, recently_changed: Callable[[State], bool] | None = None
) -> Callable[[], set[DeviceEntry]]:
    """`devices_with_available_entity`, computed on the first call only and then reused.

    For one check run (a cycle, a snapshot, one preview): the pass runs only when an unavailable
    button or an `unknown` configuration entity with a device needs it (`context_entity`), and at
    most once.
    """
    cache: list[set[DeviceEntry]] = []

    def devices() -> set[DeviceEntry]:
        if not cache:
            cache.append(devices_with_available_entity(system, recently_changed))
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


def mirrors_members(state: State, entity_entry: er.RegistryEntry | None, system: System) -> bool:
    """A group: it is unavailable only because its members are, and those count themselves.

    Groups made in Home Assistant belong to the `group` integration, whatever domain they have; their settings name the
    members. A group of another integration (Zigbee, Hue, MQTT, WLED) names them itself, also while it is unavailable.
    A group counts when nobody counts for it: it names no member, none of them has a state any more (replaced lamps), or
    nobody provides the group itself any more.
    """
    if state.attributes.get(ATTR_RESTORED) is True:
        return False
    members = state.attributes.get(ATTR_GROUP_ENTITIES)
    if not members and entity_entry is not None and entity_entry.platform == GROUP_PLATFORM:
        helper = system.config_entry(entity_entry.config_entry_id)
        if helper is None:
            return (
                True  # from the YAML configuration: Home Assistant does not say who its members are
            )
        members = helper.options.get(CONF_ENTITIES)
    return any(system.state(system.current_id(member)) is not None for member in members or ())


def context_entity(
    state: State,
    entity_entry: er.RegistryEntry | None,
    system: System,
    available_devices: Collection[DeviceEntry] | Callable[[], Collection[DeviceEntry]],
) -> bool:
    """A zombie state that something else explains: a group (`mirrors_members`), or context of a working device, an
    unavailable button (`context_button`, #316) or a configuration entity reading `unknown` (`context_config_entity`,
    b6). The one check the sensor, the panel's zombie and Excluded lists and the actions' previews share; an entity
    without a registry entry is none of these."""
    if entity_entry is None:
        return False
    return (
        mirrors_members(state, entity_entry, system)
        or context_button(
            state, entity_entry.device_id, entity_entry.config_entry_id, available_devices
        )
        or context_config_entity(
            state,
            entity_entry.entity_category,
            entity_entry.device_id,
            entity_entry.config_entry_id,
            available_devices,
        )
    )


def grace_seconds(settings: Settings) -> tuple[int, int]:
    """The grace periods the user set, in seconds: the regular one and the one for batteries."""
    return (int(GRACE_MINUTES.of(settings)) * 60, int(BATTERY_GRACE_MINUTES.of(settings)) * 60)


class KnownOutages(Protocol):
    """What the memory knows from before a restart (`outages.Outages`)."""

    def counted_since(self, registry_id: str, state: State) -> datetime | None: ...

    def silent_since(self, registry_id: str, state: State) -> datetime | None: ...


class Grace:
    """Since when an entity is missing, and whether its grace period is over.

    Home Assistant sets ``last_changed`` anew with every start, so nothing is missing for longer than Home Assistant
    runs, unless HAGHS knows from before the restart that it counted already (``known``). Batteries have their own,
    usually longer time.
    """

    def __init__(
        self,
        boot: datetime,
        seconds: float,
        battery_seconds: float,
        entity: Callable[[str], er.RegistryEntry | None],
        known: KnownOutages | None = None,
    ) -> None:
        self.boot = boot
        self.seconds = seconds
        self.battery_seconds = battery_seconds
        self._entity = entity
        self._known = known

    def missing_since(self, state: State) -> datetime:
        """Unavailable or unknown at least since. The grace period and the zombie_since attribute (#154) share it."""
        return self._since(state, "counted_since")

    def silent_since(self, state: State) -> datetime:
        """Without a reading at least since: whether the entity still vouches for its device (#316)."""
        return self._since(state, "silent_since")

    def _since(self, state: State, question: str) -> datetime:
        entry = self._entity(state.entity_id)
        if entry is not None and self._known is not None:
            since = getattr(self._known, question)(entry.id, state)
            if since:
                return since
        return max(state.last_changed, self.boot)

    def past(self, state: State, now: datetime) -> bool:
        """Missing for longer than its grace period."""
        battery = state.attributes.get("device_class") == "battery"
        return (now - self.missing_since(state)).total_seconds() >= (
            self.battery_seconds if battery else self.seconds
        )

    def within_regular(self, state: State, now: datetime) -> bool:
        """Changed less than the regular grace period ago, never the battery's: it still vouches for its device."""
        return (now - self.silent_since(state)).total_seconds() < self.seconds


class MissingRule:
    """What counts as missing at one moment, apart from what the user excluded: the zombie check, the panel's Excluded
    list and the previews of its actions ask the same rule."""

    def __init__(self, system: System, grace: Grace) -> None:
        self._system = system
        self._now = system.now
        self._grace = grace
        self._available_devices = available_devices_once(
            system, lambda sibling: grace.within_regular(sibling, system.now)
        )

    def __call__(self, state: State | None, entity_entry: er.RegistryEntry | None) -> bool:
        return (
            state is not None
            and zombie_state(state)
            and self._grace.past(state, self._now)
            and not context_entity(state, entity_entry, self._system, self._available_devices)
        )
