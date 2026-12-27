"""The machine: processor, memory, input and output, free disk space and power.

Processor and memory come from Linux's pressure stall information (PSI, how long tasks had to wait) or, without it, from
sensors the user selected (how busy they are). The two scales differ, so each has its own steps (`steps.py`). What
nobody measures is left out of the average, never counted as 0 % load (#123).

A backup copies large files, so something waits for the disk all the time, on a fast one too. That is no sign of a bad
disk: while Home Assistant makes a backup, waiting for the disk costs nothing (v2.7, `_backup_running`).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, ClassVar

import psutil
from homeassistant.core import HomeAssistant

from ...const import (
    BACKUP_PLATFORM,
    CONF_CPU_SENSOR,
    CONF_RAM_SENSOR,
    CONF_STORAGE_TYPE,
    CPU_RAM_SOURCE_NONE,
    CPU_RAM_SOURCE_PARTIAL,
    CPU_RAM_SOURCE_PSI,
    CPU_RAM_SOURCE_SENSORS,
    DEFAULT_STORAGE_TYPE,
    STORAGE_TYPES,
    IssueIds,
)
from ...options import OptionSpec, Settings, dropdown, sensor
from ...scoring import Component, Term
from ...system import System
from ..base import Advice, Attribute, Check, Context, OwnRepair, Report, Source, Tile
from . import steps
from .psi import Psi, async_read_psi

_LOGGER = logging.getLogger(__name__)

CPU_SENSOR = OptionSpec(
    CONF_CPU_SENSOR, "measurement", sensor, order=10, nullable=True, in_setup=True
)
RAM_SENSOR = OptionSpec(
    CONF_RAM_SENSOR, "measurement", sensor, order=20, nullable=True, in_setup=True
)
STORAGE = OptionSpec(
    CONF_STORAGE_TYPE,
    "measurement",
    dropdown(STORAGE_TYPES, CONF_STORAGE_TYPE),
    order=30,
    default=DEFAULT_STORAGE_TYPE,
    required=True,
    in_setup=True,
)

POWER_SENSOR = "binary_sensor.rpi_power_status"
POWER_PENALTY = 20

# States of Home Assistant's backup sensor while it writes one.
BACKUP_RUNS = ("create_backup", "receive_backup", "restore_backup")
# The kernel's value covers the last 10 seconds, and what was written still goes to the disk for a moment.
BACKUP_AFTER = timedelta(minutes=1)
# One that hangs hides the disk no longer than this.
BACKUP_AT_MOST = timedelta(hours=6)


@dataclass(frozen=True)
class Disk:
    total: int = 0
    free: int = 0


@dataclass(frozen=True)
class Measured:
    psi: Psi
    # None: the disk could not be read; it counts as healthy then.
    disk: Disk | None


@dataclass(frozen=True)
class Load:
    """The load of one component in percent; None: nobody measures it. ``psi``: waiting time, else how busy it is."""

    percent: float | None = None
    psi: bool = False


@dataclass(frozen=True)
class Hardware:
    cpu: Load = Load()
    ram: Load = Load()
    io: Load = Load()
    disk: Disk | None = None
    # Home Assistant makes a backup, or did until a moment ago.
    backup: bool = False
    # None: Home Assistant has no sensor for it.
    power_low: bool | None = None
    psi_available: bool = False
    # The machine was looked at, so what is missing is not measured (instead of: the pillar failed).
    looked: bool = False

    @property
    def cpu_ram_source(self) -> str | None:
        if not self.looked:
            return None
        if self.psi_available:
            return CPU_RAM_SOURCE_PSI
        measured = [load.percent is not None for load in (self.cpu, self.ram)]
        if all(measured):
            return CPU_RAM_SOURCE_SENSORS
        return CPU_RAM_SOURCE_PARTIAL if any(measured) else CPU_RAM_SOURCE_NONE


class HardwareCheck(Check[Hardware]):
    name = "hardware"
    pillar = "hardware"
    sources = (
        Source("cpu", fix="/config/hardware", volatile=True, averaged=True),
        Source("ram", fix="/config/hardware", volatile=True, averaged=True),
        Source("io", fix="/config/hardware", volatile=True, averaged=True),
        Source("disk", fix="/config/storage", averaged=True, serious=True),
        Source("power", fix="/config/hardware", serious=True),
    )
    options = (CPU_SENSOR, RAM_SENSOR, STORAGE)
    attributes = (Attribute("psi_available"), Attribute("cpu_ram_source"))
    flags = (
        "rec_cpu_load",
        "rec_ram_pressure",
        "rec_io_pressure",
        "rec_disk_low",
        "rec_power_unstable",
        "rec_cpu_ram_unmeasured",
    )
    tiles = ("cpu", "ram", "io", "disk", "power")
    texts: ClassVar = {
        "rec_cpu_load_psi": "Optimization: PSI CPU stall time is impacting score ({cpu_pct:.1f}%).",
        "rec_cpu_load_classic": "Optimization: CPU utilization is impacting score ({cpu_pct:.1f}%).",
        "rec_ram_pressure_psi": (
            "Optimization: PSI memory stall time is impacting score ({ram_pct:.1f}%)."
        ),
        "rec_ram_pressure_classic": (
            "Optimization: Memory utilization is impacting score ({ram_pct:.1f}%)."
        ),
        "rec_cpu_ram_unmeasured": (
            "Hardware: CPU and/or RAM are not measured (no PSI, no sensor selected); "
            "the hardware score uses the other components."
        ),
        "rec_io_pressure": "Optimization: I/O pressure is impacting score ({io_pct:.1f}%).",
        "rec_disk_sd_low": "Disk Space: Only {free_gb:.1f} GB free on {storage_type}!",
        "rec_disk_ssd_low": "Disk Space: Less than 10% free ({free_gb:.1f} GB)!",
        "rec_power_unstable": "Power: Under-voltage detected: unstable power supply!",
    }

    async def async_measure(self, hass: HomeAssistant, settings: Settings) -> Measured:
        psi = await async_read_psi(hass)
        path = hass.config.config_dir
        try:
            usage = await hass.async_add_executor_job(psutil.disk_usage, path)
        except OSError:
            _LOGGER.warning("HAGHS: Could not read disk usage for %s — assuming healthy", path)
            return Measured(psi, None)
        return Measured(psi, Disk(usage.total, usage.free))

    def look(self, context: Context, measured: Measured) -> Hardware:
        system, settings, psi = context.system, context.settings, measured.psi
        power = system.state(POWER_SENSOR)
        return Hardware(
            cpu=_load("CPU", psi.cpu, system, CPU_SENSOR.of(settings)),
            ram=_load("RAM", psi.memory, system, RAM_SENSOR.of(settings)),
            io=Load(psi.io, True),
            disk=measured.disk,
            # Without the registries the hardware is still measured.
            backup=context.guarded("backup state", lambda: _backup_running(context), False),
            power_low=power.state == "on" if power is not None else None,
            psi_available=psi.available,
            looked=True,
        )

    def nothing(self, measured: Any) -> Hardware:
        return Hardware()

    def report(self, found: Hardware, settings: Settings) -> Report:
        if not found.looked:
            return Report(attributes={"psi_available": False, "cpu_ram_source": None})
        storage = STORAGE.of(settings)
        costs = {
            "cpu": steps.cpu(found.cpu.percent, found.cpu.psi),
            "ram": steps.memory(found.ram.percent, found.ram.psi),
            "io": 0 if found.backup else steps.io(found.io.percent),
        }
        disk = found.disk or Disk()
        low = found.disk is not None and steps.disk_low(disk.free, disk.total, storage)
        unmeasured = found.cpu_ram_source in (CPU_RAM_SOURCE_PARTIAL, CPU_RAM_SOURCE_NONE)
        loads = {"cpu": found.cpu, "ram": found.ram, "io": found.io}
        measured = {name: load.percent is not None for name, load in loads.items()}
        return Report(
            attributes={
                "psi_available": found.psi_available,
                "cpu_ram_source": found.cpu_ram_source,
            },
            flags={
                "rec_cpu_load": costs["cpu"] > 0,
                "rec_ram_pressure": costs["ram"] > 0,
                "rec_io_pressure": costs["io"] > 0,
                "rec_disk_low": low,
                "rec_power_unstable": bool(found.power_low),
                "rec_cpu_ram_unmeasured": unmeasured,
            },
            advice=tuple(_advice(found, costs, disk, storage if low else None, unmeasured)),
            components=(
                *(Component(name, 100 - costs[name], measured[name]) for name in loads),
                Component(
                    "disk",
                    steps.disk_score(disk.free, disk.total, storage) if found.disk else 100.0,
                ),
            ),
            terms=(Term("power", flat=POWER_PENALTY if found.power_low else 0),),
            tiles={
                "cpu": _tile("cpu", measured["cpu"], "psi" if found.psi_available else "sensor"),
                "ram": _tile("ram", measured["ram"], "psi" if found.psi_available else "sensor"),
                "io": _tile("io", measured["io"], "psi"),
                "disk": Tile("measured", storage),
                "power": _tile("power", found.power_low is not None),
            },
            repairs={
                IssueIds.FALLBACK_MISSING: OwnRepair("missing", fixable=True)
                if unmeasured
                else None
            },
        )


def _backup_running(context: Context) -> bool:
    system = context.system
    state = system.state(system.entity_id("sensor", BACKUP_PLATFORM, "backup_manager_state"))
    if state is None:
        return False
    since = context.now - state.last_changed
    if state.state in BACKUP_RUNS:
        return since < BACKUP_AT_MOST
    # At the start of Home Assistant the sensor turns "idle" without a backup before it.
    after_start = state.last_changed - context.grace.boot > BACKUP_AFTER
    return state.state == "idle" and since < BACKUP_AFTER and after_start


def _load(name: str, pressure: float | None, system: System, entity_id: str | None) -> Load:
    """The waiting time, or the sensor's value; a sensor without one reads as 0 %."""
    if pressure is not None:
        return Load(pressure, True)
    if not entity_id:
        return Load()
    value = system.number(entity_id)
    if value > 100:
        _LOGGER.warning(
            "HAGHS: %s sensor '%s' returned %.1f — expected 0-100%%. "
            "Please select a sensor that reports %s usage in percent",
            name,
            entity_id,
            value,
            "memory" if name == "RAM" else name,
        )
        value = 100.0
    return Load(value)


def _tile(name: str, measured: bool, detail: str | None = None) -> Tile:
    if measured:
        return Tile("measured", detail)
    return Tile("not_measured", None, f"{name}_not_measured")


def _advice(
    found: Hardware, costs: dict[str, int], disk: Disk, low_storage: str | None, unmeasured: bool
) -> list[Advice]:
    lines = []
    if costs["cpu"]:
        key = "rec_cpu_load_psi" if found.cpu.psi else "rec_cpu_load_classic"
        lines.append(Advice(20, key, fill={"cpu_pct": found.cpu.percent}))
    if costs["ram"]:
        key = "rec_ram_pressure_psi" if found.ram.psi else "rec_ram_pressure_classic"
        lines.append(Advice(30, key, fill={"ram_pct": found.ram.percent}))
    if unmeasured:
        lines.append(Advice(40, "rec_cpu_ram_unmeasured"))
    if costs["io"]:
        lines.append(Advice(50, "rec_io_pressure", fill={"io_pct": found.io.percent}))
    if low_storage is not None:
        fill: dict[str, Any] = {"free_gb": disk.free / steps.GB}
        if low_storage in steps.SMALL_STORAGE:
            lines.append(Advice(60, "rec_disk_sd_low", fill={**fill, "storage_type": low_storage}))
        else:
            lines.append(Advice(60, "rec_disk_ssd_low", fill=fill))
    if found.power_low:
        lines.append(Advice(80, "rec_power_unstable"))
    return lines
