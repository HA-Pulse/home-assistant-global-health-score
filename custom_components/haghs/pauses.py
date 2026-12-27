"""Pauses (v2.6): "it is off on purpose" for a device, an integration entry or an entity, until it is back.

An ignore label stays until somebody takes it away, so a tablet that is stored over the winter and labelled is never
looked at again. A pause ends by itself: while the target is away it does not count, and once it has answered for a
while (the zombie grace period) the pause is gone and HAGHS counts it like before. The user sets and ends pauses in
the panel; nothing else creates one.

Kept per HAGHS entry in its own store (`haghs.pauses.<entry_id>`), so a pause survives reloads and restarts.
"""

from __future__ import annotations

import functools
import logging
from collections.abc import Callable, Collection, Iterable, Mapping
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
# Without a value until they are used for the first time, so only being available can say that they are back.
_USED_ONLY = ("button", "event")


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
        self._entry_id = entry_id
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
        await self._change({**self._pauses, **{pause.key: pause for pause in pauses}})

    async def async_end(self, keys: Iterable[tuple[str, str]]) -> None:
        gone = set(keys)
        await self._change({key: pause for key, pause in self._pauses.items() if key not in gone})

    async def _change(self, pauses: dict[tuple[str, str], Pause]) -> None:
        """What is written counts: a change that cannot be saved does not count either, and the action says so."""
        before, self._pauses = self._pauses, pauses
        try:
            await self._store.async_save(self._data())
        except BaseException:
            self._pauses = before
            raise
        self._back_since = {
            k: v for k, v in self._back_since.items() if before.get(k) is pauses.get(k)
        }

    def _data(self) -> dict[str, Any]:
        return {"pauses": [pause.as_dict() for pause in self.all()]}

    def end_returned(
        self,
        now: datetime,
        grace_seconds: float,
        reports: Callable[[State], bool],
        missing: Callable[[State], bool],
        counts: Callable[[er.RegistryEntry], bool | None],
        entries_of: Callable[[dr.DeviceEntry], set[str]],
        ignored_entries: Collection[str] = (),
    ) -> list[Pause]:
        """End every pause whose target answered for ``grace_seconds`` without a break, or that no longer exists.

        ``reports``: whether a state is a real reading; ``missing``: whether the zombie check takes it for a missing
        value (a sensor reading `unknown` is there and only has nothing to say yet); ``counts``: whether HAGHS counts the entity apart
        from pauses, None when it never does (its domain, disabled, ignored for good), False while only a conditional
        label hides it; ``entries_of``: the integration entries of a device; ``ignored_entries``: the integration
        entries whose failure never counts. The wait costs nothing (a target that answers does not count anyway) and
        keeps a tablet that wakes up for a moment at night paused."""
        ended = []
        for key, pause in list(self._pauses.items()):
            back = self._is_back(
                pause,
                functools.partial(_present, reports, missing),
                counts,
                entries_of,
                ignored_entries,
            )
            if back is None:
                ended.append(pause)  # deleted, disabled or ignored: nothing is left to wait for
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
                self._save_soon()
        return ended

    def _save_soon(self) -> None:
        """In a task of the config entry: its unload waits for it, so nothing writes the file of a removed entry."""
        entry = self._hass.config_entries.async_get_entry(self._entry_id)
        create = (
            self._hass.async_create_task
            if entry is None
            else functools.partial(entry.async_create_task, self._hass)
        )
        create(self._async_save_ended(), "haghs save pauses")

    async def _async_save_ended(self) -> None:
        try:
            await self._store.async_save(self._data())
        except Exception:  # the next change writes them again
            _LOGGER.warning(
                "HAGHS: Could not save the ended pauses at %s; after a restart they are back until their target has"
                " answered for a while again",
                self._store.path,
                exc_info=True,
            )

    def _is_back(
        self,
        pause: Pause,
        present: Callable[[State | None], bool | None],
        counts: Callable[[er.RegistryEntry], bool | None],
        entries_of: Callable[[dr.DeviceEntry], set[str]],
        ignored_entries: Collection[str],
    ) -> bool | None:
        """Whether the target answers right now; None when nothing of it could count any more (deleted, disabled or
        ignored for good).

        A device answers through the integration entry it belongs to (#316): what another entry attached to it (for
        example Battery Notes) can have a value while the device is off. One reading is enough; without any, every
        entity must be there (`_present`), or a lamp that is still away would be back with its idle sensor."""
        if pause.kind == "entity":
            return self._entity_is_back(pause.target, present, counts)
        if pause.kind == "device":
            return self._device_is_back(pause.target, present, counts, entries_of)
        return self._entry_is_back(pause.target, present, counts, ignored_entries)

    def _entity_is_back(
        self,
        target: str,
        present: Callable[[State | None], bool | None],
        counts: Callable[[er.RegistryEntry], bool | None],
    ) -> bool | None:
        entity = er.async_get(self._hass).entities.get_entry(target)
        if entity is None or counts(entity) is None:
            return None
        return present(self._hass.states.get(entity.entity_id)) is not False

    def _device_is_back(
        self,
        target: str,
        present: Callable[[State | None], bool | None],
        counts: Callable[[er.RegistryEntry], bool | None],
        entries_of: Callable[[dr.DeviceEntry], set[str]],
    ) -> bool | None:
        device = dr.async_get(self._hass).async_get(target)
        if device is None:
            return None
        entities = er.async_entries_for_device(er.async_get(self._hass), target)
        found = [(item, counts(item)) for item in entities]
        if all(counted is None for _, counted in found):
            return None
        deciding = _deciding(item for item, counted in found if counted)
        own = entries_of(device)  # one entry; before Home Assistant 2026.9 every one attached
        deciding = [item for item in deciding if item.config_entry_id in own] or deciding
        by_entry: dict[str | None, list[er.RegistryEntry]] = {}
        for item in deciding:
            by_entry.setdefault(item.config_entry_id, []).append(item)
        return bool(by_entry) and all(self._answers(i, present) for i in by_entry.values())

    def _entry_is_back(
        self,
        target: str,
        present: Callable[[State | None], bool | None],
        counts: Callable[[er.RegistryEntry], bool | None],
        ignored_entries: Collection[str],
    ) -> bool | None:
        config_entry = self._hass.config_entries.async_get_entry(target)
        if config_entry is None or config_entry.disabled_by is not None:
            return None
        entities = er.async_entries_for_config_entry(er.async_get(self._hass), target)
        found = [(item, counts(item)) for item in entities]
        nothing_counts = all(counted is None for _, counted in found)
        if target in ignored_entries and nothing_counts:
            return None
        if config_entry.state is not ConfigEntryState.LOADED:
            return False
        deciding = _deciding(item for item, counted in found if counted)
        if not deciding:
            # Without anything to read, a loaded entry is all there is. What a conditional label hides for now can be
            # read again later: until then nobody knows.
            return nothing_counts
        return self._answers(deciding, present)

    def _answers(
        self, entities: list[er.RegistryEntry], present: Callable[[State | None], bool | None]
    ) -> bool:
        found = [present(self._hass.states.get(item.entity_id)) for item in entities]
        return any(found) or all(value is None for value in found)


def _deciding(entities: Iterable[er.RegistryEntry]) -> list[er.RegistryEntry]:
    """The entities that say whether their device is back: a button (#316) or an event entity only where there is
    nothing else."""
    found = list(entities)
    return [item for item in found if item.domain not in _USED_ONLY] or found


def _present(
    reports: Callable[[State], bool], missing: Callable[[State], bool], state: State | None
) -> bool | None:
    """True: it reports, or it is a button or an event entity that is available (without a value it has only never
    been used). None: it is there without a value (`unknown`), and the zombie check does not miss one. False: away."""
    if state is None or state.state == STATE_UNAVAILABLE:
        return False
    if state.domain in _USED_ONLY or reports(state):
        return True
    return None if state.state == STATE_UNKNOWN and not missing(state) else False
