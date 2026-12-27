"""Zombies: registered entities that have been unavailable for longer than their grace period.

What counts as missing is in `missing.py`: `unavailable` nearly everywhere, `unknown` only where a device always reports a
state, and neither while a working device leaves it out on purpose (#316). Entities without a registry entry (#98, from
YAML) are listed for information only: they are no problem of the running system.
"""

from __future__ import annotations

import logging
from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import cached_property
from typing import Any, ClassVar

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import State
from homeassistant.helpers import entity_registry as er

from ...const import (
    UNREGISTERED_LIST_CAP,
    ZOMBIE_LIST_CAP,
    ZOMBIE_REASONS,
)
from ...missing import MissingRule, grace_seconds, zombie_domain
from ...options import Settings
from ...scoring import ZOMBIES, Missing
from ...system import System
from ..base import Advice, Attribute, Check, Context, Report, Source, Tile

_LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class Zombie:
    """One missing entity; ``reason`` is None when the reasons could not be found out."""

    entity_id: str
    platform: str
    entry_id: str | None
    since: datetime
    reason: str | None = None

    @property
    def domain(self) -> str:
        return self.entity_id.split(".", 1)[0]


@dataclass(frozen=True)
class Zombies:
    """The missing entities in the order of the state machine; ``total``: how many entities could be missing."""

    found: tuple[Zombie, ...] = ()
    total: int = 0
    unregistered: tuple[str, ...] = ()
    # Home Assistant is still starting: nothing was looked at yet.
    deferred: bool = False
    reasons_known: bool = True

    @cached_property
    def facts(self) -> dict[str, dict[str, str | None]]:
        """Since when and why, by entity ID."""
        return {
            zombie.entity_id: {"since": zombie.since.isoformat(), "reason": zombie.reason}
            for zombie in self.found
        }


class ZombiesCheck(Check[Zombies]):
    name = "zombies"
    sources = (Source(ZOMBIES, fix="/config/entities", named=True, grouped=True, excludable=True),)
    attributes = (
        Attribute("zombie_count"),
        Attribute("zombie_entities", recorded=False),
        Attribute("zombie_count_per_domain"),
        Attribute("zombie_count_per_integration"),
        Attribute("zombie_since", recorded=False),
        Attribute("zombie_count_per_reason"),
        Attribute("zombie_reasons", recorded=False),
        Attribute("unregistered_count"),
        Attribute("unregistered_entities", recorded=False),
        Attribute("unregistered_count_per_domain"),
    )
    flags = ("rec_zombie",)
    tiles = ("zombies",)
    late_tiles = ("zombie_reasons",)
    texts: ClassVar = {
        "rec_zombies": (
            "Entities: {count} entities do not answer. "
            "Check before deleting: unavailable is not the same as unused."
        ),
        "rec_zombies_one": (
            "Entities: {count} entity does not answer. "
            "Check before deleting: unavailable is not the same as unused."
        ),
    }

    def __init__(self) -> None:
        # Warned about once each, not every minute (#6).
        self._warned_unregistered: set[str] = set()

    def settling(self, settings: Settings) -> timedelta:
        return timedelta(seconds=max(grace_seconds(settings)))

    def look(self, context: Context, measured: Any) -> Zombies:
        if not context.ready:
            _LOGGER.debug("HAGHS: HA still starting up — deferring zombie detection")
            return Zombies(deferred=True)
        system = context.system
        missing = MissingRule(system, context.grace)
        found: list[tuple[State, er.RegistryEntry]] = []
        unregistered: list[str] = []
        total = 0
        for state in system.states:
            if not zombie_domain(state.domain):
                continue
            total += 1
            entity_id = state.entity_id
            entry = system.entity(entity_id)
            if not missing(state, entry) or context.ignored(entity_id, entry):
                continue
            if entry is None:
                self._warn_unregistered(entity_id)
                unregistered.append(entity_id)
            else:
                found.append((state, entry))
        reasons = context.guarded(
            "zombie reasons", lambda: [zombie_reason(system, *item) for item in found], None
        )
        return Zombies(
            tuple(
                Zombie(
                    state.entity_id,
                    entry.platform,
                    entry.config_entry_id,
                    context.grace.missing_since(state),
                    reasons[index] if reasons is not None else None,
                )
                for index, (state, entry) in enumerate(found)
            ),
            total,
            tuple(unregistered),
            reasons_known=reasons is not None,
        )

    def _warn_unregistered(self, entity_id: str) -> None:
        if entity_id in self._warned_unregistered:
            return
        self._warned_unregistered.add(entity_id)
        _LOGGER.warning(
            "HAGHS: Detected unregistered entity '%s'. It exists in the state machine but has no entity "
            "registry entry, so it cannot be managed via the HA UI. It is reported for information only and "
            "does not affect the score.",
            entity_id,
        )

    def nothing(self, measured: Any) -> Zombies:
        return Zombies()

    def report(self, found: Zombies, settings: Settings) -> Report:
        count = len(found.found)
        # Home Assistant caps all attributes together at 16 KB: the lists are cut, the counts are complete.
        listed = found.found[:ZOMBIE_LIST_CAP]
        reasons = Counter(zombie.reason for zombie in found.found)
        return Report(
            attributes={
                "zombie_count": count,
                "zombie_entities": [zombie.entity_id for zombie in listed],
                "zombie_count_per_domain": dict(Counter(zombie.domain for zombie in found.found)),
                "zombie_count_per_integration": dict(
                    sorted(Counter(zombie.platform for zombie in found.found).items())
                ),
                "zombie_since": {zombie.entity_id: zombie.since.isoformat() for zombie in listed},
                # In the order of the ranking, only reasons that occur.
                "zombie_count_per_reason": {
                    reason: reasons[reason] for reason in ZOMBIE_REASONS if reasons[reason]
                },
                "zombie_reasons": {
                    zombie.entity_id: zombie.reason
                    for zombie in listed
                    if zombie.reason is not None
                },
                "unregistered_count": len(found.unregistered),
                "unregistered_entities": list(found.unregistered[:UNREGISTERED_LIST_CAP]),
                "unregistered_count_per_domain": dict(
                    Counter(entity_id.split(".", 1)[0] for entity_id in found.unregistered)
                ),
            },
            flags={"rec_zombie": count > 0},
            advice=(Advice(130, "rec_zombies", count),) if count else (),
            missing=Missing(count, found.total, _per_entry(found)),
            counted={ZOMBIES: {zombie.entity_id: None for zombie in found.found}},
            tiles={
                "zombies": Tile("deferred", None, "start")
                if found.deferred
                else Tile("measured", found.total),
                "zombie_reasons": Tile("measured" if found.reasons_known else "failed"),
            },
        )


def zombie_reason(system: System, state: State, entry: er.RegistryEntry) -> str:
    """Why a zombie is reported, from Home Assistant facts only (#154).

    The first rule in ZOMBIE_REASONS that applies wins: a missing config entry, then an entry that is not loaded, then a
    state Home Assistant only restored (no running integration provides the entity), else plainly unavailable. Only the
    first is a strong hint of an orphaned entity.
    """
    if entry.config_entry_id is not None:
        config_entry = system.config_entry(entry.config_entry_id)
        if config_entry is None:
            return ZOMBIE_REASONS[0]
        if config_entry.state is not ConfigEntryState.LOADED:
            return ZOMBIE_REASONS[1]
    if state.attributes.get("restored") is True:
        return ZOMBIE_REASONS[2]
    return ZOMBIE_REASONS[3]


def _per_entry(found: Zombies) -> Mapping[str, int]:
    """How many zombies each integration entry has."""
    return Counter(zombie.entry_id for zombie in found.found if zombie.entry_id is not None)
