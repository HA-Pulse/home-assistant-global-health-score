"""The score history of the panel (SPEC item 5, `haghs-history/1`): one point per move, with its reasons.

Recorded at the end of every complete cycle (no fallback, no failed cycle, registries ready) into the entry's own
Store `haghs.history.<entry_id>`: when the global score differs from the last stored point, a move with the
per-source difference of `score_deductions` as its reasons and a kind:

- ``exclusion``: a rise while entities that were zombies or counted updates in the cycle before are now excluded
  (label, pattern, disabled by the user: the entity itself, or its device or config entry disabled by the user), or
  an Ignore/Disable in the panel: an action counts from when its result was written (one written while a cycle
  computes can already mark that cycle's move); it marks only the move it explains, a move it did not explain does
  not use it up, and it leaves the window once a cycle that started after it was taken: "rise by excluding", the
  devices are still offline. A device or entry that Home Assistant or an integration disabled is no exclusion: that
  rise is a plain move;
- ``setting``: the entry's options changed since the cycle before (panel or options flow; the reload marks it);
- ``move``: anything else.

A plain move caused only by CPU, RAM, I/O and failed integrations (`DEBOUNCED_SOURCES`: the volatile hardware sources
and integrations that fail for a moment; a cap or floor of the formula may come along) is debounced: it is recorded
only once the score has stayed away from the last point for longer than 10 minutes, with the score and reasons of the
cycle that passed the 10 minutes; a flip back before that records nothing. A score that keeps changing for these
reasons without any value holding is recorded once it stayed away from the last point for longer than one hour
(`DEBOUNCE_MAX`), with that cycle's score and reasons. Any other reason (also mixed with debounced ones), an exclusion
or a setting is recorded at once. The pending move lives in memory only: a restart drops it. Only the recording is
debounced, never the score.

A restart is no move: after Home Assistant starts, nothing is recorded while a settling window counted from the start
is open (zombie and battery grace, the stale threshold while watch labels are set but at most 60 minutes, the backup
start grace). The first complete result after that is compared with the last point before the restart: equal gives
one ``restart`` marker, different a normal move at once (a difference of the load sources CPU, RAM and I/O only gives
the marker too and starts a pending move; a difference of integrations is a move at once here, as before b4). An entry
reload is no restart (Home Assistant's start time is unchanged). A recalculation is no move by itself (SPEC §14
decision 10): it only shows a change that already happened. Plus one keep-alive point a day, so the chart reaches
today. Newest 500 moves, nothing older than 365 days; the Store version carries migrations.

The panel reads it with `haghs/history/list` (`days` 7, 30 or 365) together with the panel actions of the action
log as markers; the export reads it through `async_report_history`. Never an attribute, never the recorder.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry, ConfigEntryDisabler
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from ..const import BACKUP_STARTUP_GRACE_MINUTES, DEFAULT_BATTERY_GRACE_MINUTES, DOMAIN
from . import HISTORY_STORE_KEY
from .actions import DATA_ACTION_LOGS, ActionLog
from .api import async_entry_context

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

_LOGGER = logging.getLogger(__name__)

HISTORY_FORMAT = "haghs-history/1"
HISTORY_VERSION = 1
HISTORY_MINOR_VERSION = 1
HISTORY_DAYS = (7, 30, 365)
MAX_MOVES = 500
# Points are one per move plus one keep-alive a day: 500 + 366 bound them already; this only guards the store.
MAX_POINTS = 1000
MAX_AGE = timedelta(days=365)
KEEP_ALIVE = timedelta(days=1)
SAVE_DELAY = 10
BACKUP_SETTLE = timedelta(minutes=BACKUP_STARTUP_GRACE_MINUTES)
# The stale part of the settling window is capped at the longest default grace (the battery grace, 60 min): the
# stale threshold can be up to a year, and the history must resume in bounded time after every restart.
STALE_SETTLE_MAX = timedelta(minutes=DEFAULT_BATTERY_GRACE_MINUTES)
MOVE_KINDS = ("move", "exclusion", "setting", "restart")
# The volatile hardware sources (load).
VOLATILE_SOURCES = frozenset({"cpu", "ram", "io"})
# The sources whose moves wait (b4): load and integrations, which often fail for a moment and come back. A move caused
# only by them is recorded once it held for longer than DEBOUNCE.
DEBOUNCED_SOURCES = VOLATILE_SOURCES | {"integrations"}
# The formula's own sources follow the others: they neither make a move volatile nor immediate.
FORMULA_SOURCES = frozenset({"cap_100", "cap_99", "floor_0"})
DEBOUNCE = timedelta(minutes=10)
# A load-only score that keeps changing without any value holding is recorded once it stayed away this long.
DEBOUNCE_MAX = timedelta(hours=1)
# Panel actions that exclude something (P4) and the panel's options change (P5), as the action log names them.
_EXCLUDING_ACTIONS = frozenset({"ignore", "disable"})
_SETTING_ACTIONS = frozenset({"options"})
# What the history list passes on of an action log entry (no user, no before/after lists).
_ACTION_FIELDS = ("id", "ts", "action", "target", "result")
# An entry of a bulk run (Q8) also passes on its run's ID, so the History chart draws one mark per run; a single
# action's entry has no `bulk_id` (an older entry neither) and stays as it was.
_BULK_FIELD = "bulk_id"

DATA_HISTORY: HassKey[dict[str, EntryHistory]] = HassKey(f"{DOMAIN}_panel_history")


def history_key(entry_id: str) -> str:
    return HISTORY_STORE_KEY.format(entry_id=entry_id)


class _HistoryStore(Store[dict[str, Any]]):
    """The history file; a later format version converts the stored data here (migration through the version)."""

    async def _async_migrate_func(
        self, old_major_version: int, old_minor_version: int, old_data: dict[str, Any]
    ) -> dict[str, Any]:
        if old_major_version > HISTORY_VERSION:
            # Written by a newer HAGHS (a downgrade): not readable here.
            raise NotImplementedError(f"history version {old_major_version}")
        return old_data  # minor versions only add fields


@dataclass(frozen=True)
class Cycle:
    """What the history takes from one complete result."""

    t: datetime
    score: int
    hardware: float
    application: int
    # source -> (points, count) of `score_deductions`
    deductions: Mapping[str, tuple[float, int | None]]
    # entities counted in this result (zombies and counted updates), for "rise by excluding"
    counted: frozenset[str] = frozenset()
    # when the cycle of this result started (None: unknown, its end ``t`` stands in)
    started: datetime | None = None


@dataclass(frozen=True)
class Settling:
    """When the settling windows after Home Assistant's start end (the start time and the longest window)."""

    boot: datetime
    window: timedelta

    @property
    def until(self) -> datetime:
        return self.boot + self.window


def _iso(when: datetime) -> str:
    return when.isoformat()


def _parse(value: Any) -> datetime | None:
    when = dt_util.parse_datetime(str(value)) if value is not None else None
    return when if when is not None and when.tzinfo is not None else None


def deductions_of(entries: Iterable[Mapping[str, Any]]) -> dict[str, tuple[float, int | None]]:
    """`score_deductions` as source -> (points, count)."""
    result: dict[str, tuple[float, int | None]] = {}
    for entry in entries:
        source = entry.get("source")
        points = entry.get("points")
        if isinstance(source, str) and isinstance(points, (int, float)):
            count = entry.get("count")
            result[source] = (points, count if isinstance(count, int) else None)
    return result


def reasons(
    before: Mapping[str, tuple[float, int | None]], after: Mapping[str, tuple[float, int | None]]
) -> list[dict[str, Any]]:
    """The sources whose points or count differ, the largest change first (absent = 0 points, no count)."""
    found = []
    for source in set(before) | set(after):
        points_before, count_before = before.get(source, (0, None))
        points_after, count_after = after.get(source, (0, None))
        if (points_before, count_before) == (points_after, count_after):
            continue
        found.append(
            {
                "source": source,
                "before": points_before,
                "after": points_after,
                "count_before": count_before,
                "count_after": count_after,
            }
        )
    found.sort(key=lambda reason: (-abs(reason["after"] - reason["before"]), reason["source"]))
    return found


def volatile_only(
    found: Iterable[Mapping[str, Any]], waiting: frozenset[str] = DEBOUNCED_SOURCES
) -> bool:
    """Whether the reasons of a move are only sources that wait (`DEBOUNCED_SOURCES`: CPU, RAM, I/O, integrations;
    ``waiting`` narrows it); a cap or floor of the formula may come along."""
    sources = {reason["source"] for reason in found} - FORMULA_SOURCES
    return bool(sources) and sources <= waiting


def _hardware_flicker(
    found: Iterable[Mapping[str, Any]], cycle: Cycle, last: Mapping[str, Any]
) -> bool:
    """A move no source explains (each shows the points it showed before) while the application pillar stayed:
    the hardware pillar's load moved below the shown rounding across an integer of the global score. It waits like
    a load move, so a flicker around a boundary never fills the history."""
    sources = {reason["source"] for reason in found} - FORMULA_SOURCES
    return (
        not sources
        and cycle.application == last["application"]
        and cycle.hardware != last["hardware"]
    )


def options_hash(entry: ConfigEntry) -> str:
    """A fingerprint of the entry's settings (data and options as the coordinator reads them)."""
    merged = {**entry.data, **entry.options}
    text = json.dumps(merged, sort_keys=True, default=str)
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def _valid_point(point: Any) -> bool:
    return (
        isinstance(point, dict)
        and _parse(point.get("t")) is not None
        and all(
            isinstance(point.get(key), (int, float))
            for key in ("global", "hardware", "application")
        )
    )


def _valid_move(move: Any) -> bool:
    return (
        isinstance(move, dict)
        and _parse(move.get("t")) is not None
        and isinstance(move.get("from"), int)
        and isinstance(move.get("to"), int)
        and move.get("kind") in MOVE_KINDS
        and isinstance(move.get("reasons"), list)
    )


@dataclass
class _Runtime:
    """What lives only in this process (outlives entry reloads, not restarts)."""

    restart_pending: bool = False
    setting_pending: bool = False
    previous_counted: frozenset[str] | None = None
    # Entities that left the counted set while the restart was still settling: the cycle that ends the settling
    # still sees them for "rise by excluding".
    gone_while_settling: frozenset[str] = frozenset()
    # When the last taken cycle started: actions logged before it are used up by it (moved or not); one logged while
    # it was computing may still mark the next cycle.
    last_started_at: datetime | None = None
    # Panel actions that already came with a recorded move: they never mark another one.
    used_actions: frozenset[str] = frozenset()
    # Since when the score stays away from the last point for volatile reasons only (not recorded yet).
    pending_since: datetime | None = None
    # The score the pending move waits at: another value starts the 10 minutes again.
    pending_score: int | None = None
    # Since when the score is away from the last point in a load-only wait, whatever value it shows: after
    # DEBOUNCE_MAX the current value is recorded even if none held.
    away_since: datetime | None = None
    # The first complete cycle this process saw: actions are matched from there on, never from a stored point (an
    # action before the restart was already reflected, or not, before it).
    first_cycle_at: datetime | None = None
    last_rev: int | None = None
    detach: CALLBACK_TYPE | None = None
    # Recording failed and was logged as an error: repeats go to debug until a result is recorded again.
    record_failing: bool = False


class EntryHistory:
    """The history of one entry: points, moves and the baseline of the last point, kept in the entry's Store."""

    def __init__(self, hass: HomeAssistant, entry_id: str) -> None:
        self._hass = hass
        self.entry_id = entry_id
        self._store = _HistoryStore(
            hass, HISTORY_VERSION, history_key(entry_id), minor_version=HISTORY_MINOR_VERSION
        )
        self.points: list[dict[str, Any]] = []
        self.moves: list[dict[str, Any]] = []
        # The deductions of the last stored point: the reasons of the next move are the difference to them.
        self._baseline: dict[str, tuple[float, int | None]] = {}
        self._boot: str | None = None
        self._options: str | None = None
        self._loaded = False
        # The stored history could not be read: it is never written over in this process (data-loss guard).
        self.read_only = False
        self._load_lock = asyncio.Lock()
        self.runtime = _Runtime()

    # --- Store ------------------------------------------------------------------------------------------------

    async def async_load(self) -> None:
        async with self._load_lock:
            if self._loaded:
                return
            error: Exception | None = None
            try:
                stored = await self._store.async_load()
            except (
                Exception
            ) as err:  # an unreadable history must never block the panel or the score
                stored, error = None, err
                self.read_only = True
            if stored is not None and not isinstance(stored, dict):
                self.read_only = True
            if self.read_only:
                # Never write over it (a newer HAGHS or a damaged file): the file stays as it is, this run records
                # nothing; the next start tries again.
                _LOGGER.warning(
                    "HAGHS: The panel history could not be read; it is left untouched and nothing is recorded "
                    "until the next start",
                    exc_info=error,
                )
            elif isinstance(stored, dict):
                self.points = [p for p in stored.get("points") or [] if _valid_point(p)]
                self.moves = [m for m in stored.get("moves") or [] if _valid_move(m)]
                baseline = stored.get("baseline")
                if isinstance(baseline, list):
                    self._baseline = deductions_of(b for b in baseline if isinstance(b, dict))
                boot = stored.get("boot")
                self._boot = boot if isinstance(boot, str) else None
                options = stored.get("options")
                self._options = options if isinstance(options, str) else None
            self._prune(dt_util.utcnow())
            self._loaded = True

    def _data(self) -> dict[str, Any]:
        return {
            "points": self.points,
            "moves": self.moves,
            "baseline": [
                {"source": source, "points": points, "count": count}
                for source, (points, count) in sorted(self._baseline.items())
            ],
            "boot": self._boot,
            "options": self._options,
        }

    def _save(self) -> None:
        if self.read_only:
            return
        self._store.async_delay_save(self._data, SAVE_DELAY)

    async def async_flush(self) -> None:
        """Write now (Home Assistant writes the delayed save itself when it stops)."""
        if self.read_only:
            return
        await self._store.async_save(self._data())

    async def async_remove(self) -> None:
        """The entry was deleted: its history goes, but never a file this version cannot read (written by a newer
        HAGHS, a read error): that one stays where it is, like the action log's, and the log names it."""
        self.detach()
        # A history not read in this run is read first, so such a file is recognised.
        await self.async_load()
        self.points, self.moves, self._baseline = [], [], {}
        if self.read_only:
            _LOGGER.warning(
                "HAGHS: The panel history of the deleted entry could not be read, so it is kept: %s",
                self._store.path,
            )
            return
        await self._store.async_remove()

    def _prune(self, now: datetime) -> None:
        cutoff = now - MAX_AGE
        self.moves = [m for m in self.moves if (_parse(m["t"]) or cutoff) > cutoff][-MAX_MOVES:]
        self.points = [p for p in self.points if (_parse(p["t"]) or cutoff) > cutoff][-MAX_POINTS:]

    # --- Following an entry -----------------------------------------------------------------------------------

    def start(self, *, boot: datetime, options: str) -> None:
        """A coordinator of this entry starts (setup or reload): note a restart and a settings change."""
        boot_text = _iso(boot)
        if self._boot is not None and self._boot != boot_text and self.points:
            self.runtime.restart_pending = (
                True  # stays through reloads until the settling windows are over
            )
        if self._options is not None and self._options != options:
            self.runtime.setting_pending = True
        changed = (self._boot, self._options) != (boot_text, options)
        self._boot, self._options = boot_text, options
        self.runtime.last_rev = None  # a new coordinator counts its results from 1 again
        if changed:
            self._save()

    def detach(self) -> None:
        if self.runtime.detach is not None:
            self.runtime.detach()
            self.runtime.detach = None

    def observe(
        self,
        cycle: Cycle,
        settling: Settling,
        *,
        excluded: bool,
        actions: Iterable[Mapping[str, Any]] = (),
    ) -> bool:
        """Take one complete result; returns whether the history changed.

        ``excluded``: entities counted in the cycle before are excluded now. ``actions``: action log entries since
        the cycle before the last one (Ignore, Disable or an options change in the panel mark the kind).
        """
        runtime = self.runtime
        if self.read_only:
            return False  # the stored history could not be read: nothing is recorded over it
        if not self.points:
            if cycle.t < settling.until:
                # A fresh history (first install or update, a new entry, everything pruned) right after the start:
                # the first point waits for the settling too, or the end of a grace would look like a move.
                return False
            self._add_point(cycle)  # the first point is where the history starts, not a move
            return self._done(cycle)
        last = self.points[-1]
        done = [a for a in actions if a.get("result") == "ok"]
        kind = self._kind(cycle, last, done, excluded=excluded)
        found = reasons(self._baseline, cycle.deductions)
        flicker = _hardware_flicker(found, cycle, last)
        volatile = kind == "move" and (volatile_only(found) or flicker)
        if runtime.restart_pending:
            if cycle.t < settling.until:
                return False  # still settling after the start: nothing is recorded meanwhile
            runtime.restart_pending = False
            # After a restart only load counts as no difference, as before b4: a difference of integrations is a move.
            load = kind == "move" and (volatile_only(found, VOLATILE_SOURCES) or flicker)
            if cycle.score == last["global"] or load:
                self._append_move(
                    {
                        "t": _iso(settling.boot),
                        "from": last["global"],
                        "to": last["global"],
                        "reasons": [],
                        "kind": "restart",
                    },
                    cycle.t,
                )
                # No point here, so the baseline stays the last point's: a shift between sources over the restart
                # shows in the reasons of the next move.
                runtime.setting_pending = False
                # Away for load reasons only: equal for the history; the difference waits like any other.
                waits = load and cycle.score != last["global"]
                runtime.pending_since = cycle.t if waits else None
                runtime.pending_score = cycle.score if waits else None
                runtime.away_since = cycle.t if waits else None
                return self._done(cycle)
            # Different after the restart, and not by load only: a normal move at once (also one of integrations).
            volatile = False
        if cycle.score != last["global"]:
            if volatile:
                if runtime.away_since is None:
                    runtime.away_since = cycle.t
                if runtime.pending_since is None or runtime.pending_score != cycle.score:
                    # A new value (or direction) waits its own 10 minutes: only a value that held is recorded.
                    runtime.pending_since, runtime.pending_score = cycle.t, cycle.score
                if (
                    cycle.t - runtime.pending_since <= DEBOUNCE
                    and cycle.t - runtime.away_since <= DEBOUNCE_MAX
                ):
                    self._seen(cycle)
                    return False  # not stable yet: a flip back before DEBOUNCE records nothing
                # A value held for longer than DEBOUNCE, or the score stayed away for longer than DEBOUNCE_MAX
                # without one holding: recorded as a normal move with this cycle's score and reasons.
            runtime.pending_since = runtime.pending_score = runtime.away_since = None
            self._append_move(
                {
                    "t": _iso(cycle.t),
                    "from": last["global"],
                    "to": cycle.score,
                    "reasons": found,
                    "kind": kind,
                },
                cycle.t,
            )
            self._add_point(cycle)
            runtime.setting_pending = False
            # The actions that classified this move never mark another one; an action this move did not classify is
            # not used up, but leaves the window once a cycle that started after it was taken.
            used = (
                _EXCLUDING_ACTIONS
                if kind == "exclusion"
                else _SETTING_ACTIONS
                if kind == "setting"
                else ()
            )
            runtime.used_actions |= {
                a["id"] for a in done if isinstance(a.get("id"), str) and a.get("action") in used
            }
            return self._done(cycle)
        # Back at the last point: a pending volatile move is over without a record. A settings change that did not
        # move the score is over with this result.
        runtime.pending_since = runtime.pending_score = runtime.away_since = None
        runtime.setting_pending = False
        last_t = _parse(last["t"])
        if last_t is None or cycle.t - last_t >= KEEP_ALIVE:
            self._add_point(cycle)  # the daily keep-alive
            return self._done(cycle)
        self._seen(cycle)
        return False

    def _kind(
        self,
        cycle: Cycle,
        last: Mapping[str, Any],
        done: list[Mapping[str, Any]],
        *,
        excluded: bool,
    ) -> str:
        """The kind of a move from ``last`` to ``cycle`` (``move`` while the score is equal)."""
        rise = cycle.score > last["global"]
        if rise and (excluded or any(a.get("action") in _EXCLUDING_ACTIONS for a in done)):
            return "exclusion"
        if self.runtime.setting_pending or any(a.get("action") in _SETTING_ACTIONS for a in done):
            return "setting"
        return "move"

    def _seen(self, cycle: Cycle) -> None:
        self.runtime.last_started_at = cycle.started or cycle.t

    def _done(self, cycle: Cycle) -> bool:
        self._seen(cycle)
        self._prune(cycle.t)
        self._save()
        return True

    def _add_point(self, cycle: Cycle) -> None:
        self.points.append(
            {
                "t": _iso(cycle.t),
                "global": cycle.score,
                "hardware": round(cycle.hardware, 2),
                "application": cycle.application,
            }
        )
        self._baseline = dict(cycle.deductions)

    def _append_move(self, move: dict[str, Any], now: datetime) -> None:
        self.moves.append(move)
        self.moves.sort(key=lambda m: _parse(m["t"]) or now)

    # --- Reading ----------------------------------------------------------------------------------------------

    def window(self, days: int, now: datetime) -> dict[str, list[dict[str, Any]]]:
        """Points and moves of the last ``days`` days, oldest first (`haghs-history/1` fields only). The last point
        before the range comes along: the score held from there, so the step line starts at the left edge."""
        cutoff = now - timedelta(days=days)

        def inside(item: dict[str, Any]) -> bool:
            when = _parse(item.get("t"))
            return when is not None and when >= cutoff

        points = [p for p in self.points if inside(p)]
        before = [
            p for p in self.points if (when := _parse(p.get("t"))) is not None and when < cutoff
        ]
        if before:
            points.insert(0, before[-1])
        return {
            "points": [
                {key: p[key] for key in ("t", "global", "hardware", "application")} for p in points
            ],
            "moves": [
                {
                    "t": m["t"],
                    "from": m["from"],
                    "to": m["to"],
                    "reasons": [dict(r) for r in m["reasons"] if isinstance(r, dict)],
                    "kind": m["kind"],
                }
                for m in self.moves
                if inside(m)
            ],
        }


# --- One history per entry, following its coordinator ---------------------------------------------------------


async def async_get_history(hass: HomeAssistant, entry_id: str) -> EntryHistory:
    """The entry's history, loaded once per process (it outlives entry reloads)."""
    histories = hass.data.setdefault(DATA_HISTORY, {})
    history = histories.get(entry_id)
    if history is None:
        history = histories[entry_id] = EntryHistory(hass, entry_id)
    await history.async_load()
    return history


def settling_of(coord: HaghsDataUpdateCoordinator) -> Settling:
    """The settling windows after Home Assistant's start: zombie and battery grace, the stale threshold while watch
    labels are set (without them stale costs nothing; capped at `STALE_SETTLE_MAX`), and the backup start grace."""
    windows = [
        timedelta(seconds=coord._zombie_grace_seconds),
        timedelta(seconds=coord._battery_grace_seconds),
        BACKUP_SETTLE,
    ]
    if coord.stale_watch_labels:
        windows.append(min(timedelta(hours=coord.stale_threshold_hours), STALE_SETTLE_MAX))
    return Settling(boot=coord._boot_time, window=max(windows))


def cycle_of(coord: HaghsDataUpdateCoordinator) -> Cycle | None:
    """The coordinator's last result as a history cycle, or None when it is not complete."""
    data = coord.data or {}
    inputs = coord.score_inputs
    if not (inputs.complete and data and not data.get("update_cycle_failed")):
        return None
    counted = set(coord.cycle_zombies) | {
        entity_id for entity_id, counts in coord.cycle_updates.items() if counts
    }
    return Cycle(
        t=coord.result_at or dt_util.utcnow(),
        score=int(data.get("global_score", 100)),
        hardware=inputs.hardware,
        application=int(data.get("application_score", 100)),
        deductions=deductions_of(data.get("score_deductions") or []),
        counted=frozenset(counted),
        started=started if isinstance(started := coord.result_started_at, datetime) else None,
    )


def _excluded_now(hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str) -> bool:
    """Whether an entity is excluded now by a label, a pattern or the user (not by Home Assistant or an integration:
    the entity, its device or its config entry must be disabled by the user)."""
    entity_entry = er.async_get(hass).async_get(entity_id)
    found = coord.exclusion_for(entity_id, entity_entry)
    if found is None:
        return False
    if found.kind == "disabled_entity":
        return found.disabled_by == er.RegistryEntryDisabler.USER.value
    if found.kind == "disabled_device":
        return _device_disabled_by_user(hass, entity_entry)
    if found.kind == "disabled_config_entry":
        return _config_entry_disabled_by_user(hass, entity_entry)
    return True


def _config_entry_disabled_by_user(
    hass: HomeAssistant, entity_entry: er.RegistryEntry | None
) -> bool:
    entry_id = entity_entry.config_entry_id if entity_entry is not None else None
    config_entry = hass.config_entries.async_get_entry(entry_id) if entry_id else None
    return config_entry is not None and config_entry.disabled_by is ConfigEntryDisabler.USER


def _device_disabled_by_user(hass: HomeAssistant, entity_entry: er.RegistryEntry | None) -> bool:
    """The device was disabled by the user, or through its config entry that the user disabled."""
    device_id = entity_entry.device_id if entity_entry is not None else None
    device = dr.async_get(hass).async_get(device_id) if device_id else None
    if device is None:
        return False
    if device.disabled_by is dr.DeviceEntryDisabler.USER:
        return True
    return (
        device.disabled_by is dr.DeviceEntryDisabler.CONFIG_ENTRY
        and _config_entry_disabled_by_user(hass, entity_entry)
    )


def _finished(log: ActionLog, entry: Mapping[str, Any]) -> datetime | None:
    """When the action's result was written in this run (it ran from ``ts`` until then), else its ``ts``."""
    written = getattr(log, "written_at", None)
    when = written.get(entry.get("id")) if isinstance(written, dict) else None
    return when if isinstance(when, datetime) else _parse(entry.get("ts"))


def _actions_since(log: ActionLog | None, since: datetime | None) -> list[dict[str, Any]]:
    """The log entries whose result was written after ``since`` (a cycle that started before the result was written
    may not show it)."""
    if log is None or since is None:
        return []
    result = []
    for entry in log.entries():
        when = _finished(log, entry)
        if when is not None and when > since:
            result.append(entry)
    return result


def _loaded_log(hass: HomeAssistant, entry_id: str) -> ActionLog | None:
    """The entry's action log if a panel command loaded it in this run, else None. Only actions of this run mark a
    move, and every one of them loaded the log first, so the history never loads it itself: an action log of another
    shape or version is met by the panel's actions and their repairs, not by a setup."""
    return hass.data.get(DATA_ACTION_LOGS, {}).get(entry_id)


@callback
def _async_observe(
    hass: HomeAssistant, history: EntryHistory, coord: HaghsDataUpdateCoordinator
) -> None:
    """After every result of the coordinator (also the one it had when the history started to follow it)."""
    runtime = history.runtime
    if runtime.last_rev == coord.result_rev:
        return
    runtime.last_rev = coord.result_rev
    try:
        cycle = cycle_of(coord)
        if cycle is None:
            return
        previous = runtime.previous_counted or frozenset()
        gone = (previous | runtime.gone_while_settling) - cycle.counted
        excluded = any(_excluded_now(hass, coord, entity_id) for entity_id in gone)
        # Actions whose result was written after the last taken cycle started (the ones before it were used up by it,
        # moved or not; one finished while it was computing may still show only now), without those that already
        # classified a recorded move; the first cycle of a run takes none (an Ignore or options change before the restart was already
        # reflected, or not, by the results before it).
        since = runtime.last_started_at or runtime.first_cycle_at
        window = _actions_since(_loaded_log(hass, history.entry_id), since)
        # Only actions of the window can come again: the rest of the used ones is forgotten.
        runtime.used_actions &= {entry.get("id") for entry in window}
        actions = [entry for entry in window if entry.get("id") not in runtime.used_actions]
        history.observe(cycle, settling_of(coord), excluded=excluded, actions=actions)
        if runtime.first_cycle_at is None:
            runtime.first_cycle_at = cycle.t
        runtime.previous_counted = cycle.counted
        # Still settling: keep what left the counted set, so the cycle that ends the settling can classify it.
        runtime.gone_while_settling = gone if runtime.restart_pending else frozenset()
        runtime.record_failing = False
    except Exception:  # the history must never break the coordinator's listeners
        # The same failure every cycle: one error, then debug until a result is recorded again.
        if runtime.record_failing:
            _LOGGER.debug("HAGHS: The panel history could not record a result", exc_info=True)
        else:
            runtime.record_failing = True
            _LOGGER.exception(
                "HAGHS: The panel history could not record a result; until it records again, a repeat is logged"
                " at debug level"
            )


async def async_follow(
    hass: HomeAssistant, entry: ConfigEntry, coord: HaghsDataUpdateCoordinator
) -> tuple[EntryHistory, CALLBACK_TYPE]:
    """Record every result of ``coord`` (and the one it has now) into the entry's history; returns the history and
    the callback that stops following."""
    history = await async_get_history(hass, entry.entry_id)
    history.detach()
    history.start(boot=coord._boot_time, options=options_hash(entry))
    remove = coord.async_add_listener(lambda: _async_observe(hass, history, coord))
    history.runtime.detach = remove

    @callback
    def _stop() -> None:
        if history.runtime.detach is remove:  # a newer coordinator of the entry is followed already
            history.detach()

    _async_observe(hass, history, coord)  # the result the setup already computed
    return history, _stop


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Follow the entry's coordinator (called by the panel after every setup and reload of the entry)."""
    coord: HaghsDataUpdateCoordinator | None = getattr(entry, "runtime_data", None)
    if coord is None:
        return
    _history, stop = await async_follow(hass, entry, coord)
    entry.async_on_unload(stop)


async def async_remove_entry(hass: HomeAssistant, entry_id: str) -> None:
    """A deleted entry takes its history with it (a file this version cannot read stays)."""
    history = hass.data.get(DATA_HISTORY, {}).pop(entry_id, None)
    await (history or EntryHistory(hass, entry_id)).async_remove()


async def async_report_history(
    hass: HomeAssistant, entry_id: str, days: int
) -> dict[str, list[dict[str, Any]]] | None:
    """Points and moves of the last ``days`` days for the export (`haghs-history/1` fields), None without any."""
    history = await async_get_history(hass, entry_id)
    if not history.points and not history.moves:
        return None
    return history.window(days, dt_util.utcnow())


def history_payload(
    history: EntryHistory, log: ActionLog | None, days: int, now: datetime
) -> dict[str, Any]:
    """What `haghs/history/list` answers: points, moves and the panel actions of the window as markers."""
    cutoff = now - timedelta(days=days)
    actions = [
        {key: entry.get(key) for key in _ACTION_FIELDS}
        | ({_BULK_FIELD: entry[_BULK_FIELD]} if entry.get(_BULK_FIELD) else {})
        for entry in (log.entries() if log is not None else [])
        if (when := _parse(entry.get("ts"))) is not None and when >= cutoff
    ]
    return {"format": HISTORY_FORMAT, "days": days, **history.window(days, now), "actions": actions}


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/history/list",
        vol.Required("entry_id"): str,
        vol.Optional("days", default=30): vol.In(HISTORY_DAYS),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_history_list(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """The entry's history of the last 7, 30 or 365 days; also while the entry is not loaded (it is stored)."""
    context = await async_entry_context(hass, connection, msg, require_loaded=False)
    if context is None:
        return
    history = await async_get_history(hass, context.entry.entry_id)
    connection.send_result(
        msg["id"], history_payload(history, context.log, msg["days"], dt_util.utcnow())
    )


COMMANDS: tuple[Callable[..., Any], ...] = (ws_history_list,)
