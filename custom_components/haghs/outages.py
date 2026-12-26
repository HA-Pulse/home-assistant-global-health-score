"""What was missing before a restart of Home Assistant still is afterwards (v2.6.1).

Home Assistant forgets with every restart since when an entity has been unavailable. Without a memory of its own HAGHS
would give everything a new grace period then, and the score of a system with a dead device would be better for some
minutes after every restart. So each HAGHS entry keeps, in its own store (`haghs.outages.<entry_id>`) and written when
it changes, so it is there after a crash too:

* `counted`: what counts as missing, each with since when. It goes on as soon as Home Assistant has started.
* `silent`: what has no reading and so no longer vouches for its device (#316), without counting itself: a sensor
  reading `unknown`, a connectivity sensor reading `off`, a battery still within its long grace period. It does not
  vouch after the restart either, and keeps its full grace period should it count one day.

What has a reading again is forgotten, also when that was only for a moment while Home Assistant was starting. A time
holds for one unbroken outage: once the entity's state has changed, it is gone. Only around the start a change between
`unavailable` and `unknown` is none, because that is how an integration sets its entities up again.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import (
    CoreState,
    Event,
    EventStateChangedData,
    HomeAssistant,
    State,
    callback,
)
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

OUTAGES_STORE_VERSION = 1
SAVE_DELAY = 10  # seconds; a device that goes off takes many entities along within a moment
SETTLING = timedelta(minutes=10)  # after the start, for integrations that are set up late


def outages_store_key(entry_id: str) -> str:
    return f"{DOMAIN}.outages.{entry_id}"


@dataclass(frozen=True)
class Outage:
    """Missing since when, whether it counts itself, and `last_changed` of the state that says so (None: that of the
    run before, no cycle has seen it in this one yet)."""

    since: datetime
    counted: bool
    changed: datetime | None = None


def _read(stored: Any) -> dict[str, Outage]:
    """The stored outages this version can use."""
    found: dict[str, Outage] = {}
    for kind in ("silent", "counted"):
        items = stored.get(kind) if isinstance(stored, dict) else None
        for key, value in items.items() if isinstance(items, dict) else ():
            try:
                since = dt_util.parse_datetime(str(value))
            except ValueError:
                continue
            if since is not None and since.tzinfo is not None:
                found[key] = Outage(since, kind == "counted")
    return found


def _written(outages: Mapping[str, Outage]) -> dict[str, dict[str, str]]:
    return {
        kind: {
            key: outage.since.isoformat()
            for key, outage in outages.items()
            if outage.counted is (kind == "counted")
        }
        for kind in ("counted", "silent")
    }


class Outages:
    """The outages of one HAGHS entry, by the entity's registry ID (it survives a rename). Lives as long as Home
    Assistant runs: a reload of the entry changes nothing."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._hass = hass
        self._store: Store[dict[str, Any]] = Store(
            hass, OUTAGES_STORE_VERSION, outages_store_key(entry_id)
        )
        # HAGHS switched on later than Home Assistant: nobody watched in between, the file proves nothing.
        self._from_start = hass.state is not CoreState.running
        self._known: dict[str, Outage] = {}
        self._loaded = False
        self._resumed = False
        self._saved: dict[str, dict[str, str]] | None = None  # what the file holds, or will soon
        self._settled_at: datetime | None = None
        self._watched: frozenset[str] = frozenset()  # what came from the run before, until settled
        self._stop_watching: Callable[[], None] | None = None

    async def async_load(self, has_reading: Callable[[State], bool]) -> None:
        """Read the store once per run. Without a readable one every outage starts with the restart, as before v2.6.1."""
        if self._loaded:
            return
        self._loaded = True
        try:
            stored = await self._store.async_load()
        except Exception:  # a read error must not break the update cycle (#103)
            _LOGGER.warning(
                "HAGHS: Could not read %s; what was missing before the restart counts again after its grace period",
                self._store.path,
                exc_info=True,
            )
            return
        found = _read(stored)
        self._saved = _written(found)
        if self._from_start and found:
            self._known = found
            self._watch(has_reading)

    def _watch(self, has_reading: Callable[[State], bool]) -> None:
        """Until the start has settled: a reading ends an outage, another state without one goes on with it."""
        registry = er.async_get(self._hass)
        ids = {
            entry.entity_id: key
            for key in self._known
            if (entry := registry.entities.get_entry(key))
        }

        @callback
        def changed(event: Event[EventStateChangedData]) -> None:
            key, state = ids[event.data["entity_id"]], event.data["new_state"]
            if state is None or key not in self._known:
                return
            if has_reading(state):
                del self._known[key]
            elif self._resumed:
                self._known[key] = replace(self._known[key], changed=state.last_changed)

        self._watched = frozenset(ids.values())
        self._stop_watching = async_track_state_change_event(self._hass, ids, changed)

    @callback
    def _unwatch(self) -> None:
        if self._stop_watching is not None:
            self._stop_watching()
            self._stop_watching = None

    def counted_since(self, registry_id: str, state: State) -> datetime | None:
        """Since when the entity has counted as missing without a break, when an earlier cycle knows that."""
        known = self._known.get(registry_id)
        if known is None or not known.counted or known.changed != state.last_changed:
            return None
        return known.since

    def silent_since(self, registry_id: str, state: State) -> datetime | None:
        """Since when the entity has had no reading, counted or not."""
        known = self._known.get(registry_id)
        return known.since if known is not None and known.changed == state.last_changed else None

    @callback
    def resume(self, silent: Mapping[str, State]) -> None:
        """The first cycle after the start, with everything that has no reading now: what had none before goes on with
        its old time. A time in the future is none (the clock was wrong when it was written)."""
        if self._resumed:
            return
        self._resumed = True
        now = dt_util.utcnow()
        self._settled_at = now + SETTLING
        self._known = {
            key: replace(outage, changed=silent[key].last_changed)
            for key, outage in self._known.items()
            if key in silent and outage.since <= now
        }

    @callback
    def keep(self, outages: Mapping[str, Outage]) -> None:
        """The outages of this cycle; everything else is forgotten, once the start has settled."""
        known = dict(outages)
        if self._stop_watching is not None:
            if self._settled_at is not None and dt_util.utcnow() >= self._settled_at:
                self._unwatch()
            else:
                known.update(
                    {k: v for k, v in self._known.items() if v.counted and k in self._watched}
                )
        self._known = known
        written = _written(known)
        if written != self._saved:
            self._saved = written
            self._store.async_delay_save(lambda: written, SAVE_DELAY)

    async def async_remove(self) -> None:
        """The HAGHS entry was deleted: its file goes too, and so does a write that still waits."""
        self._unwatch()
        await self._store.async_remove()
