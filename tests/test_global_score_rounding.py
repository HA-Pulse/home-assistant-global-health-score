"""Global score without binary floating-point loss (panel v2.6 beta 2, package P1a).

The global score is 40 % hardware plus 60 % application, rounded down. ``floor(hw * 0.4 + app * 0.6)`` lost a point
for some pairs because 0.4 and 0.6 have no exact binary value (hardware 3, application 48 gave 29). The pins below
compare against exact rational arithmetic on every hardware value the component tiers can produce.
"""

from __future__ import annotations

import itertools
import math
from fractions import Fraction

import pytest

from custom_components.haghs.coordinator import _ApplicationResult, _HardwareResult
from custom_components.haghs.scoring import global_score
from tests.factories import make_coordinator

# Component scores the hardware pillar can average (coordinator._async_calc_hardware): PSI and classic CPU tiers,
# classic RAM (sampled over 0.00..100.00 %), SD/eMMC disk; the SSD disk score is continuous and sampled below.
_TIERS = (100, 90, 75, 50, 20)
_SD_DISK = (0, 50, 100)
_CLASSIC_RAM = sorted(
    {
        100
        - (
            0
            if ram < 70
            else int((ram - 70) * 3.33)
            if ram < 80
            else int(33 + (ram - 80) * 3.37)
            if ram < 90
            else 80
        )
        for ram in (x / 100 for x in range(10001))
    }
)
_CONFIGS = (
    (_TIERS, _TIERS, _TIERS, _SD_DISK),
    (_TIERS, _TIERS, _SD_DISK),
    (_TIERS, _CLASSIC_RAM, _SD_DISK),
    (_TIERS, _SD_DISK),
    (_CLASSIC_RAM, _SD_DISK),
    (_SD_DISK,),
)


def _old(hardware: float, application: int) -> int:
    return max(0, min(100, math.floor((hardware * 0.4) + (application * 0.6))))


def _exact(hardware: Fraction, application: int) -> int:
    return max(0, min(100, math.floor(hardware * Fraction(2, 5) + application * Fraction(3, 5))))


def _real_pairs():
    """(hardware as the coordinator computes it, the same value exact, application) for every real component set."""
    seen: set[tuple[float, int]] = set()
    for sets in _CONFIGS:
        for components in itertools.product(*sets):
            for power in (0, 20):
                hardware = max(0.0, min(100.0, sum(components) / len(components) - power))
                exact = min(
                    Fraction(100),
                    max(Fraction(0), Fraction(sum(components), len(components)) - power),
                )
                for application in range(101):
                    if (hardware, application) not in seen:
                        seen.add((hardware, application))
                        yield hardware, exact, application


@pytest.mark.parametrize(
    ("hardware", "application", "expected"),
    [(3.0, 48, 30), (0.5, 48, 29), (16.0, 96, 64), (2.0, 97, 59)],
)
async def test_build_result_gives_the_exact_rounded_down_score(
    hass, hardware, application, expected
) -> None:
    """RED on dev: the float formula gives one point less for these pairs (29, 28, 63, 58)."""
    coord = make_coordinator(hass)
    result = coord._build_result(
        _HardwareResult(hardware_score=hardware), _ApplicationResult(app_score=application)
    )
    assert result["global_score"] == expected
    assert result["global_score"] == _old(hardware, application) + 1


async def test_neutral_result_stays_100(hass) -> None:
    coord = make_coordinator(hass)
    assert coord._neutral_result()["global_score"] == 100


def test_global_score_is_exact_on_every_real_pair() -> None:
    differences = 0
    for hardware, exact, application in _real_pairs():
        new = global_score(hardware, application)
        assert new == _exact(exact, application), (hardware, application)
        old = _old(hardware, application)
        # Unchanged wherever the old formula was right; where it was wrong, exactly one point more.
        assert new == old or new == old + 1, (hardware, application)
        differences += new != old
    # The pairs that change are few (65 on these sets, all with hardware 16 or below).
    assert differences == 65


def test_global_score_is_exact_with_a_continuous_ssd_disk() -> None:
    for cpu, ram, io in itertools.product(_TIERS, repeat=3):
        for disk_tenths in range(0, 1001, 7):
            disk = disk_tenths / 10
            for components in ((cpu, ram, io, disk), (cpu, ram, disk)):
                for power in (0, 20):
                    hardware = max(0.0, min(100.0, sum(components) / len(components) - power))
                    exact = min(
                        Fraction(100),
                        max(
                            Fraction(0),
                            sum((Fraction(str(c)) for c in components), Fraction(0))
                            / len(components)
                            - power,
                        ),
                    )
                    for application in (0, 24, 48, 51, 72, 84, 96, 99, 100):
                        assert global_score(hardware, application) == _exact(exact, application)


@pytest.mark.parametrize(
    ("hardware", "application", "expected"),
    [(100.0, 100, 100), (0.0, 0, 0), (100.0, 0, 40), (0.0, 100, 60), (96.66666666666667, 84, 89)],
)
def test_global_score_bounds_and_weights(hardware, application, expected) -> None:
    assert global_score(hardware, application) == expected
    assert isinstance(global_score(hardware, application), int)
