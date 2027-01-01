"""What a check is.

A check answers one question about the system ("is there a backup?"). It is one folder with one class that says
everything about it: what it can cost and where to fix it (`Source`), its settings, its texts, what it found and how
that shows. Score, sensor, recommendations, repairs, panel and export read only the `Report`; they know no check by
name.

One cycle of a check:

1. `Check.async_measure`: read what takes time or blocks (a file, the size of the database), before the snapshot.
2. `Check.look`: decide from the snapshot, the settings, the memory and the time. It changes nothing and asks nobody.
3. `Check.report`: what the finding costs and shows. Also called with `Check.nothing` when nothing could be found out.

ARCHITECTURE.md explains how to add one.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, ClassVar, Literal, Protocol

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ..const import IssueIds
from ..database_size import SeenSize
from ..memory import BackupSilence, SeenUpdate
from ..missing import Grace
from ..options import OptionSpec, Settings
from ..scoring import Component, Missing, Term
from ..system import System

Pillar = Literal["hardware", "application"]
TileStatus = Literal["measured", "not_measured", "deferred", "failed", "off"]


@dataclass(frozen=True)
class Source:
    """One name a check costs points under in `score_deductions`. Stable API: renaming one is a breaking change."""

    name: str
    # Where the user can act on it in Home Assistant; the panel adds its own actions.
    fix: str | None = None
    # Changes with load: the history waits before it records a move, and the panel says so.
    volatile: bool = False
    # Often comes back by itself: the history waits, too.
    settles: bool = False
    # One of the measured parts the hardware score is the average of.
    averaged: bool = False
    # The history names what was counted (`Report.counted`).
    named: bool = False
    # The panel groups what it counts by what happened (`panel/causes.py`), it is no cause by itself.
    grouped: bool = False
    # It counts entities, so the score can rise because the user excluded one; the history says so then.
    excludable: bool = False
    # Of causes that cost exactly the same, these get the rounding point first.
    rounds_first: bool = False
    # Without it everything else can be lost: Today never calls it a small thing.
    serious: bool = False
    # It counts from the moment something fails until it is back, so the history can say how long that took.
    immediate: bool = False
    # Brings points instead of costing some.
    bonus: bool = False
    # The page Why adds its points to the row of this source instead of giving it one of its own.
    row: str | None = None


@dataclass(frozen=True)
class Attribute:
    """One attribute of the score sensor. Lists and what changes all the time stay out of the recorder: its limit is
    16 KB for all attributes together."""

    name: str
    recorded: bool = True


@dataclass(frozen=True)
class Advice:
    """One line of the recommendations: a text key with what to fill in. ``rank`` sorts the lines of all checks.
    With ``count`` 1 the text ``<key>_one`` is used. ``reasons`` are text keys, too: together they fill ``{reasons}``."""

    rank: int
    key: str
    count: int | None = None
    fill: Mapping[str, Any] = field(default_factory=dict)
    reasons: tuple[str, ...] = ()


@dataclass(frozen=True)
class Tile:
    """One tile of the panel's coverage: was it measured, and how."""

    status: TileStatus
    detail: Any = None
    reason_key: str | None = None


@dataclass(frozen=True)
class OwnRepair:
    """A repair HAGHS raises itself. It is touched only when ``key`` changes."""

    key: str
    fixable: bool = False
    placeholders: dict[str, str] | None = None


@dataclass(frozen=True)
class Report:
    """What a check hands on. Every field is optional."""

    # The sensor attributes named in `Check.attributes`.
    attributes: Mapping[str, Any] = field(default_factory=dict)
    # The `rec_*` attributes named in `Check.flags`; a missing one is False.
    flags: Mapping[str, bool] = field(default_factory=dict)
    advice: tuple[Advice, ...] = ()
    # What it costs: fixed prices and prices per item, or parts of the hardware average.
    terms: tuple[Term, ...] = ()
    components: tuple[Component, ...] = ()
    # Missing entities and failed integration entries are one problem when they belong together: `scoring.py` sets
    # their price.
    missing: Missing | None = None
    failed_entries: tuple[str, ...] = ()
    # What each source counted, all of it, as {key: name}; None as name: the entity's name.
    counted: Mapping[str, Mapping[str, str | None]] = field(default_factory=dict)
    # The tiles named in `Check.tiles`.
    tiles: Mapping[str, Tile] = field(default_factory=dict)
    # HAGHS's own repairs to raise (or to take back: None).
    repairs: Mapping[IssueIds, OwnRepair | None] = field(default_factory=dict)
    # What the memory is to keep (`Memory.remember`).
    remember: Mapping[str, Any] = field(default_factory=dict)
    # What the checks after this one may know (`Context.told`), by a name of its own.
    tells: Mapping[str, Any] = field(default_factory=dict)


class Seen(Protocol):
    """The part of the memory a check may read."""

    @property
    def updates_seen(self) -> Mapping[str, SeenUpdate]: ...

    @property
    def backup_silence(self) -> BackupSilence: ...

    @property
    def database_size(self) -> SeenSize | None: ...


class Ignored(Protocol):
    """Whether the user excluded an entity (`exclusions.Exclusions.asked`). Ask it last, about what counts otherwise:
    HAGHS notes that the exclusion is still needed. ``costs=False``: it would only be listed."""

    def __call__(
        self,
        entity_id: str,
        entity_entry: er.RegistryEntry | None,
        *,
        for_good: bool = False,
        pauses: bool = True,
        costs: bool = True,
    ) -> bool: ...


def _nothing_ignored(
    entity_id: str,
    entity_entry: er.RegistryEntry | None,
    *,
    for_good: bool = False,
    pauses: bool = True,
    costs: bool = True,
) -> bool:
    return False


def _unguarded(name: str, calculate: Callable[[], Any], empty: Any) -> Any:
    return calculate()


@dataclass(frozen=True)
class Context:
    """Everything a check may look at. A test builds one from plain values."""

    system: System
    settings: Settings
    memory: Seen
    grace: Grace
    # Home Assistant has started. Before that the registries may still be loading, and half of it is missing (#13).
    ready: bool = True
    ignored: Ignored = _nothing_ignored
    # The active ignore labels, for what has no entity.
    ignore_labels: Collection[str] = ()
    # Says that these exclusions (by key, `exclusions.py`) keep something out, for a check that reads the labels itself.
    needs: Callable[[Iterable[str]], None] = lambda _keys: None
    # Whether something is paused, by kind ("entry", "device", "entity") and ID.
    paused: Callable[[str, str], bool] = lambda _kind, _target: False
    # What the last result counted, by source.
    counted_before: Mapping[str, Collection[str]] = field(default_factory=dict)
    # What the checks before this one said in this cycle (`Report.tells`). Without an entry nobody knows.
    told: Mapping[str, Any] = field(default_factory=dict)
    # Run a part that costs nothing on its own: its failure is logged and gives the third argument instead.
    guarded: Callable[[str, Callable[[], Any], Any], Any] = _unguarded

    @property
    def now(self) -> datetime:
        return self.system.now


class Check[Found]:
    """One check. ``Found`` is what `look` returns: a small dataclass, whose defaults mean "nothing found"."""

    name: ClassVar[str]
    pillar: ClassVar[Pillar] = "application"
    sources: ClassVar[tuple[Source, ...]] = ()
    options: ClassVar[tuple[OptionSpec, ...]] = ()
    attributes: ClassVar[tuple[Attribute, ...]] = ()
    flags: ClassVar[tuple[str, ...]] = ()
    # The panel's coverage tiles in their order; ``late_tiles`` come after those of every check.
    tiles: ClassVar[tuple[str, ...]] = ()
    late_tiles: ClassVar[tuple[str, ...]] = ()
    # The English texts of its recommendations; the translations have the same keys.
    texts: ClassVar[Mapping[str, str]] = {}

    def settling(self, settings: Settings) -> timedelta:
        """How long after a start of Home Assistant the finding may still change by itself. The history waits for it."""
        return timedelta(0)

    async def async_measure(self, hass: HomeAssistant, settings: Settings) -> Any:
        """Read what takes time. Only here a check may touch Home Assistant or the machine, and only to read."""
        return None

    def look(self, context: Context, measured: Any) -> Found:
        """What is found in this moment."""
        raise NotImplementedError

    def nothing(self, measured: Any) -> Found:
        """The finding while its pillar could not be calculated."""
        raise NotImplementedError

    def report(self, found: Found, settings: Settings) -> Report:
        """What the finding costs and shows."""
        raise NotImplementedError
