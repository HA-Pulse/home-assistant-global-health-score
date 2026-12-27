"""The sidebar item shows the HAGHS logo from HAGHS's own icon set (iconset.js), like HACS's.

The icon set is a frontend module Home Assistant loads on every page (`frontend.add_extra_js_url`); it is served from
the panel's versioned static path and added once per process. Without the frontend's module list the sidebar keeps
the Material Design icon. The module itself is covered by `tests/js/panel-icons.test.mjs`.
"""

from __future__ import annotations

import logging
from unittest.mock import Mock

import pytest
from homeassistant.components import frontend
from homeassistant.core import HomeAssistant

from custom_components.haghs import panel
from tests.test_panel import FRONTEND, _entry, _panel, _setup, _web


def _module_list(hass: HomeAssistant) -> Mock:
    """The frontend's list of extra modules, as `frontend` sets it up; the mock sees every change."""
    changed = Mock(return_value=None)
    hass.data[frontend.DATA_EXTRA_MODULE_URL] = frontend.UrlManager(changed, [])
    return changed


async def test_the_sidebar_shows_the_logo_of_the_own_icon_set(hass: HomeAssistant) -> None:
    _web(hass)
    changed = _module_list(hass)
    await _setup(hass, _entry(hass))

    base = f"/api/haghs/static/{panel._files_hash(FRONTEND)}"
    urls = [f"{base}/iconset.js", f"{base}/card.js"]  # the icon set and the dashboard card's loader
    registered = _panel(hass)
    assert registered is not None
    assert registered["icon"] == "haghs:logo"
    assert hass.data[frontend.DATA_EXTRA_MODULE_URL].urls == frozenset(urls)
    assert [call.args for call in changed.call_args_list] == [("added", url) for url in urls]
    # served by the panel's static path (the whole frontend folder)
    assert (FRONTEND / "iconset.js").is_file()
    assert (FRONTEND / "card.js").is_file()


async def test_the_icon_set_is_added_once_per_process(hass: HomeAssistant) -> None:
    _web(hass)
    changed = _module_list(hass)
    first = _entry(hass, title="Home")
    await _setup(hass, first)
    await _setup(hass, _entry(hass, title="Cabin"))
    assert await hass.config_entries.async_reload(first.entry_id)
    await hass.async_block_till_done()

    assert changed.call_count == 2
    assert len(hass.data[frontend.DATA_EXTRA_MODULE_URL].urls) == 2
    registered = _panel(hass)
    assert registered is not None
    assert registered["icon"] == "haghs:logo"


async def test_the_icon_set_stays_when_the_panel_goes(hass: HomeAssistant) -> None:
    """It only registers icons; Home Assistant cannot take the static path back either."""
    _web(hass)
    changed = _module_list(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert _panel(hass) is None
    assert len(hass.data[frontend.DATA_EXTRA_MODULE_URL].urls) == 2
    assert [call.args[0] for call in changed.call_args_list] == ["added", "added"]


async def test_without_the_frontend_module_list_the_sidebar_keeps_the_material_icon(
    hass: HomeAssistant, caplog: pytest.LogCaptureFixture
) -> None:
    _web(hass)
    assert frontend.DATA_EXTRA_MODULE_URL not in hass.data
    with caplog.at_level(logging.DEBUG, logger="custom_components.haghs.panel"):
        await _setup(hass, _entry(hass))

    registered = _panel(hass)
    assert registered is not None
    assert registered["icon"] == "mdi:heart-pulse"
    assert [
        r.getMessage() for r in caplog.records if r.name.startswith("custom_components.haghs.panel")
    ] == []
