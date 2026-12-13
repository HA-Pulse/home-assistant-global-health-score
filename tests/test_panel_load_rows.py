"""Which rows of "What helps most" say "changes with load" (v2.6.1 list 86-4, maintainer decision).

Only CPU, RAM and I/O change with load: the same three sources the history debounces as load
(`history.VOLATILE_SOURCES`). The disk (free storage) and the power penalty do not, and neither does any row of the
application pillar. The flag only picks the label in the panel; scores and gains stay as they are.
"""

from __future__ import annotations

from custom_components.haghs.panel import history, snapshot
from custom_components.haghs.scoring import (
    HARDWARE_SOURCES,
    AppTerms,
    Change,
    Component,
    ScoreInputs,
    gain,
)
from tests.factories import deduction

_INPUTS = ScoreInputs(
    components=(
        Component("cpu", 75.0),
        Component("ram", 90.0),
        Component("io", 90.0),
        Component("disk", 50.0),
    ),
    power_penalty=20,
    app=AppTerms(update_count=1),
)
_DEDUCTIONS = [
    deduction("cpu", "hardware", -6.25),
    deduction("ram", "hardware", -2.5),
    deduction("io", "hardware", -2.5),
    deduction("disk", "hardware", -12.5),
    deduction("power", "hardware", -20),
    deduction("updates", "application", -5, 1),
]


def test_only_cpu_ram_and_io_rows_change_with_load() -> None:
    """RED before 86-4: the disk row was marked as changing with load (every hardware row except power was)."""
    rows = {row["source"]: row for row in snapshot.gains(_INPUTS, _DEDUCTIONS)["rows"]}
    assert {source: row["volatile"] for source, row in rows.items()} == {
        "cpu": True,
        "ram": True,
        "io": True,
        "disk": False,
        "power": False,
        "updates": False,
    }
    # The row itself is unchanged: its points and its gain come from the score formula as before.
    disk = rows["disk"]
    assert (disk["pillar"], disk["points"], disk["fix"]) == ("hardware", -12.5, "/config/storage")
    assert disk["gain"] == gain(_INPUTS, Change.source("disk")).points
    assert disk["gain"] > 0


def test_the_load_rows_are_the_sources_the_history_debounces() -> None:
    """The panel's label and the history's debounce name the same sources as load."""
    rows = snapshot.gains(
        _INPUTS, [deduction(source, "hardware", -1.0) for source in HARDWARE_SOURCES]
    )["rows"]
    assert sorted(row["source"] for row in rows) == sorted(HARDWARE_SOURCES)
    for row in rows:
        assert row["volatile"] is (row["source"] in history.VOLATILE_SOURCES), row["source"]
    assert history.VOLATILE_SOURCES == frozenset({"cpu", "ram", "io"})
    assert snapshot._LOAD_SOURCES == history.VOLATILE_SOURCES
