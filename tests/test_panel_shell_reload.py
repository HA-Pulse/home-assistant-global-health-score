"""The panel survives a reload of its entry (P2, SPEC item 8): saving options reloads the entry, and the open
/haghs page must stay registered meanwhile. Only disabling or deleting the last enabled entry takes it away (those
cases are pinned in tests/test_panel.py)."""

from __future__ import annotations

from typing import Any
from unittest.mock import Mock, patch

from homeassistant.components import frontend
from homeassistant.config_entries import SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from custom_components.haghs import panel
from custom_components.haghs.const import CONF_SHOW_PANEL_IN_SIDEBAR
from tests.test_panel import _entry, _panel, _patches, _setup, _web


async def _reload(hass: HomeAssistant, entry_id: str) -> None:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_reload(entry_id)
        await hass.async_block_till_done()


def _watch_registration(hass: HomeAssistant, entry_id: str) -> list[tuple[ConfigEntryState, bool]]:
    """Records, at every state change of the entry, whether /haghs is still a registered panel."""
    seen: list[tuple[ConfigEntryState, bool]] = []

    @callback
    def _changed(_change: Any, entry: Any) -> None:
        if entry.entry_id == entry_id:
            seen.append((entry.state, _panel(hass) is not None))

    async_dispatcher_connect(hass, SIGNAL_CONFIG_ENTRY_CHANGED, _changed)
    return seen


async def test_a_reload_never_removes_the_panel(hass: HomeAssistant) -> None:
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    before = _panel(hass)
    seen = _watch_registration(hass, entry.entry_id)
    remove = Mock(wraps=frontend.async_remove_panel)
    with patch.object(panel.frontend, "async_remove_panel", remove):
        await _reload(hass, entry.entry_id)
    remove.assert_not_called()
    assert [state for state, _registered in seen] == [
        ConfigEntryState.UNLOAD_IN_PROGRESS,
        ConfigEntryState.NOT_LOADED,
        ConfigEntryState.SETUP_IN_PROGRESS,
        ConfigEntryState.LOADED,
    ]
    assert all(registered for _state, registered in seen)
    assert _panel(hass) == before
    assert hass.data[panel.DATA_PANEL].registered is True


async def test_saving_options_keeps_the_panel_and_follows_the_sidebar_option(
    hass: HomeAssistant,
) -> None:
    """The options flow's save fires the update listener, which reloads the entry."""
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    remove = Mock(wraps=frontend.async_remove_panel)
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk, patch.object(panel.frontend, "async_remove_panel", remove):
        hass.config_entries.async_update_entry(
            entry, options={**entry.options, CONF_SHOW_PANEL_IN_SIDEBAR: False}
        )
        await hass.async_block_till_done()
    remove.assert_not_called()
    assert entry.state is ConfigEntryState.LOADED
    registered = _panel(hass)
    assert registered is not None
    assert registered["show_in_sidebar"] is False
    assert [e["entry_id"] for e in registered["config"]["entries"]] == [entry.entry_id]


async def test_the_page_keeps_its_module_url_across_reloads(hass: HomeAssistant) -> None:
    """The open page keeps its module: the shipped files did not change, so neither does the URL."""
    http = _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    module_url = _panel(hass)["config"]["_panel_custom"]["module_url"]
    await _reload(hass, entry.entry_id)
    await _reload(hass, entry.entry_id)
    assert _panel(hass)["config"]["_panel_custom"]["module_url"] == module_url
    http.async_register_static_paths.assert_called_once()


async def test_a_reload_that_fails_keeps_the_panel_for_the_other_entry(
    hass: HomeAssistant,
) -> None:
    _web(hass)
    first = _entry(hass, title="Home")
    await _setup(hass, first)
    second = _entry(hass, title="Cabin")
    await _setup(hass, second)
    with patch(
        "custom_components.haghs.HaghsDataUpdateCoordinator.async_config_entry_first_refresh",
        Mock(side_effect=RuntimeError("broken")),
    ):
        await hass.config_entries.async_reload(first.entry_id)
        await hass.async_block_till_done()
    assert first.state is ConfigEntryState.SETUP_ERROR
    registered = _panel(hass)
    assert registered is not None
    assert [e["title"] for e in registered["config"]["entries"]] == ["Cabin"]


async def test_a_reload_that_fails_keeps_the_page_for_the_last_entry(
    hass: HomeAssistant,
) -> None:
    """The page stays (it says the entry is not loaded) until the user disables or deletes the entry."""
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    with patch(
        "custom_components.haghs.HaghsDataUpdateCoordinator.async_config_entry_first_refresh",
        Mock(side_effect=RuntimeError("broken")),
    ):
        await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_ERROR
    registered = _panel(hass)
    assert registered is not None
    assert registered["config"]["entries"] == []
