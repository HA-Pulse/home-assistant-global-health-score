"""What an update broke: the comparison of before and after (v2.7).

HAGHS keeps a small picture of the system while it runs: which version of Home Assistant and of every custom integration
is installed, and what had no reading, had failed or was an open repair in the last days. When a version is another one
after a restart, that was an update. What is gone since that restart, was fine before and has not answered once since is
listed on the page Updates for a week.

It is a comparison and no proof, so it stays careful. Only what is gone at the first look after the restart can be
listed, and whatever answers once is taken off for good. What was missing at some time in the last days, or was still
missing a while after the last start, is no news. The score, the attributes and the repairs do not change.
"""

from __future__ import annotations

import logging
from collections.abc import Container, Iterable, Mapping, Set
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import __version__ as CORE_VERSION
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.loader import async_get_custom_components
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .kept_file import KeptFile
from .missing import reports_a_reading, zombie_domain, zombie_state
from .outages import SETTLING
from .system import System

_LOGGER = logging.getLogger(__name__)

UPDATE_WATCH_STORE_VERSION = 1
CORE = "core"
# What was missing at some time in these days before the update is no news after it.
KNOWN_FOR = timedelta(days=7)
# A finding is shown for this long, "nothing is missing" for a day. Another update meanwhile joins the first.
SHOWN = timedelta(days=7)
SHOWN_CLEAN = timedelta(days=1)
# A repair that Home Assistant raises because of the new version comes up while it starts.
REPAIRS_COME_UP = timedelta(hours=1)
REPAIR = "repair"
# Raises its repairs under new IDs at each of its starts, and they are about the machine.
SUPERVISOR = "hassio"
# How often the picture is written when nothing in it is new.
SAVE_AFTER = timedelta(hours=1)


def _key(kind: str, target: str) -> str:
    return f"{kind}|{target}"


async def async_versions(hass: HomeAssistant) -> dict[str, str]:
    """The version of Home Assistant and of each custom integration in use, as they run now. HAGHS itself is left out: a
    new one may look at things the old one did not, and nothing else stops working because of it."""
    in_use = {entry.domain for entry in hass.config_entries.async_entries()}
    custom = await async_get_custom_components(hass)
    return {CORE: CORE_VERSION} | {
        domain: str(integration.version)
        for domain, integration in custom.items()
        if domain != DOMAIN
        and integration.version is not None
        and (domain in in_use or domain in hass.config.components)
    }


@dataclass(frozen=True)
class Gone:
    """Something that is missing: the domains it belongs to, and since when Home Assistant has had it."""

    domains: frozenset[str]
    added: datetime | None = None


@dataclass(frozen=True)
class Seen:
    """One moment as the comparison looks at it, by keys that survive a rename. ``missing``: without a reading, failed or
    an open repair. ``gone``: what of it is no normal state, whether it counts already or not. ``counted``: what counts."""

    missing: frozenset[str]
    gone: Mapping[str, Gone]
    counted: frozenset[str]

    @classmethod
    def of(
        cls,
        system: System,
        zombies: Iterable[str],
        failed_entries: Iterable[str],
        repairs: Iterable[str],
    ) -> Seen:
        """``zombies``: entity IDs, ``failed_entries``: entry IDs, ``repairs``: "domain/issue_id", all as counted."""
        silent: set[str] = set()
        gone: dict[str, Gone] = {}
        for entity in system.entities:
            if entity.disabled_by is not None or not zombie_domain(entity.domain):
                continue
            state = system.state(entity.entity_id)
            if state is not None and reports_a_reading(state):
                continue
            silent.add(_key("entity", entity.id))
            # A registered entity without any state answers no more than an unavailable one.
            if state is None or zombie_state(state):
                owner = system.config_entry(entity.config_entry_id)
                domains = {entity.platform} | ({owner.domain} if owner is not None else set())
                gone[_key("entity", entity.id)] = Gone(frozenset(domains), entity.created_at)
        for entry in system.integration_entries:
            if entry.state is not ConfigEntryState.LOADED and entry.disabled_by is None:
                gone[_key("entry", entry.entry_id)] = Gone(
                    frozenset({entry.domain}), entry.created_at
                )
        for issue in system.issues:
            if issue.active and issue.domain != SUPERVISOR:
                gone[_key(REPAIR, f"{issue.domain}/{issue.issue_id}")] = Gone(
                    frozenset({issue.domain, issue.issue_domain or issue.domain})
                )
        entities = (system.entity(entity_id) for entity_id in zombies)
        counted = {_key("entity", entity.id) for entity in entities if entity is not None}
        counted |= {_key("entry", entry_id) for entry_id in failed_entries}
        counted |= {_key(REPAIR, name) for name in repairs}
        return cls(frozenset(silent | gone.keys()), gone, frozenset(counted))


@dataclass(frozen=True)
class Update:
    """One update, or several within a week: ``first_at`` and ``at`` are the restarts the first and the last were seen
    after. ``versions``: what was installed before the first, by name; ``latest``: what the last one changed.
    ``repairs``: those that are no news. ``suspects``: what has been gone since."""

    first_at: datetime
    at: datetime
    versions: Mapping[str, str]
    latest: frozenset[str]
    repairs: frozenset[str] = frozenset()
    backup_at: datetime | None = None
    suspects: frozenset[str] = frozenset()
    # Everything had its time to come back.
    settled: bool = False


@dataclass(frozen=True)
class Comparison:
    """What the panel shows about the last update. ``versions``: name -> (before, now). While it is not ``settled``
    nothing is named: right after a start nearly everything is missing for a moment."""

    first_at: datetime
    at: datetime
    versions: Mapping[str, tuple[str, str]]
    backup_at: datetime | None
    settled_from: datetime
    settled: bool
    entities: tuple[str, ...] = ()  # registry IDs
    entries: tuple[str, ...] = ()
    repairs: tuple[str, ...] = ()


@dataclass
class _Picture:
    """The system as it was last: ``versions`` by name, ``missing`` by key with the last day it was, ``after_start``:
    what was still missing a while after the last start, and ``at`` when all that was read last."""

    versions: dict[str, str] = field(default_factory=dict)
    missing: dict[str, date] = field(default_factory=dict)
    after_start: frozenset[str] = frozenset()
    at: datetime | None = None
    backup_at: datetime | None = None


class UpdateWatch(KeptFile):
    """The picture of the system and the last update, for one HAGHS entry."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        super().__init__(
            hass, entry_id, f"{DOMAIN}.update_watch.{entry_id}", UPDATE_WATCH_STORE_VERSION
        )
        self.picture = _Picture()
        self.update: Update | None = None
        # The versions of this run: Home Assistant loads code once, whatever is installed meanwhile.
        self._running: dict[str, str] = {}
        # Whether HAGHS was there when Home Assistant started. Switched on later, it cannot tell what went when.
        self._saw_the_start = True
        self._start_noted = False
        self._saved_at: datetime | None = None
        self._counted: frozenset[str] = frozenset()
        self._settled = False
        self._settled_from = dt_util.utcnow()

    async def async_versions(self) -> None:
        """The versions as this run loaded them; an integration that comes later joins with its own."""
        if not self._running:
            self._saw_the_start = self.hass.state is not CoreState.running
        try:
            self._running = await async_versions(self.hass) | self._running
        except Exception:  # the score does not need them (#103)
            _LOGGER.debug("HAGHS: Could not read the installed versions", exc_info=True)

    @property
    def custom_integrations(self) -> int:
        """How many custom integrations are in use besides HAGHS."""
        return len(self._running.keys() - {CORE})

    def follow(
        self,
        now: datetime,
        boot: datetime,
        longest_grace: timedelta,
        seen: Seen,
        backup_at: datetime | None,
    ) -> None:
        """One complete cycle after the start."""
        if not self._running:
            return
        started = now >= boot + SETTLING
        changed = self._compare(boot, seen)
        self._settled_from = boot + longest_grace + SETTLING
        self._counted = seen.counted
        if self.update is not None:
            update = self._look(self.update, now, started, seen)
            clean = now >= self._settled_from and not update.suspects & seen.counted
            if now - update.at > (SHOWN_CLEAN if clean else SHOWN):
                changed, self.update = True, None
            elif update != self.update:
                changed, self.update = True, update
            # After another restart what is still gone counts only after its grace period.
            self._settled = update.settled and (
                now >= self._settled_from or update.suspects <= seen.counted
            )
        # Right after a start nearly everything has no reading for a moment: that says nothing about later.
        if started:
            changed |= self._remember(now, seen.missing)
            self.picture.at = now
        if self._running != self.picture.versions or backup_at != self.picture.backup_at:
            changed = True
        self.picture.versions = dict(self._running)
        self.picture.backup_at = backup_at
        if changed or self._saved_at is None or now - self._saved_at >= SAVE_AFTER:
            self._saved_at = now
            self.save_soon()

    def _compare(self, boot: datetime, seen: Seen) -> bool:
        """Start a comparison when another version runs than in the picture. Only what is gone right now can have gone
        with the update; whatever goes later went by itself."""
        picture = self.picture
        others = {
            name: version
            for name, version in picture.versions.items()
            if name in self._running and self._running[name] != version
        }
        known_at = picture.at
        if not others or known_at is None or not self._saw_the_start:
            return False
        if boot - known_at > KNOWN_FOR:
            return False
        before = picture.missing.keys() | picture.after_start
        update = Update(
            first_at=boot,
            at=boot,
            versions=others,
            latest=frozenset(others),
            repairs=frozenset(key for key in before if _is_repair(key)),
            backup_at=picture.backup_at,
            suspects=frozenset(
                key
                for key, item in seen.gone.items()
                if key not in before
                and not _is_repair(key)
                and _by_the_update(others, item.domains)
                and (item.added is None or item.added <= known_at)
            ),
        )
        if (last := self.update) is not None and boot - last.at <= SHOWN:
            # Soon after another one: from the first version on. What that one broke is still its doing.
            update = replace(
                update,
                first_at=last.first_at,
                versions={**others, **last.versions},
                backup_at=self._backup_before(last),
                suspects=update.suspects | last.suspects,
            )
        versions = {
            name: version
            for name, version in update.versions.items()
            if self._running.get(name) != version
        }
        # Back at the old version: nothing left to compare.
        self.update = replace(update, versions=versions) if versions else None
        return True

    def _look(self, update: Update, now: datetime, started: bool, seen: Seen) -> Update:
        """What answers again, or is no more, leaves for good. Only repairs still join: they come up one by one, so
        after another restart one that is not there yet is not solved either."""
        answered = frozenset(
            key for key in update.suspects - seen.gone.keys() if started or not _is_repair(key)
        )
        repairs = update.repairs | {key for key in answered if _is_repair(key)}
        suspects = update.suspects - answered
        if now - update.at <= REPAIRS_COME_UP:
            suspects |= {
                key
                for key, item in seen.gone.items()
                if _is_repair(key)
                and key not in repairs
                and _by_the_update(update.latest, item.domains)
            }
        return replace(
            update,
            repairs=repairs,
            suspects=suspects,
            settled=update.settled or now >= self._settled_from,
        )

    def _remember(self, now: datetime, missing: Set[str]) -> bool:
        """What is missing now, and what was in the last days; True when it is worth writing."""
        today = dt_util.as_local(now).date()
        kept = {
            key: day for key, day in self.picture.missing.items() if day > today - KNOWN_FOR
        } | dict.fromkeys(missing, today)
        changed = kept != self.picture.missing or not self._start_noted
        self.picture.missing = kept
        if not self._start_noted:
            self._start_noted = True
            self.picture.after_start = frozenset(missing)
        return changed

    def comparison(self) -> Comparison | None:
        """The last update with what still counts of its findings, or None when there is nothing to tell."""
        if (update := self.update) is None:
            return None
        found: dict[str, list[str]] = {"entity": [], "entry": [], "repair": []}
        for key in sorted(update.suspects & self._counted if self._settled else ()):
            kind, _, target = key.partition("|")
            found[kind].append(target)
        return Comparison(
            first_at=update.first_at,
            at=update.at,
            versions={
                name: (version, self._running.get(name, version))
                for name, version in update.versions.items()
            },
            backup_at=self._backup_before(update),
            settled_from=self._settled_from,
            settled=self._settled,
            entities=tuple(found["entity"]),
            entries=tuple(found["entry"]),
            repairs=tuple(found["repair"]),
        )

    def _backup_before(self, update: Update) -> datetime | None:
        """The last backup before the update; one made right before it is known only after the restart."""
        latest = self.picture.backup_at
        if latest is not None and latest <= update.first_at:
            return latest
        return update.backup_at

    # --- The file -------------------------------------------------------------------------------------------------

    async def async_unreadable(self, err: Exception) -> None:
        """Nothing depends on it: the picture starts again, and the next update is compared as usual."""
        _LOGGER.warning(
            "HAGHS: Could not read the picture from before the restart at %s (%s); an update just now is not compared",
            self.store.path,
            err,
        )

    def take(self, stored: Any) -> None:
        try:
            picture, update = _read_picture(stored["picture"]), _read_update(stored["update"])
        except (AttributeError, KeyError, TypeError, ValueError):
            _LOGGER.debug("HAGHS: Skipped the invalid stored picture of the system")
            return
        self.picture, self.update = picture, update

    def data(self) -> dict[str, Any]:
        days: dict[str, list[str]] = {}
        for key, day in self.picture.missing.items():
            days.setdefault(day.isoformat(), []).append(key)
        update = self.update
        return {
            "picture": {
                "versions": self.picture.versions,
                "missing": days,
                "after_start": sorted(self.picture.after_start),
                "at": _iso(self.picture.at),
                "backup_at": _iso(self.picture.backup_at),
            },
            "update": None
            if update is None
            else {
                "first_at": _iso(update.first_at),
                "at": _iso(update.at),
                "versions": dict(update.versions),
                "latest": sorted(update.latest),
                "repairs": sorted(update.repairs),
                "backup_at": _iso(update.backup_at),
                "suspects": sorted(update.suspects),
                "settled": update.settled,
            },
        }


def _is_repair(key: str) -> bool:
    return key.startswith(f"{REPAIR}|")


def _by_the_update(changed: Container[str], domains: Iterable[str]) -> bool:
    """A new Home Assistant can break everything, a new custom integration only its own."""
    return CORE in changed or any(domain in changed for domain in domains)


def _iso(when: datetime | None) -> str | None:
    return when.isoformat() if when is not None else None


def _time(value: Any) -> datetime:
    when = datetime.fromisoformat(value)
    if when.tzinfo is None:
        raise ValueError("a time without its zone")
    return when


def _optional_time(value: Any) -> datetime | None:
    return _time(value) if value is not None else None


def _versions(value: Any) -> dict[str, str]:
    return {str(name): str(version) for name, version in value.items()}


def _read_picture(stored: Any) -> _Picture:
    return _Picture(
        versions=_versions(stored["versions"]),
        missing={
            str(key): date.fromisoformat(day)
            for day, keys in stored["missing"].items()
            for key in keys
        },
        after_start=frozenset(map(str, stored["after_start"])),
        at=_optional_time(stored["at"]),
        backup_at=_optional_time(stored["backup_at"]),
    )


def _read_update(stored: Any) -> Update | None:
    if stored is None:
        return None
    return Update(
        first_at=_time(stored["first_at"]),
        at=_time(stored["at"]),
        versions=_versions(stored["versions"]),
        latest=frozenset(map(str, stored["latest"])),
        repairs=frozenset(map(str, stored["repairs"])),
        backup_at=_optional_time(stored["backup_at"]),
        suspects=frozenset(map(str, stored["suspects"])),
        settled=bool(stored["settled"]),
    )
