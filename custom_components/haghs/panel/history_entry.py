"""The history of one HAGHS entry: its points and moves, what is recorded when, and where it is kept."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import CALLBACK_TYPE, HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from ..const import DOMAIN
from . import HISTORY_STORE_KEY
from .history_devices import Places, add_devices
from .history_moves import (
    DEBOUNCE,
    DEBOUNCE_MAX,
    KEEP_ALIVE,
    Cycle,
    Settling,
    capped_items,
    clean_move,
    deductions_of,
    hardware_flicker,
    iso_time,
    parse_time,
    reasons,
    swaps,
    valid_items,
    valid_move,
    valid_point,
    volatile_only,
)
from .history_results import EXCLUDING_ACTIONS, SETTING_ACTIONS

_LOGGER = logging.getLogger(__name__)
# The same for the devices behind a move (`_name_devices`).
_DEVICES_FAILED: set[bool] = set()
HISTORY_VERSION = 1
# Minor 2 (b5): the baseline carries the item lists of the last point, reasons may carry names (see the docstring).
HISTORY_MINOR_VERSION = 2
HISTORY_DAYS = (7, 30, 365)
MAX_MOVES = 500
# Points are one per move plus one keep-alive a day: 500 + 366 bound them already; this only guards the store.
MAX_POINTS = 1000
MAX_AGE = timedelta(days=365)
SAVE_DELAY = 10

DATA_HISTORY: HassKey[dict[str, EntryHistory]] = HassKey(f"{DOMAIN}_panel_history")


def history_key(entry_id: str) -> str:
    return HISTORY_STORE_KEY.format(entry_id=entry_id)


class HistoryUnreadable(Exception):
    """The stored history is no history this version can read (its file is left as it is)."""


class _HistoryStore(Store[dict[str, Any]]):
    """The history file; a later format version converts the stored data here (migration through the version)."""

    async def _async_migrate_func(
        self, old_major_version: int, old_minor_version: int, old_data: dict[str, Any]
    ) -> dict[str, Any]:
        if old_major_version > HISTORY_VERSION:
            # Written by a newer HAGHS (a downgrade): not readable here.
            raise NotImplementedError(f"history version {old_major_version}")
        if not isinstance(old_data, dict):
            # Not a history: never migrated, because Home Assistant writes a migrated file back at once; the load
            # fails, so the file stays as it is (data-loss guard, `EntryHistory.async_load`).
            raise HistoryUnreadable(f"history data of type {type(old_data).__name__}")
        # Minor versions only add fields. 1 -> 2 (b5): the moves stay as they are (a reason without names stays
        # valid); without ``baseline_items`` the item lists of the last point are unknown, so the next move has no
        # names, and the point it records starts them.
        return old_data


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
        # b5: the item lists of the last stored point (source -> {key: name}); a source not in it is unknown.
        self._baseline_items: dict[str, dict[str, str]] = {}
        # b5: the hardware components measured at the last stored point (None: unknown).
        self._baseline_measured: frozenset[str] | None = None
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
                self._restore(stored)
            self._prune(dt_util.utcnow())
            self._loaded = True

    def _restore(self, stored: dict[str, Any]) -> None:
        """Take over the valid parts of a stored history (invalid points, moves and fields are left out)."""
        self.points = [p for p in stored.get("points") or [] if valid_point(p)]
        self.moves = [clean_move(m) for m in stored.get("moves") or [] if valid_move(m)]
        baseline = stored.get("baseline")
        if isinstance(baseline, list):
            self._baseline = deductions_of(b for b in baseline if isinstance(b, dict))
        self._baseline_items = valid_items(stored.get("baseline_items"))
        measured = stored.get("baseline_measured")
        if isinstance(measured, list) and all(isinstance(name, str) for name in measured):
            self._baseline_measured = frozenset(measured)
        boot = stored.get("boot")
        self._boot = boot if isinstance(boot, str) else None
        options = stored.get("options")
        self._options = options if isinstance(options, str) else None

    def _data(self) -> dict[str, Any]:
        return {
            "points": self.points,
            "moves": self.moves,
            "baseline": [
                {"source": source, "points": points, "count": count}
                for source, (points, count) in sorted(self._baseline.items())
            ],
            "baseline_items": {
                source: dict(sorted(items.items()))
                for source, items in sorted(self._baseline_items.items())
            },
            "baseline_measured": sorted(self._baseline_measured)
            if self._baseline_measured is not None
            else None,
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
        self.detach()
        self.points, self.moves, self._baseline, self._baseline_items = [], [], {}, {}
        self._baseline_measured = None
        await self._store.async_remove()

    def _prune(self, now: datetime) -> None:
        cutoff = now - MAX_AGE
        self.moves = [m for m in self.moves if (parse_time(m["t"]) or cutoff) > cutoff][-MAX_MOVES:]
        self.points = [p for p in self.points if (parse_time(p["t"]) or cutoff) > cutoff][
            -MAX_POINTS:
        ]

    # --- Following an entry -----------------------------------------------------------------------------------

    def start(self, *, boot: datetime, options: str) -> None:
        """A coordinator of this entry starts (setup or reload): note a restart and a settings change."""
        boot_text = iso_time(boot)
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
        places: Places | None = None,
    ) -> bool:
        """Take one complete result; returns whether the history changed.

        ``excluded``: entities counted in the cycle before are excluded now. ``actions``: action log entries since
        the cycle before the last one (Ignore, Disable or an options change in the panel mark the kind). ``places``:
        reads the devices of entries; asked only when a move is recorded.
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
        found = reasons(
            self._baseline,
            cycle.deductions,
            self._baseline_items,
            cycle.items,
            measured_before=self._baseline_measured,
            measured_after=cycle.measured,
        )
        flicker = hardware_flicker(found, cycle, last)
        volatile = kind == "move" and (volatile_only(found) or flicker)
        if runtime.restart_pending:
            if cycle.t < settling.until:
                return False  # still settling after the start: nothing is recorded meanwhile
            runtime.restart_pending = False
            # After a restart only load counts as no difference, as before b4: a difference of integrations is a move.
            load = kind == "move" and (volatile_only(found, ("volatile",)) or flicker)
            if cycle.score == last["global"] or load:
                self._append_restart(cycle, settling, last["global"])
                return self._done(cycle)
            # Different after the restart, and not by load only: a normal move at once (also one of integrations).
            volatile = False
        if cycle.score != last["global"]:
            if volatile and self._waits(cycle):
                self._seen(cycle)
                return False  # not stable yet: a flip back before DEBOUNCE records nothing
            runtime.pending_since = runtime.pending_score = runtime.away_since = None
            swapped = swaps(
                cycle.deductions,
                self._baseline_items,
                cycle.items,
                [reason["source"] for reason in found],
            )
            self._name_devices([*found, *swapped], cycle, places)
            self._append_move(
                {
                    "t": iso_time(cycle.t),
                    "from": last["global"],
                    "to": cycle.score,
                    "reasons": found,
                    "kind": kind,
                    # A swap of names with the same points and count comes along in a field of its own (b5): no
                    # reason of the move, and a version before b5 that reads the file ignores it.
                    **({"swaps": swapped} if swapped else {}),
                },
                cycle.t,
            )
            self._add_point(cycle)
            runtime.setting_pending = False
            # The actions that classified this move never mark another one; an action this move did not classify is
            # not used up, but leaves the window once a cycle that started after it was taken.
            used = (
                EXCLUDING_ACTIONS
                if kind == "exclusion"
                else SETTING_ACTIONS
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
        last_t = parse_time(last["t"])
        if last_t is None or cycle.t - last_t >= KEEP_ALIVE:
            # The daily keep-alive keeps the item lists: a swap since the last move still shows in the next one.
            self._add_point(cycle, keep_items=True)
            return self._done(cycle)
        self._seen(cycle)
        return False

    def _append_restart(self, cycle: Cycle, settling: Settling, score: int) -> None:
        """The marker of a restart after which the score is the same, or differs by load only. No point here, so the
        baseline stays the last point's: a shift between sources over the restart shows in the reasons of the next
        move."""
        self._append_move(
            {
                "t": iso_time(settling.boot),
                "from": score,
                "to": score,
                "reasons": [],
                "kind": "restart",
            },
            cycle.t,
        )
        runtime = self.runtime
        runtime.setting_pending = False
        # Away for load reasons only: equal for the history; the difference waits like any other.
        waits = cycle.score != score
        runtime.pending_since = cycle.t if waits else None
        runtime.pending_score = cycle.score if waits else None
        runtime.away_since = cycle.t if waits else None

    def _waits(self, cycle: Cycle) -> bool:
        """Whether a volatile move is not recorded yet. It is once a value held for longer than DEBOUNCE, or the score
        stayed away for longer than DEBOUNCE_MAX without one holding."""
        runtime = self.runtime
        if runtime.away_since is None:
            runtime.away_since = cycle.t
        if runtime.pending_since is None or runtime.pending_score != cycle.score:
            # A new value (or direction) waits its own 10 minutes: only a value that held is recorded.
            runtime.pending_since, runtime.pending_score = cycle.t, cycle.score
        return (
            cycle.t - runtime.pending_since <= DEBOUNCE
            and cycle.t - runtime.away_since <= DEBOUNCE_MAX
        )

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
        if rise and (excluded or any(a.get("action") in EXCLUDING_ACTIONS for a in done)):
            return "exclusion"
        if self.runtime.setting_pending or any(a.get("action") in SETTING_ACTIONS for a in done):
            return "setting"
        return "move"

    def _name_devices(
        self, found: list[dict[str, Any]], cycle: Cycle, places: Places | None
    ) -> None:
        """The devices behind the entries that came and went; a help like the names: a failure never costs the move."""
        if places is None:
            return
        try:
            add_devices(
                found, self._baseline_items.get("zombies"), cycle.items.get("zombies"), places
            )
        except Exception:
            level = logging.DEBUG if _DEVICES_FAILED else logging.WARNING
            _DEVICES_FAILED.add(True)
            _LOGGER.log(
                level,
                "HAGHS: The panel history could not read the devices of a move; it is recorded without them",
                exc_info=True,
            )

    def _seen(self, cycle: Cycle) -> None:
        self.runtime.last_started_at = cycle.started or cycle.t

    def _done(self, cycle: Cycle) -> bool:
        self._seen(cycle)
        self._prune(cycle.t)
        self._save()
        return True

    def _add_point(self, cycle: Cycle, *, keep_items: bool = False) -> None:
        self.points.append(
            {
                "t": iso_time(cycle.t),
                "global": cycle.score,
                "hardware": round(cycle.hardware, 2),
                "application": cycle.application,
            }
        )
        items = capped_items(cycle.items)
        if keep_items:
            # The keep-alive keeps a source's list while its count stayed (a swap since then is not lost, also when the
            # points moved with the zombie share's denominator); a source whose count changed takes the new list, so
            # names and counts stay in step. The number of items must have stayed too: a source without a deduction
            # entry (its points round to 0) has no count on either side, and its list may have grown or shrunk.
            items = {
                **items,
                **{
                    source: kept
                    for source, kept in self._baseline_items.items()
                    if source in items
                    and len(kept) == len(items[source])
                    and self._baseline.get(source, (0, None))[1]
                    == cycle.deductions.get(source, (0, None))[1]
                },
            }
        self._baseline = dict(cycle.deductions)
        self._baseline_items = items
        self._baseline_measured = cycle.measured

    def _append_move(self, move: dict[str, Any], now: datetime) -> None:
        self.moves.append(move)
        self.moves.sort(key=lambda m: parse_time(m["t"]) or now)

    # --- Reading ----------------------------------------------------------------------------------------------

    def window(self, days: int, now: datetime) -> dict[str, list[dict[str, Any]]]:
        """Points and moves of the last ``days`` days, oldest first (`haghs-history/1` fields; a reason keeps its b5
        names and marks, and a move its b5 ``swaps``, for the panel). The last point before the range comes along: the score held from there, so
        the step line starts at the left edge."""
        cutoff = now - timedelta(days=days)

        def inside(item: dict[str, Any]) -> bool:
            when = parse_time(item.get("t"))
            return when is not None and when >= cutoff

        points = [p for p in self.points if inside(p)]
        before = [
            p for p in self.points if (when := parse_time(p.get("t"))) is not None and when < cutoff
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
                    **({"swaps": [dict(r) for r in m["swaps"]]} if m.get("swaps") else {}),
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
