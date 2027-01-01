"""Shared factories for the HAGHS test suite.

Deliberately dependency-free (no pytest fixtures, no plugins) so every test
module can import exactly what it needs. New helpers go at the bottom of the
file to keep merges between parallel branches cheap.
"""

from __future__ import annotations

import inspect
from collections import namedtuple
from datetime import timedelta
from typing import Any
from unittest.mock import patch

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import label_registry as lr
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.checks import hardware
from custom_components.haghs.checks.hardware.psi import Psi
from custom_components.haghs.const import (
    _CONFIG_VERSION,
    CONF_BACKUP_OUTSIDE_HA,
    DATA_BOOT_TIME,
    DOMAIN,
)
from tests.one_check import HaghsDataUpdateCoordinator

# An entry in the current format, like every entry Home Assistant has set up. From 2027.1 on Home Assistant opens the
# options only for such an entry.
CURRENT: dict[str, int] = {"version": _CONFIG_VERSION.major, "minor_version": _CONFIG_VERSION.minor}

GB = 1024**3

DiskUsage = namedtuple("DiskUsage", ["total", "used", "free", "percent"])


# Since #254 (v2.6) an instance without any backup source gets the "no backup detected" recommendation, a repair
# and, 14 days later, the backup deduction. Pin tests captured before v2.6 keep their exact comparison with dev by
# setting the switch "backups are made outside Home Assistant" (status user_confirmed: no recommendation, no
# deduction, as an instance without a source before v2.6); tests/test_backup_health_v26*.py test the new behaviour.
BACKUP_CONFIRMED_OPTIONS: dict[str, Any] = {CONF_BACKUP_OUTSIDE_HA: True}
# Backup Health keys (#218, #254) on such an instance: no source, confirmed by the user, no external sensor, no
# missing time. Tests that pin the full attribute set add exactly these.
BACKUP_CONFIRMED_ELSEWHERE: dict[str, Any] = {
    "backup_source": "none",
    "backup_status": "user_confirmed",
    "backup_last_success": None,
    "backup_age_hours": None,
    "backup_max_age_hours": None,
    "rec_backup_unverified": False,
    "backup_missing_since": None,
    "backup_external_last_success": None,
    "backup_external_age_hours": None,
    "backup_external_max_age_hours": None,
}
# #256 (v2.6): the Core lag an ignore label or pattern switched off; C-2: the Core lag of a version skipped in Home
# Assistant. False on every pinned instance (no Core update entity); tests that pin the full attribute set add
# exactly these keys. tests/test_core_lag_ignore_pins.py and tests/test_core_lag_skipped.py test them.
# The two counts of the pauses (v2.7), without one.
NO_PAUSES: dict[str, Any] = {"paused_count": 0, "paused_entity_count": 0}
CORE_LAG_V26_UNSET: dict[str, Any] = {"rec_core_lag_ignored": False, "rec_core_lag_skipped": False}
# The #254 keys alone, unset: for pin tests that replace the backup calculation with a plain _BackupResult.
BACKUP_V26_UNSET: dict[str, Any] = {
    "backup_missing_since": None,
    "backup_external_last_success": None,
    "backup_external_age_hours": None,
    "backup_external_max_age_hours": None,
}


def deduction(source: str, pillar: str, points: float, count: int | None = None) -> dict[str, Any]:
    """One expected `score_deductions` entry, written out so pin tests compare the attribute exactly."""
    return {"source": source, "pillar": pillar, "points": points, "count": count}


def make_coordinator(
    hass: HomeAssistant,
    *,
    data: dict | None = None,
    options: dict | None = None,
    boot_age_minutes: int = 120,
    entry_id: str | None = None,
) -> HaghsDataUpdateCoordinator:
    """Create a coordinator wired to a mock config entry.

    boot_age_minutes backdates the boot baseline so zombie grace windows are
    already elapsed without sleeping in tests. With ``entry_id`` the same HAGHS
    entry is reused across calls, like a Home Assistant restart keeps it (state
    per entry since #217); without it every call is a new entry.
    """
    hass.data.setdefault(DOMAIN, {})[DATA_BOOT_TIME] = dt_util.utcnow() - timedelta(
        minutes=boot_age_minutes
    )
    entry = hass.config_entries.async_get_entry(entry_id) if entry_id else None
    if entry is None:
        kwargs = {"entry_id": entry_id} if entry_id else {}
        entry = MockConfigEntry(domain=DOMAIN, data=data or {}, options=options or {}, **kwargs)
        entry.add_to_hass(hass)
    return HaghsDataUpdateCoordinator(hass, entry)


def patch_psi(**values: float | None) -> Any:
    """Patch the PSI reader.

    Missing keys default to None, so patch_psi() simulates a system without
    any PSI support and patch_psi(cpu=1.0, memory=1.0, io=None) a system with
    CPU/memory PSI but no I/O pressure file.
    """
    psi = Psi(cpu=values.get("cpu"), memory=values.get("memory"), io=values.get("io"))

    async def _fake_read_psi(_hass: HomeAssistant) -> Psi:
        return psi

    return patch.object(hardware, "async_read_psi", _fake_read_psi)


def patch_disk(
    *,
    total: float = 500 * GB,
    free: float = 500 * GB,
    percent: float = 0.0,
) -> Any:
    """Patch psutil.disk_usage."""

    def _fake_disk_usage(_path: str) -> DiskUsage:
        return DiskUsage(total=total, used=total - free, free=free, percent=percent)

    return patch.object(hardware.psutil, "disk_usage", _fake_disk_usage)


# Home Assistant before 2026.11 (the minimum-version CI job, #237): iterating ``devices`` yields ids, ``via_device_id``
# is not a keyword of ``async_get_or_create`` and child devices do not exist yet.
HAS_CHILD_DEVICES = hasattr(dr.DeviceRegistry, "async_get_or_create_child")


def device_entries(dev_reg: dr.DeviceRegistry) -> list[Any]:
    """All device entries, whether the registry iterates entries or ids."""
    entries = (
        dev_reg.async_get(item) if isinstance(item, str) else item for item in dev_reg.devices
    )
    return [entry for entry in entries if entry is not None]


_HAS_VIA_DEVICE_ID = (
    "via_device_id" in inspect.signature(dr.DeviceRegistry.async_get_or_create).parameters
)


def via(parent: dr.DeviceEntry) -> dict[str, Any]:
    """Keyword arguments that link a new device to ``parent`` on every supported Home Assistant version.

    Newer Home Assistant takes ``via_device_id`` (``via_device`` is deprecated there); older versions only know
    ``via_device`` with an identifier of the parent.
    """
    if _HAS_VIA_DEVICE_ID:
        return {"via_device_id": parent.id}
    return {"via_device": next(iter(parent.identifiers))}


def device_check(result: Any) -> tuple[list[str], int]:
    """``(names, count)`` of a dead or empty device check result (``_DeviceList``), compared exactly."""
    return (result.names, result.count)


def make_labels(hass: HomeAssistant, *label_ids: str) -> set[str]:
    """The label ids as a set, each one registered: since Home Assistant 2026.12 the registries refuse a label that
    does not exist. The ids are slugs, so the label gets exactly the id asked for."""
    registry = lr.async_get(hass)
    for label_id in label_ids:
        if registry.async_get_label(label_id) is None:
            assert registry.async_create(label_id).label_id == label_id
    return set(label_ids)


def repairs_flow_manager(hass: HomeAssistant) -> Any:
    """The manager of Home Assistant's repair dialogs: a dict entry before 2026.12, an attribute since."""
    data = hass.data["repairs"]
    return data["flow_manager"] if isinstance(data, dict) else data.flow_manager
