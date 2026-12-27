"""The recorder is read through Home Assistant's get_instance() helper (#236, HAGHS-20261124-006)."""

from __future__ import annotations

import logging
from types import SimpleNamespace

from custom_components.haghs.checks import recorder as recorder_check
from custom_components.haghs.checks.recorder import RecorderCheck
from tests.factories import make_coordinator

LOGGER = "custom_components.haghs.checks.recorder"


async def test_the_helper_provides_the_recorder(hass, monkeypatch) -> None:
    recorder = SimpleNamespace(keep_days=5, entity_filter=object())
    seen: list[object] = []

    def helper(hass_arg):
        seen.append(hass_arg)
        return recorder

    monkeypatch.setattr(recorder_check, "get_instance", helper)
    make_coordinator(hass)
    info = await RecorderCheck().async_measure(hass, {})
    assert seen == [hass]
    assert info.available is True
    assert info.keep_days == 5
    assert info.filtered is True


async def test_recorder_not_set_up_is_one_debug_line(hass, caplog) -> None:
    make_coordinator(hass)
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    info = await RecorderCheck().async_measure(hass, {})
    assert info.available is False
    assert info.keep_days is None
    records = [r for r in caplog.records if r.name == LOGGER and "Recorder" in r.getMessage()]
    assert len(records) == 1
    assert records[0].levelno == logging.DEBUG
    assert (
        records[0].getMessage() == "HAGHS: Recorder not set up; config audit without recorder data"
    )
