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
from typing import Any

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntry, ConfigEntryChange
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.exceptions import UnsupportedStorageVersionError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.storage import Store
from homeassistant.util.hass_dict import HassKey
from homeassistant.util.json import json_loads

from ..const import CONF_SHOW_PANEL_IN_SIDEBAR, DEFAULT_SHOW_PANEL_IN_SIDEBAR, DOMAIN
from . import api
from .actions import async_remove_action_log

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
FRONTEND_DIR = Path(__file__).parent / "frontend"
# The history's store key (`history.history_key`), here so a deleted entry's history goes without importing the
# package module in the event loop.
HISTORY_STORE_KEY = f"{DOMAIN}.history.{{entry_id}}"
# The history's Store version (`history.py` imports it from here): the fallback removal reads the file with it.
HISTORY_VERSION = 1
HISTORY_MINOR_VERSION = 1


class HistoryStore(Store[dict[str, Any]]):
    """The history file, read alike by the history module and by the removal without it (`history.py` imports it).

    Only a newer major version is not readable here (a downgrade); a later minor version of the same major only adds
    fields, and an older version is converted here (migration through the version).
    """

    async def _async_migrate_func(
        self, old_major_version: int, old_minor_version: int, old_data: dict[str, Any]
    ) -> dict[str, Any]:
        if old_major_version > self.version:
            # Written by a newer HAGHS (a downgrade): not readable here. Home Assistant's Store refuses a newer major
            # before the migration already (UnsupportedStorageVersionError); this only guards a Store without that.
            raise NotImplementedError(f"history version {old_major_version}")
        return old_data  # minor versions only add fields


@dataclass
class _PanelState:
    """Process-wide panel state: one panel for the domain, fed by every loaded entry."""

    static_registered: bool = False
    watching_entries: bool = False  # listens for a HAGHS entry being disabled (once per process)
    commands_registered: bool = False  # the WebSocket commands (once per process)
    registered: bool = False  # the panel at /haghs is HAGHS's own
    registration_warned: bool = (
        False  # a failed registration was logged at warning level (once per process)
    )
    version: str = ""
    icon: str = PANEL_ICON_FALLBACK  # the sidebar icon: the logo once the icon set is loaded
    # entry_id -> show the sidebar item, in setup order
    entries: dict[str, bool] = field(default_factory=dict)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


DATA_PANEL: HassKey[_PanelState] = HassKey(f"{DOMAIN}_panel")
# The history store keys whose removal was reached (`async_remove_history_store`): the fallback never repeats it.
DATA_HISTORY_REMOVAL_REACHED: HassKey[set[str]] = HassKey(f"{DOMAIN}_panel_history_removal_reached")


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
        show_in_sidebar=any(state.entries.values()),
    )
    state.registered = True


@callback
def _async_add_iconset(hass: HomeAssistant, version: str) -> str:
    """Load the HAGHS icon set on every frontend page; the sidebar icon to use.

    Once per process, like the static path it is served from (the files hash in the path keeps browsers from
    mixing versions). It stays loaded when the panel goes: it only registers icons. A frontend without its module
    list (a stripped setup) keeps the Material Design icon.
    """
    try:
        frontend.add_extra_js_url(hass, f"{STATIC_URL}/{version}/{ICONSET_MODULE}")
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
            state.icon = _async_add_iconset(hass, state.version)
        if not state.watching_entries:
            # Disabling sets disabled_by and announces it before the unload. Listening here, and not in the unload,
            # also covers an entry whose last reload failed before it reached the panel.
            async_dispatcher_connect(
                hass, SIGNAL_CONFIG_ENTRY_CHANGED, functools.partial(_async_entry_changed, hass)
            )
            state.watching_entries = True
    options = {**entry.data, **entry.options}
    state.entries[entry.entry_id] = bool(
        options.get(CONF_SHOW_PANEL_IN_SIDEBAR, DEFAULT_SHOW_PANEL_IN_SIDEBAR)
    )
    # A failing registration (e.g. another panel owns /haghs) leaves no page, but the packages (the history) run.
    try:
        _async_register(hass, state)
    except Exception:
        # One warning per process; every further setup or reload of an entry meets the same failure: debug.
        _LOGGER.log(
            logging.DEBUG if state.registration_warned else logging.WARNING,
            "HAGHS panel: The panel could not be registered at /%s; the history keeps recording",
            PANEL_URL_PATH,
            exc_info=True,
        )
        state.registration_warned = True
    await _async_package_hooks(hass, "async_setup_entry", entry)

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
    if not state.registered:  # the registration failed: nothing of HAGHS's at /haghs to update
        return
    # The last entry leaving keeps the page: saving options reloads the entry, and an open /haghs page must not
    # be sent away meanwhile. Without entries the sidebar item hides and the page points to the integration.
    _async_register(hass, state)


async def _async_package_hooks(hass: HomeAssistant, hook: str, *args: object) -> set[str]:
    """Run an optional per-entry hook of every package module that is loaded (imported by the registration).

    Package modules may expose `async_setup_entry(hass, entry)` (after the entry joined the panel, on every setup
    and reload) and `async_remove_entry(hass, entry_id)` (the entry was deleted). Only modules already imported
    are asked (no import in the event loop); a failing hook is logged and never stops the entry or the others.
    Returns the names of the modules whose hook ran without an error.
    """
    done: set[str] = set()
    for name in api.PACKAGE_MODULES:
        module = sys.modules.get(f"{__package__}.{name}")
        function = getattr(module, hook, None) if module is not None else None
        if function is None:
            continue
        try:
            await function(hass, *args)
        except Exception:  # one package's data must not take the entry or the other packages along
            _LOGGER.exception("HAGHS panel: %s of package module %s failed", hook, name)
        else:
            done.add(name)
    return done


async def async_remove_entry_data(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """A deleted entry's panel data (its action log, and what the packages keep, e.g. the history) goes with it.

    Each step on its own: one that fails is logged and never keeps the others' files.
    """
    try:
        await async_remove_action_log(hass, entry.entry_id)
    except Exception:  # a leftover action log must not keep the history file
        _LOGGER.warning(
            "HAGHS panel: The action log of the deleted entry could not be removed", exc_info=True
        )
    key = HISTORY_STORE_KEY.format(entry_id=entry.entry_id)
    reached = hass.data.setdefault(DATA_HISTORY_REMOVAL_REACHED, set())
    reached.discard(key)
    # Each hook in its own try/except (`_async_package_hooks`).
    done = await _async_package_hooks(hass, "async_remove_entry", entry.entry_id)
    # The history module removed or kept its file, or its hook failed in that removal: never tried a second time.
    finished = "history" in done or key in reached
    reached.discard(key)
    if finished:
        return
    # The history module was never imported in this run (the entry's setup failed) or its hook failed before the
    # removal: its file goes anyway, unless this version cannot read it.
    try:
        await _async_remove_history_file(hass, entry.entry_id)
    except Exception:  # never blocks the removal
        _LOGGER.warning(
            "HAGHS panel: The history of the deleted entry could not be removed", exc_info=True
        )
    finally:
        reached.discard(key)


async def _async_remove_history_file(hass: HomeAssistant, entry_id: str) -> None:
    """Remove the history file without the history module (read as the history module reads it)."""
    store = HistoryStore(
        hass,
        HISTORY_VERSION,
        HISTORY_STORE_KEY.format(entry_id=entry_id),
        minor_version=HISTORY_MINOR_VERSION,
    )
    await async_remove_history_store(hass, store)


async def async_remove_history_store(
    hass: HomeAssistant, store: HistoryStore, *, read_only: bool | None = None
) -> None:
    """Remove a deleted entry's history file, unless this version cannot read it (written by a newer HAGHS, no JSON
    object, no valid JSON, a read error): that one stays, like the action log's, and one warning names it.

    `read_only` is the history's own verdict when it read the file in this run; otherwise the file is checked here.
    """
    hass.data.setdefault(DATA_HISTORY_REMOVAL_REACHED, set()).add(store.key)
    error: Exception | None = None
    if read_only is None:
        read_only, error = await _async_history_unreadable(hass, store)
    if read_only:
        _LOGGER.warning(
            "HAGHS: The panel history of the deleted entry could not be read, so it is kept: %s",
            store.path,
            exc_info=error,
        )
        return
    await store.async_remove()


async def _async_history_unreadable(
    hass: HomeAssistant, store: HistoryStore
) -> tuple[bool, Exception | None]:
    """Whether this version cannot read the history file, with the read error to log (none for a newer version or
    damaged content, which need no traceback).

    The raw file is parsed in the executor before the Store reads it: the Store renames a file that is no valid JSON
    to `.corrupt.<time>` and raises a repair issue, which the removal of a deleted entry must never cause.
    """
    try:
        if not await hass.async_add_executor_job(_json_parses, store.path):
            return True, None
        stored = await store.async_load()
    except (NotImplementedError, UnsupportedStorageVersionError):  # written by a newer HAGHS
        return True, None
    except Exception as err:  # a read error
        return True, err
    return stored is not None and not isinstance(stored, dict), None


def _json_parses(path: str) -> bool:
    """Whether the file holds valid JSON, parsed as the Store parses it (a missing file has nothing to read)."""
    try:
        with open(path, "rb") as file:
            json_loads(file.read())
    except FileNotFoundError:
        return True
    except ValueError:  # no valid JSON (a JSON decode error is a ValueError)
        return False
    return True


@callback
def async_entry_removed(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """The last enabled HAGHS entry was deleted: the panel goes with it (a disabled entry shows nothing)."""
    if _other_enabled_entry(hass, entry):
        return
    state = hass.data.get(DATA_PANEL)
    if state is None or not state.registered:
        return
    _async_remove(hass, state)


@callback
def _async_entry_changed(
    hass: HomeAssistant, change: ConfigEntryChange, entry: ConfigEntry
) -> None:
    """A HAGHS entry was disabled: without another enabled entry the panel goes (enabling brings it back)."""
    if (
        entry.domain != DOMAIN
        or change is not ConfigEntryChange.UPDATED
        or entry.disabled_by is None
    ):
        return
    state = hass.data.get(DATA_PANEL)
    if state is None or not state.registered or _other_enabled_entry(hass, entry):
        return
    _async_remove(hass, state)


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
