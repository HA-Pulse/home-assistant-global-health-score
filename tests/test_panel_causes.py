"""Causes (v2.6): the grouping rules and the bill, on plain facts (no Home Assistant)."""

from __future__ import annotations

import random
from collections import Counter

import pytest

from custom_components.haghs.panel.causes import (
    Cause,
    DeviceFacts,
    Facts,
    FailedEntry,
    Lost,
    Repair,
    _entry_share,
    _shares,
    causes_payload,
    find_causes,
    kinds,
)
from custom_components.haghs.scoring import Component, ScoreInputs, Term
from tests.one_check import app_terms


def lost(entity_id: str, device: str | None = None, entry: str | None = "e", **more) -> Lost:
    fields = {
        "name": entity_id,
        "reason": "unavailable",
        "since": "2026-12-09T10:00:00+00:00",
        "device_id": device,
        "device_name": device.title() if device else None,
        "entry_id": entry,
        "entry_title": "Entry" if entry else None,
        "integration": "mqtt",
    }
    return Lost(entity_id, **{**fields, **more})


def entry_zombies(facts: Facts) -> tuple[tuple[str, int], ...]:
    counts = Counter(item.entry_id for item in facts.lost)
    return tuple((e.entry_id, counts[e.entry_id]) for e in facts.failed if counts[e.entry_id])


def inputs(facts: Facts, **terms) -> ScoreInputs:
    app = app_terms(
        zombie_count=len(facts.lost),
        zombie_denominator=200,
        integration_count=len(facts.failed),
        entry_zombies=entry_zombies(facts),
        repair_count=terms.pop("repair_count", len(facts.repairs)),
        **terms,
    )
    return ScoreInputs(components=(Component("cpu", 100.0), Component("ram", 100.0)), app=app)


def found(facts: Facts, **terms) -> list[Cause]:
    return find_causes(facts, inputs(facts, **terms))


def test_a_failed_entry_takes_its_entities_and_its_repair() -> None:
    """The wall tablet: 24 values, one failed entry and its repair are one cause with the whole price."""
    facts = Facts(
        lost=[lost(f"sensor.t_{i}", "tablet", "tab") for i in range(24)],
        devices={"tablet": DeviceFacts(24)},
        failed=[FailedEntry("tab", "Kitchen tablet", "fully", "setup_retry", "timeout")],
        repairs=[Repair("fully", "offline"), Repair("other", "x")],
        domain_entries={"fully": 1, "other": 1},
    )
    tablet, other = found(facts)
    assert (tablet.kind, tablet.id, tablet.name) == (
        "integration",
        "integration:tab",
        "Kitchen tablet",
    )
    assert len(tablet.lost) == 24
    assert tablet.repairs == [Repair("fully", "offline")]
    assert other.id == "repair:other/x"
    assert tablet.as_dict()["entry_reason"] == "timeout"


@pytest.mark.parametrize(("entries", "owners"), [(2, 1), (2, 2)])
def test_a_repair_stays_alone_when_its_owner_is_not_certain(entries: int, owners: int) -> None:
    facts = Facts(
        failed=[FailedEntry(f"e{i}", "Hub", "hue") for i in range(owners)],
        repairs=[Repair("hue", "x")],
        domain_entries={"hue": entries},
    )
    assert sorted(cause.kind for cause in found(facts)) == ["integration"] * owners + ["repair"]


def _network(gone: int, total: int) -> list[Cause]:
    return found(
        Facts(
            lost=[lost(f"sensor.d{i}", f"d{i}") for i in range(gone)],
            devices={f"d{i}": DeviceFacts(1) for i in range(gone)},
            entry_devices={"e": total},
        )
    )


@pytest.mark.parametrize(
    ("gone", "total", "together"), [(3, 3, True), (3, 6, True), (3, 7, False), (2, 2, False)]
)
def test_many_devices_of_one_entry_at_once_are_one_cause(
    gone: int, total: int, together: bool
) -> None:
    causes = _network(gone, total)
    assert [cause.kind for cause in causes] == (["network"] if together else ["device"] * gone)
    if together:
        assert causes[0].device_ids == [f"d{i}" for i in range(gone)]


def test_a_device_that_still_answers_is_partial_and_never_part_of_a_network() -> None:
    facts = Facts(
        lost=[lost("sensor.a", "a"), lost("sensor.b", "b"), lost("sensor.c", "c")],
        devices={"a": DeviceFacts(1), "b": DeviceFacts(1), "c": DeviceFacts(5)},
        entry_devices={"e": 3},
    )
    assert {cause.key: cause.kind for cause in found(facts)} == {
        "a": "device",
        "b": "device",
        "c": "partial",
    }


def test_leftovers_are_grouped_by_device_and_by_integration() -> None:
    gone = {"reason": "config_entry_missing", "entry": None, "removable": True}
    facts = Facts(
        lost=[
            lost("sensor.old_1", "old", **gone),
            lost("sensor.loose_1", integration="zha", **gone),
            lost("sensor.loose_2", integration="zha", **gone),
            lost("sensor.template", entry=None),
        ],
        devices={"old": DeviceFacts(1, removable=False)},
    )
    by_id = {cause.id: cause for cause in found(facts)}
    assert set(by_id) == {
        "leftover:old",
        "leftover:integration.zha",
        "entity:sensor.template",
    }
    assert by_id["leftover:old"].removable is True
    assert by_id["leftover:old"].device_removable is False
    assert len(by_id["leftover:integration.zha"].lost) == 2
    assert by_id["leftover:integration.zha"].removable is True


def test_one_leftover_that_cannot_be_deleted_makes_the_group_not_removable() -> None:
    gone = {"reason": "not_provided", "integration": "zha", "entry": None}
    facts = Facts(
        lost=[lost("sensor.a", removable=True, **gone), lost("sensor.b", removable=False, **gone)]
    )
    assert found(facts)[0].removable is False


def test_the_other_deductions_and_repairs_beyond_the_list() -> None:
    facts = Facts(repairs=[Repair("a", "1")])
    causes = found(
        facts,
        repair_count=3,
        backup_missing_penalty=30,
        update_count=2,
        core_lag_penalty=5,
        database_penalty=10,
        stale_watch_count=1,
    )
    by_kind = {cause.kind: cause for cause in causes}
    assert set(by_kind) == {
        "backup_missing",
        "updates",
        "core_lag",
        "database",
        "stale",
        "repair",
        "repairs_more",
    }
    assert by_kind["repairs_more"].count == 2
    assert causes[0].kind == "backup_missing"
    assert (
        sum(cause.cost for cause in causes)
        == 100
        - inputs(
            facts,
            repair_count=3,
            backup_missing_penalty=30,
            update_count=2,
            core_lag_penalty=5,
            database_penalty=10,
            stale_watch_count=1,
        ).score
    )


def test_each_entry_costs_its_own_points_next_to_many_other_zombies() -> None:
    """100 zombies of others reach the cap of 20 alone: the tablet pays its 5 again, the second entry never more."""

    def share(entry_id: str, **terms) -> float:
        return _entry_share(
            entry_id, app_terms(integration_count=2, zombie_denominator=900, **terms)
        )

    many = {"zombie_count": 124, "entry_zombies": (("tablet", 24),)}
    assert (share("tablet", **many), share("other", **many)) == (5, 5)
    alone = {"zombie_count": 24, "entry_zombies": (("tablet", 24),)}
    assert (share("tablet", **alone), share("other", **alone)) == (0, 5)


def test_nothing_wrong_has_no_cause_and_an_unfinished_cycle_no_bill() -> None:
    assert found(Facts()) == []
    payload = causes_payload(Facts(lost=[lost("sensor.a")]), ScoreInputs(complete=False))
    assert payload["complete"] is False
    assert payload["items"] == []
    assert payload["score"] is None


def test_shares_are_whole_points_that_add_up() -> None:
    assert _shares([1, 1, 1], 10) == [4, 3, 3]
    assert _shares([0, 0], 5) == [0, 0]
    assert _shares([1, 2], 0) == [0, 0]


def test_the_bill_always_adds_up() -> None:
    """2000 random instances: every zombie in exactly one cause, the shares are the missing points, every gain is
    what the formula says and all causes together reach the promised score."""
    rng = random.Random(27)
    for _ in range(2000):
        items = []
        devices: dict[str, DeviceFacts] = {}
        for index in range(rng.randrange(40)):
            device = rng.choice([None, *(f"d{i}" for i in range(8))])
            items.append(
                lost(
                    f"sensor.x{index}",
                    device,
                    rng.choice([None, "e1", "e2"]),
                    reason=rng.choice(["unavailable", "not_provided", "config_entry_missing"]),
                    removable=rng.random() < 0.5,
                )
            )
        for item in items:
            if item.device_id:
                known = devices.get(item.device_id, DeviceFacts())
                devices[item.device_id] = DeviceFacts(known.monitored + rng.choice([1, 1, 2]))
        failed = [FailedEntry(e, e, "dom") for e in ("e1", "e3") if rng.random() < 0.3]
        repairs = [Repair("dom", str(i)) for i in range(rng.randrange(4))]
        facts = Facts(
            lost=items,
            devices=devices,
            failed=failed,
            repairs=repairs,
            entry_devices={"e1": rng.randrange(9), "e2": rng.randrange(9)},
            domain_entries={"dom": rng.choice([1, 2])},
        )
        given = ScoreInputs(
            components=tuple(
                Component(
                    name, rng.choice([100.0, 80.0, 40.0]), name == "disk" or rng.random() < 0.8
                )
                for name in ("cpu", "ram", "io", "disk")
            ),
            flat=(Term("power", flat=rng.choice([0, 0, 20])),),
            app=app_terms(
                zombie_count=len(items),
                zombie_denominator=len(items) + rng.randrange(1, 400),
                integration_count=len(failed),
                entry_zombies=entry_zombies(facts),
                **{
                    rng.choice(["backup_penalty", "backup_missing_penalty"]): rng.choice(
                        [0, 0, 20, 30]
                    )
                },
                update_count=rng.randrange(6),
                core_lag_penalty=rng.choice([0, 0, 5, 10]),
                database_penalty=rng.choice([0, 0, 10, 30]),
                repair_count=len(repairs) + rng.randrange(3),
                stale_watch_count=rng.randrange(3),
                config_bonus=rng.choice([0, 5]),
            ),
        )
        causes = find_causes(facts, given)
        assert sorted(i.entity_id for c in causes for i in c.lost) == sorted(
            i.entity_id for i in items
        )
        assert len({cause.id for cause in causes}) == len(causes)
        assert all(
            cause.kind in kinds() and cause.cost >= 0 and cause.gain >= 0 for cause in causes
        )
        payload = causes_payload(facts, given)
        assert payload["score"] == given.score
        assert payload["reachable"] >= given.score
        assert sum(cause.cost for cause in causes) == 100 - given.score
        assert payload["reachable"] == 100
