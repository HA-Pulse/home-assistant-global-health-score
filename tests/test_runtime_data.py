"""The coordinator lives on its config entry (``entry.runtime_data``), not in ``hass.data``.

Only the state that must outlive a reload of the entry stays in ``hass.data[DOMAIN]``: the boot time and the
per-entry update first-seen records. A reload gets a new coordinator with the same boot time and records.
"""

from __future__ import annotations

from unittest.mock import patch

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.checks.hardware.psi import Psi
from custom_components.haghs.const import (
    _CONFIG_VERSION,
    DATA_BOOT_TIME,
    DOMAIN,
)
from custom_components.haghs.coordinator import HaghsDataUpdateCoordinator
from custom_components.haghs.memory import Memory
from tests.factories import patch_disk

_PSI = Psi(cpu=0.5, memory=0.5, io=0.5)
SCORE = "sensor.system_ha_global_health_score"


def _entry(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        data={},
        options={},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)
    return entry


def _patches():
    async def _fake_psi(_self: HaghsDataUpdateCoordinator) -> Psi:
        return _PSI

    return (
        patch("custom_components.haghs.checks.hardware.psi.read_psi", return_value=_PSI),
        patch("custom_components.haghs.checks.hardware.async_read_psi", _fake_psi),
        patch_disk(),
    )


async def test_setup_puts_the_coordinator_on_the_entry(hass: HomeAssistant) -> None:
    entry = _entry(hass)
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

    coordinator = getattr(entry, "runtime_data", None)
    assert isinstance(coordinator, HaghsDataUpdateCoordinator)
    assert entry.entry_id not in hass.data[DOMAIN]
    state = hass.states.get(SCORE)
    assert state is not None
    assert state.state == str(coordinator.data["global_score"])


async def test_unload_and_reload_keep_the_shared_state(hass: HomeAssistant) -> None:
    entry = _entry(hass)
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        first = entry.runtime_data
        boot = hass.data[DOMAIN][DATA_BOOT_TIME]
        records = first.memory.updates

        assert await hass.config_entries.async_unload(entry.entry_id)
        await hass.async_block_till_done()
        assert entry.state is ConfigEntryState.NOT_LOADED
        assert not hasattr(entry, "runtime_data")
        assert hass.data[DOMAIN][DATA_BOOT_TIME] == boot
        assert Memory(hass, entry.entry_id).updates is records

        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()

    second = entry.runtime_data
    assert second is not first
    assert second.boot_time == boot
    assert second.memory.updates is records
    assert entry.entry_id not in hass.data[DOMAIN]


async def test_two_entries_have_their_own_coordinator(hass: HomeAssistant) -> None:
    first, second = _entry(hass), _entry(hass)
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_setup(first.entry_id)  # sets up every HAGHS entry
        await hass.async_block_till_done()

    assert first.state is ConfigEntryState.LOADED
    assert second.state is ConfigEntryState.LOADED

    assert first.runtime_data is not second.runtime_data
    assert first.runtime_data.config_entry is first
    assert second.runtime_data.config_entry is second
