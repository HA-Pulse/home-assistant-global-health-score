"""One value HAGHS keeps in a file of its own: read once per run, written a moment after it changed."""

from __future__ import annotations

import asyncio
from abc import ABC, abstractmethod
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

SAVE_DELAY = 10  # seconds; one write for a burst of changes


class KeptFile(ABC):
    """One value of a HAGHS entry in its own file. It lives as long as Home Assistant runs: a reload of the entry changes
    nothing, and the file is read once per run."""

    def __init__(self, hass: HomeAssistant, entry_id: str, key: str, version: int) -> None:
        self.hass = hass
        self.entry_id = entry_id
        self.store: Store[Any] = Store(hass, version, key)
        # The file could not be read (and not copied): it is not written over in this run.
        self.blocked = False
        self._loading: asyncio.Task[None] | None = None

    async def async_load(self) -> None:
        """Read the file once; everybody who comes later waits for the same reading."""
        if self._loading is None:
            self._loading = self.hass.async_create_task(
                self._async_read(), f"load {self.store.key}"
            )
        await asyncio.shield(self._loading)

    async def _async_read(self) -> None:
        try:
            stored = await self.store.async_load()
        except Exception as err:  # a read error must not break the update cycle (#103)
            await self.async_unreadable(err)
            return
        if stored is not None:
            self.take(stored)

    def save_soon(self) -> None:
        if not self.blocked:
            self.store.async_delay_save(self.data, SAVE_DELAY)

    @abstractmethod
    async def async_unreadable(self, err: Exception) -> None:
        """Say that the file could not be read, and set ``blocked`` when it must not be written over."""

    @abstractmethod
    def take(self, stored: Any) -> None:
        """Take over what the file held; what this run knows already wins."""

    @abstractmethod
    def data(self) -> Any:
        """What the file is to hold."""
