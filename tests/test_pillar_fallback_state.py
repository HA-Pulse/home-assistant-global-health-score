"""The pillar fallback state has one reset point and one way to read it.

A pillar that cannot be calculated is recorded in the cycle (`Cycle.fallbacks`), and every attempt is a new cycle; what
reads them goes through `Cycle.failed_pillars`.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock

import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs.cycle import Cycle
from tests.factories import make_coordinator
from tests.one_check import _ApplicationResult, _HardwareResult


def _raise(*_args: Any, **_kwargs: Any) -> None:
    raise RuntimeError("boom")


@pytest.mark.parametrize(
    ("recorded", "expected"),
    [
        (set(), []),
        ({"application"}, ["application"]),
        ({"hardware"}, ["hardware"]),
        ({"application", "hardware"}, ["hardware", "application"]),
    ],
)
def test_failed_pillars_in_display_order(recorded: set[Any], expected: list[str]) -> None:
    assert Cycle(fallbacks=frozenset(recorded)).failed_pillars == expected


async def test_each_attempt_starts_without_fallbacks(
    hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    coord = make_coordinator(hass)
    monkeypatch.setattr(coord, "_async_calc_hardware", AsyncMock(side_effect=ValueError("hw")))
    monkeypatch.setattr(coord, "_async_calc_application", AsyncMock(side_effect=ValueError("app")))
    both = await coord._async_update_data()
    assert both["pillar_fallbacks"] == ["hardware", "application"]
    assert both["pillar_fallback_count"] == 2
    assert both["rec_pillar_fallback"] is True
    assert both["rec_config_audit"] is False  # no config advice from a neutral application result
    # No CPU/RAM advice from a neutral hardware result.
    assert both["rec_cpu_ram_unmeasured"] is False

    # An attempt that fails before any pillar runs reports none of the old fallbacks.
    with monkeypatch.context() as patcher:
        patcher.setattr(coord, "_apply_conditional_labels", _raise)
        early = await coord._async_update_data()
    assert early["update_cycle_failed"] is True
    assert early["pillar_fallbacks"] == []
    assert early["pillar_fallback_count"] == 0
    assert early["rec_pillar_fallback"] is False

    monkeypatch.setattr(
        coord, "_async_calc_hardware", AsyncMock(return_value=_HardwareResult(hardware_score=90))
    )
    monkeypatch.setattr(
        coord,
        "_async_calc_application",
        AsyncMock(return_value=_ApplicationResult(app_score=80, config_bonus=0)),
    )
    clean = await coord._async_update_data()
    assert clean["update_cycle_failed"] is False
    assert clean["pillar_fallbacks"] == []
    assert clean["pillar_fallback_count"] == 0
    assert clean["rec_pillar_fallback"] is False
    assert clean["rec_config_audit"] is True  # a measured application result gets its advice again
