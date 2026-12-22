"""Pauses (v2.6): "it is off on purpose" for a device, an integration entry or an entity, until it is back.

An ignore label stays until somebody takes it away, so a tablet that is stored over the winter and labelled is never
looked at again. A pause ends by itself: while the target is away it does not count, and once it has answered for a
while (the zombie grace period) the pause is gone and HAGHS counts it like before. The user sets and ends pauses in
the panel; nothing else creates one.

Kept per HAGHS entry in its own store (`haghs.pauses.<entry_id>`), so a pause survives reloads and restarts.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal, get_args

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

PauseKind = Literal["entry", "device", "entity"]
KINDS: tuple[str, ...] = get_args(PauseKind)
PAUSES_STORE_VERSION = 1


def pauses_store_key(entry_id: str) -> str:
    return f"{DOMAIN}.pauses.{entry_id}"


@dataclass(frozen=True)
class Pause:
    """One target that does not count until it is back. ``target``: the config entry ID, the device ID or the entity's
    registry ID (which survives a rename)."""

    kind: PauseKind
    target: str
    name: str
    since: datetime

    @property
    def key(self) -> tuple[str, str]:
        return (self.kind, self.target)

    def as_dict(self) -> dict[str, str]:
        return {
            "kind": self.kind,
            "target": self.target,
            "name": self.name,
            "since": self.since.isoformat(),
        }


def _read(value: Any) -> Pause | None:
    """A stored pause, or None when it is not one this version wrote."""
    if not isinstance(value, dict):
        return None
    kind, target, name = value.get("kind"), value.get("target"), value.get("name")
    try:
        since = dt_util.parse_datetime(str(value.get("since")))
    except ValueError:
        since = None
    if kind not in KINDS or not isinstance(target, str) or not target:
        return None
    if since is None or since.tzinfo is None:
        return None
    return Pause(kind, target, name if isinstance(name, str) and name else target, since)


class Pauses:
    """The pauses of one HAGHS entry."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._hass = hass
        self._store: Store[dict[str, Any]] = Store(
            hass, PAUSES_STORE_VERSION, pauses_store_key(entry_id)
        )
        self._pauses: dict[tuple[str, str], Pause] = {}
        self._back_since: dict[tuple[str, str], datetime] = {}
        self._loaded = False
        # The file could not be read: it is never written over in this run, and no new pause is taken.
        self.blocked = False

    @property
    def path(self) -> str:
        return self._store.path

    async def async_load(self) -> None:
        """Read the store once; a file that cannot be read leaves everything counting and is kept as it is."""
        if self._loaded:
            return
        self._loaded = True
        try:
            stored = await self._store.async_load()
        except Exception:  # a read error must not break the update cycle (#103)
            self.blocked = True
            _LOGGER.warning(
                "HAGHS: Could not read the pauses at %s; paused devices count until it can be read"
                " again, and the file is left as it is until the next restart",
                self._store.path,
                exc_info=True,
            )
            return
        items = stored.get("pauses") if isinstance(stored, dict) else None
        for value in items if isinstance(items, list) else ():
            if (pause := _read(value)) is not None:
                self._pauses[pause.key] = pause

    def all(self) -> list[Pause]:
        """Oldest first."""
        return sorted(self._pauses.values(), key=lambda pause: (pause.since, pause.key))

    def get(self, kind: str, target: str) -> Pause | None:
        return self._pauses.get((kind, target))

    def covering(self, entry: er.RegistryEntry | None) -> Pause | None:
        """The pause that covers a registered entity: its own, its device's or its integration entry's."""
        if entry is None or not self._pauses:
            return None
        for kind, target in (
            ("entity", entry.id),
            ("device", entry.device_id),
            ("entry", entry.config_entry_id),
        ):
            if target and (pause := self._pauses.get((kind, target))) is not None:
                return pause
        return None

    async def async_add(self, pauses: Iterable[Pause]) -> None:
        for pause in pauses:
            self._pauses[pause.key] = pause
            self._back_since.pop(pause.key, None)
        await self._store.async_save(self._data())

    async def async_end(self, keys: Iterable[tuple[str, str]]) -> None:
        for key in keys:
            self._pauses.pop(key, None)
            self._back_since.pop(key, None)
        await self._store.async_save(self._data())

    async def async_remove(self) -> None:
        self._pauses.clear()
        await self._store.async_remove()

    def _data(self) -> dict[str, Any]:
        return {"pauses": [pause.as_dict() for pause in self.all()]}

    def end_returned(
        self, now: datetime, grace_seconds: float, reports: Callable[[State], bool]
    ) -> list[Pause]:
        """End every pause whose target answered for ``grace_seconds`` without a break, or that no longer exists.

        ``reports``: whether a state is a real reading. The wait costs nothing (a target that answers does not count
        anyway) and keeps a tablet that wakes up for a moment at night paused."""
        ended = []
        for key, pause in list(self._pauses.items()):
            back = self._is_back(pause, reports)
            if back is None:
                ended.append(pause)  # deleted meanwhile
            elif not back:
                self._back_since.pop(key, None)
                continue
            elif (now - self._back_since.setdefault(key, now)).total_seconds() < grace_seconds:
                continue
            else:
                ended.append(pause)
            del self._pauses[key]
            self._back_since.pop(key, None)
        if ended:
            _LOGGER.info("HAGHS: Counting again: %s", ", ".join(pause.name for pause in ended))
            if not self.blocked:
                self._hass.async_create_task(
                    self._store.async_save(self._data()), "haghs save pauses"
                )
        return ended

    def _is_back(self, pause: Pause, reports: Callable[[State], bool]) -> bool | None:
        """Whether the target answers right now; None when it is gone for good."""
        ent_reg = er.async_get(self._hass)
        if pause.kind == "entity":
            entry = ent_reg.entities.get_entry(pause.target)
            entities = None if entry is None else [entry]
        elif pause.kind == "device":
            if dr.async_get(self._hass).async_get(pause.target) is None:
                return None
            entities = er.async_entries_for_device(ent_reg, pause.target)
        else:
            config_entry = self._hass.config_entries.async_get_entry(pause.target)
            if config_entry is None:
                return None
            if config_entry.state is not ConfigEntryState.LOADED:
                return False
            entities = er.async_entries_for_config_entry(ent_reg, pause.target)
            if not entities:
                return True  # nothing to read: a loaded entry is all there is
        if entities is None:
            return None
        states = (
            self._hass.states.get(entity.entity_id)
            for entity in entities
            if entity.disabled_by is None
        )
        return any(state is not None and reports(state) for state in states)
