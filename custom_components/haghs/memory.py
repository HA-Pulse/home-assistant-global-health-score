"""What HAGHS remembers: since when something is the way it is, kept across reloads and restarts.

One HAGHS entry has one `Memory`. It keeps

* since when something is missing (`outages.Outages`),
* when each pending update was seen first (`UpdatesSeen`, the 7 days before an update counts, #26),
* since when no backup was detected (`BackupSilence`, the 14 days before that costs points, #254).

Checks only read it. What a check wants to be remembered it returns as ``Report.remember``, and the coordinator hands
that to `Memory.remember` right after the check, so a failure later in the cycle does not lose it.

A new kind of memory is one more `KeptFile` with its own file and its line in `Memory`.
"""

from __future__ import annotations

import asyncio
import logging
import shutil
from abc import ABC, abstractmethod
from collections.abc import Mapping
from dataclasses import dataclass, replace
from datetime import datetime
from types import MappingProxyType
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    BACKUP_MISSING_LEAD_DAYS,
    BACKUP_MISSING_STORE_VERSION,
    DATA_KEPT,
    DOMAIN,
    UPDATE_FIRST_SEEN_NO_BACKUP_KEY,
    UPDATE_FIRST_SEEN_STORE_VERSION,
    IssueIds,
    backup_missing_store_key,
    entry_issue_id,
    entry_store_key,
)
from .outages import Outages
from .pauses import PAUSES_STORE_VERSION, pauses_store_key

_LOGGER = logging.getLogger(__name__)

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


# --- Updates ----------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class SeenUpdate:
    """When a pending update was seen first, and which version it offered then: a newer one starts a new window."""

    since: datetime
    version: str | None


class UpdatesSeen(KeptFile):
    """The pending updates by entity ID (``{"since": ISO UTC, "version": …}`` in the file)."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        super().__init__(hass, entry_id, entry_store_key(entry_id), UPDATE_FIRST_SEEN_STORE_VERSION)
        self.seen: dict[str, SeenUpdate] = {}

    def keep(self, seen: Mapping[str, SeenUpdate]) -> None:
        if seen != self.seen:
            self.seen = dict(seen)
            self.save_soon()

    async def async_unreadable(self, err: Exception) -> None:
        """A copy is kept before anything can overwrite the file; without one, saving waits for the next restart."""
        self.blocked = not await async_report_unreadable_first_seen_store(
            self.hass, self.entry_id, self.store.path, err
        )

    def take(self, stored: Any) -> None:
        """Invalid data (no mapping, no update entity, a time that is unparsable or in the future, a version that is no
        text) is skipped one by one; those updates start their window now."""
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
            self.seen.setdefault(entity_id, SeenUpdate(seen, version))
        if skipped or not isinstance(stored, dict):
            _LOGGER.debug(
                "HAGHS: Skipped invalid stored update first-seen data (%s entries)", skipped
            )

    def data(self) -> dict[str, dict[str, str | None]]:
        return {
            entity_id: {"since": update.since.isoformat(), "version": update.version}
            for entity_id, update in self.seen.items()
        }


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


# --- Backup -----------------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class BackupSilence:
    """Since when no backup was detected (#254). Only ``since`` is kept in the file; the other two hold for one load of
    the entry: the last time a backup was seen or confirmed, and the first cycle without one."""

    since: datetime | None = None
    confirmed_at: datetime | None = None
    silent_from: datetime | None = None


class BackupSince(KeptFile):
    """The stored "no backup detected" time (``{"since": ISO UTC}``, empty while a backup is detected)."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        super().__init__(
            hass, entry_id, backup_missing_store_key(entry_id), BACKUP_MISSING_STORE_VERSION
        )
        self.since: datetime | None = None
        self._reported_unreadable = False
        # The file holds something no version writes; the next value replaces it, or every restart would warn again.
        self._damaged = False

    def keep(self, since: datetime | None) -> None:
        if since != self.since or self._damaged:
            self.since = since
            self._damaged = False
            self.save_soon()

    async def async_unreadable(self, err: Exception) -> None:
        self.blocked = True
        _LOGGER.warning(
            "HAGHS: Could not read the stored backup lead time at %s; the %s days start"
            " again and the file is left as it is until the next restart",
            self.store.path,
            BACKUP_MISSING_LEAD_DAYS,
            exc_info=err,
        )
        self._report_unreadable()

    def take(self, stored: Any) -> None:
        if not stored:
            return  # a backup was detected when it was last saved
        since = stored.get("since") if isinstance(stored, dict) else None
        try:
            seen = dt_util.parse_datetime(since) if isinstance(since, str) else None
        except ValueError:  # the date pattern matches, the date does not exist (month 13)
            seen = None
        if seen is None or seen.tzinfo is None or seen > dt_util.utcnow():
            _LOGGER.warning(
                "HAGHS: Skipped invalid stored backup lead time %r at %s; the %s days start again",
                stored,
                self.store.path,
                BACKUP_MISSING_LEAD_DAYS,
            )
            self._damaged = True
            self._report_unreadable()
        elif self.since is None:
            self.since = seen

    def data(self) -> dict[str, str]:
        return {"since": self.since.isoformat()} if self.since is not None else {}

    def _report_unreadable(self) -> None:
        """Show that the stored backup time was lost: the 14 days start again from now."""
        self._reported_unreadable = True
        try:
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                entry_issue_id(IssueIds.BACKUP_MISSING_UNREADABLE, self.entry_id),
                is_fixable=False,
                is_persistent=False,
                severity=ir.IssueSeverity.WARNING,
                translation_key=IssueIds.BACKUP_MISSING_UNREADABLE,
                translation_placeholders={
                    "path": str(self.store.path),
                    "days": str(BACKUP_MISSING_LEAD_DAYS),
                },
            )
        except Exception:
            _LOGGER.warning(
                "HAGHS: Could not create the repair for the stored backup time", exc_info=True
            )

    def report_again(self) -> None:
        """The entry was switched off, which takes its repairs along, and is loaded again: the time is still lost."""
        if self._reported_unreadable:
            self._report_unreadable()

    def forgive(self) -> None:
        """A backup was seen: the lost stored time no longer matters."""
        if self._reported_unreadable:
            self._reported_unreadable = False
            ir.async_delete_issue(
                self.hass,
                DOMAIN,
                entry_issue_id(IssueIds.BACKUP_MISSING_UNREADABLE, self.entry_id),
            )


# --- One entry --------------------------------------------------------------------------------------------------


class Memory:
    """Everything one HAGHS entry remembers. The files live in ``hass.data`` for the whole run, this object as long as the
    entry is loaded."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        kept = hass.data.setdefault(DOMAIN, {}).setdefault(DATA_KEPT, {}).setdefault(entry_id, {})
        self.outages: Outages = kept.get("outages") or kept.setdefault(
            "outages", Outages(hass, entry_id)
        )
        self.updates: UpdatesSeen = kept.get("updates") or kept.setdefault(
            "updates", UpdatesSeen(hass, entry_id)
        )
        self.backup: BackupSince = kept.get("backup") or kept.setdefault(
            "backup", BackupSince(hass, entry_id)
        )
        self._silence = BackupSilence()
        self.backup.report_again()

    async def async_load(self) -> None:
        await self.updates.async_load()
        await self.backup.async_load()

    @property
    def updates_seen(self) -> Mapping[str, SeenUpdate]:
        return MappingProxyType(self.updates.seen)

    @property
    def backup_silence(self) -> BackupSilence:
        return replace(self._silence, since=self.backup.since)

    def remember(self, name: str, value: Any) -> None:
        """What a check returned to be remembered (``Report.remember``)."""
        if name == "updates_seen":
            self.updates.keep(value)
        elif name == "backup_silence":
            self._silence = value
            if value.silent_from is None and value.confirmed_at is not None and value.since is None:
                self.backup.forgive()
            self.backup.keep(value.since)
        else:
            raise ValueError(f"nothing remembers {name!r}")


async def async_forget_entry(hass: HomeAssistant, entry_id: str) -> None:
    """A deleted HAGHS entry takes its files with it, and a write that still waits. A leftover file must never block the
    removal."""
    memory = Memory(hass, entry_id)
    hass.data[DOMAIN][DATA_KEPT].pop(entry_id, None)
    pauses: Store[dict[str, Any]] = Store(hass, PAUSES_STORE_VERSION, pauses_store_key(entry_id))
    for store in (pauses, memory.updates.store, memory.outages, memory.backup.store):
        try:
            await store.async_remove()
        except OSError:
            _LOGGER.warning("HAGHS: Could not remove a file of a deleted entry", exc_info=True)
