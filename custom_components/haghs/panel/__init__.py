"""The HAGHS panel: one page at /haghs for administrators.

Removable as a whole: the integration imports this package through a guarded import, so deleting
`panel/` leaves the score sensor untouched. The page reads the score sensor's state and attributes, the
panel config below and the admin-only WebSocket commands of `api.py` (v2.6.0b2: `haghs/panel/snapshot` and the
subscription `haghs/panel/subscribe`, plus the commands of the package modules `api.PACKAGE_MODULES` lists, such as
`options_api.py` with `haghs/options/get` and `haghs/options/set`, the settings, and `actions_api.py`, the
reversible actions). Every write goes through the write layer in `actions.py`; there is no REST endpoint. The page
stays registered while an entry reloads (saving options); only disabling or deleting the last enabled entry takes
it away. The panel is the config panel of the domain (`config_panel_domain`): while it is registered, the gear of a
HAGHS entry opens it instead of the options dialog.
"""

from __future__ import annotations

import asyncio
import functools
import hashlib
import logging
import sys
from dataclasses import dataclass, field
from pathlib import Path

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntry, ConfigEntryChange
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.storage import Store
from homeassistant.util.hass_dict import HassKey

from .. import breaking_changes
from ..const import CONF_SHOW_PANEL_IN_SIDEBAR, DEFAULT_SHOW_PANEL_IN_SIDEBAR, DOMAIN
from . import api
from .action_log import async_remove_action_log
from .actions_restart import async_forget_done

_LOGGER = logging.getLogger(__name__)

PANEL_URL_PATH = "haghs"
PANEL_ELEMENT = "haghs-panel"
PANEL_TITLE = "HAGHS"
# The sidebar shows the HAGHS logo from HAGHS's own icon set (`iconset.js`, loaded on every frontend page like
# HACS's); the Material Design icon stays as the fallback when the frontend's module list is missing.
PANEL_ICON = "haghs:logo"
PANEL_ICON_FALLBACK = "mdi:heart-pulse"
STATIC_URL = "/api/haghs/static"
PANEL_MODULE = "haghs-panel.js"
ICONSET_MODULE = "iconset.js"
# The dashboard card's small loader, also on every page, so Home Assistant offers the card like its own.
CARD_MODULE = "card.js"
FRONTEND_DIR = Path(__file__).parent / "frontend"
# The history's store key (`history.history_key`), here so a deleted entry's history goes without importing the
# package module in the event loop.
HISTORY_STORE_KEY = f"{DOMAIN}.history.{{entry_id}}"


@dataclass
class _PanelState:
    """Process-wide panel state: one panel for the domain, fed by every loaded entry."""

    static_registered: bool = False
    watching_entries: bool = False  # listens for a HAGHS entry being disabled (once per process)
    commands_registered: bool = False  # the WebSocket commands (once per process)
    registered: bool = False  # the panel at /haghs is HAGHS's own
    version: str = ""
    icon: str = PANEL_ICON_FALLBACK  # the sidebar icon: the logo once the icon set is loaded
    # entry_id -> show the sidebar item, in setup order
    entries: dict[str, bool] = field(default_factory=dict)
    # entry_id -> the same, kept while an entry reloads (its item must not blink), until it is disabled or deleted
    sidebar: dict[str, bool] = field(default_factory=dict)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


DATA_PANEL: HassKey[_PanelState] = HassKey(f"{DOMAIN}_panel")


def _files_hash(directory: Path) -> str:
    """First 16 hex digits of a sha256 over every shipped panel file (name and content)."""
    digest = hashlib.sha256()
    for path in sorted(p for p in directory.rglob("*") if p.is_file()):
        digest.update(path.relative_to(directory).as_posix().encode())
        digest.update(b"\0")
        digest.update(path.read_bytes())
    return digest.hexdigest()[:16]


def _score_entity_id(hass: HomeAssistant, entry_id: str) -> str | None:
    """The entity ID of an entry's score sensor (the user may have renamed it)."""
    return er.async_get(hass).async_get_entity_id("sensor", DOMAIN, f"{entry_id}_score")


@callback
def _async_register(hass: HomeAssistant, state: _PanelState) -> None:
    """(Re-)register the panel with the current entries; the sidebar shows it if any entry wants it."""
    entries = []
    # In the order of the integration page, so a reload of one entry never changes which entry opens first.
    rank = {entry.entry_id: n for n, entry in enumerate(hass.config_entries.async_entries(DOMAIN))}
    for entry_id in sorted(state.entries, key=lambda entry_id: rank.get(entry_id, len(rank))):
        config_entry = hass.config_entries.async_get_entry(entry_id)
        entries.append(
            {
                "entry_id": entry_id,
                "title": config_entry.title if config_entry else "",
                "entity_id": _score_entity_id(hass, entry_id),
            }
        )
    frontend.async_register_built_in_panel(
        hass,
        component_name="custom",
        sidebar_title=PANEL_TITLE,
        sidebar_icon=state.icon,
        frontend_url_path=PANEL_URL_PATH,
        config={
            "_panel_custom": {
                "name": PANEL_ELEMENT,
                "embed_iframe": False,
                "trust_external": False,
                "module_url": f"{STATIC_URL}/{state.version}/{PANEL_MODULE}",
            },
            "entries": entries,
        },
        require_admin=True,
        # The gear on a HAGHS entry opens the panel (`/haghs?config_entry=<id>`) instead of the options dialog; only
        # while this registration stands (without it the gear opens the options flow as before; HA's frontend also
        # keeps the options dialog for an entry with a setup problem).
        config_panel_domain=DOMAIN,
        # The first registration never takes over a panel someone else put at /haghs (it raises instead).
        update=state.registered,
        show_in_sidebar=any(state.sidebar.values()),
    )
    state.registered = True


@callback
def _async_add_modules(hass: HomeAssistant, version: str) -> str:
    """Load the HAGHS icon set and the dashboard card on every frontend page; the sidebar icon to use.

    Once per process, like the static path it is served from (the files hash in the path keeps browsers from
    mixing versions). They stay loaded when the panel goes: they only register icons and a card. A frontend without
    its module list (a stripped setup) keeps the Material Design icon and has no card.
    """
    try:
        for module in (ICONSET_MODULE, CARD_MODULE):
            frontend.add_extra_js_url(hass, f"{STATIC_URL}/{version}/{module}")
    except KeyError:  # no frontend module list: nothing would load the icon set
        return PANEL_ICON_FALLBACK
    return PANEL_ICON


async def async_setup_panel(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Add this entry to the panel; the first entry registers the static files and the panel.

    Home Assistant always loads `frontend` and `http`; without them (a stripped test setup) there is
    nothing to show the panel in, so the entry skips it.
    """
    if hass.http is None or "frontend" not in hass.config.components:
        return
    await breaking_changes.async_load(hass)
    state = hass.data.setdefault(DATA_PANEL, _PanelState())
    async with state.lock:  # entries set up at the same time register the static path once
        if not state.commands_registered:
            # First: the commands need no static file, so a failing static path never takes them along. Set before
            # the registration: once per process, also when something in it fails (no retry on every entry setup).
            # A cancelled setup (timeout, shutdown) is no failure: the next setup registers again (registering a
            # command twice only replaces it), so the package commands are not lost until a restart.
            state.commands_registered = True
            try:
                await api.async_register_commands(hass)
            except asyncio.CancelledError:
                state.commands_registered = False
                raise
        if not state.static_registered:
            # HA cannot take a static route back, so it is registered once per process. The files hash is part
            # of the path, so the relative imports of the entry module are versioned too: after an update the
            # browser never mixes a new module with cached old ones (the files are cached for a month).
            state.version = await hass.async_add_executor_job(_files_hash, FRONTEND_DIR)
            await hass.http.async_register_static_paths(
                [
                    StaticPathConfig(
                        f"{STATIC_URL}/{state.version}", str(FRONTEND_DIR), cache_headers=True
                    )
                ]
            )
            state.static_registered = True
            state.icon = _async_add_modules(hass, state.version)
        if not state.watching_entries:
            # Disabling sets disabled_by and announces it before the unload. Listening here, and not in the unload,
            # also covers an entry whose last reload failed before it reached the panel.
            async_dispatcher_connect(
                hass, SIGNAL_CONFIG_ENTRY_CHANGED, functools.partial(_async_entry_changed, hass)
            )
            state.watching_entries = True
    options = {**entry.data, **entry.options}
    state.entries[entry.entry_id] = state.sidebar[entry.entry_id] = bool(
        options.get(CONF_SHOW_PANEL_IN_SIDEBAR, DEFAULT_SHOW_PANEL_IN_SIDEBAR)
    )
    _async_register(hass, state)
    await _async_package_hooks(hass, "async_setup_entry", entry)
    await async_forget_done(hass, entry.entry_id)

    @callback
    def _async_entity_renamed(event: Event[er.EventEntityRegistryUpdatedData]) -> None:
        """Follow a renamed score sensor so the panel keeps finding it."""
        if entry.entry_id in state.entries and state.registered:
            _async_register(hass, state)

    @callback
    def _is_own_rename(event_data: er.EventEntityRegistryUpdatedData) -> bool:
        """Only an entity ID change of this entry's score sensor."""
        if event_data["action"] != "update" or "entity_id" not in event_data["changes"]:
            return False
        registry_entry = er.async_get(hass).async_get(event_data["entity_id"])
        return (
            registry_entry is not None
            and registry_entry.platform == DOMAIN
            and registry_entry.unique_id == f"{entry.entry_id}_score"
        )

    entry.async_on_unload(
        hass.bus.async_listen(
            er.EVENT_ENTITY_REGISTRY_UPDATED, _async_entity_renamed, event_filter=_is_own_rename
        )
    )


@callback
def async_unload_panel(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove this entry from the panel; the page stays until the last enabled entry is deleted or disabled."""
    state = hass.data.get(DATA_PANEL)
    if state is None or state.entries.pop(entry.entry_id, None) is None:
        return
    if (
        entry.disabled_by is not None
    ):  # Home Assistant 2026.6 does not announce it (_async_entry_changed)
        state.sidebar.pop(entry.entry_id, None)
    if not state.registered:  # the registration failed: nothing of HAGHS's at /haghs to update
        return
    # The last entry leaving keeps the page: saving options reloads the entry, and an open /haghs page must not
    # be sent away meanwhile. Without entries the page points to the integration.
    _async_register(hass, state)


async def _async_package_hooks(hass: HomeAssistant, hook: str, *args: object) -> None:
    """Run an optional per-entry hook of every package module that is loaded (imported by the registration).

    Package modules may expose `async_setup_entry(hass, entry)` (after the entry joined the panel, on every setup
    and reload) and `async_remove_entry(hass, entry_id)` (the entry was deleted). Only modules already imported
    are asked (no import in the event loop); a failing hook is logged and never stops the entry or the others.
    """
    for name in api.PACKAGE_MODULES:
        module = sys.modules.get(f"{__package__}.{name}")
        function = getattr(module, hook, None) if module is not None else None
        if function is None:
            continue
        try:
            await function(hass, *args)
        except Exception:  # one package's data must not take the entry or the other packages along
            _LOGGER.exception("HAGHS panel: %s of package module %s failed", hook, name)


async def async_remove_entry_data(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """A deleted entry's panel data (its action log, and what the packages keep, e.g. the history) goes with it."""
    await async_remove_action_log(hass, entry.entry_id)
    await _async_package_hooks(hass, "async_remove_entry", entry.entry_id)
    # The history module may never have been imported in this run (the entry's setup failed, or the panel did not
    # register): its file goes anyway, like the action log's (a file already removed by the hook is no error).
    await Store(hass, 1, HISTORY_STORE_KEY.format(entry_id=entry.entry_id)).async_remove()


@callback
def async_entry_removed(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """A HAGHS entry was deleted: with the last enabled one the panel goes (a disabled entry shows nothing)."""
    state = hass.data.get(DATA_PANEL)
    if state is None:
        return
    state.sidebar.pop(entry.entry_id, None)
    if not state.registered:
        return
    if _other_enabled_entry(hass, entry):
        _async_register(hass, state)
    else:
        _async_remove(hass, state)


@callback
def _async_entry_changed(
    hass: HomeAssistant, change: ConfigEntryChange, entry: ConfigEntry
) -> None:
    """A HAGHS entry was disabled: it goes like a deleted one (enabling brings it back)."""
    if (
        entry.domain == DOMAIN
        and change is ConfigEntryChange.UPDATED
        and entry.disabled_by is not None
    ):
        async_entry_removed(hass, entry)


def _other_enabled_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Another HAGHS entry that is not disabled; enabling a disabled one sets the panel up again."""
    return any(
        other.entry_id != entry.entry_id and other.disabled_by is None
        for other in hass.config_entries.async_entries(DOMAIN)
    )


@callback
def _async_remove(hass: HomeAssistant, state: _PanelState) -> None:
    frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)
    state.registered = False
