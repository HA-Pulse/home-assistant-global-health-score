"""An entry that Home Assistant retries keeps counting during the retry attempt.

Home Assistant sets a config entry to SETUP_IN_PROGRESS for every retry attempt
and back to SETUP_RETRY when the attempt fails. A HAGHS cycle that ran during
the attempt did not count the entry, so `integration_unhealthy_count` dropped
for one update interval (for example 3 -> 1 -> 3, score 95 -> 99 -> 95).
These tests drive the real retry of Home Assistant's config entries code.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from contextlib import ExitStack
from datetime import timedelta

import pytest
from homeassistant import config_entries
from homeassistant.config_entries import ConfigEntryState
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import (
    MockConfigEntry,
    MockModule,
    async_fire_time_changed,
    mock_config_flow,
    mock_integration,
    mock_platform,
)

from tests.factories import make_coordinator
from tests.one_check import _HardwareResult, fail_pillars

DOMAINS = ("wyoming_a", "wyoming_b", "mystrom_x")
# A successful setup returns None since Home Assistant 2026.11, which reports a boolean from a core
# integration as an error; older versions (the minimum one) treat None as a failure and need True.
RECOVERED = None if hasattr(config_entries, "_async_process_entry_method_result") else True


class _Flow(config_entries.ConfigFlow):
    VERSION = 1


class _Setup:
    """async_setup_entry of the mocked integrations.

    The first attempt fails at once (ConfigEntryNotReady). Later attempts of the
    domains in `slow` wait for `release` before they fail again or, with
    `recover`, succeed; the other domains fail again at once.
    """

    def __init__(self, slow: tuple[str, ...]) -> None:
        self.slow = slow
        self.release = asyncio.Event()
        self.recover: set[str] = set()
        self.attempts: dict[str, int] = {}

    async def __call__(self, _hass, entry) -> bool | None:
        self.attempts[entry.domain] = self.attempts.get(entry.domain, 0) + 1
        if self.attempts[entry.domain] >= 2 and entry.domain in self.slow:
            await self.release.wait()
            if entry.domain in self.recover:
                return RECOVERED
        raise ConfigEntryNotReady("host unreachable")


@pytest.fixture
def mocked_domains(hass) -> Iterator[None]:
    with ExitStack() as stack:
        for domain in DOMAINS:
            mock_platform(hass, f"{domain}.config_flow", None)
            stack.enter_context(mock_config_flow(domain, _Flow))
        yield


async def _setup(hass, setup: _Setup) -> list[MockConfigEntry]:
    for domain in DOMAINS:
        mock_integration(hass, MockModule(domain, async_setup_entry=setup))
    entries = [MockConfigEntry(domain=domain, title=domain.title(), data={}) for domain in DOMAINS]
    for entry in entries:
        entry.add_to_hass(hass)
        await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entries


async def _start_retries(hass, setup: _Setup, seconds: int = 6) -> None:
    """Fire the retry timers (first backoff 5 s) and wait until every slow entry is in its attempt."""
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=seconds))
    for _ in range(200):
        slow = [e for e in hass.config_entries.async_entries() if e.domain in setup.slow]
        if all(e.state is ConfigEntryState.SETUP_IN_PROGRESS for e in slow):
            return
        await asyncio.sleep(0)
    raise AssertionError("the retry attempts did not start")


async def _cycle(coord) -> dict:
    app = await coord._async_calc_application()
    return {**coord._build_result(_HardwareResult(), app), "app_score": app.app_score}


def _states(entries) -> list[str]:
    return [entry.state.value for entry in entries]


ALL_THREE = ["Mystrom_X", "Wyoming_A", "Wyoming_B"]
ALL_THREE_LABELS = ["mystrom_x: Mystrom_X", "wyoming_a: Wyoming_A", "wyoming_b: Wyoming_B"]


async def test_retry_attempt_keeps_the_entry_counted(hass, mocked_domains) -> None:
    """The field case: two entries mid-attempt, the count stays 3 (was 1)."""
    setup = _Setup(slow=("wyoming_a", "wyoming_b"))
    entries = await _setup(hass, setup)
    coord = make_coordinator(hass)
    before = await _cycle(coord)
    assert _states(entries) == ["setup_retry"] * 3
    assert before["integration_unhealthy_count"] == 3

    await _start_retries(hass, setup)
    assert _states(entries) == ["setup_in_progress", "setup_in_progress", "setup_retry"]
    during = await _cycle(coord)
    assert during["integration_unhealthy_count"] == 3
    assert during["integration_unhealthy_entries"] == ALL_THREE_LABELS
    assert during["app_score"] == before["app_score"]
    assert sorted(coord.cycle.counted["integrations"].values()) == ALL_THREE

    setup.release.set()
    await hass.async_block_till_done()
    after = await _cycle(coord)
    assert _states(entries) == ["setup_retry"] * 3
    assert after["integration_unhealthy_count"] == 3


async def test_attempt_over_two_cycles_keeps_counting(hass, mocked_domains) -> None:
    setup = _Setup(slow=("wyoming_a",))
    await _setup(hass, setup)
    coord = make_coordinator(hass)
    assert (await _cycle(coord))["integration_unhealthy_count"] == 3

    await _start_retries(hass, setup)
    assert (await _cycle(coord))["integration_unhealthy_count"] == 3
    assert (await _cycle(coord))["integration_unhealthy_count"] == 3
    setup.release.set()
    await hass.async_block_till_done()


async def test_recovered_entry_stops_counting(hass, mocked_domains) -> None:
    setup = _Setup(slow=("wyoming_a", "wyoming_b"))
    setup.recover = {"wyoming_a"}
    entries = await _setup(hass, setup)
    coord = make_coordinator(hass)
    await _cycle(coord)

    await _start_retries(hass, setup)
    assert (await _cycle(coord))["integration_unhealthy_count"] == 3
    setup.release.set()
    await hass.async_block_till_done()
    assert _states(entries) == ["loaded", "setup_retry", "setup_retry"]
    result = await _cycle(coord)
    assert result["integration_unhealthy_count"] == 2
    assert result["integration_unhealthy_entries"] == [
        "mystrom_x: Mystrom_X",
        "wyoming_b: Wyoming_B",
    ]


async def test_entry_in_setup_that_was_never_counted_does_not_count(hass, mocked_domains) -> None:
    """First setup, Home Assistant start or a reload of a healthy entry: not counted (as before)."""
    setup = _Setup(slow=("wyoming_a", "wyoming_b"))
    entries = await _setup(hass, setup)
    coord = make_coordinator(hass)  # no cycle before the attempts: nothing was counted yet

    await _start_retries(hass, setup)
    assert _states(entries) == ["setup_in_progress", "setup_in_progress", "setup_retry"]
    result = await _cycle(coord)
    assert result["integration_unhealthy_count"] == 1
    assert result["integration_unhealthy_entries"] == ["mystrom_x: Mystrom_X"]
    setup.release.set()
    await hass.async_block_till_done()


async def test_ignored_entry_mid_attempt_stays_ignored(hass, mocked_domains) -> None:
    setup = _Setup(slow=("wyoming_a", "wyoming_b"))
    entries = await _setup(hass, setup)
    coord = make_coordinator(hass, options={"ignored_integration_entries": [entries[0].entry_id]})
    assert (await _cycle(coord))["integration_unhealthy_count"] == 2

    await _start_retries(hass, setup)
    result = await _cycle(coord)
    assert result["integration_unhealthy_count"] == 2
    assert result["integration_unhealthy_entries"] == [
        "mystrom_x: Mystrom_X",
        "wyoming_b: Wyoming_B",
    ]
    setup.release.set()
    await hass.async_block_till_done()


async def test_counted_entry_that_is_not_loaded_now_does_not_count(hass, mocked_domains) -> None:
    """Only SETUP_IN_PROGRESS carries over: an entry the user unloaded stops counting."""
    setup = _Setup(slow=())
    entries = await _setup(hass, setup)
    coord = make_coordinator(hass)
    assert (await _cycle(coord))["integration_unhealthy_count"] == 3

    assert await hass.config_entries.async_unload(entries[0].entry_id)
    await hass.async_block_till_done()
    assert entries[0].state is ConfigEntryState.NOT_LOADED
    result = await _cycle(coord)
    assert result["integration_unhealthy_count"] == 2


async def test_after_a_discarded_application_result_nothing_carries_over(
    hass, mocked_domains
) -> None:
    """The carry-over follows the published result: none after the application pillar fell back."""
    setup = _Setup(slow=("wyoming_a", "wyoming_b"))
    await _setup(hass, setup)
    coord = make_coordinator(hass)
    assert (await _cycle(coord))["integration_unhealthy_count"] == 3
    coord.cycle = fail_pillars(
        coord, "application"
    )  # as after a fallback of the application pillar

    await _start_retries(hass, setup)
    result = await _cycle(coord)
    assert result["integration_unhealthy_count"] == 1
    assert result["integration_unhealthy_entries"] == ["mystrom_x: Mystrom_X"]
    setup.release.set()
    await hass.async_block_till_done()
