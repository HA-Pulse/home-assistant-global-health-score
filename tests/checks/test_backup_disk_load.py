"""Waiting for the disk costs nothing while Home Assistant makes a backup (v2.7)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from custom_components.haghs.checks.hardware import HardwareCheck, Measured
from custom_components.haghs.checks.hardware.psi import Psi
from tests.checks.test_without_home_assistant import NOW, context, state

SENSOR = "sensor.my_backup_state"
ENTRY = SimpleNamespace(
    entity_id=SENSOR,
    unique_id="backup_manager_state",
    platform="backup",
    domain="sensor",
    device_id=None,
)
SECOND = timedelta(seconds=1)
HOUR = timedelta(hours=1)


def _io(value: str | None, since: timedelta = timedelta(0), boot: timedelta = HOUR) -> int:
    """What waiting 60 % of the time for the disk costs its part of the hardware score."""
    states = [state(SENSOR, value, since)] if value is not None else []
    given = context(states=states, entities=[ENTRY])
    given.grace.boot = NOW - boot
    check = HardwareCheck()
    report = check.report(check.look(given, Measured(Psi(0.0, 0.0, 60.0), None)), {})
    (part,) = (part for part in report.components if part.name == "io")
    assert part.measured
    assert report.flags["rec_io_pressure"] is (part.score < 100)
    assert ("rec_io_pressure" in {advice.key for advice in report.advice}) is (part.score < 100)
    return round(100 - part.score)


@pytest.mark.parametrize("value", ["create_backup", "receive_backup", "restore_backup"])
def test_a_running_backup_costs_nothing(value: str) -> None:
    assert _io(value) == 0
    assert _io(value, 5 * HOUR, 9 * HOUR) == 0


def test_one_that_hangs_hides_nothing() -> None:
    assert _io("create_backup", 6 * HOUR, 9 * HOUR) == 80


def test_the_last_writing_after_it_costs_nothing_either() -> None:
    assert _io("idle", 59 * SECOND) == 0
    assert _io("idle", 60 * SECOND) == 80


def test_no_backup_no_exception() -> None:
    assert _io("idle", HOUR, 2 * HOUR) == 80
    assert _io("blocked") == 80
    assert _io("unavailable") == 80
    assert _io(None) == 80


def test_without_the_entity_registry_the_hardware_is_still_measured() -> None:
    """Its reading fails: the check goes on as without a backup (found by the comparison of random systems)."""

    def _fails() -> list[object]:
        raise RuntimeError("registry")

    def _guarded(_name: str, calculate: Callable[[], Any], empty: Any) -> Any:
        try:
            return calculate()
        except RuntimeError:
            return empty

    given = replace(context(states=[], entities=_fails), guarded=_guarded)
    found = HardwareCheck().look(given, Measured(Psi(0.0, 0.0, 60.0), None))
    assert (found.looked, found.io.percent, found.backup) == (True, 60.0, False)


def test_the_sensor_turning_idle_at_the_start_is_no_backup() -> None:
    assert _io("idle", 20 * SECOND, 60 * SECOND) == 80
