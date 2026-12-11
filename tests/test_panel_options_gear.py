"""The gear on a HAGHS entry (SPEC item 8): `config_panel_domain` only while HAGHS's panel is registered.

Home Assistant's frontend links the gear to `/<url_path>?config_entry=<entry_id>` of the panel whose
`config_panel_domain` is the entry's domain, and opens the options flow when there is none (and, in its own
rule, for an entry with a setup problem: `ha-config-entry-row.ts`, frontend 20260527).
"""

from __future__ import annotations

from unittest.mock import patch

from homeassistant.components import frontend
from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import HomeAssistant

from custom_components.haghs import panel
from custom_components.haghs.const import CONF_SHOW_PANEL_IN_SIDEBAR, DOMAIN
from tests.test_panel import _entry, _panel, _patches, _setup, _web


def _config_panels(hass: HomeAssistant) -> list[str]:
    """The URL paths of every panel that configures HAGHS entries (what the gear would open)."""
    return [
        url_path
        for url_path, registered in hass.data.get(frontend.DATA_PANELS, {}).items()
        if registered.config_panel_domain == DOMAIN
    ]


async def test_the_registered_panel_configures_haghs_entries(hass: HomeAssistant) -> None:
    _web(hass)
    await _setup(hass, _entry(hass))
    assert (_panel(hass) or {}).get("config_panel_domain") == DOMAIN
    assert _config_panels(hass) == [panel.PANEL_URL_PATH]


async def test_the_gear_follows_every_re_registration(hass: HomeAssistant) -> None:
    """Out of the sidebar, a second entry, a reload: the panel stays the config panel."""
    _web(hass)
    first = _entry(hass, **{CONF_SHOW_PANEL_IN_SIDEBAR: False})
    await _setup(hass, first)
    await _setup(hass, _entry(hass, "Cabin"))
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_reload(first.entry_id)
        await hass.async_block_till_done()
    assert (_panel(hass) or {}).get("config_panel_domain") == DOMAIN


async def test_without_a_registered_panel_the_gear_opens_the_options_flow(
    hass: HomeAssistant,
) -> None:
    http = _web(hass)
    http.async_register_static_paths.side_effect = RuntimeError("boom")
    await _setup(hass, _entry(hass))
    assert _panel(hass) is None
    assert _config_panels(hass) == []


async def test_a_failed_registration_sets_no_config_panel(hass: HomeAssistant) -> None:
    _web(hass)
    with patch.object(
        frontend, "async_register_built_in_panel", side_effect=ValueError("frontend")
    ):
        await _setup(hass, _entry(hass))
    assert _config_panels(hass) == []


async def test_a_panel_someone_else_put_at_haghs_does_not_take_the_gear(
    hass: HomeAssistant,
) -> None:
    _web(hass)
    frontend.async_register_built_in_panel(
        hass, "iframe", "Other", "mdi:web", frontend_url_path="haghs", config={"url": "/x"}
    )
    await _setup(hass, _entry(hass))
    assert (_panel(hass) or {}).get("component_name") == "iframe"
    assert _config_panels(hass) == []


async def test_the_gear_goes_back_to_the_options_flow_with_the_panel(hass: HomeAssistant) -> None:
    _web(hass)
    entry = _entry(hass)
    await _setup(hass, entry)
    assert _config_panels(hass) == [panel.PANEL_URL_PATH]
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        assert await hass.config_entries.async_set_disabled_by(
            entry.entry_id, ConfigEntryDisabler.USER
        )
        await hass.async_block_till_done()
    assert _config_panels(hass) == []


async def test_without_the_panel_package_no_config_panel(hass: HomeAssistant) -> None:
    import custom_components.haghs as haghs_init

    _web(hass)
    with patch.object(haghs_init, "panel", None):
        await _setup(hass, _entry(hass))
    assert _config_panels(hass) == []
