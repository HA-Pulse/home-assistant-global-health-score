"""What an update broke: the comparison of before and after (v2.7).

HAGHS keeps a small picture of the system while it runs: which version of Home Assistant and of every custom integration
is installed, and what had no reading, had failed or was an open repair in the last days. When a version is another one
after a restart, that was an update. What is gone since that restart, was fine before and has not answered once since is
listed on the page Updates for a week.

It is a comparison and no proof, so it stays careful: whatever was missing before at some time in the last days is not
listed, and whatever answers once is taken off for good. The score, the attributes and the repairs do not change.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable, Mapping, Set
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import __version__ as CORE_VERSION
from homeassistant.core import HomeAssistant
from homeassistant.loader import async_get_custom_components
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .kept_file import KeptFile
from .missing import reports_a_reading, zombie_domain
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
# On top of the longest grace period, before HAGHS says that nothing is missing.
SPARE = timedelta(minutes=5)
# A repair that Home Assistant raises because of the new version comes up while it starts.
REPAIRS_COME_UP = timedelta(hours=1)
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
class Counted:
    """Something that counts in the score: the domains it belongs to, since when it is like this, and since when Home
    Assistant has had it (None: it does not say)."""

    domains: frozenset[str]
    since: datetime | None = None
    added: datetime | None = None


@dataclass(frozen=True)
class Seen:
    """One moment as the comparison looks at it, by keys that survive a rename. ``missing``: without a reading, failed or
    an open repair, whether it counts or not. ``counted``: what of it counts."""

    missing: frozenset[str]
    counted: Mapping[str, Counted]

    @classmethod
    def of(
        cls,
        system: System,
        zombies: Iterable[str],
        failed_entries: Iterable[str],
        repairs: Iterable[str],
    ) -> Seen:
        """``zombies``: entity IDs, ``failed_entries``: entry IDs, ``repairs``: "domain/issue_id", all as counted."""
        missing = {
            _key("entity", entry.id)
            for state in system.states
            if zombie_domain(state.domain)
            and not reports_a_reading(state)
            and (entry := system.entity(state.entity_id)) is not None
        }
        # A registered entity without any state answers no more than an unavailable one.
        missing |= {
            _key("entity", entry.id)
            for entry in system.entities
            if entry.disabled_by is None and system.state(entry.entity_id) is None
        }
        missing |= {
            _key("entry", entry.entry_id)
            for entry in system.integration_entries
            if entry.state is not ConfigEntryState.LOADED and entry.disabled_by is None
        }
        issues = {f"{issue.domain}/{issue.issue_id}": issue for issue in system.issues}
        missing |= {_key("repair", name) for name, issue in issues.items() if issue.active}
        counted: dict[str, Counted] = {}
        for entity_id in zombies:
            entry, state = system.entity(entity_id), system.state(entity_id)
            if entry is None:
                continue
            owner = system.config_entry(entry.config_entry_id)
            domains = {entry.platform, owner.domain if owner is not None else entry.platform}
            since = state.last_changed if state is not None else None
            counted[_key("entity", entry.id)] = Counted(frozenset(domains), since, entry.created_at)
        for entry_id in failed_entries:
            owner = system.config_entry(entry_id)
            if owner is not None:
                counted[_key("entry", entry_id)] = Counted(
                    frozenset({owner.domain}), added=owner.created_at
                )
        for name in repairs:
            if (issue := issues.get(name)) is not None:
                domains = {issue.domain, issue.issue_domain or issue.domain}
                counted[_key("repair", name)] = Counted(frozenset(domains), issue.created)
        return cls(frozenset(missing), counted)


@dataclass(frozen=True)
class Update:
    """One update, or several within a week. ``at``: the restart it was seen after. ``versions``: what was installed
    before, by name. ``before``: what was missing then, last looked at ``known_at``. ``suspects``: what has been gone
    since."""

    at: datetime
    known_at: datetime
    versions: Mapping[str, str]
    before: frozenset[str]
    backup_at: datetime | None = None
    suspects: frozenset[str] = frozenset()
    # Everything had its time to come back.
    settled: bool = False


@dataclass(frozen=True)
class Comparison:
    """What the panel shows about the last update. ``versions``: name -> (before, now)."""

    at: datetime
    versions: Mapping[str, tuple[str, str]]
    backup_at: datetime | None
    settled_from: datetime
    settled: bool
    entities: tuple[str, ...] = ()  # registry IDs
    entries: tuple[str, ...] = ()
    repairs: tuple[str, ...] = ()

    @property
    def found(self) -> int:
        return len(self.entities) + len(self.entries) + len(self.repairs)


@dataclass
class _Picture:
    """The system as it was last: ``versions`` by name, ``missing`` by key with the last day it was, and ``at`` when that
    was read last."""

    versions: dict[str, str] = field(default_factory=dict)
    missing: dict[str, date] = field(default_factory=dict)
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
        self._saved_at: datetime | None = None
        self._counted: frozenset[str] = frozenset()
        self._settled_from = dt_util.utcnow()

    async def async_versions(self) -> None:
        """The versions as this run loaded them; an integration that comes later joins with its own."""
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
        changed = self._compare(now, boot)
        self._settled_from = boot + longest_grace + SPARE
        self._counted = frozenset(seen.counted)
        if self.update is not None:
            update = self._look(self.update, now, boot, seen)
            if _over(update, now):
                changed, self.update = True, None
            elif update != self.update:
                changed, self.update = True, update
        # Right after a start nearly everything has no reading for a moment: that says nothing about later.
        if now >= boot + SETTLING:
            changed |= self._remember(now, seen.missing)
            self.picture.at = now
        if self._running != self.picture.versions or backup_at != self.picture.backup_at:
            changed = True
        self.picture.versions = dict(self._running)
        self.picture.backup_at = backup_at
        if changed or self._saved_at is None or now - self._saved_at >= SAVE_AFTER:
            self._saved_at = now
            self.save_soon()

    def _compare(self, now: datetime, boot: datetime) -> bool:
        """Start a comparison when another version runs than in the picture."""
        picture = self.picture
        others = {
            name: version
            for name, version in picture.versions.items()
            if name in self._running and self._running[name] != version
        }
        if not others or picture.at is None or boot - picture.at > KNOWN_FOR:
            return False
        update = Update(boot, picture.at, others, frozenset(picture.missing), picture.backup_at)
        if (last := self.update) is not None and now - last.at <= SHOWN:
            # Soon after another one: from the first version on. What that one broke is still its doing.
            update = replace(
                update,
                versions={**others, **last.versions},
                before=last.before | (update.before - last.suspects),
                suspects=last.suspects,
            )
        versions = {
            name: version
            for name, version in update.versions.items()
            if self._running.get(name) != version
        }
        # Back at the old version: nothing left to compare.
        self.update = replace(update, versions=versions) if versions else None
        return True

    def _look(self, update: Update, now: datetime, boot: datetime, seen: Seen) -> Update:
        """What has been gone since the restart joins; what answers again, or is no more, leaves for good."""
        answered = update.suspects - seen.missing
        suspects = update.suspects - answered
        if not update.settled:
            suspects |= {
                key
                for key, item in seen.counted.items()
                if key not in update.before
                and _by_the_update(update, item.domains)
                and (item.added is None or item.added <= update.known_at)
                and _since_the_start(key, item.since, now, boot)
            }
        return replace(
            update,
            before=update.before | answered,
            suspects=suspects,
            settled=update.settled or now >= self._settled_from,
        )

    def _remember(self, now: datetime, missing: Set[str]) -> bool:
        """What is missing now, and what was in the last days; True when it is worth writing."""
        today = dt_util.as_local(now).date()
        kept = {
            key: day for key, day in self.picture.missing.items() if day > today - KNOWN_FOR
        } | dict.fromkeys(missing, today)
        changed = kept != self.picture.missing
        self.picture.missing = kept
        return changed

    def comparison(self) -> Comparison | None:
        """The last update with what still counts of its findings, or None when there is nothing to tell."""
        if (update := self.update) is None:
            return None
        found: dict[str, list[str]] = {"entity": [], "entry": [], "repair": []}
        for key in sorted(update.suspects & self._counted):
            kind, _, target = key.partition("|")
            found[kind].append(target)
        return Comparison(
            at=update.at,
            versions={
                name: (version, self._running.get(name, version))
                for name, version in update.versions.items()
            },
            backup_at=self._backup_before(update),
            settled_from=self._settled_from,
            settled=update.settled,
            entities=tuple(found["entity"]),
            entries=tuple(found["entry"]),
            repairs=tuple(found["repair"]),
        )

    def _backup_before(self, update: Update) -> datetime | None:
        """The last backup before the update; one made right before it is known only after the restart."""
        latest = self.picture.backup_at
        if latest is not None and latest <= update.at:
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
                "at": _iso(self.picture.at),
                "backup_at": _iso(self.picture.backup_at),
            },
            "update": None
            if update is None
            else {
                "at": _iso(update.at),
                "known_at": _iso(update.known_at),
                "versions": dict(update.versions),
                "before": sorted(update.before),
                "backup_at": _iso(update.backup_at),
                "suspects": sorted(update.suspects),
                "settled": update.settled,
            },
        }


def _by_the_update(update: Update, domains: Set[str]) -> bool:
    """A new Home Assistant can break everything, a new custom integration only its own."""
    return CORE in update.versions or not domains.isdisjoint(update.versions)


def _since_the_start(key: str, since: datetime | None, now: datetime, boot: datetime) -> bool:
    """Gone with the restart, not some time after it."""
    if key.startswith("repair|"):
        return since is not None and since <= boot + REPAIRS_COME_UP
    return (since if since is not None else now) <= boot + SETTLING


def _over(update: Update, now: datetime) -> bool:
    return now - update.at > (SHOWN if update.suspects or not update.settled else SHOWN_CLEAN)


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
        at=_optional_time(stored["at"]),
        backup_at=_optional_time(stored["backup_at"]),
    )


def _read_update(stored: Any) -> Update | None:
    if stored is None:
        return None
    return Update(
        at=_time(stored["at"]),
        known_at=_time(stored["known_at"]),
        versions=_versions(stored["versions"]),
        before=frozenset(map(str, stored["before"])),
        backup_at=_optional_time(stored["backup_at"]),
        suspects=frozenset(map(str, stored["suspects"])),
        settled=bool(stored["settled"]),
    )
