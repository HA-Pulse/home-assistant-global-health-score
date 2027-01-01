"""Config-Audit bonus against a real recorder: purge bonus only for a retention of at most 10 days.

Home Assistant always sets purge_keep_days (default 10), so "configured" alone rewarded every installation. The
entity-filter bonus needs a user include/exclude; without one the recorder leaves its filter at None.
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs.checks.recorder import Recorder, RecorderCheck
from tests.factories import make_coordinator

TEXT = (
    "Config-Audit: {missing} bonus points not earned (recorder keeps more than 10 days and HAGHS does not know how large "
    "the database is, a size sensor in MB in the HAGHS settings can tell)."
)


@pytest.fixture
def recorder_db_url() -> str:
    return "sqlite://"


async def _from_recorder(hass: HomeAssistant) -> Recorder:
    return await RecorderCheck().async_measure(hass, {})


async def test_default_recorder_keeps_ten_days_and_has_no_filter(recorder_mock, hass) -> None:
    recorder = await _from_recorder(hass)
    assert (recorder.keep_days, recorder.filtered) == (10, False)
    assert recorder.bonus == 5


@pytest.mark.parametrize(
    ("recorder_config", "keep_days", "filter_active", "bonus"),
    [
        ({"purge_keep_days": 30}, 30, False, 0),
        ({"purge_keep_days": 11}, 11, False, 0),
        ({"purge_keep_days": 3}, 3, False, 5),
        ({"exclude": {"domains": ["automation"]}}, 10, True, 10),
        ({"purge_keep_days": 30, "exclude": {"domains": ["automation"]}}, 30, True, 5),
        ({"include": {"domains": ["sensor"]}}, 10, True, 10),
    ],
)
async def test_user_recorder_configuration(
    recorder_mock, hass, recorder_config, keep_days, filter_active, bonus
):
    recorder = await _from_recorder(hass)
    assert (recorder.keep_days, recorder.filtered) == (
        keep_days,
        filter_active,
    )
    assert recorder.bonus == bonus


@pytest.mark.parametrize(
    ("keep_days", "bonus"),
    [(None, 0), (1, 5), (10, 5), (11, 0), (365, 0)],
)
def test_purge_bonus_boundary(keep_days, bonus) -> None:
    recorder = Recorder(keep_days=keep_days, available=True)
    assert recorder.bonus == bonus


async def test_long_retention_shows_the_line_and_the_flag(hass, monkeypatch) -> None:
    coord = make_coordinator(hass)
    info = Recorder(keep_days=30, filtered=True, available=True)
    monkeypatch.setattr(
        RecorderCheck, "async_measure", AsyncMock(return_value=info)
    )  # the cycle re-reads the recorder
    await coord.async_refresh()
    data = coord.data
    assert data["config_audit_bonus"] == 5
    assert data["rec_config_audit"] is True
    assert TEXT.format(missing=5) in data["recommendations"].split("\n")


async def test_default_retention_with_a_filter_earns_everything(hass, monkeypatch) -> None:
    coord = make_coordinator(hass)
    info = Recorder(keep_days=10, filtered=True, available=True)
    monkeypatch.setattr(RecorderCheck, "async_measure", AsyncMock(return_value=info))
    await coord.async_refresh()
    assert coord.data["config_audit_bonus"] == 10
    assert coord.data["rec_config_audit"] is False
    assert "Config-Audit" not in coord.data["recommendations"]
