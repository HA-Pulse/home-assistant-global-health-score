"""The HAGHS integration."""

from __future__ import annotations

import importlib
import logging
from types import ModuleType
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import (
    issue_registry as ir,
)
from homeassistant.helpers import (
    label_registry as lr,
)
from homeassistant.helpers.storage import Store

from .const import (
    _CONFIG_VERSION,
    BACKUP_MISSING_STORE_VERSION,
    CONF_IGNORE_LABEL,
    CONF_IGNORE_LABELS,
    DATA_BACKUP_MISSING_LOADED,
    DATA_BACKUP_MISSING_SAVE_BLOCKED,
    DATA_BACKUP_MISSING_SINCE,
    DATA_BACKUP_MISSING_STORE,
    DATA_BACKUP_MISSING_UNREADABLE,
    DATA_OUTAGES,
    DATA_UPDATE_FIRST_SEEN_STORE,
    DOMAIN,
    UPDATE_FIRST_SEEN_LEGACY_STORE_KEY,
    UPDATE_FIRST_SEEN_STORE_VERSION,
    IssueIds,
    VersionInformation,
    backup_missing_store_key,
    entry_issue_id,
    entry_store_key,
)
from .coordinator import (
    HaghsConfigEntry,
    HaghsDataUpdateCoordinator,
    async_report_unreadable_first_seen_store,
)
from .outages import Outages
from .pauses import PAUSES_STORE_VERSION, pauses_store_key

_LOGGER = logging.getLogger(__name__)

PLATFORMS: list[str] = ["sensor"]


def _load_panel() -> ModuleType | None:
    """The panel package, or None: the score sensor works as before without it.

    The panel is removable like a module, so a missing package is expected (debug). Any other import
    error (an HA frontend API the panel imports moved) logs one warning instead of hiding the panel.
    """
    try:
        return importlib.import_module(".panel", __package__)
    except Exception as err:  # whatever the panel raises on import, the score sensor still loads
        if isinstance(err, ModuleNotFoundError) and err.name == f"{__package__}.panel":
            _LOGGER.debug("HAGHS: The panel package is not installed")
        else:
            _LOGGER.warning("HAGHS: Could not load the HAGHS panel", exc_info=True)
        return None


panel = _load_panel()


async def async_setup_entry(hass: HomeAssistant, entry: HaghsConfigEntry) -> bool:
    """Set up HAGHS from a config entry."""

    # HAGHS 2.4 kept one CPU/RAM repair for every entry; each entry now syncs its own (#217).
    ir.async_delete_issue(hass, DOMAIN, IssueIds.FALLBACK_MISSING)

    coordinator = HaghsDataUpdateCoordinator(hass, entry)
    await coordinator.async_config_entry_first_refresh()

    # The coordinator lives on the entry; HA drops runtime_data when the entry unloads. Only the
    # state that must outlive a reload (boot time, update first-seen times) stays in hass.data.
    entry.runtime_data = coordinator

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    entry.async_on_unload(coordinator.async_track_conditional_entity())
    entry.async_on_unload(entry.add_update_listener(_async_update_options))
    await _async_setup_panel(hass, entry)
    return True


async def _async_setup_panel(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Add the entry to the HAGHS panel; a failure never blocks the score sensor."""
    if panel is None:  # the panel package was removed
        return
    # Before the setup, so a setup that fails halfway still takes its entry out of the panel on unload.
    entry.async_on_unload(lambda: panel.async_unload_panel(hass, entry))
    try:
        await panel.async_setup_panel(hass, entry)
    except Exception:
        _LOGGER.warning("HAGHS: Could not register the HAGHS panel", exc_info=True)


async def _async_update_options(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Reload the integration when options change."""
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: HaghsConfigEntry) -> bool:
    """Unload a config entry; a disabled entry drops its two backup repairs (#254).

    A reload (options saved) keeps the repair, the new coordinator syncs it.
    """
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded and entry.disabled_by is not None:
        for issue in (IssueIds.BACKUP_MISSING, IssueIds.BACKUP_MISSING_UNREADABLE):
            ir.async_delete_issue(hass, DOMAIN, entry_issue_id(issue, entry.entry_id))
    return unloaded


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove the repairs of a deleted HAGHS entry; the other entries keep theirs (#217)."""
    if panel is not None:
        panel.async_entry_removed(hass, entry)
        try:
            await panel.async_remove_entry_data(hass, entry)
        except Exception:  # a leftover log file must never block the removal
            _LOGGER.warning("HAGHS: Could not remove the panel action log", exc_info=True)
    for issue in IssueIds:
        ir.async_delete_issue(hass, DOMAIN, entry_issue_id(issue, entry.entry_id))
    # What the deleted entry kept in .storage: its pauses and its update first-seen times (the store the coordinator
    # used, so a write it still had waiting is dropped too).
    first_seen = hass.data.get(DOMAIN, {}).get(DATA_UPDATE_FIRST_SEEN_STORE, {})
    for leftover in (
        Store(hass, PAUSES_STORE_VERSION, pauses_store_key(entry.entry_id)),
        first_seen.pop(entry.entry_id, None)
        or Store(hass, UPDATE_FIRST_SEEN_STORE_VERSION, entry_store_key(entry.entry_id)),
    ):
        try:
            await leftover.async_remove()
        except OSError:  # a leftover file must never block the removal
            _LOGGER.warning("HAGHS: Could not remove %s", leftover.path, exc_info=True)
    outages = hass.data.get(DOMAIN, {}).get(DATA_OUTAGES, {}).pop(entry.entry_id, None)
    try:
        await (outages or Outages(hass, entry.entry_id)).async_remove()
    except OSError:
        _LOGGER.warning("HAGHS: Could not remove the outages of a deleted entry", exc_info=True)
    # The "no backup detected" time of the deleted entry (#254); a later entry starts its own.
    stores = hass.data.get(DOMAIN, {}).get(DATA_BACKUP_MISSING_STORE, {})
    store = stores.pop(entry.entry_id, None) or Store(
        hass, BACKUP_MISSING_STORE_VERSION, backup_missing_store_key(entry.entry_id)
    )
    await store.async_remove()
    domain_data = hass.data.get(DOMAIN, {})
    domain_data.get(DATA_BACKUP_MISSING_SINCE, {}).pop(entry.entry_id, None)
    domain_data.get(DATA_BACKUP_MISSING_LOADED, {}).pop(entry.entry_id, None)
    domain_data.get(DATA_BACKUP_MISSING_SAVE_BLOCKED, set()).discard(entry.entry_id)
    domain_data.get(DATA_BACKUP_MISSING_UNREADABLE, set()).discard(entry.entry_id)


async def async_migrate_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Migrate old entry to the current _CONFIG_VERSION.

    Migration steps so far:
      <= (3, 2): convert legacy text ignore-label values into label IDs.
      <= (3, 3): convert the single CONF_IGNORE_LABEL into the new
                 CONF_IGNORE_LABELS list (one-element list when the legacy
                 key holds a value, removed entirely when empty).
      <= (3, 4): copy the update first-seen times HAGHS 2.4 kept for every
                 entry into this entry's own store (#217), so running 7-day
                 windows go on. Entries created later never read the old store.
      (3, 5):    current version.
    """
    entry_version = VersionInformation(major=entry.version, minor=entry.minor_version)

    if entry_version >= _CONFIG_VERSION:
        return True

    _LOGGER.info("Migrating HAGHS configuration from version %s", entry_version)

    data = dict(entry.data)
    options = dict(entry.options)

    label_change_version = VersionInformation(major=3, minor=2)
    if entry_version <= label_change_version:
        if lr.DATA_REGISTRY not in hass.data:
            await lr.async_load(hass)

        label_registry = lr.async_get(hass)
        _migrate_ignore_label_value(label_registry, data)
        _migrate_ignore_label_value(label_registry, options)

    labels_list_version = VersionInformation(major=3, minor=3)
    if entry_version <= labels_list_version:
        _migrate_label_to_labels(data)
        _migrate_label_to_labels(options)

    per_entry_state_version = VersionInformation(major=3, minor=4)
    if entry_version <= per_entry_state_version:
        await _async_copy_shared_first_seen(hass, entry)

    hass.config_entries.async_update_entry(
        entry,
        data=data,
        options=options,
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )

    _LOGGER.info("HAGHS migrated to version %s", _CONFIG_VERSION)
    return True


async def _async_copy_shared_first_seen(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Give an existing entry its own copy of the first-seen store HAGHS 2.4 shared (#217).

    The old file is only read, never changed. An unreadable old file is reported like an
    unreadable own store (warning, a kept copy, the entry's repair); the migration never fails.
    """
    own: Store[Any] = Store(hass, UPDATE_FIRST_SEEN_STORE_VERSION, entry_store_key(entry.entry_id))
    try:
        if await own.async_load() is not None:
            return
    except Exception:
        # An own store exists but is unreadable: never copy over it. The coordinator reads it
        # again on its first load and reports it (warning, kept copy, the entry's repair).
        _LOGGER.debug(
            "HAGHS: Own update first-seen store unreadable, nothing copied", exc_info=True
        )
        return
    shared: Store[Any] = Store(
        hass, UPDATE_FIRST_SEEN_STORE_VERSION, UPDATE_FIRST_SEEN_LEGACY_STORE_KEY
    )
    try:
        data = await shared.async_load()
    except Exception as err:
        await async_report_unreadable_first_seen_store(hass, entry.entry_id, shared.path, err)
        return
    if data is None:
        return
    try:
        await own.async_save(data)
    except Exception:
        _LOGGER.warning(
            "HAGHS: Could not copy the stored update first-seen times for this entry; pending"
            " updates start a new 7-day window",
            exc_info=True,
        )


def _migrate_label_to_labels(config: dict[str, Any]) -> bool:
    """Promote a single CONF_IGNORE_LABEL value into the CONF_IGNORE_LABELS list.

    Idempotent: if the legacy key is absent the function is a no-op. If both
    keys coexist (should not happen, but defensive), the legacy value is
    merged into the list without duplicating.
    """
    legacy = config.pop(CONF_IGNORE_LABEL, None)
    if not legacy:
        return False

    existing = config.get(CONF_IGNORE_LABELS, [])
    if legacy in existing:
        return True

    config[CONF_IGNORE_LABELS] = [legacy, *existing]
    return True


def _migrate_ignore_label_value(
    label_registry: lr.LabelRegistry,
    config: dict[str, Any],
) -> bool:
    """Convert legacy text ignore label value into a label ID."""
    label_value = config.get(CONF_IGNORE_LABEL, None)

    if not label_value:
        return True

    # Idempotency guard: value is already a label ID — nothing to migrate.
    # Without this, a future _CONFIG_VERSION bump would re-run this block on
    # already-migrated entries, fail the name lookup, and create a new label
    # whose name equals the existing label's ID.
    if label_registry.async_get_label(label_value) is not None:
        return True

    if label := label_registry.async_get_label_by_name(label_value):
        config[CONF_IGNORE_LABEL] = label.label_id
        return True

    try:
        created = label_registry.async_create(label_value)
    except ValueError:
        # Handle races/case-normalization collisions.
        if label := label_registry.async_get_label_by_name(label_value):
            config[CONF_IGNORE_LABEL] = label.label_id
            return True
        _LOGGER.warning(
            "HAGHS: Could not migrate ignore label '%s', clearing the value",
            label_value,
        )
        config.pop(CONF_IGNORE_LABEL, None)
        return True

    config[CONF_IGNORE_LABEL] = created.label_id
    _LOGGER.debug(
        "HAGHS: Created label '%s' during migration (id=%s)",
        label_value,
        created.label_id,
    )
    return True
