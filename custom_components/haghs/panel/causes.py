"""Causes (v2.6): what costs points, grouped by what happened instead of by check.

One wall tablet that is off shows up as 24 zombies, one failed integration entry and maybe a repair. For the person in
front of the panel that is one thing. This module turns the facts of the last cycle into such causes and says what each
one costs. It reads and groups only: the score, its formula and every count stay exactly as the coordinator computed
them, and nothing here is stored or an attribute.

Two numbers per cause:

- ``cost``: its share of the points missing to 100. The shares are whole points and always add up to
  ``100 - score`` (`_shares`), so the panel can show the score as a bill.
- ``gain``: what the global score really rises when only this cause goes away, from the score formula itself. Caps and
  the bonus can make it smaller or larger than the share; the panel shows it where somebody decides about one cause.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from ..scoring import (
    INTEGRATION_PENALTY_PER_ENTRY,
    AppTerms,
    ScoreInputs,
    application_parts,
    repair_penalty,
    stale_penalty,
    update_penalty,
    zombie_penalty,
)

CAUSES_FORMAT = "haghs-causes/1"
# Every kind, in the order used where two causes cost the same.
KINDS: tuple[str, ...] = (
    "integration",  # a counted integration entry that failed, with everything that hangs on it
    "network",  # several devices of one running entry are gone at once (a stick, a bridge, a hub)
    "device",  # one device does not answer
    "partial",  # a device answers, some of its values do not
    "leftover",  # entries nobody provides any more
    "entity",  # one entity without a device
    "restart",  # every repair that only says Home Assistant needs a restart
    "repair",
    "repairs_more",  # counted repairs beyond the listed ones
    "backup",
    "backup_missing",
    "updates",
    "core_lag",
    "database",
    "stale",
    "cpu",
    "ram",
    "io",
    "disk",
    "power",
)
_LEFTOVER_REASONS = frozenset({"config_entry_missing", "not_provided"})
# "network": at least this many devices of one entry gone, and at least this share of the devices it has.
NETWORK_MIN_DEVICES = 3
NETWORK_MIN_SHARE = 0.5
# Entity names in a cause; the entity IDs are always complete.
NAMES_CAP = 50


@dataclass(frozen=True)
class Lost:
    """One zombie of the last cycle with what the grouping needs."""

    entity_id: str
    name: str
    reason: str | None = None
    since: str | None = None
    device_id: str | None = None
    device_name: str | None = None
    entry_id: str | None = None
    entry_title: str | None = None
    integration: str | None = None
    removable: bool = False


@dataclass(frozen=True)
class DeviceFacts:
    """What Home Assistant knows about one device: its enabled entities HAGHS looks at, and if HA lets it go."""

    monitored: int = 0
    removable: bool = False


@dataclass(frozen=True)
class FailedEntry:
    entry_id: str
    title: str
    domain: str
    state: str | None = None
    reason: str | None = None


@dataclass(frozen=True)
class Repair:
    domain: str
    issue_id: str
    restart: bool = False  # it only says that Home Assistant needs a restart (`restarts.py`)


@dataclass(frozen=True)
class Facts:
    """The facts of one cycle. ``entry_devices``: how many devices with counted entities each entry has;
    ``domain_entries``: how many entries each integration has."""

    lost: Sequence[Lost] = ()
    devices: Mapping[str, DeviceFacts] = field(default_factory=dict)
    failed: Sequence[FailedEntry] = ()
    repairs: Sequence[Repair] = ()
    entry_devices: Mapping[str, int] = field(default_factory=dict)
    domain_entries: Mapping[str, int] = field(default_factory=dict)
    backup_missing: bool = False


@dataclass
class Cause:
    """One cause while it is built; `as_dict` is what the snapshot carries."""

    kind: str
    key: str
    name: str | None = None
    lost: list[Lost] = field(default_factory=list)
    entry: FailedEntry | None = None
    entry_id: str | None = None
    device_ids: list[str] = field(default_factory=list)
    repairs: list[Repair] = field(default_factory=list)
    integration: str | None = None
    source: str | None = None  # the one-of-a-kind sources (updates, backup, hardware, ...)
    count: int = 0
    removable: bool = False  # Home Assistant would let its UI delete every entity of it
    device_removable: bool = False  # ... or its one device
    cost: int = 0
    gain: int = 0

    @property
    def id(self) -> str:
        return f"{self.kind}:{self.key}" if self.key else self.kind

    @property
    def since(self) -> str | None:
        """Since when: the earliest time of its entities (what fell first)."""
        times = [item.since for item in self.lost if item.since]
        return min(times) if times else None

    def as_dict(self) -> dict[str, Any]:
        entity_ids = [item.entity_id for item in self.lost]
        return {
            "id": self.id,
            "kind": self.kind,
            "name": self.name,
            "integration": self.integration,
            "since": self.since,
            "count": self.count or len(entity_ids),
            "entity_ids": entity_ids,
            "names": [item.name for item in self.lost[:NAMES_CAP]],
            "device_ids": self.device_ids,
            "entry_id": self.entry.entry_id if self.entry is not None else self.entry_id,
            "entry_state": self.entry.state if self.entry is not None else None,
            "entry_reason": self.entry.reason if self.entry is not None else None,
            "repairs": [
                {"domain": repair.domain, "issue_id": repair.issue_id} for repair in self.repairs
            ],
            "removable": self.removable,
            "device_removable": self.device_removable,
            "cost": self.cost,
            "gain": self.gain,
        }


# --- Grouping ---------------------------------------------------------------------------------------------------


def _by_failed_entry(facts: Facts, lost: list[Lost]) -> tuple[list[Cause], list[Lost]]:
    """One cause per counted integration entry that failed, with every zombie of that entry."""
    causes = []
    taken: set[str] = set()
    for entry in facts.failed:
        mine = [item for item in lost if item.entry_id == entry.entry_id]
        taken.update(item.entity_id for item in mine)
        causes.append(
            Cause(
                "integration",
                entry.entry_id,
                name=entry.title,
                lost=mine,
                entry=entry,
                device_ids=list(dict.fromkeys(item.device_id for item in mine if item.device_id)),
                integration=entry.domain,
            )
        )
    return causes, [item for item in lost if item.entity_id not in taken]


def _gone(facts: Facts, device_id: str, items: Sequence[Lost]) -> bool:
    """Every entity HAGHS looks at on the device is a zombie."""
    known = facts.devices.get(device_id)
    return known is not None and 0 < known.monitored <= len(items)


def _by_network(facts: Facts, lost: list[Lost]) -> tuple[list[Cause], list[Lost]]:
    """Many devices of one entry gone at once are one cause: more likely the bridge than each device."""
    devices: dict[str, dict[str, list[Lost]]] = {}
    for item in lost:
        if item.entry_id and item.device_id and item.reason not in _LEFTOVER_REASONS:
            devices.setdefault(item.entry_id, {}).setdefault(item.device_id, []).append(item)
    causes = []
    taken: set[str] = set()
    for entry_id, groups in devices.items():
        gone = {key: items for key, items in groups.items() if _gone(facts, key, items)}
        total = max(facts.entry_devices.get(entry_id, 0), len(gone))
        if len(gone) < NETWORK_MIN_DEVICES or len(gone) < total * NETWORK_MIN_SHARE:
            continue
        mine = [item for items in gone.values() for item in items]
        taken.update(item.entity_id for item in mine)
        causes.append(
            Cause(
                "network",
                entry_id,
                name=mine[0].entry_title or mine[0].integration,
                lost=mine,
                entry_id=entry_id,
                device_ids=list(gone),
                integration=mine[0].integration,
            )
        )
    return causes, [item for item in lost if item.entity_id not in taken]


def _leftover_or(kind: str, items: Sequence[Lost]) -> str:
    return "leftover" if all(item.reason in _LEFTOVER_REASONS for item in items) else kind


def _by_device(facts: Facts, lost: list[Lost]) -> list[Cause]:
    """One cause per device; entities without a device: one per integration that left them behind, else one each."""
    causes: dict[tuple[str, str], Cause] = {}
    grouped: dict[str, list[Lost]] = {}
    single: list[Lost] = []
    for item in lost:
        if item.device_id:
            grouped.setdefault(item.device_id, []).append(item)
        else:
            single.append(item)
    for device_id, items in grouped.items():
        kind = _leftover_or("device" if _gone(facts, device_id, items) else "partial", items)
        known = facts.devices.get(device_id)
        causes[(kind, device_id)] = Cause(
            kind,
            device_id,
            name=items[0].device_name,
            lost=items,
            entry_id=items[0].entry_id,
            device_ids=[device_id],
            integration=items[0].integration,
            removable=all(item.removable for item in items),
            device_removable=bool(known and known.removable),
        )
    for item in single:
        if item.reason in _LEFTOVER_REASONS and item.integration:
            key = f"integration.{item.integration}"
            cause = causes.setdefault(
                ("leftover", key),
                Cause("leftover", key, integration=item.integration, removable=True),
            )
            cause.lost.append(item)
            cause.removable = cause.removable and item.removable
        else:
            causes[("entity", item.entity_id)] = Cause(
                "entity",
                item.entity_id,
                name=item.name,
                lost=[item],
                entry_id=item.entry_id,
                integration=item.integration,
                removable=item.removable,
            )
    return list(causes.values())


def _repairs(facts: Facts, terms: AppTerms, causes: list[Cause]) -> list[Cause]:
    """A repair joins the failed entry it can only belong to (the one entry of its integration); every other one is a
    cause of its own, except those that only ask for a restart: one restart solves them all, so they are one cause.
    The count of the cycle decides: repairs beyond the list become one more cause."""
    failed: dict[str, list[Cause]] = {}
    for cause in causes:
        if cause.kind == "integration" and cause.integration:
            failed.setdefault(cause.integration, []).append(cause)
    result = []
    listed = facts.repairs[: terms.repair_count]
    if restarts := [repair for repair in listed if repair.restart]:
        result.append(Cause("restart", "", repairs=restarts, count=len(restarts)))
    for repair in listed:
        if repair.restart:
            continue
        owners = failed.get(repair.domain, [])
        if len(owners) == 1 and facts.domain_entries.get(repair.domain, 0) == 1:
            owners[0].repairs.append(repair)
            continue
        result.append(
            Cause(
                "repair",
                f"{repair.domain}/{repair.issue_id}",
                repairs=[repair],
                integration=repair.domain,
                count=1,
            )
        )
    if (more := terms.repair_count - len(listed)) > 0:
        result.append(Cause("repairs_more", "", source="repairs_more", count=more))
    return result


def _sources(facts: Facts, inputs: ScoreInputs) -> list[Cause]:
    """The deductions that are a cause by themselves."""
    terms = inputs.app
    causes = []
    if terms.update_count:
        causes.append(Cause("updates", "", source="updates", count=terms.update_count))
    if terms.core_lag_penalty:
        causes.append(Cause("core_lag", "", source="core_lag"))
    if terms.backup_penalty:
        kind = "backup_missing" if facts.backup_missing else "backup"
        causes.append(Cause(kind, "", source="backup"))
    if terms.database_penalty:
        causes.append(Cause("database", "", source="database"))
    if terms.stale_watch_count:
        causes.append(Cause("stale", "", source="stale", count=terms.stale_watch_count))
    causes.extend(
        Cause(component.name, "", source=component.name)
        for component in inputs.components
        if component.measured and component.score < 100
    )
    if inputs.power_penalty:
        causes.append(Cause("power", "", source="power"))
    return causes


# --- Points -----------------------------------------------------------------------------------------------------


def _entry_share(entry_id: str, terms: AppTerms) -> float:
    """What this failed entry costs on top of its zombies: what they leave of its 5 points. The zombies of others can
    hold the zombie penalty at its cap, so that they cover less: what the entries cost more is shared by those whose
    zombies covered them."""
    own = dict(terms.entry_zombies)

    def left(zombies: int) -> float:
        covered = zombie_penalty(zombies, terms.zombie_denominator)
        return max(0, INTEGRATION_PENALTY_PER_ENTRY - covered)

    points = application_parts(terms).p_integration
    without_zombies = max(0, terms.integration_count - len(own))
    every = without_zombies * left(0) + sum(left(count) for count in own.values())
    share = left(own.get(entry_id, 0))
    if points <= every:
        return points * share / every if every else 0.0
    covered = INTEGRATION_PENALTY_PER_ENTRY * terms.integration_count - every
    return share + (points - every) * (INTEGRATION_PENALTY_PER_ENTRY - share) / covered


def _weigh(cause: Cause, inputs: ScoreInputs) -> float:
    """What the cause takes from the score before caps at 99, the bonus and rounding, in global points."""
    terms = inputs.app
    application = 0.0
    if cause.lost and terms.zombie_count:
        whole = zombie_penalty(terms.zombie_count, terms.zombie_denominator)
        application += whole * len(cause.lost) / terms.zombie_count
    if cause.entry is not None and terms.integration_count:
        application += _entry_share(cause.entry.entry_id, terms)
    repairs = cause.count if cause.kind == "repairs_more" else len(cause.repairs)
    if repairs and terms.repair_count:
        application += repair_penalty(terms.repair_count) * repairs / terms.repair_count
    if cause.source == "updates":
        application += update_penalty(terms.update_count, terms.core_lag_penalty) - min(
            terms.core_lag_penalty, update_penalty(terms.update_count, terms.core_lag_penalty)
        )
    elif cause.source == "core_lag":
        application += terms.core_lag_penalty
    elif cause.source == "backup":
        application += terms.backup_penalty
    elif cause.source == "database":
        application += terms.database_penalty
    elif cause.source == "stale":
        application += stale_penalty(terms.stale_watch_count)
    elif cause.source == "power":
        return inputs.power_penalty * 0.4
    measured = [component for component in inputs.components if component.measured]
    for component in measured:
        if component.name == cause.source:
            return (100 - component.score) / len(measured) * 0.4
    return application * 0.6


def _shares(weights: Sequence[float], total: int) -> list[int]:
    """``total`` whole points split by weight (largest remainder), so the shares always add up to it."""
    weight = sum(weights)
    if total <= 0 or weight <= 0:
        return [0] * len(weights)
    exact = [total * value / weight for value in weights]
    shares = [int(value) for value in exact]
    order = sorted(range(len(weights)), key=lambda i: (-(exact[i] - shares[i]), -weights[i], i))
    for index in order[: total - sum(shares)]:
        shares[index] += 1
    return shares


def without(inputs: ScoreInputs, causes: Iterable[Cause]) -> ScoreInputs:
    """The inputs of the cycle as they would be without these causes."""
    terms = inputs.app
    components = inputs.components
    power = inputs.power_penalty
    for cause in causes:
        repairs = cause.count if cause.kind == "repairs_more" else len(cause.repairs)
        terms = replace(
            terms,
            zombie_count=max(0, terms.zombie_count - len(cause.lost)),
            integration_count=max(0, terms.integration_count - (cause.entry is not None)),
            entry_zombies=tuple(
                item
                for item in terms.entry_zombies
                if cause.entry is None or item[0] != cause.entry.entry_id
            ),
            repair_count=max(0, terms.repair_count - repairs),
            update_count=0 if cause.source == "updates" else terms.update_count,
            core_lag_penalty=0 if cause.source == "core_lag" else terms.core_lag_penalty,
            backup_penalty=0 if cause.source == "backup" else terms.backup_penalty,
            database_penalty=0 if cause.source == "database" else terms.database_penalty,
            stale_watch_count=0 if cause.source == "stale" else terms.stale_watch_count,
        )
        components = tuple(
            replace(component, score=100.0) if component.name == cause.source else component
            for component in components
        )
        power = 0 if cause.source == "power" else power
    return replace(inputs, app=terms, components=components, power_penalty=power)


def find_causes(facts: Facts, inputs: ScoreInputs) -> list[Cause]:
    """Every cause of the cycle with its share of the missing points and its gain, the most expensive first."""
    lost = list(facts.lost)
    failed, lost = _by_failed_entry(facts, lost)
    network, lost = _by_network(facts, lost)
    causes = failed + network + _by_device(facts, lost)
    causes += _repairs(facts, inputs.app, causes)
    causes += _sources(facts, inputs)
    score = inputs.score
    shares = _shares([_weigh(cause, inputs) for cause in causes], 100 - score)
    for cause, share in zip(causes, shares, strict=True):
        cause.cost = share
        cause.gain = without(inputs, [cause]).score - score
    causes.sort(
        key=lambda c: (-c.cost, -c.gain, KINDS.index(c.kind), str(c.name or "").lower(), c.key)
    )
    return causes


def causes_payload(facts: Facts, inputs: ScoreInputs) -> dict[str, Any]:
    """What the snapshot carries. Without a complete cycle there is no bill: the panel says so instead of guessing."""
    if not inputs.complete:
        return {
            "format": CAUSES_FORMAT,
            "complete": False,
            "score": None,
            "reachable": None,
            "items": [],
        }
    causes = find_causes(facts, inputs)
    return {
        "format": CAUSES_FORMAT,
        "complete": True,
        "score": inputs.score,
        "reachable": without(inputs, causes).score,
        "items": [cause.as_dict() for cause in causes],
    }
