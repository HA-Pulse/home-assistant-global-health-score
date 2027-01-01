"""The cycle of HAGHS: once per interval it looks at Home Assistant with every check and publishes the score.

This module only runs things in their order and keeps going when something fails. What is checked is in `checks/`, what
it costs in `scoring.py`, what is remembered in `memory.py`, what the user excluded in `exclusions.py`.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Iterable
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import CoreState, Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from . import checks
from .checks.base import Check, Context, Pillar
from .checks.integrations import FAILED_STATES
from .const import CONF_UPDATE_INTERVAL, DATA_BOOT_TIME, DEFAULT_UPDATE_INTERVAL, DOMAIN
from .cycle import PILLARS, Cycle, Look, failure_attributes, nothing_of
from .exclusion_days import configured
from .exclusions import Exclusions, entry_key
from .memory import Memory
from .missing import Grace, MissingRule, grace_seconds, reports_a_reading, zombie_state
from .outages import follow
from .own_repairs import OwnRepairs
from .pauses import Pauses
from .recommendations import Texts, recommendation_attributes
from .scoring import ScoreInputs
from .system import System, device_config_entry_ids
from .update_watch import Seen

_LOGGER = logging.getLogger(__name__)

# How long the checks of one pillar may take to measure, in seconds.
PILLAR_TIMEOUT = 10

# A HAGHS config entry carries its coordinator as runtime_data (set in async_setup_entry).
type HaghsConfigEntry = ConfigEntry[HaghsDataUpdateCoordinator]


class HaghsDataUpdateCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """One HAGHS entry at work. ``data`` holds the score and the attributes of the last result."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        # Options win over the data of the setup.
        self.settings: dict[str, Any] = {**entry.data, **entry.options}
        super().__init__(
            hass,
            _LOGGER,
            name=DOMAIN,
            update_interval=timedelta(
                seconds=int(self.settings.get(CONF_UPDATE_INTERVAL, DEFAULT_UPDATE_INTERVAL))
            ),
        )
        self.entry_id = entry.entry_id
        self.checks: list[Check[Any]] = [check() for check in checks.CHECKS]
        self.pauses = Pauses(hass, entry.entry_id)
        self.exclusions = Exclusions(hass, self.settings, self.pauses)
        self.memory = Memory(hass, entry.entry_id)
        self.memory.backup.report_again()
        self._own_repairs = OwnRepairs(hass, entry.entry_id)
        # When Home Assistant started, not when this entry was loaded: a reload is no restart.
        self.boot_time: datetime = hass.data[DOMAIN].setdefault(DATA_BOOT_TIME, dt_util.utcnow())
        # What the checks measured last, kept for the result of a cycle that fails.
        self._measured: dict[str, Any] = {}
        self._texts = Texts()
        # Parts without points that failed in the last cycle: warned about once per failure streak.
        self._failing: set[str] = set()

        # The last complete look, and what its score was calculated from (incomplete after a failed cycle).
        self.cycle = Cycle()
        self.score_inputs = ScoreInputs(complete=False)
        # Counts every new result, so an open panel knows when to read again; and when it was computed.
        self.result_rev = 0
        self.result_at: datetime | None = None
        # When the cycle of the last complete result started (the panel history matches actions from there).
        self.result_started_at: datetime | None = None

        # Until Home Assistant has started, the entity registry and its labels may still be loading, so ignored
        # entities would count (#13). `hass.is_running` is True while it is still starting, hence the state.
        self.ready = hass.state is CoreState.running
        if not self.ready:
            hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, self._async_started)

    @callback
    def _async_started(self, _event: Event) -> None:
        """Calculate at once: what was missing before the restart counts from here on, not up to one interval later."""
        self.ready = True
        self.hass.async_create_task(self.async_request_refresh(), "haghs first cycle after start")

    @callback
    def async_track_conditional_entity(self) -> Callable[[], None]:
        """Refresh as soon as the helper of the conditional labels changes; returns the unsubscribe callback."""
        helper = self.exclusions.conditional_entity
        if not (helper and self.exclusions.conditional_labels):
            return lambda: None

        @callback
        def _changed(_event: Event[EventStateChangedData]) -> None:
            self.hass.async_create_task(self.async_request_refresh())

        return async_track_state_change_event(self.hass, [helper], _changed)

    def grace(self, entity: Callable[[str], er.RegistryEntry | None]) -> Grace:
        """The grace periods with what is remembered from before a restart. ``entity`` looks up registry entries."""
        return Grace(self.boot_time, *grace_seconds(self.settings), entity, self.memory.outages)

    def missing_now(self) -> MissingRule:
        """The zombie check's rule at this moment, for the panel."""
        system = System.of(self.hass)
        return MissingRule(system, self.grace(er.async_get(self.hass).async_get))

    # --- One cycle ------------------------------------------------------------------------------------------------

    async def _async_update_data(self) -> dict[str, Any]:
        """Calculate a new result. It never raises (#103): after a failure the last result stays, the very first one is
        neutral, and the log has the traceback."""
        started = dt_util.utcnow()
        fallbacks: set[Pillar] = set()
        try:
            self.exclusions.start_cycle()
            await self._async_load()
            await asyncio.gather(*(self._async_measure(pillar, fallbacks) for pillar in PILLARS))
            cycle = self._look(fallbacks)
            self._texts = await Texts.async_load(self.hass)
            result = cycle.attributes(
                self._texts,
                conditional_ignore=self.exclusions.conditional_active,
                paused=self._guarded("pauses", self.exclusions.paused, (0, 0)),
            )
        except Exception:
            _LOGGER.exception("HAGHS: update cycle failed — keeping last result")
            return self._failed([pillar for pillar in PILLARS if pillar in fallbacks])
        self.cycle = cycle
        self.score_inputs = cycle.inputs
        self.result_started_at = started
        self._published()
        return result

    def _published(self) -> None:
        self.result_rev += 1
        self.result_at = dt_util.utcnow()

    async def _async_load(self) -> None:
        """What is remembered (read once per run), and the pauses whose device is back."""
        await self.memory.async_load()
        await self.pauses.async_load()
        await self.memory.outages.async_load()
        await self.memory.update_watch.async_versions()
        if self.ready:  # before that, nothing has a state yet that could say "back"
            self.pauses.end_returned(
                dt_util.utcnow(),
                grace_seconds(self.settings)[0],
                reports_a_reading,
                zombie_state,
                self.exclusions.counts_without_pause,
                device_config_entry_ids,
                self.exclusions.ignored_entries,
            )

    def _of_pillar(self, pillar: Pillar) -> list[Check[Any]]:
        return [check for check in self.checks if check.pillar == pillar]

    async def _async_measure(self, pillar: Pillar, fallbacks: set[Pillar]) -> None:
        """What takes time: all checks of the pillar at once. A pillar that fails or hangs is calculated as neutral."""

        async def measure(check: Check[Any]) -> None:
            self._measured[check.name] = await check.async_measure(self.hass, self.settings)

        async def measure_all() -> None:
            async with asyncio.TaskGroup() as group:
                for check in self._of_pillar(pillar):
                    group.create_task(measure(check))

        try:
            await asyncio.wait_for(measure_all(), timeout=PILLAR_TIMEOUT)
        except TimeoutError:
            fallbacks.add(pillar)
            _LOGGER.warning(
                "HAGHS: %s calculation timed out after %ss — using neutral score",
                pillar,
                PILLAR_TIMEOUT,
            )
        except Exception:
            self._neutral(pillar, fallbacks)

    def _neutral(self, pillar: Pillar, fallbacks: set[Pillar]) -> None:
        fallbacks.add(pillar)
        _LOGGER.warning("HAGHS: %s calculation failed — using neutral score", pillar, exc_info=True)

    def _context(self) -> Context:
        """What the checks may look at, all of the same moment."""
        system = System.of(self.hass)
        return Context(
            system=system,
            settings=self.settings,
            memory=self.memory,
            grace=self.grace(system.entity),
            ready=self.ready,
            ignored=self.exclusions.asked,
            ignore_labels=self.exclusions.labels,
            needs=self.exclusions.needed.update,
            paused=lambda kind, target: self.pauses.get(kind, target) is not None,
            counted_before=self.cycle.counted,
            guarded=self._guarded,
        )

    def _look(self, fallbacks: set[Pillar]) -> Cycle:
        """Every check looks at the same moment, in one step without a break."""
        context = self._context()
        if self.ready:
            self._guarded(
                "outages",
                lambda: follow(self.memory.outages, context.system, context.grace),
                None,
                "HAGHS: Could not keep what is missing for the next restart; the score is not affected",
            )
        looks: dict[str, Look] = {}
        for pillar in PILLARS:
            if pillar not in fallbacks:
                try:
                    looks.update(self._look_at(pillar, context))
                except Exception:
                    self._neutral(pillar, fallbacks)
            if pillar in fallbacks:
                looks.update(
                    (check.name, nothing_of(check, self.settings, self._measured))
                    for check in self._of_pillar(pillar)
                )
            else:
                self._sync_repairs(looks[check.name] for check in self._of_pillar(pillar))
        cycle = Cycle([looks[check.name] for check in self.checks], frozenset(fallbacks))
        if self.ready and not fallbacks:
            self._guarded(
                "exclusion days",
                lambda: self._follow_exclusions(context.system),
                None,
                "HAGHS: Could not note which exclusions are still needed; the score is not affected",
            )
            self._guarded(
                "update watch",
                lambda: self._follow_update(context.system, cycle),
                None,
                "HAGHS: Could not compare the system with the time before an update; the score is not affected",
            )
        return cycle

    def _follow_update(self, system: System, cycle: Cycle) -> None:
        """What is missing now, for the comparison before and after an update."""
        self.memory.update_watch.follow(
            system.now,
            self.boot_time,
            timedelta(seconds=max(grace_seconds(self.settings))),
            Seen.of(system, cycle.zombies, cycle.failed_entries, cycle.open_repairs),
            cycle.last_backup,
        )

    def _follow_exclusions(self, system: System) -> None:
        """Every check has looked: the exclusions it met, and the integrations left out that have failed, are needed."""
        failed = {
            entry_key(entry.entry_id)
            for entry in system.integration_entries
            if entry.state in FAILED_STATES and entry.entry_id in self.exclusions.ignored_entries
        }
        self.memory.exclusion_days.follow(
            dt_util.now().date(),
            configured(system, self.exclusions),
            self.exclusions.needed | failed,
        )

    def _look_at(self, pillar: Pillar, context: Context) -> dict[str, Look]:
        looks = {}
        told: dict[str, Any] = {}
        context = replace(context, told=told)
        for check in self._of_pillar(pillar):
            found = check.look(context, self._measured.get(check.name))
            report = check.report(found, self.settings)
            # At once: a check that fails later must not cost what this one wants to keep.
            for name, value in report.remember.items():
                self.memory.remember(name, value)
            told.update(report.tells)
            looks[check.name] = Look(check, found, report)
        return looks

    def _sync_repairs(self, looks: Iterable[Look]) -> None:
        for look in looks:
            self._own_repairs.sync(look.report.repairs)

    def _guarded(
        self, name: str, calculate: Callable[[], Any], empty: Any, message: str | None = None
    ) -> Any:
        """Run a part without points on its own: its failure empties only its own attributes, with a warning once per
        failure streak."""
        try:
            result = calculate()
        except Exception:
            _LOGGER.log(
                logging.DEBUG if name in self._failing else logging.WARNING,
                message
                or f"HAGHS: {name} check failed; its attributes stay empty and the score is not affected",
                exc_info=True,
            )
            self._failing.add(name)
            return empty
        self._failing.discard(name)
        return result

    # --- A cycle that failed --------------------------------------------------------------------------------------

    def _failed(self, pillars: list[str]) -> dict[str, Any]:
        """The last result, or a neutral one, that says it is not up to date."""
        self.score_inputs = ScoreInputs(complete=False)
        if self.data:
            result = dict(self.data)
        else:
            self.cycle = Cycle.nothing(self.checks, self.settings, self._measured)
            result = self.cycle.attributes(None)
        self._published()
        result.update(failure_attributes(pillars, cycle_failed=True))
        try:
            advice = recommendation_attributes(_failure_lines(self._texts, pillars))
        except Exception:  # the texts themselves may be what failed
            advice = recommendation_attributes(_failure_lines(Texts(), pillars))
        result.update(advice)
        return result


def _failure_lines(texts: Texts, pillars: list[str]) -> list[tuple[str, str]]:
    return [
        *texts.fallback_line(pillars),
        ("rec_update_failed", texts.text("rec_update_failed")),
    ]
