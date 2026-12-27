"""One look at Home Assistant: what every check found and reported, and the score that follows from it."""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from functools import cached_property
from typing import Any

from . import checks as all_checks
from .checks.backup import BackupCheck
from .checks.base import Attribute, Check, Pillar, Report, Tile
from .checks.repairs import RepairsCheck
from .checks.updates import PendingUpdate, UpdatesCheck
from .checks.zombies import Zombie, ZombiesCheck
from .options import Settings
from .recommendations import (
    GENERAL_FLAGS,
    Texts,
    flag_keys,
    recommendation_attributes,
)
from .scoring import AppTerms, Missing, ScoreInputs, Term, missing_per_entry

# In the order the fallback attribute and its advice name them.
PILLARS: tuple[Pillar, ...] = ("hardware", "application")


def published() -> list[Attribute]:
    """Every attribute of the sensor, in its order."""
    return [
        *map(Attribute, ("hardware_score", "application_score", "score_deductions")),
        *all_checks.attributes(),
        Attribute("conditional_ignore_active"),
        Attribute("paused_count"),
        Attribute("paused_entity_count"),
        Attribute("recommendations"),
        # It only mirrors the recommendations text.
        Attribute("recommendation_keys", recorded=False),
        *map(Attribute, ("pillar_fallback_count", "pillar_fallbacks", "update_cycle_failed")),
        *map(Attribute, flag_keys()),
    ]


@dataclass(frozen=True)
class Look:
    """What one check found, and its report."""

    check: Check[Any]
    found: Any
    report: Report


@dataclass(frozen=True)
class Cycle:
    """The looks of all checks in their order, and the pillars that could not be calculated."""

    looks: Sequence[Look] = ()
    fallbacks: frozenset[Pillar] = field(default_factory=frozenset)

    @classmethod
    def nothing(
        cls, checks: Iterable[Check[Any]], settings: Settings, measured: Mapping[str, Any]
    ) -> Cycle:
        """The result before anything could be calculated."""
        return cls([nothing_of(check, settings, measured) for check in checks])

    def found[Found](self, check: type[Check[Found]]) -> Found:
        """What a certain check found, for the panel's page about it."""
        look = next((look for look in self.looks if isinstance(look.check, check)), None)
        return look.found if look is not None else check().nothing(None)

    @property
    def reports(self) -> list[Report]:
        return [look.report for look in self.looks]

    @property
    def failed_pillars(self) -> list[str]:
        return [pillar for pillar in PILLARS if pillar in self.fallbacks]

    @cached_property
    def tiles(self) -> Mapping[str, Tile]:
        return {name: tile for report in self.reports for name, tile in report.tiles.items()}

    @cached_property
    def counted(self) -> Mapping[str, Mapping[str, str | None]]:
        """What each source counted (see `Report.counted`)."""
        return {name: items for report in self.reports for name, items in report.counted.items()}

    @cached_property
    def missing(self) -> Missing:
        """The missing entities of all checks together."""
        parts = [report.missing for report in self.reports if report.missing is not None]
        per_entry: Counter[str] = Counter()
        for part in parts:
            per_entry.update(part.per_entry)
        return Missing(
            sum(part.count for part in parts), sum(part.total for part in parts), per_entry
        )

    @cached_property
    def failed_entries(self) -> tuple[str, ...]:
        """The counted integration entries that failed, by ID."""
        return tuple(entry for report in self.reports for entry in report.failed_entries)

    @cached_property
    def zombies(self) -> Mapping[str, Zombie]:
        """The missing entities by entity ID."""
        return {zombie.entity_id: zombie for zombie in self.found(ZombiesCheck).found}

    @cached_property
    def updates(self) -> Mapping[str, PendingUpdate]:
        """The pending updates that are not ignored, by entity ID."""
        return {update.entity_id: update for update in self.found(UpdatesCheck).pending}

    @property
    def open_repairs(self) -> Sequence[str]:
        """The counted repairs as "domain/issue_id"."""
        return self.found(RepairsCheck).issues

    @property
    def last_backup(self) -> datetime | None:
        """The last successful backup HAGHS knows the time of, whoever made it."""
        found = self.found(BackupCheck)
        return max(filter(None, (found.last_success, found.external_last_success)), default=None)

    def zombies_per_failed_entry(self, entity_ids: Iterable[str]) -> tuple[tuple[str, int], ...]:
        """How many of these zombies belong to each integration entry that failed (`scoring.integration_points`)."""
        entries = (self.zombies[item].entry_id for item in entity_ids if item in self.zombies)
        return missing_per_entry(Counter(entry for entry in entries if entry), self.failed_entries)

    @cached_property
    def inputs(self) -> ScoreInputs:
        """What the score is calculated from. Incomplete while a pillar failed or a check still waits for the start:
        the score holds, but nobody could say what fixing something would bring."""

        def terms(pillar: Pillar) -> list[Term]:
            return [
                term
                for look in self.looks
                if look.check.pillar == pillar
                for term in look.report.terms
            ]

        return ScoreInputs.of(
            [component for report in self.reports for component in report.components],
            terms("hardware"),
            AppTerms.of(self.missing, self.failed_entries, terms("application")),
            complete=bool(self.looks)
            and not self.fallbacks
            and not any(tile.status == "deferred" for tile in self.tiles.values()),
        )

    def attributes(
        self,
        texts: Texts | None,
        *,
        conditional_ignore: bool = False,
        paused: tuple[int, int] = (0, 0),
    ) -> dict[str, Any]:
        """The score and every attribute of the sensor. Without ``texts``: before anything was calculated, so there is
        nothing to recommend and no flag is set. ``paused``: how many pauses, and how many entities they hide."""
        inputs = self.inputs
        failed = self.failed_pillars
        attributes: dict[str, Any] = {
            "global_score": inputs.score,
            "hardware_score": int(inputs.hardware),
            "application_score": inputs.application,
            "score_deductions": inputs.deductions,
        }
        for report in self.reports:
            attributes.update(report.attributes)
        attributes["conditional_ignore_active"] = conditional_ignore
        attributes["paused_count"], attributes["paused_entity_count"] = paused
        lines: list[tuple[str, str]] = []
        flags = dict.fromkeys(flag_keys(), False)
        if texts is not None:
            advice = [item for report in self.reports for item in report.advice]
            lines = texts.lines(advice, failed) or [("rec_all_clear", texts.text("rec_all_clear"))]
            for report in self.reports:
                flags.update(report.flags)
        attributes.update(recommendation_attributes(lines))
        return {**attributes, **failure_attributes(failed), **flags, **_flags(failed, False)}


def nothing_of(check: Check[Any], settings: Settings, measured: Mapping[str, Any]) -> Look:
    found = check.nothing(measured.get(check.name))
    return Look(check, found, check.report(found, settings))


def failure_attributes(pillars: list[str], *, cycle_failed: bool = False) -> dict[str, Any]:
    """What this attempt could not calculate."""
    return {
        "pillar_fallback_count": len(pillars),
        "pillar_fallbacks": pillars,
        "update_cycle_failed": cycle_failed,
        **_flags(pillars, cycle_failed),
    }


def _flags(pillars: list[str], cycle_failed: bool) -> dict[str, bool]:
    return dict(zip(GENERAL_FLAGS, (bool(pillars), cycle_failed), strict=True))
