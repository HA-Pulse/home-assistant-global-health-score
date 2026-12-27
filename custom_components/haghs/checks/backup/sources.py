"""Where a backup can be read from, and what each place says."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import State
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from homeassistant.util import dt as dt_util

from ...const import (
    BACKUP_ADDON_ENTITY,
    BACKUP_LAST_SUCCESS_KEY,
    BACKUP_NEXT_KEY,
    BACKUP_PLATFORM,
)
from ..base import Context

# The causes the built-in backups can name, with the text that says so.
BUILT_IN = {"not_configured": "rec_backup_no_schedule", "unknown": "rec_backup_unknown"}
# Disabled without a user decision: such a backup sensor is no source, not "switched off".
_NOT_BY_USER = (er.RegistryEntryDisabler.HASS, er.RegistryEntryDisabler.INTEGRATION)
_DEVICE_BY_USER = (dr.DeviceEntryDisabler.USER, dr.DeviceEntryDisabler.CONFIG_ENTRY)


def backup_sensor() -> Any:
    """The form field for the external sensor."""
    return selector.EntitySelector(
        selector.EntitySelectorConfig(
            filter=[
                {"domain": "sensor", "device_class": "timestamp"},
                {"domain": "input_datetime"},
            ]
        )
    )


@dataclass(frozen=True)
class Place:
    """One place that knows the time of the last backup. ``scheduled`` False: no automatic backup is set up; None: it
    cannot say."""

    now: datetime
    last: datetime | None
    scheduled: bool | None = True

    @property
    def age_hours(self) -> int | None:
        """Whole hours, the same value as the attribute, so stale means more hours than allowed."""
        if self.last is None:
            return None
        return max(0, int((self.now - self.last).total_seconds() // 3600))

    def status(self, max_age_hours: int) -> str:
        if self.scheduled is False:
            return "not_configured"
        if self.age_hours is None or self.scheduled is None:
            return "unknown"
        return "stale" if self.age_hours > max_age_hours else "ok"


class Sources:
    """The three places. ``switched_off`` fills while they are read: what the user disabled or ignored for good counts
    like a word that backups are made elsewhere (the v2.5 way to say so)."""

    def __init__(self, context: Context, external_id: str | None) -> None:
        self._context = context
        self._system = context.system
        self._external_id = external_id
        self.switched_off: list[str] = []

    def addon(self) -> str | None:
        """The add-on's sensor says "stale" or not."""
        state = self._read(BACKUP_ADDON_ENTITY)
        if state is None or state.state not in (STATE_ON, STATE_OFF):
            return None
        return "stale" if state.state == STATE_ON else "ok"

    def built_in(self) -> Place | None:
        """Home Assistant's own backups, only when both sensors can be read: disabling or ignoring either switches the
        check off."""
        last, upcoming = (
            self._read(self._system.entity_id("sensor", BACKUP_PLATFORM, key))
            for key in (BACKUP_LAST_SUCCESS_KEY, BACKUP_NEXT_KEY)
        )
        if last is None or upcoming is None:
            return None
        scheduled: bool | None = True
        if upcoming.state == STATE_UNKNOWN:
            scheduled = False  # Home Assistant's schedule is "never"
        elif _time(upcoming) is None:
            scheduled = None
        return Place(self._context.now, self._trusted(_time(last)), scheduled)

    def external(self) -> Place | None:
        """The sensor the user named, while it has a state or a registry entry; without a state (still loading, disabled
        or ignored by the user) it cannot say."""
        if self._external_id is None or not self._external_exists(self._external_id):
            return None
        return Place(
            self._context.now, self._trusted(_external_time(self._read(self._external_id)))
        )

    def _trusted(self, when: datetime | None) -> datetime | None:
        """A time in the future (the clock moved back) is not trusted."""
        if when is not None and when > self._context.now + timedelta(minutes=5):
            return None
        return when

    def _external_exists(self, entity_id: str) -> bool:
        """It is no source when it was deleted, when Home Assistant or its integration disabled it, while only an active
        conditional label hides it, or when its state is only restored (its integration is gone or not loaded)."""
        entry, state = self._system.entity(entity_id), self._system.state(entity_id)
        if self._disabled_not_by_user(entry):
            return False
        ignored = self._context.ignored
        if ignored(entity_id, entry, pauses=False) and not ignored(entity_id, entry, for_good=True):
            return False
        if state is not None:
            return not state.attributes.get("restored", False)
        return entry is not None

    def _read(self, entity_id: str | None) -> State | None:
        if entity_id is None:
            return None
        entry, state = self._system.entity(entity_id), self._system.state(entity_id)
        if not self._context.ignored(entity_id, entry, pauses=False):
            return state
        if state is None and entry is None:
            return None  # a broad pattern alone is no source
        if state is not None and state.attributes.get("restored", False):
            return None  # left by an integration that is gone: no source, not switched off
        if entry is not None and entry.disabled_by is not None:
            by_user = not self._disabled_not_by_user(entry)
        else:
            by_user = self._context.ignored(entity_id, entry, for_good=True)
        if by_user:
            self.switched_off.append(entity_id)
        return None

    def _disabled_not_by_user(self, entry: er.RegistryEntry | None) -> bool:
        """An entity disabled through its device counts as the user's when the user disabled the device or its integration
        entry (only a user can do that); an integration may disable a device itself."""
        if entry is None or entry.disabled_by is None:
            return False
        if entry.disabled_by in _NOT_BY_USER:
            return True
        if entry.disabled_by is er.RegistryEntryDisabler.DEVICE:
            device = self._system.device(entry.device_id)
            return device is None or device.disabled_by not in _DEVICE_BY_USER
        return False


def _time(state: State | None) -> datetime | None:
    if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        return None
    try:
        value = dt_util.parse_datetime(state.state)
    except ValueError:  # the date pattern matches, the date does not exist (month 13)
        return None
    return value if value is not None and value.tzinfo is not None else None


def _external_time(state: State | None) -> datetime | None:
    """A timestamp sensor carries an ISO 8601 time with offset; an input_datetime with a date carries the epoch seconds in
    its ``timestamp`` attribute (a time-only helper has no date)."""
    if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        return None
    if state.domain == "input_datetime":
        stamp = state.attributes.get("timestamp")
        if not state.attributes.get("has_date") or not isinstance(stamp, (int, float)):
            return None
        return None if isinstance(stamp, bool) else dt_util.utc_from_timestamp(stamp)
    return _time(state)
