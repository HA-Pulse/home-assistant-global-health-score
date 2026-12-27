"""The coordinator with a handle on every single check, for the tests written before v2.7.

Until v2.7 the coordinator had one method per check, and most tests call exactly one of them with a real Home
Assistant. They keep their names and what they expect; this subclass answers them from the checks. A result built by hand
(`_HardwareResult`, `_ApplicationResult`) is turned into what the checks would have found, so score, attributes and
texts still come from the product code.

New tests ask the checks themselves (`tests/checks/`), without a coordinator.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable, Iterator, Mapping, MutableMapping
from contextlib import nullcontext
from dataclasses import dataclass, field, replace
from datetime import datetime
from functools import lru_cache
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.haghs import coordinator as real
from custom_components.haghs.checks import sources
from custom_components.haghs.checks.backup import Backup, BackupCheck
from custom_components.haghs.checks.base import Check, Context, Pillar
from custom_components.haghs.checks.database import Database, DatabaseCheck
from custom_components.haghs.checks.devices import Devices, DevicesCheck, Named
from custom_components.haghs.checks.hardware import Disk, Hardware, HardwareCheck, Load, steps
from custom_components.haghs.checks.integrations import (
    FailedEntry,
    Integrations,
    IntegrationsCheck,
)
from custom_components.haghs.checks.recorder import Recorder, RecorderCheck
from custom_components.haghs.checks.repairs import Repairs, RepairsCheck
from custom_components.haghs.checks.stale import Stale, StaleCheck
from custom_components.haghs.checks.updates import (
    CoreLag,
    PendingUpdate,
    Updates,
    UpdatesCheck,
    core_update_entity,
)
from custom_components.haghs.checks.zombies import Zombie, Zombies, ZombiesCheck
from custom_components.haghs.const import (
    CONF_STALE_THRESHOLD_HOURS,
    CONF_STALE_WATCH_LABELS,
    CONF_STORAGE_TYPE,
    CONF_ZOMBIE_GRACE_MINUTES,
    ZOMBIE_REASONS,
)
from custom_components.haghs.cycle import PILLARS, Cycle, Look, nothing_of
from custom_components.haghs.exclusions import LABELS
from custom_components.haghs.memory import Memory, SeenUpdate
from custom_components.haghs.missing import MissingRule, grace_seconds
from custom_components.haghs.options_schema import option
from custom_components.haghs.recommendations import Texts, flag_keys, templates
from custom_components.haghs.scoring import (
    FORMULA_SOURCES,
    AppTerms,
    Component,
    ScoreInputs,
    Term,
    application_parts,
    term_points,
    zombie_penalty,
)
from custom_components.haghs.system import System

REC_TEMPLATES = templates()
REC_FLAG_KEYS = tuple(flag_keys())
HARDWARE_SOURCES = tuple(source.name for source in HardwareCheck.sources)
APPLICATION_SOURCES = tuple(name for name in sources() if name not in HARDWARE_SOURCES)
SCORE_DEDUCTION_SOURCES_HARDWARE = (*HARDWARE_SOURCES, "floor_0")
SCORE_DEDUCTION_SOURCES_APPLICATION = (*APPLICATION_SOURCES, *FORMULA_SOURCES)


class FirstSeen(MutableMapping[str, datetime]):
    """Since when each pending update of an entry is known; a time set here keeps the version."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self.kept = Memory(hass, entry_id).updates

    def __getitem__(self, entity_id: str) -> datetime:
        return self.kept.seen[entity_id].since

    def __setitem__(self, entity_id: str, since: datetime) -> None:
        self.kept.seen[entity_id] = SeenUpdate(since, self.version(entity_id))

    def __delitem__(self, entity_id: str) -> None:
        del self.kept.seen[entity_id]

    def __iter__(self) -> Iterator[str]:
        return iter(self.kept.seen)

    def __len__(self) -> int:
        return len(self.kept.seen)

    def version(self, entity_id: str) -> str | None:
        seen = self.kept.seen.get(entity_id)
        return seen.version if seen is not None else None

    def set(self, entity_id: str, since: datetime, version: str | None) -> None:
        self.kept.seen[entity_id] = SeenUpdate(since, version)


def backup_missing(hass: HomeAssistant, entry_id: str) -> datetime | None:
    """Since when no backup is detected, as the entry remembers it."""
    return Memory(hass, entry_id).backup.since


def set_backup_missing(hass: HomeAssistant, entry_id: str, since: datetime) -> None:
    Memory(hass, entry_id).backup.since = since


@dataclass
class _Result:
    # The looks a calculated result comes from; None: built by hand.
    looks: dict[str, Look] | None = field(default=None, repr=False, compare=False)


@dataclass
class _HardwareResult(_Result):
    hardware_score: float = 100.0
    cpu: float = 0.0
    ram: float = 0.0
    io: float = 0.0
    disk_total: int = 0
    disk_free: int = 0
    p_cpu: int = 0
    p_ram: int = 0
    p_io: int = 0
    p_power: int = 0
    psi_available: bool = False
    cpu_used_psi: bool = False
    ram_used_psi: bool = False
    cpu_ram_source: str | None = None
    deductions: list[dict[str, Any]] = field(default_factory=list)
    components: tuple[Any, ...] = ()


@dataclass
class _StaleResult:
    candidate_count: int = 0
    candidates: list[str] = field(default_factory=list)
    watch_count: int = 0
    watch_entities: list[str] = field(default_factory=list)
    penalty: int = 0


@dataclass
class _BackupResult:
    p_backup: int = 0
    source: str = "none"
    status: str = "unavailable"
    last_success: str | None = None
    age_hours: int | None = None
    max_age_hours: int | None = None
    unverified: bool = False
    missing_since: str | None = None
    missing_due: bool = False
    reason: str | None = None
    external_last_success: str | None = None
    external_age_hours: int | None = None
    external_max_age_hours: int | None = None


@dataclass
class _ApplicationResult(_Result):
    app_score: int = 100
    stale: _StaleResult = field(default_factory=_StaleResult)
    zombie_count: int = 0
    zombie_list: list[str] = field(default_factory=list)
    zombie_per_domain: dict[str, int] = field(default_factory=dict)
    zombie_per_integration: dict[str, int] = field(default_factory=dict)
    zombie_since: dict[str, str] = field(default_factory=dict)
    zombie_per_reason: dict[str, int] = field(default_factory=dict)
    zombie_reasons: dict[str, str] = field(default_factory=dict)
    unregistered_count: int = 0
    unregistered_list: list[str] = field(default_factory=list)
    unregistered_per_domain: dict[str, int] = field(default_factory=dict)
    db_mb: float = 0.0
    db_limit_mb: float = 1000.0
    p_db: int = 0
    update_count: int = 0
    pending_updates: list[str] = field(default_factory=list)
    config_bonus: int = 0
    p_backup: int = 0
    backup: _BackupResult = field(default_factory=_BackupResult)
    p_core_lag: int = 0
    core_lag_ignored: bool = False
    core_lag_skipped: str | None = None
    p_zombie: int = 0
    integration_unhealthy_count: int = 0
    integration_unhealthy_list: list[str] = field(default_factory=list)
    repair_count: int = 0
    repair_list: list[str] = field(default_factory=list)
    p_repairs: int = 0
    dead_device_count: int = 0
    dead_device_list: list[str] = field(default_factory=list)
    dead_device_ids: list[str] = field(default_factory=list)
    empty_device_count: int = 0
    empty_device_list: list[str] = field(default_factory=list)
    empty_device_ids: list[str] = field(default_factory=list)
    deductions: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class _DeviceList:
    names: list[str] = field(default_factory=list)
    count: int = 0
    ids: list[str] = field(default_factory=list)


class HaghsDataUpdateCoordinator(real.HaghsDataUpdateCoordinator):
    """See the module."""

    def __init__(self, *args: Any) -> None:
        super().__init__(*args)
        # The pillars a result built by hand stands without.
        self._pillar_fallbacks: set[str] = set()
        self._given: dict[str, Any] = {}
        # A recorder a test puts in the place of the real one.
        self.recorder_info: Recorder | None = None

    # --- What had another name ------------------------------------------------------------------------------------

    @property
    def _registries_ready(self) -> bool:
        return self.ready

    @_registries_ready.setter
    def _registries_ready(self, ready: bool) -> None:
        self.ready = ready

    @property
    def _storage_type(self) -> str:
        return self.settings[CONF_STORAGE_TYPE]

    @_storage_type.setter
    def _storage_type(self, storage: str) -> None:
        self.settings[CONF_STORAGE_TYPE] = storage

    @property
    def _entry_id(self) -> str:
        return self.entry_id

    @property
    def _update_first_seen(self) -> FirstSeen:
        return FirstSeen(self.hass, self.entry_id)

    @property
    def _first_seen_store(self) -> Any:
        return self.memory.updates.store

    async def _async_load_update_first_seen(self) -> None:
        await self.memory.updates.async_load()

    async def _async_load_backup_missing(self) -> None:
        await self.memory.backup.async_load()

    @property
    def _rec_translations(self) -> dict[str, str]:
        return dict(self._texts.translated)

    @_rec_translations.setter
    def _rec_translations(self, translated: dict[str, str]) -> None:
        self._texts = Texts(translated)

    async def _async_load_rec_translations(self) -> dict[str, str]:
        return dict((await Texts.async_load(self.hass)).translated)

    @property
    def ignore_labels(self) -> list[str]:
        return self.exclusions.labels

    @property
    def stale_watch_labels(self) -> set[str]:
        return set(self.settings.get(CONF_STALE_WATCH_LABELS) or [])

    @stale_watch_labels.setter
    def stale_watch_labels(self, labels: set[str]) -> None:
        self.settings[CONF_STALE_WATCH_LABELS] = sorted(labels)

    @property
    def stale_threshold_hours(self) -> int:
        return int(option(CONF_STALE_THRESHOLD_HOURS).of(self.settings))

    @property
    def _zombie_grace_seconds(self) -> int:
        return grace_seconds(self.settings)[0]

    @_zombie_grace_seconds.setter
    def _zombie_grace_seconds(self, seconds: int) -> None:
        self.settings[CONF_ZOMBIE_GRACE_MINUTES] = seconds // 60

    @property
    def _battery_grace_seconds(self) -> int:
        return grace_seconds(self.settings)[1]

    def _is_ignored(
        self, entity_id: str, entity_entry: er.RegistryEntry | None, labels: list[str] | None = None
    ) -> bool:
        if labels is None:
            return self.exclusions.ignored(entity_id, entity_entry)
        assert list(labels) == list(LABELS.of(self.settings) or [])
        return self.exclusions.ignored(entity_id, entity_entry, for_good=True)

    def _apply_conditional_labels(self) -> None:
        self.exclusions.update_conditional()

    # --- One check ------------------------------------------------------------------------------------------------

    def _run(self, kind: type[Check[Any]], measured: Any = None) -> Look:
        """What this check finds now; what it wants to be remembered is, as in a cycle."""
        check = next(check for check in self.checks if isinstance(check, kind))
        found = check.look(self._context(), measured)
        report = check.report(found, self.settings)
        for name, value in report.remember.items():
            self.memory.remember(name, value)
        return Look(check, found, report)

    def _calc_zombies(self) -> tuple[Any, ...]:
        look = self._run(ZombiesCheck)
        shown = look.report.attributes
        self._zombie_denominator = look.found.total
        self._attempt_zombies = look.found.facts
        return (
            shown["zombie_entities"],
            zombie_penalty(len(look.found.found), look.found.total),
            shown["zombie_count"],
            shown["zombie_count_per_domain"],
            shown["unregistered_entities"],
            shown["unregistered_count"],
            shown["unregistered_count_per_domain"],
            shown["zombie_count_per_integration"],
            shown["zombie_since"],
            shown["zombie_count_per_reason"],
            shown["zombie_reasons"],
        )

    @property
    def _core_lag_ignored(self) -> bool:
        ignored: bool = self._run(UpdatesCheck).found.core.ignored
        return ignored

    def _count_unhealthy_integrations(self) -> int:
        return len(self._run(IntegrationsCheck).found.failed)

    def _list_unhealthy_integrations(self) -> list[str]:
        shown: list[str] = self._run(IntegrationsCheck).report.attributes[
            "integration_unhealthy_entries"
        ]
        return shown

    def _calc_backup(self) -> _BackupResult:
        return _backup_result(self._run(BackupCheck))

    def _calc_updates(self, backup: _BackupResult | None = None) -> tuple[Any, ...]:
        """(p_backup, update_count, p_updates with the Core lag, p_core_lag, pending_updates)"""
        backup = backup if backup is not None else self._calc_backup()
        look = self._run(UpdatesCheck)
        points = _points(look)
        core = points.get("core_lag", 0)
        return (
            backup.p_backup,
            len(look.found.counted),
            points.get("updates", 0) + core,
            core,
            look.report.attributes["pending_updates"],
        )

    def _calc_repairs(self) -> tuple[int, int, list[str]]:
        look = self._run(RepairsCheck)
        shown = look.report.attributes
        return _points(look).get("repairs", 0), shown["repair_count"], shown["repairs"]

    def _calc_stale_entities(self) -> _StaleResult:
        return _stale_result(self._run(StaleCheck))

    def _calc_dead_devices(self) -> _DeviceList:
        return _device_list(self._run(DevicesCheck), "dead")

    def _calc_empty_devices(self) -> _DeviceList:
        return _device_list(self._run(DevicesCheck), "empty")

    async def _async_calc_maintenance(self) -> tuple[float, int, float]:
        check = DatabaseCheck()
        look = self._run(DatabaseCheck, await check.async_measure(self.hass, self.settings))
        return look.found.size_mb, look.found.points, look.found.limit_mb

    async def _async_get_db_size_mb(self) -> float:
        return (await self._async_calc_maintenance())[0]

    def _detect_core_update_entity(self) -> str | None:
        return core_update_entity(self._context().system)

    # --- One pillar -----------------------------------------------------------------------------------------------

    async def _async_calc_hardware(self) -> _HardwareResult:
        check = HardwareCheck()
        look = self._run(HardwareCheck, await check.async_measure(self.hass, self.settings))
        found: Hardware = look.found
        inputs = Cycle([look]).inputs
        cost = {component.name: int(100 - component.score) for component in inputs.components}
        disk = found.disk or Disk()
        return _HardwareResult(
            looks={"hardware": look},
            hardware_score=inputs.hardware,
            cpu=found.cpu.percent or 0.0,
            ram=found.ram.percent or 0.0,
            io=found.io.percent or 0.0,
            disk_total=disk.total,
            disk_free=disk.free,
            p_cpu=cost["cpu"],
            p_ram=cost["ram"],
            p_io=cost["io"],
            p_power=_points(look).get("power", 0),
            psi_available=found.psi_available,
            cpu_used_psi=found.cpu.psi,
            ram_used_psi=found.ram.psi,
            cpu_ram_source=found.cpu_ram_source,
            deductions=_of_pillar(inputs, "hardware"),
            components=inputs.components,
        )

    async def _async_calc_application(self) -> _ApplicationResult:
        measured = {
            check.name: await check.async_measure(self.hass, self.settings)
            for check in self._of_pillar("application")
        }
        self._measured.update(measured)
        self._measured["recorder"] = self.recorder_info or Recorder()
        return self._application_result(super()._look_at("application", self._context()))

    def _application_result(self, looks: dict[str, Look]) -> _ApplicationResult:
        """What the application checks found, as the old result."""
        inputs = Cycle(list(looks.values())).inputs
        shown = {
            key: value for look in looks.values() for key, value in look.report.attributes.items()
        }
        points = {key: value for look in looks.values() for key, value in _points(look).items()}
        updates: Updates = looks["updates"].found
        zombies: Zombies = looks["zombies"].found
        self._zombie_denominator = zombies.total
        database: Database = looks["database"].found
        backup = _backup_result(looks["backup"])
        return _ApplicationResult(
            looks=looks,
            app_score=inputs.application,
            stale=_stale_result(looks["stale"]),
            zombie_count=shown["zombie_count"],
            zombie_list=shown["zombie_entities"],
            zombie_per_domain=shown["zombie_count_per_domain"],
            zombie_per_integration=shown["zombie_count_per_integration"],
            zombie_since=shown["zombie_since"],
            zombie_per_reason=shown["zombie_count_per_reason"],
            zombie_reasons=shown["zombie_reasons"],
            unregistered_count=shown["unregistered_count"],
            unregistered_list=shown["unregistered_entities"],
            unregistered_per_domain=shown["unregistered_count_per_domain"],
            db_mb=database.size_mb,
            db_limit_mb=database.limit_mb,
            update_count=len(updates.counted),
            pending_updates=shown["pending_updates"],
            config_bonus=shown["config_audit_bonus"],
            p_backup=backup.p_backup,
            backup=backup,
            p_core_lag=points.get("core_lag", 0),
            core_lag_ignored=updates.core.ignored,
            core_lag_skipped=updates.core.skipped,
            p_zombie=zombie_penalty(len(zombies.found), zombies.total),
            integration_unhealthy_count=shown["integration_unhealthy_count"],
            integration_unhealthy_list=shown["integration_unhealthy_entries"],
            repair_count=shown["repair_count"],
            repair_list=shown["repairs"],
            p_repairs=points.get("repairs", 0),
            dead_device_count=shown["dead_device_count"],
            dead_device_list=shown["dead_devices"],
            dead_device_ids=shown["dead_device_ids"],
            empty_device_count=shown["empty_device_count"],
            empty_device_list=shown["empty_devices"],
            empty_device_ids=shown["empty_device_ids"],
            deductions=_of_pillar(inputs, "application"),
        )

    # --- The result -----------------------------------------------------------------------------------------------

    def _cycle_of(self, hw: _HardwareResult, app: _ApplicationResult) -> Cycle:
        """The cycle these two results stand for."""
        looks = self._looks_of(hw, app)
        failed = self._pillar_fallbacks
        return Cycle(
            [
                nothing_of(check, self.settings, self._measured)
                if check.pillar in failed
                else looks[check.name]
                for check in self.checks
            ],
            frozenset(failed),
        )

    def _looks_of(self, hw: _HardwareResult, app: _ApplicationResult) -> dict[str, Look]:
        looks = {**(hw.looks or {}), **(app.looks or {})}
        found: dict[str, Any] = {}
        if hw.looks is None:
            found["hardware"] = _hardware_found(hw)
        if app.looks is None:
            found |= _application_found(app)
        for check in self.checks:
            if check.name not in looks:
                looks[check.name] = Look(
                    check, found[check.name], check.report(found[check.name], self.settings)
                )
        if hw.looks is None and hw.hardware_score != 100:
            look = looks["hardware"]
            only = (Component("disk", hw.hardware_score),)
            looks["hardware"] = replace(
                look, report=replace(look.report, components=only, terms=())
            )
        if app.looks is None and app.p_db:
            look = looks["database"]
            looks["database"] = replace(
                look, report=replace(look.report, terms=(Term("database", flat=app.p_db),))
            )
        if app.looks is None and app.app_score != 100:
            look = looks["database"]
            others = [each for each in looks.values() if each.check.pillar == "application"]
            rest = application_parts(Cycle(others).inputs.app).raw - app.app_score
            looks["database"] = replace(
                look, report=replace(look.report, terms=(Term("database", flat=rest),))
            )
        if app.looks is None:
            looks |= _shown_as_given(app, looks)
        return looks

    # --- A whole cycle with something replaced --------------------------------------------------------------------

    def _replaced(self, name: str) -> bool:
        """Whether a test put something else in the place of one of these methods."""
        # monkeypatch puts the method itself back on the instance.
        return getattr(getattr(self, name), "__func__", None) is not _OWN[name]

    async def _async_measure(self, pillar: Pillar, fallbacks: set[Pillar]) -> None:
        name = f"_async_calc_{pillar}"
        self._given.pop(pillar, None)
        if not self._replaced(name):
            await super()._async_measure(pillar, fallbacks)
            if pillar == "application" and self._replaced("_read_recorder_info"):
                self._measured["recorder"] = self._read_recorder_info()
            return

        async def given(*_args: Any) -> None:
            self._given[pillar] = await getattr(self, name)()

        checks = self._of_pillar(pillar)
        for check in checks:  # nothing else is measured: the test says what was found
            vars(check)["async_measure"] = (
                given if check is checks[0] else AsyncMock(return_value=None)
            )
        try:
            await super()._async_measure(pillar, fallbacks)
        finally:
            for check in checks:
                del vars(check)["async_measure"]

    def _look_at(self, pillar: Pillar, context: Context) -> dict[str, Look]:
        if pillar not in self._given:
            if pillar == "application" and self._replaced("_calc_config_audit"):
                self._measured["recorder"] = _recorder_with(self._calc_config_audit())
            return super()._look_at(pillar, context)
        results = {
            "hardware": _HardwareResult(),
            "application": _ApplicationResult(),
            **self._given,
        }
        looks = self._looks_of(results["hardware"], results["application"])
        return {check.name: looks[check.name] for check in self.checks if check.pillar == pillar}

    def _look(self, fallbacks: set[Pillar]) -> Cycle:
        cycle = super()._look(fallbacks)
        for name in ("_build_result", "_build_recommendations", "_build_rec_flags"):
            if self._replaced(name):
                getattr(self, name)(None, None)
        return cycle

    async def _async_load(self) -> None:
        if self._replaced("_apply_conditional_labels"):
            self._apply_conditional_labels()
        if self._replaced("_async_update_data_inner"):
            await self._async_update_data_inner()
        await super()._async_load()

    async def _async_update_data_inner(self) -> dict[str, Any]:
        """A cycle that must work."""
        result = await self._async_update_data()
        assert result["update_cycle_failed"] is False
        return result

    def _read_recorder_info(self) -> Recorder:
        raise AssertionError("only there to be replaced")

    def _calc_config_audit(self) -> int:
        recorder: Recorder = self._run(RecorderCheck, self.recorder_info).found
        return recorder.bonus

    def _failed_pillars(self) -> list[str]:
        return [pillar for pillar in PILLARS if pillar in self._pillar_fallbacks]

    def _failure_recommendations(self) -> list[str]:
        return [text for _key, text in self._texts.fallback_line(self._failed_pillars())]

    async def _async_update_data(self) -> dict[str, Any]:
        self._pillar_fallbacks = set()

        async def load(_hass: HomeAssistant) -> Texts:
            return Texts(await self._async_load_rec_translations())

        broken = self._replaced("_rec")
        if broken:
            self._texts = Texts(_Asked(self._rec))
        with (
            patch.object(Texts, "async_load", AsyncMock(return_value=self._texts))
            if broken
            else (
                patch.object(Texts, "async_load", load)
                if self._replaced("_async_load_rec_translations")
                else nullcontext()
            )
        ):
            return await super()._async_update_data()

    def _rec(self, key: str) -> str:
        return self._texts.text(key)

    def _build_result(self, hw: _HardwareResult, app: _ApplicationResult) -> dict[str, Any]:
        self.cycle = self._cycle_of(hw, app)
        self.score_inputs = self.cycle.inputs
        self._published()
        return self.cycle.attributes(
            self._texts, conditional_ignore=self.exclusions.conditional_active
        )

    def _build_recommendations(self, hw: _HardwareResult, app: _ApplicationResult) -> list[str]:
        advice = [item for report in self._cycle_of(hw, app).reports for item in report.advice]
        failed = self._cycle_of(hw, app).failed_pillars
        return [text for _key, text in self._texts.lines(advice, failed)]

    def _build_rec_flags(self, hw: _HardwareResult, app: _ApplicationResult) -> dict[str, bool]:
        result = self._cycle_of(hw, app).attributes(self._texts, conditional_ignore=False)
        return {key: result[key] for key in flag_keys()}

    def _neutral_result(self) -> dict[str, Any]:
        self.cycle = Cycle.nothing(self.checks, self.settings, self._measured)
        self.score_inputs = ScoreInputs(complete=False)
        self._published()
        return self.cycle.attributes(None, conditional_ignore=False)

    def _sync_cpu_ram_issue(self, hw: _HardwareResult) -> None:
        if "hardware" not in self._pillar_fallbacks:
            self._sync_repairs([self._cycle_of(hw, _ApplicationResult()).looks[0]])

    def _sync_backup_issue(self, app: _ApplicationResult) -> None:
        looks = self._cycle_of(_HardwareResult(), app).looks
        self._sync_repairs(look for look in looks if isinstance(look.check, BackupCheck))

    # --- What some tests ask about the last result ---------------------------------------------------------

    @property
    def cycle_zombies(self) -> dict[str, dict[str, str | None]]:
        return self.cycle.found(ZombiesCheck).facts

    @property
    def cycle_zombie_denominator(self) -> int:
        return self.cycle.found(ZombiesCheck).total

    @property
    def cycle_updates(self) -> dict[str, bool]:
        return {key: update.counted for key, update in self.cycle.updates.items()}


_OWN = dict(vars(HaghsDataUpdateCoordinator))


class _Asked(dict[str, str]):
    """Translations that ask a function for every text."""

    def __init__(self, ask: Callable[[str], Any]) -> None:
        super().__init__()
        self._ask = ask

    def __contains__(self, _key: object) -> bool:
        return True

    def __getitem__(self, key: str) -> Any:
        return self._ask(key)


def app_terms(
    *,
    backup_penalty: int = 0,
    backup_missing_penalty: int = 0,
    update_count: int = 0,
    core_lag_penalty: int = 0,
    database_penalty: int = 0,
    repair_count: int = 0,
    stale_watch_count: int = 0,
    config_bonus: int = 0,
    **shared: Any,
) -> AppTerms:
    """`AppTerms` with the prices of the real checks for these counts."""
    counts = (update_count, repair_count, stale_watch_count)
    terms = (
        Term("backup", flat=backup_penalty),
        Term("backup_missing", flat=backup_missing_penalty),
        *_counted_terms(*counts),
        Term("core_lag", flat=core_lag_penalty),
        Term("database", flat=database_penalty),
        Term("config_bonus", flat=-config_bonus),
    )
    return AppTerms(terms=tuple(term for term in terms if term.uncapped), **shared)


@lru_cache
def _counted_terms(updates: int, repairs: int, stale: int) -> tuple[Term, ...]:
    app = _ApplicationResult(
        update_count=updates, repair_count=repairs, stale=_StaleResult(watch_count=stale)
    )
    found = _application_found(app)
    return tuple(
        term
        for check in (UpdatesCheck(), RepairsCheck(), StaleCheck())
        for term in check.report(found[check.name], {}).terms
        if term.source in ("updates", "repairs", "stale")
    )


def given_cycle(
    *,
    zombies: Iterable[str] = (),
    updates: Mapping[str, bool] | None = None,
    names: Mapping[str, str] | None = None,
    failed: Mapping[str, str] | None = None,
    repairs: Iterable[str] = (),
    stale: Iterable[str] = (),
) -> Cycle:
    """A cycle that found just this. ``updates``: whether each counts; ``names``: theirs; ``failed``: titles by entry."""
    now = dt_util.utcnow()
    named = names or {}
    found: list[tuple[Check[Any], Any]] = [
        (
            ZombiesCheck(),
            Zombies(tuple(Zombie(item, "demo", None, now, "unavailable") for item in zombies)),
        ),
        (
            IntegrationsCheck(),
            Integrations(
                tuple(FailedEntry(key, "demo", title) for key, title in (failed or {}).items())
            ),
        ),
        (
            UpdatesCheck(),
            Updates(
                tuple(
                    PendingUpdate(item, named.get(item, item), None, None if counts else now)
                    for item, counts in (updates or {}).items()
                )
            ),
        ),
        (RepairsCheck(), Repairs(list(repairs))),
        (StaleCheck(), Stale([], list(stale))),
    ]
    return Cycle([Look(check, what, check.report(what, {})) for check, what in found])


def past_every_grace(hass: HomeAssistant) -> Mock:
    """A coordinator for a preview: whatever is missing now has been so for longer than any grace period."""
    grace = Mock(past=Mock(return_value=True), within_regular=Mock(return_value=False))
    return Mock(missing_now=lambda: MissingRule(System.of(hass), grace))


def changed(coord: real.HaghsDataUpdateCoordinator, kind: type[Check[Any]], **fields: Any) -> Cycle:
    """The last cycle again, as if this check had found something else."""
    return replace(
        coord.cycle,
        looks=[
            Look(look.check, what, look.check.report(what, coord.settings))
            if isinstance(look.check, kind) and (what := replace(look.found, **fields)) is not None
            else look
            for look in coord.cycle.looks
        ],
    )


def fail_pillars(coord: real.HaghsDataUpdateCoordinator, *pillars: str) -> Cycle:
    """The last cycle again, as if these pillars could not have been calculated."""
    return Cycle(
        [
            nothing_of(look.check, coord.settings, coord._measured)
            if look.check.pillar in pillars
            else look
            for look in coord.cycle.looks
        ],
        frozenset(pillar for pillar in PILLARS if pillar in pillars),
    )


def _points(look: Look) -> dict[str, int]:
    """What each source of one check costs, with its own cap."""
    inputs = Cycle([look]).inputs
    terms = inputs.flat if look.check.pillar == "hardware" else inputs.app.terms
    return term_points(terms)


def _of_pillar(inputs: ScoreInputs, pillar: str) -> list[dict[str, Any]]:
    return [entry for entry in inputs.deductions if entry["pillar"] == pillar]


def _backup_result(look: Look) -> _BackupResult:
    found: Backup = look.found
    shown = look.report.attributes
    return _BackupResult(
        p_backup=sum(_points(look).values()),
        source=found.source,
        status=found.status,
        last_success=shown["backup_last_success"],
        age_hours=found.age_hours,
        max_age_hours=found.max_age_hours,
        unverified=found.unverified,
        missing_since=shown["backup_missing_since"],
        missing_due=found.missing_due,
        reason=found.reason,
        external_last_success=shown["backup_external_last_success"],
        external_age_hours=found.external_age_hours,
        external_max_age_hours=found.external_max_age_hours,
    )


def _stale_result(look: Look) -> _StaleResult:
    shown = look.report.attributes
    return _StaleResult(
        shown["stale_candidate_count"],
        shown["stale_candidates"],
        shown["stale_watch_count"],
        shown["stale_watch_entities"],
        shown["stale_penalty"],
    )


def _device_list(look: Look, kind: str) -> _DeviceList:
    shown = look.report.attributes
    return _DeviceList(
        shown[f"{kind}_devices"], shown[f"{kind}_device_count"], shown[f"{kind}_device_ids"]
    )


# --- Results built by hand ----------------------------------------------------------------------------------------


def _value(given: float, points: int, price: Callable[[float], int]) -> float:
    """The given value, or one that costs about this much."""
    if given or not points:
        return given
    return next(float(value) for value in range(1, 101) if price(value) >= points)


def _hardware_found(hw: _HardwareResult) -> Hardware:
    if hw == _HardwareResult():
        return Hardware()
    source = hw.cpu_ram_source
    cpu = _value(hw.cpu, hw.p_cpu, lambda value: steps.cpu(value, hw.cpu_used_psi))
    ram = _value(hw.ram, hw.p_ram, lambda value: steps.memory(value, hw.ram_used_psi))
    io = _value(hw.io, hw.p_io, steps.io)
    found = Hardware(
        cpu=Load(cpu, hw.cpu_used_psi) if source not in ("none", "partial") else Load(),
        ram=Load(ram, hw.ram_used_psi) if source != "none" else Load(),
        io=Load(io, True) if io else Load(),
        disk=Disk(hw.disk_total, hw.disk_free) if hw.disk_total else None,
        power_low=hw.p_power > 0,
        psi_available=hw.psi_available,
        looked=True,
    )
    costs = {
        component.name: 100 - component.score
        for component in HardwareCheck().report(found, {}).components
    }
    for name, wanted in (("cpu", hw.p_cpu), ("ram", hw.p_ram), ("io", hw.p_io)):
        assert (costs[name] > 0) == (wanted > 0), f"{costs} for {hw}"
    return found


def _shown_as_given(app: _ApplicationResult, looks: dict[str, Look]) -> dict[str, Look]:
    """The attributes of a result built by hand show what it was given, not the names made up for its counts."""
    given: dict[str, dict[str, Any]] = {
        "zombies": {
            "zombie_entities": app.zombie_list,
            "zombie_count_per_domain": app.zombie_per_domain,
            "zombie_count_per_integration": app.zombie_per_integration,
            "zombie_since": app.zombie_since,
            "zombie_count_per_reason": app.zombie_per_reason,
            "zombie_reasons": app.zombie_reasons,
            "unregistered_entities": app.unregistered_list,
            "unregistered_count_per_domain": app.unregistered_per_domain,
        },
        "integrations": {"integration_unhealthy_entries": app.integration_unhealthy_list},
        "backup": {"backup_status": app.backup.status},
        "updates": {"pending_updates": app.pending_updates},
        "recorder": {"recorder_keep_days": None, "recorder_filter_active": False},
        "repairs": {"repairs": app.repair_list},
        "stale": {
            "stale_candidates": app.stale.candidates,
            "stale_watch_entities": app.stale.watch_entities,
        },
        "devices": {
            "dead_devices": app.dead_device_list,
            "dead_device_ids": app.dead_device_ids,
            "empty_devices": app.empty_device_list,
            "empty_device_ids": app.empty_device_ids,
        },
    }
    shown = {}
    for name, attributes in given.items():
        report = looks[name].report
        assert report.attributes.keys() >= attributes.keys(), name
        shown[name] = replace(
            looks[name], report=replace(report, attributes={**report.attributes, **attributes})
        )
    return shown


def _names(prefix: str, count: int, given: Iterable[str] = ()) -> list[str]:
    given = list(given)
    return [*given, *(f"{prefix}{index:03d}" for index in range(count - len(given)))]


def _application_found(app: _ApplicationResult) -> dict[str, Any]:
    now = dt_util.utcnow()
    zombies = _names("sensor.zombie_", app.zombie_count, app.zombie_list)
    total = next(
        (
            total
            for total in range(app.zombie_count, 100_000)
            if zombie_penalty(app.zombie_count, total) == app.p_zombie
        ),
        0,
    )
    known_reasons = Counter(app.zombie_per_reason)
    reasons = [reason for reason in ZOMBIE_REASONS for _ in range(known_reasons[reason])]
    waiting = _names("update.waiting_", len(app.pending_updates) - app.update_count)
    counted = _names("update.counted_", app.update_count)
    names = _names("Update ", app.update_count, app.pending_updates)
    pending = [
        PendingUpdate(entity_id, name, None, None if entity_id in counted else now)
        for entity_id, name in zip([*counted, *waiting], names, strict=True)
    ]
    core = CoreLag(app.p_core_lag > 0, app.core_lag_ignored, app.core_lag_skipped)
    failed = _names("entry ", app.integration_unhealthy_count, app.integration_unhealthy_list)

    def parsed(value: str | None) -> datetime | None:
        return dt_util.parse_datetime(value) if value is not None else None

    backup = app.backup
    dead, empty = (
        Named(
            tuple(zip(_names(kind, count, listed), _names(f"{kind}_id_", count, ids), strict=True))
        )
        for kind, count, listed, ids in (
            ("dead", app.dead_device_count, app.dead_device_list, app.dead_device_ids),
            ("empty", app.empty_device_count, app.empty_device_list, app.empty_device_ids),
        )
    )
    return {
        "zombies": Zombies(
            tuple(
                Zombie(
                    entity_id,
                    "demo",
                    None,
                    parsed(app.zombie_since.get(entity_id)) or now,
                    app.zombie_reasons.get(entity_id)
                    or (reasons[index] if index < len(reasons) else None),
                )
                for index, entity_id in enumerate(zombies)
            ),
            total,
            tuple(_names("sensor.free_", app.unregistered_count, app.unregistered_list)),
        ),
        "integrations": Integrations(
            tuple(
                FailedEntry(f"id_{index}", *_domain_and_title(label))
                for index, label in enumerate(failed)
            )
        ),
        "backup": Backup(
            source=backup.source,
            status="stale" if app.p_backup and not backup.missing_due else backup.status,
            last_success=parsed(backup.last_success),
            age_hours=backup.age_hours,
            max_age_hours=backup.max_age_hours,
            external_last_success=parsed(backup.external_last_success),
            external_age_hours=backup.external_age_hours,
            external_max_age_hours=backup.external_max_age_hours,
            missing_since=parsed(backup.missing_since),
            missing_due=backup.missing_due,
            reason=backup.reason,
        ),
        "updates": Updates(tuple(pending), core),
        "database": Database(app.db_mb, app.db_limit_mb),
        "repairs": Repairs(_names("demo/issue_", app.repair_count, app.repair_list)),
        "stale": Stale(
            _names("sensor.quiet_", app.stale.candidate_count, app.stale.candidates),
            _names("sensor.watched_", app.stale.watch_count, app.stale.watch_entities),
        ),
        "recorder": _recorder_with(app.config_bonus),
        "devices": Devices(dead, empty),
    }


def _recorder_with(bonus: int) -> Recorder:
    return Recorder(keep_days=10 if bonus else 30, filtered=bonus > 5, available=True)


def _domain_and_title(label: str) -> tuple[str, str]:
    domain, _, title = label.partition(": ")
    return domain, title


def __getattr__(name: str) -> Any:
    """`REC_ZOMBIES_ONE` is the English text "rec_zombies_one", and so on."""
    texts = templates()
    if name.startswith("REC_") and name.lower() in texts:
        return texts[name.lower()]
    raise AttributeError(name)
