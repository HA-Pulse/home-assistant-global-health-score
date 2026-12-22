"""Pauses (v2.6): "it is off on purpose" for a device, an integration entry or an entity, until it is back.

An ignore label stays until somebody takes it away, so a tablet that is stored over the winter and labelled is never
looked at again. A pause ends by itself: while the target is away it does not count, and once it has answered for a
while (the zombie grace period) the pause is gone and HAGHS counts it like before. The user sets and ends pauses in
the panel; nothing else creates one.

Kept per HAGHS entry in its own store (`haghs.pauses.<entry_id>`), so a pause survives reloads and restarts.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal, get_args

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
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


def covering(
    pauses: Mapping[tuple[str, str], Pause], entry: er.RegistryEntry | None
) -> Pause | None:
    """The pause that covers a registered entity: its own, its device's or its integration entry's."""
    if entry is None or not pauses:
        return None
    for kind, target in (
        ("entity", entry.id),
        ("device", entry.device_id),
        ("entry", entry.config_entry_id),
    ):
        if target and (pause := pauses.get((kind, target))) is not None:
            return pause
    return None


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
        items = items if isinstance(items, list) else []
        for value in items:
            if (pause := _read(value)) is not None:
                self._pauses[pause.key] = pause
        if len(self._pauses) < len(items):
            _LOGGER.warning(
                "HAGHS: %d of %d stored pauses could not be read; what they covered counts again",
                len(items) - len(self._pauses),
                len(items),
            )

    def all(self) -> list[Pause]:
        """Oldest first."""
        return sorted(self._pauses.values(), key=lambda pause: (pause.since, pause.key))

    def get(self, kind: str, target: str) -> Pause | None:
        return self._pauses.get((kind, target))

    def covering(self, entry: er.RegistryEntry | None) -> Pause | None:
        return covering(self._pauses, entry)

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
        self,
        now: datetime,
        grace_seconds: float,
        reports: Callable[[State], bool],
        vouches: Callable[[er.RegistryEntry], bool],
        entries_of: Callable[[dr.DeviceEntry], set[str]],
    ) -> list[Pause]:
        """End every pause whose target answered for ``grace_seconds`` without a break, or that no longer exists.

        ``reports``: whether a state is a real reading; ``vouches``: whether an entity can say that its device or
        integration entry is back; ``entries_of``: the integration entries of a device. The wait costs nothing (a target that answers does not count
        anyway) and keeps a tablet that wakes up for a moment at night paused."""
        ended = []
        for key, pause in list(self._pauses.items()):
            back = self._is_back(pause, reports, vouches, entries_of)
            if back is None:
                ended.append(pause)  # deleted or disabled meanwhile: nothing is left to wait for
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

    def _is_back(
        self,
        pause: Pause,
        reports: Callable[[State], bool],
        vouches: Callable[[er.RegistryEntry], bool],
        entries_of: Callable[[dr.DeviceEntry], set[str]],
    ) -> bool | None:
        """Whether the target answers right now; None when nothing is left that could (deleted, or all disabled).

        A device answers through the integration entry it belongs to (#316): what another entry attached to it (for
        example Battery Notes) can have a value while the device is off."""
        ent_reg = er.async_get(self._hass)
        if pause.kind == "entity":
            entity = ent_reg.entities.get_entry(pause.target)
            if entity is None or entity.disabled_by is not None:
                return None
            state = self._hass.states.get(entity.entity_id)
            return state is not None and _answers(state)
        if pause.kind == "device":
            device = dr.async_get(self._hass).async_get(pause.target)
            if device is None:
                return None
            enabled = er.async_entries_for_device(ent_reg, pause.target)
            if not enabled:
                return None
            own = entries_of(device)  # one entry; before Home Assistant 2026.9 every one attached
            deciding = [item for item in enabled if vouches(item)]
            deciding = [item for item in deciding if item.config_entry_id in own] or deciding
            answers = {item.config_entry_id: False for item in deciding}
            for item in deciding:
                state = self._hass.states.get(item.entity_id)
                answers[item.config_entry_id] |= state is not None and reports(state)
            return bool(answers) and all(answers.values())
        config_entry = self._hass.config_entries.async_get_entry(pause.target)
        if config_entry is None:
            return None
        if config_entry.state is not ConfigEntryState.LOADED:
            return False
        entities = er.async_entries_for_config_entry(ent_reg, pause.target)
        deciding = [item for item in entities if vouches(item)]
        if not deciding:
            return True  # nothing to read: a loaded entry is all there is
        states = (self._hass.states.get(item.entity_id) for item in deciding)
        return any(state is not None and reports(state) for state in states)


def _answers(state: State) -> bool:
    """A paused entity has a value again. A button or an event entity without one has only never been used."""
    if state.state == STATE_UNAVAILABLE:
        return False
    return state.state != STATE_UNKNOWN or state.domain in ("button", "event")
