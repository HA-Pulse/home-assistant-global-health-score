"""Every check answers from plain values: no running Home Assistant, a few milliseconds each.

This is the way to test a check. `context` builds what it may look at; `hass` fixtures are for the cycle and the panel.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.core import State

from custom_components.haghs.checks import CHECKS
from custom_components.haghs.checks.base import Check, Context, Report
from custom_components.haghs.checks.repairs import RepairsCheck
from custom_components.haghs.checks.stale import THRESHOLD, StaleCheck
from custom_components.haghs.memory import BackupSilence
from custom_components.haghs.missing import Grace
from custom_components.haghs.options import Settings
from custom_components.haghs.scoring import term_points
from custom_components.haghs.system import System
from tests.checks.probe import ProbeCheck

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)


def context(settings: Settings | None = None, **system: Any) -> Context:
    """What a check may look at, from plain lists (`System`)."""
    found = System(NOW, **system)
    return Context(
        system=found,
        settings=settings or {},
        memory=SimpleNamespace(updates_seen={}, backup_silence=BackupSilence(), database_size=None),
        grace=Grace(NOW - timedelta(days=1), 300, 3600, found.entity),
    )


def state(entity_id: str, value: str, silent: timedelta = timedelta(0), **attributes: Any) -> State:
    return State(
        entity_id,
        value,
        attributes,
        last_changed=NOW - silent,
        last_reported=NOW - silent,
        last_updated=NOW - silent,
    )


def _declared(check: type[Check[Any]], report: Report) -> None:
    """A report says nothing the check did not announce."""
    names = {source.name for source in check.sources}
    assert {term.source for term in report.terms} <= names
    assert {component.name for component in report.components} <= names
    assert report.counted.keys() <= names
    assert report.attributes.keys() == {attribute.name for attribute in check.attributes}
    assert report.flags.keys() <= set(check.flags)
    assert report.tiles.keys() <= {*check.tiles, *check.late_tiles}
    assert {advice.key for advice in report.advice} <= check.texts.keys()


@pytest.mark.parametrize("kind", [*CHECKS, ProbeCheck], ids=lambda kind: kind.name)
def test_nothing_costs_nothing(kind: type[Check[Any]]) -> None:
    """The finding while the pillar could not be calculated: declared names only, and no points."""
    check = kind()
    report = check.report(check.nothing(None), {})
    _declared(kind, report)
    assert sum(term_points(report.terms).values()) == 0


def test_low_batteries() -> None:
    battery = {"device_class": "battery"}
    states = [
        state("sensor.b", "9", **battery),
        state("sensor.a", "19.5", **battery),
        state("sensor.full", "80", **battery),
        state("sensor.away", "unavailable", **battery),
        state("sensor.temperature", "9"),
    ]
    check = ProbeCheck()
    found = check.look(context(states=states), None)
    assert found.low == {"sensor.a": 19.5, "sensor.b": 9.0}
    report = check.report(found, {})
    _declared(ProbeCheck, report)
    assert term_points(report.terms) == {"probe": 8}


def test_open_repairs() -> None:
    issues = [
        SimpleNamespace(domain="hue", issue_id="old", active=True, dismissed_version=None),
        SimpleNamespace(domain="hue", issue_id="seen", active=True, dismissed_version="1"),
        SimpleNamespace(domain="haghs", issue_id="own", active=True, dismissed_version=None),
        SimpleNamespace(domain="zha", issue_id="gone", active=False, dismissed_version=None),
    ]
    check = RepairsCheck()
    found = check.look(context(issues=issues), None)
    assert found.issues == ["hue/old"]
    report = check.report(found, {})
    _declared(RepairsCheck, report)
    assert term_points(report.terms) == {"repairs": 5}


def test_silent_sensors() -> None:
    states = [
        state("sensor.silent", "7", silent=timedelta(hours=30)),
        state("sensor.fresh", "7", silent=timedelta(hours=1)),
        state("light.silent", "on", silent=timedelta(hours=30)),
    ]
    check = StaleCheck()
    assert check.look(context(states=states), None).candidates == ["sensor.silent"]
    longer = context({THRESHOLD.key: 48}, states=states)
    assert check.look(longer, None).candidates == []
