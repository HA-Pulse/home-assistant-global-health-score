"""Integrations that could not be set up: a device that does not answer, a changed password, a broken update."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, ClassVar

from homeassistant.config_entries import ConfigEntry, ConfigEntryState

from ...const import INTEGRATION_UNHEALTHY_LIST_CAP
from ...exclusions import IGNORED_ENTRIES
from ...missing import zombie_domain
from ...options import Settings
from ...scoring import INTEGRATIONS
from ..base import Advice, Attribute, Check, Context, Report, Source, Tile

FAILED_STATES = frozenset(
    {
        ConfigEntryState.SETUP_ERROR,
        ConfigEntryState.SETUP_RETRY,
        ConfigEntryState.FAILED_UNLOAD,
    }
)


@dataclass(frozen=True)
class FailedEntry:
    entry_id: str
    domain: str
    title: str

    @property
    def label(self) -> str:
        """The domain alone cannot tell two entries of the same integration apart, hence the title (#134)."""
        return f"{self.domain}: {self.title}" if self.title else self.domain


@dataclass(frozen=True)
class Integrations:
    failed: tuple[FailedEntry, ...] = ()


def _waits_for_ignored(context: Context, entry: ConfigEntry) -> bool:
    """The entry tries again by itself, and the user ignores every entity it has for good: those that can count as
    missing (HAGHS offers no way to ignore the others), or all of them when it has no such entity."""
    if entry.state is not ConfigEntryState.SETUP_RETRY:
        return False
    mine = [
        item
        for item in context.system.entities
        if item.config_entry_id == entry.entry_id and item.disabled_by is None
    ]
    mine = [item for item in mine if zombie_domain(item.domain)] or mine
    return bool(mine) and all(context.ignored(item.entity_id, item, for_good=True) for item in mine)


class IntegrationsCheck(Check[Integrations]):
    name = "integrations"
    sources = (
        Source(
            INTEGRATIONS,
            fix="/config/integrations/dashboard",
            settles=True,
            immediate=True,
            named=True,
            grouped=True,
        ),
    )
    attributes = (
        Attribute("integration_unhealthy_count"),
        Attribute("integration_unhealthy_entries", recorded=False),
    )
    flags = ("rec_integration_health",)
    tiles = ("integrations",)
    texts: ClassVar = {
        "rec_integration_health": "Integrations: {count} integration entries failed to set up.",
        "rec_integration_health_one": "Integrations: {count} integration entry failed to set up.",
    }

    def look(self, context: Context, measured: Any) -> Integrations:
        """Home Assistant sets an entry to SETUP_IN_PROGRESS for every retry and back when it fails again. An entry the
        last result counted that is in progress now is such a retry and keeps counting, so a cycle during it does not
        lower the count for a moment (#330). An entry not counted before does not count while it sets up.

        A device that answers only while somebody uses it (a printer, a television) makes its entry wait after a restart.
        Who ignores all its entities has said that this is fine, so waiting costs nothing either (#361)."""
        ignored = set(IGNORED_ENTRIES.of(context.settings) or [])
        before = context.counted_before.get(INTEGRATIONS, ())
        return Integrations(
            tuple(
                FailedEntry(entry.entry_id, entry.domain, entry.title)
                for entry in context.system.integration_entries
                if (
                    entry.state in FAILED_STATES
                    or (
                        entry.state is ConfigEntryState.SETUP_IN_PROGRESS
                        and entry.entry_id in before
                    )
                )
                and entry.entry_id not in ignored
                and not context.paused("entry", entry.entry_id)
                and not _waits_for_ignored(context, entry)
            )
        )

    def nothing(self, measured: Any) -> Integrations:
        return Integrations()

    def report(self, found: Integrations, settings: Settings) -> Report:
        count = len(found.failed)
        labels = sorted(entry.label for entry in found.failed)
        return Report(
            attributes={
                "integration_unhealthy_count": count,
                "integration_unhealthy_entries": labels[:INTEGRATION_UNHEALTHY_LIST_CAP],
            },
            flags={"rec_integration_health": count > 0},
            advice=(Advice(170, "rec_integration_health", count),) if count else (),
            failed_entries=tuple(entry.entry_id for entry in found.failed),
            counted={
                INTEGRATIONS: {
                    entry.entry_id: entry.title or entry.domain for entry in found.failed
                }
            },
            tiles={"integrations": Tile("measured")},
        )
