"""Home Assistant's own notice that it needs a restart (from 2027.1 on, v2.7): said on Today, without points."""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.exclusions import IGNORED_ENTRIES
from custom_components.haghs.panel import restarts
from custom_components.haghs.panel.snapshot import build_snapshot
from tests import panel_fixtures as pf


@pytest.fixture(name="notice")
def _notice() -> Any:
    """Home Assistant's helper, with a version that shows the notice."""
    helper = pytest.importorskip("homeassistant.helpers.system_state")
    with (
        patch.object(restarts, "MAJOR_VERSION", 2027),
        patch.object(restarts, "MINOR_VERSION", 1),
    ):
        yield helper


def _ask(hass: HomeAssistant, notice: Any, *domains: str) -> None:
    for domain in domains:
        notice.async_set_home_assistant_restart_required(hass, domain)


async def test_the_notice_is_in_the_snapshot_and_costs_nothing(
    hass: HomeAssistant, notice: Any
) -> None:
    coord = await pf._instance(hass, healthy=10)
    await pf.cycle(coord)
    entry = hass.config_entries.async_get_entry(pf.HAGHS_ENTRY)
    before = build_snapshot(hass, entry, coord)
    assert before["restart_notice"] == []
    _ask(hass, notice, "mushroom", "browser_mod")
    await pf.cycle(coord)
    after = build_snapshot(hass, entry, coord)
    assert after["restart_notice"] == ["browser_mod", "mushroom"]
    assert (after["scores"], after["causes"]) == (before["scores"], before["causes"])


async def test_put_off_in_home_assistant_is_put_off_here(hass: HomeAssistant, notice: Any) -> None:
    coord = await pf._instance(hass, healthy=10)
    _ask(hass, notice, "browser_mod")
    notice.async_dismiss(hass)
    assert restarts.restart_notice(hass, coord) == []
    _ask(
        hass, notice, "mushroom"
    )  # something new asks: Home Assistant shows the whole notice again
    assert restarts.restart_notice(hass, coord) == ["browser_mod", "mushroom"]


@pytest.mark.parametrize("ignored", [False, True])
async def test_what_a_repair_says_is_not_said_twice(
    hass: HomeAssistant, notice: Any, ignored: bool
) -> None:
    coord = await pf._instance(hass, healthy=10)
    ir.async_create_issue(
        hass,
        "hacs",
        "restart_required_1",
        is_fixable=True,
        issue_domain="browser_mod",
        severity=ir.IssueSeverity.WARNING,
        translation_key="restart_required",
    )
    ir.async_ignore_issue(hass, "hacs", "restart_required_1", ignored)
    _ask(hass, notice, "hacs", "browser_mod")
    assert restarts.restart_notice(hass, coord) == []
    _ask(hass, notice, "mushroom")
    assert restarts.restart_notice(hass, coord) == ["mushroom"]


@pytest.mark.parametrize(("excluded", "said"), [([], []), (["tablet_entry"], ["tablet"])])
async def test_an_entry_that_did_not_unload_has_its_own_cause_only_when_it_counts(
    hass: HomeAssistant, notice: Any, excluded: list[str], said: list[str]
) -> None:
    coord = await pf._instance(hass, healthy=10, options={IGNORED_ENTRIES.key: excluded})
    MockConfigEntry(
        domain="tablet", entry_id="tablet_entry", state=ConfigEntryState.FAILED_UNLOAD
    ).add_to_hass(hass)
    _ask(hass, notice, "tablet")
    await pf.cycle(coord)
    assert restarts.restart_notice(hass, coord) == said


async def test_before_2027_1_nothing_is_said(hass: HomeAssistant, notice: Any) -> None:
    """Home Assistant kept the notice from 2026.11 on, but its settings did not show it yet."""
    coord = await pf._instance(hass, healthy=10)
    _ask(hass, notice, "browser_mod")
    with (
        patch.object(restarts, "MAJOR_VERSION", 2026),
        patch.object(restarts, "MINOR_VERSION", 12),
    ):
        assert restarts.restart_notice(hass, coord) == []


async def test_without_the_helper_the_page_still_works(hass: HomeAssistant) -> None:
    coord = await pf._instance(hass, healthy=10)
    with (
        patch.object(restarts, "MAJOR_VERSION", 2027),
        patch.object(restarts, "MINOR_VERSION", 1),
        patch.dict("sys.modules", {"homeassistant.helpers.system_state": None}),
        patch("homeassistant.helpers.system_state", None, create=True),
    ):
        assert restarts.restart_notice(hass, coord) == []
