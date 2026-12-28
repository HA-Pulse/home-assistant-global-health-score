"""What moved between two results: the reasons, their names and what is no move. Pure functions."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from homeassistant.util import dt as dt_util

from ..checks import sources
from ..scoring import FORMULA_SOURCES
from .history_devices import clean_devices

KEEP_ALIVE = timedelta(days=1)
MOVE_KINDS = ("move", "exclusion", "setting", "restart")
DEBOUNCE = timedelta(minutes=10)
# A load-only score that keeps changing without any value holding is recorded once it stayed away this long.
DEBOUNCE_MAX = timedelta(hours=1)
# A component's own gap to 100 (its points times the number averaged) that moved by at least this much moved by load
# too, not only by the new average. `score_deductions` rounds points to 1 decimal (error at most 0.05), so a gap is off
# by at most 0.05 x 4 = 0.2 per side, 0.4 between both: below 0.5, rounding alone never reads as load.
LOAD_TOLERANCE = 0.5
# At most this many names per reason and direction (the counts stay complete): the store stays small.
NAMES_CAP = 3
# A source with more items than this at the last point is not kept with the baseline (its next reason has no names).
BASELINE_ITEMS_CAP = 100


def sources_with(*flags: str) -> set[str]:
    """The sources that have at least one of these marks (`checks.base.Source`)."""
    return {
        name for name, source in sources().items() if any(getattr(source, flag) for flag in flags)
    }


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
    # b5: source -> {item key: display name} for the `named` sources whose complete list is known
    items: Mapping[str, Mapping[str, str]] = field(default_factory=dict)
    # b5: the hardware components that were measured (averaged); None: unknown
    measured: frozenset[str] | None = None


@dataclass(frozen=True)
class Settling:
    """When the settling windows after Home Assistant's start end (the start time and the longest window)."""

    boot: datetime
    window: timedelta

    @property
    def until(self) -> datetime:
        return self.boot + self.window


def iso_time(when: datetime) -> str:
    return when.isoformat()


def parse_time(value: Any) -> datetime | None:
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


def _names(keys: Iterable[str], items: Mapping[str, str]) -> tuple[list[str], list[str]]:
    """The display names of ``keys`` and the keys themselves in the same order, sorted by name (then key), at most
    `NAMES_CAP`."""
    ordered = sorted(keys, key=lambda key: (items[key].casefold(), items[key], key))[:NAMES_CAP]
    return [items[key] for key in ordered], ordered


def _with_names(
    reason: dict[str, Any], before: Mapping[str, str], after: Mapping[str, str]
) -> dict[str, Any]:
    """The reason with what came (``added``) and went (``removed``) between both item lists; only non-empty ones.
    Next to the names their item keys (``added_keys``, ``removed_keys``: entity ID, config entry ID, repair
    "domain/issue_id"), so the panel pairs a short outage by item, not by a display name two items may share."""
    for side, found, items in (
        ("added", set(after) - set(before), after),
        ("removed", set(before) - set(after), before),
    ):
        if found:
            reason[side], reason[f"{side}_keys"] = _names(found, items)
            reason[f"{side}_count"] = len(found)
    return reason


def _with_components(
    reason: dict[str, Any], before: frozenset[str] | None, after: frozenset[str] | None
) -> None:
    """Mark an averaged hardware reason (b5): ``components_unknown`` when the measured components are known on one
    side only: on the first move after the update to b5 (a minor-1 store has no ``baseline_measured``), and whenever
    a complete cycle carries no measured components (`cycle_of` gives None without any measured component) after a
    point that knew them, or the other way round; ``components_changed`` when they differ, then with ``load`` ("worse"/"better") when the component's own gap to 100 moved too. Nothing
    when they are the same or unknown on both sides."""
    if before == after:
        return
    if before is None or after is None:
        reason["components_unknown"] = True
        return
    reason["components_changed"] = True
    source = reason["source"]
    if source in before and source in after:
        gap_before = -reason["before"] * len(before)
        gap_after = -reason["after"] * len(after)
        if abs(gap_after - gap_before) >= LOAD_TOLERANCE:
            reason["load"] = "worse" if gap_after > gap_before else "better"


def swaps(
    deductions: Mapping[str, tuple[float, int | None]],
    before_items: Mapping[str, Mapping[str, str]],
    after_items: Mapping[str, Mapping[str, str]],
    skip: Iterable[str],
) -> list[dict[str, Any]]:
    """Reasons of the named sources whose points and count stayed but whose items differ (b5: one zombie went,
    another came): names only, points and count on both sides as they are. Never part of how a move is classified."""
    found = []
    skipped = set(skip)
    for source in (name for name, known in sources().items() if known.named):
        items_before = before_items.get(source)
        items_after = after_items.get(source)
        if source in skipped or items_before is None or items_after is None:
            continue
        if set(items_before) == set(items_after):
            continue
        points, count = deductions.get(source, (0, None))
        reason: dict[str, Any] = {
            "source": source,
            "before": points,
            "after": points,
            "count_before": count,
            "count_after": count,
        }
        found.append(_with_names(reason, items_before, items_after))
    return found


def reasons(
    before: Mapping[str, tuple[float, int | None]],
    after: Mapping[str, tuple[float, int | None]],
    before_items: Mapping[str, Mapping[str, str]] | None = None,
    after_items: Mapping[str, Mapping[str, str]] | None = None,
    *,
    measured_before: frozenset[str] | None = None,
    measured_after: frozenset[str] | None = None,
) -> list[dict[str, Any]]:
    """The sources whose points or count differ, the largest change first (absent = 0 points, no count). A source
    whose items are known on both sides also names what came and went (b5). An averaged hardware reason says how the
    measured components compare (`_with_components`)."""
    found = []
    averaged = sources_with("averaged")
    for source in set(before) | set(after):
        points_before, count_before = before.get(source, (0, None))
        points_after, count_after = after.get(source, (0, None))
        if (points_before, count_before) == (points_after, count_after):
            continue
        reason: dict[str, Any] = {
            "source": source,
            "before": points_before,
            "after": points_after,
            "count_before": count_before,
            "count_after": count_after,
        }
        items_before = (before_items or {}).get(source)
        items_after = (after_items or {}).get(source)
        if items_before is not None and items_after is not None:
            _with_names(reason, items_before, items_after)
            # A source without points has no deduction and so no count, but it can count something all the same: a
            # failed integration whose zombies cover its points (v2.6.1). Its points came or went, not the failure.
            if source not in before and items_before:
                reason["count_before"] = len(items_before)
            if source not in after and items_after:
                reason["count_after"] = len(items_after)
        if source in averaged:
            _with_components(reason, measured_before, measured_after)
        found.append(reason)
    found.sort(key=lambda reason: (-abs(reason["after"] - reason["before"]), reason["source"]))
    return found


def volatile_only(
    found: Iterable[Mapping[str, Any]], waiting: Sequence[str] = ("volatile", "settles")
) -> bool:
    """Whether the reasons of a move are only sources that wait (load, and integrations, which often fail for a moment
    and come back; ``waiting`` narrows it); a cap or floor of the formula may come along."""
    names = _without_formula(found)
    return bool(names) and names <= sources_with(*waiting)


def _without_formula(found: Iterable[Mapping[str, Any]]) -> set[str]:
    """The sources of these reasons. The formula's own follow the others: they make a move neither wait nor count."""
    return {reason["source"] for reason in found} - set(FORMULA_SOURCES)


def hardware_flicker(
    found: Iterable[Mapping[str, Any]], cycle: Cycle, last: Mapping[str, Any]
) -> bool:
    """A move no source explains (each shows the points it showed before) while the application pillar stayed:
    the hardware pillar's load moved below the shown rounding across an integer of the global score. It waits like
    a load move, so a flicker around a boundary never fills the history."""
    return (
        not _without_formula(found)
        and cycle.application == last["application"]
        and cycle.hardware != last["hardware"]
    )


def valid_point(point: Any) -> bool:
    return (
        isinstance(point, dict)
        and parse_time(point.get("t")) is not None
        and all(
            isinstance(point.get(key), (int, float))
            for key in ("global", "hardware", "application")
        )
    )


def valid_move(move: Any) -> bool:
    """A stored move, with or without names in its reasons (b5; malformed names are dropped by `clean_move`)."""
    return (
        isinstance(move, dict)
        and parse_time(move.get("t")) is not None
        and isinstance(move.get("from"), int)
        and isinstance(move.get("to"), int)
        and move.get("kind") in MOVE_KINDS
        and isinstance(move.get("reasons"), list)
    )


def _valid_names(names: Any, count: Any) -> bool:
    return (
        isinstance(names, list)
        and 0 < len(names) <= NAMES_CAP
        and all(isinstance(name, str) for name in names)
        and isinstance(count, int)
        and not isinstance(count, bool)
        and count >= len(names)
    )


def is_swap(reason: Any) -> bool:
    """An entry of a move's ``swaps`` (b5, `swaps`): a named source whose points and count stayed, with an ``added``
    or ``removed`` list. The panel's ``isSwap`` uses the same rule."""
    return (
        isinstance(reason, dict)
        and reason.get("source") in sources_with("named")
        and isinstance(reason.get("before"), (int, float))
        and reason.get("before") == reason.get("after")
        and reason.get("count_before") == reason.get("count_after")
        and ("added" in reason or "removed" in reason)
    )


def _valid_keys(keys: Any, names: Any) -> bool:
    """Item keys next to valid names: strings, as many as the names."""
    return (
        isinstance(keys, list)
        and all(isinstance(key, str) for key in keys)
        and isinstance(names, list)
        and len(keys) == len(names)
    )


def _clean_names(reason: Any) -> None:
    """Malformed names are dropped with their count and keys; malformed keys alone (the names stay, the panel then
    pairs by name)."""
    if not isinstance(reason, dict):
        return
    clean_devices(reason)
    for side in ("added", "removed"):
        count_key = f"{side}_count"
        keys_key = f"{side}_keys"
        if (side in reason or count_key in reason) and not _valid_names(
            reason.get(side), reason.get(count_key)
        ):
            reason.pop(side, None)
            reason.pop(count_key, None)
        if keys_key in reason and not _valid_keys(reason[keys_key], reason.get(side)):
            reason.pop(keys_key)


def clean_move(move: dict[str, Any]) -> dict[str, Any]:
    """A loaded move whose reasons and swaps keep only well-formed names: a malformed ``added`` or ``removed`` (with
    its count) is dropped, a reason itself stays; a swap left without names (or no swap at all) is dropped, and so is
    an empty or malformed ``swaps``."""
    for reason in move["reasons"]:
        _clean_names(reason)
    found = move.get("swaps")
    if not isinstance(found, list):
        found = []
    for reason in found:
        _clean_names(reason)
    found = [reason for reason in found if is_swap(reason)]
    if found:
        move["swaps"] = found
    else:
        move.pop("swaps", None)
    return move


def valid_items(stored: Any) -> dict[str, dict[str, str]]:
    """The stored ``baseline_items``: per named source a {key: name} map; anything else is left out."""
    if not isinstance(stored, dict):
        return {}
    named = sources_with("named")
    return {
        source: dict(items)
        for source, items in stored.items()
        if source in named
        and isinstance(items, dict)
        and len(items) <= BASELINE_ITEMS_CAP
        and all(isinstance(key, str) and isinstance(name, str) for key, name in items.items())
    }


def capped_items(items: Mapping[str, Mapping[str, str]]) -> dict[str, dict[str, str]]:
    """The item lists the baseline keeps: a source above `BASELINE_ITEMS_CAP` is left out (unknown next time)."""
    return {
        source: dict(found) for source, found in items.items() if len(found) <= BASELINE_ITEMS_CAP
    }
