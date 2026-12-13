"""Constants for the HAGHS integration."""

from dataclasses import dataclass
from enum import StrEnum

DOMAIN = "haghs"

# Config Keys
CONF_CPU_SENSOR = "cpu_sensor"
CONF_RAM_SENSOR = "ram_sensor"
CONF_DB_SENSOR = "db_sensor"
# CONF_IGNORE_LABEL is deprecated since v3.4 — kept here for the migration
# step that converts the legacy single label into CONF_IGNORE_LABELS.
CONF_IGNORE_LABEL = "ignore_label"
CONF_IGNORE_LABELS = "ignore_labels"
# Extra ignore labels that apply only while a helper entity is "on" (vacation mode).
CONF_CONDITIONAL_IGNORE_LABELS = "conditional_ignore_labels"
CONF_CONDITIONAL_IGNORE_ENTITY = "conditional_ignore_entity"
CONDITIONAL_IGNORE_DOMAINS: tuple[str, ...] = ("input_boolean", "switch", "binary_sensor")
CONF_IGNORE_PATTERNS = "ignore_patterns"
CONF_IGNORED_INTEGRATION_ENTRIES = "ignored_integration_entries"
CONF_STORAGE_TYPE = "storage_type"
CONF_UPDATE_INTERVAL = "update_interval"
CONF_ZOMBIE_GRACE_MINUTES = "zombie_grace_minutes"
CONF_BATTERY_GRACE_MINUTES = "battery_grace_minutes"
CONF_SHOW_PANEL_IN_SIDEBAR = "show_panel_in_sidebar"
CONF_STALE_THRESHOLD_HOURS = "stale_threshold_hours"
CONF_STALE_WATCH_LABELS = "stale_watch_labels"
# Backup Health v2.6 (#254): a sensor that reports the last backup made outside Home Assistant, its maximum age,
# and a switch for backups that cannot be checked from Home Assistant at all.
CONF_BACKUP_EXTERNAL_SENSOR = "backup_external_sensor"
CONF_BACKUP_EXTERNAL_MAX_AGE_DAYS = "backup_external_max_age_days"
CONF_BACKUP_OUTSIDE_HA = "backup_outside_ha"
DEFAULT_BACKUP_EXTERNAL_MAX_AGE_DAYS = 8
BACKUP_EXTERNAL_MAX_AGE_DAYS_MAX = 60
BACKUP_EXTERNAL_DOMAINS: tuple[str, ...] = ("sensor", "input_datetime")
DEFAULT_STALE_THRESHOLD_HOURS = 24
STALE_THRESHOLD_MAX_HOURS = 8760
STALE_LIST_CAP = 100
STALE_PENALTY_PER_ENTITY = 5
STALE_PENALTY_CAP = 10

# Defaults
DEFAULT_NAME = "System: HA - Global Health Score"
DEFAULT_STORAGE_TYPE = "sd-card"
DEFAULT_UPDATE_INTERVAL = 60  # seconds

# Storage type choices for the config flow dropdown
STORAGE_TYPES: list[str] = ["sd-card", "ssd", "emmc"]

# Internal hass.data key holding the boot-time baseline used by zombie
# detection to ignore last_changed values restored from the recorder.
DATA_BOOT_TIME = "_boot_time"

# Grace periods (minutes) before an unavailable / unknown entity becomes a
# zombie.  Both values are user-configurable in the OptionsFlow; the values
# below are the defaults if nothing is set. Battery-class entities get a
# separate, typically longer window because Zigbee / Homematic coordinators
# routinely take longer than 15 minutes to re-poll low-priority devices
# after a restart (#62).
DEFAULT_ZOMBIE_GRACE_MINUTES = 5
DEFAULT_IGNORE_LABEL_NAME = "haghs_ignore"
DEFAULT_BATTERY_GRACE_MINUTES = 60
DEFAULT_SHOW_PANEL_IN_SIDEBAR = True

# Maximum number of entity ids carried in the `zombie_entities` state
# attribute. The Home Assistant state machine caps the entire attribute
# payload at 16 KB; 100 entity ids stay well below that. `zombie_count`
# and the per-domain breakdown always reflect the full count, only the
# listing is capped.
ZOMBIE_LIST_CAP = 100

# Why a zombie is reported (#154), from Home Assistant facts only, in fixed
# ranking order: the first that applies wins. Only "config_entry_missing" is a
# strong hint of an orphaned entity; the others are no reason to delete.
ZOMBIE_REASONS = (
    "config_entry_missing",  # the entity's config entry no longer exists
    "integration_not_loaded",  # the entry exists but is not loaded
    "not_provided",  # HA only restored the state; no running integration provides it
    "unavailable",  # the integration runs and reports unavailable/unknown
)

# Maximum number of entity ids carried in the `unregistered_entities`
# state attribute (same 16 KB rationale as ZOMBIE_LIST_CAP). The count
# and the per-domain breakdown always reflect the full number.
UNREGISTERED_LIST_CAP = 100

# Maximum number of device names carried in the `dead_devices` state
# attribute (same 16 KB rationale as ZOMBIE_LIST_CAP). The count always
# reflects the full number.
DEAD_DEVICE_LIST_CAP = 100

# Maximum number of device names carried in the `empty_devices` state
# attribute (same 16 KB rationale as ZOMBIE_LIST_CAP). The count always
# reflects the full number.
EMPTY_DEVICE_LIST_CAP = 100

# Internal hass.data key holding the per-entity first-seen timestamps for
# pending updates (#26), one dict per HAGHS config entry (#217). Only updates that have been available longer than
# UPDATE_GRACE_DAYS contribute to the update_count penalty; this avoids
# punishing normal user behaviour (most updates land within a few days).
DATA_UPDATE_FIRST_SEEN = "_update_first_seen"
# The same timestamps in .storage, so the grace window survives Home Assistant
# restarts (doc audit v2.4.0b4): restarting at least weekly used to restart it.
# One store per HAGHS config entry (#217): "<key>.<entry_id>". The shared store of
# HAGHS 2.4 is copied once, when an existing entry migrates to config version 3.5.
UPDATE_FIRST_SEEN_STORE_KEY = "haghs.update_first_seen"
UPDATE_FIRST_SEEN_LEGACY_STORE_KEY = UPDATE_FIRST_SEEN_STORE_KEY
UPDATE_FIRST_SEEN_STORE_VERSION = 1
DATA_UPDATE_FIRST_SEEN_STORE = "_update_first_seen_store"
DATA_UPDATE_FIRST_SEEN_LOADED = "_update_first_seen_loaded"
# Set when the store could not be read and no copy could be kept: saving is
# paused for this run so the unreadable file is never overwritten.
DATA_UPDATE_FIRST_SEEN_SAVE_BLOCKED = "_update_first_seen_save_blocked"
# Translation key of the repair for a store that could not be copied.
UPDATE_FIRST_SEEN_NO_BACKUP_KEY = "update_first_seen_unreadable_no_backup"
# The latest_version each first-seen time belongs to: a newer offered version
# is a new update and starts its own grace window.
DATA_UPDATE_SEEN_VERSION = "_update_seen_version"
# When each HAGHS entry first saw "no backup detected" (#254), kept across reloads; no key otherwise.
DATA_BACKUP_MISSING_SINCE = "_backup_missing_since"
# The same time in .storage (one store per entry, "<key>.<entry_id>", data {"since": ISO UTC}), so the lead time
# survives restarts. Read once per run; an unreadable store pauses saving for the run and the lead time starts anew.
BACKUP_MISSING_STORE_KEY = "haghs.backup_missing"
BACKUP_MISSING_STORE_VERSION = 1
DATA_BACKUP_MISSING_STORE = "_backup_missing_store"
DATA_BACKUP_MISSING_LOADED = "_backup_missing_loaded"
DATA_BACKUP_MISSING_SAVE_BLOCKED = "_backup_missing_save_blocked"
# Entries whose stored time could not be read or used in this run: they carry the repair until a backup is seen.
DATA_BACKUP_MISSING_UNREADABLE = "_backup_missing_unreadable"
UPDATE_GRACE_DAYS = 7

# ---------------------------------------------------------------------------
# Recommendation templates. The English defaults live here; at runtime the
# coordinator resolves them via HA translations (category "common") and falls
# back to these values when a key or language is missing.
#
# Templates use str.format() placeholders so translations can reorder them.
# Keys must stay in sync with REC_TEMPLATES and the "common" section of
# strings.json / translations/en.json.
#
# Counts: HA's "common" translations are plain strings that the coordinator
# fills with str.format(), so a translation cannot pick a plural form itself.
# A template with a count therefore has two keys: `<key>` is the plural form,
# `<key>_one` the singular form; the coordinator picks `<key>_one` when the
# count is exactly 1 (Japanese uses the same text for both).
# ---------------------------------------------------------------------------
REC_CPU_LOAD_PSI = "\u26a1 Optimization: PSI CPU stall time is impacting score ({cpu_pct:.1f}%)."
REC_CPU_LOAD_CLASSIC = "\u26a1 Optimization: CPU utilization is impacting score ({cpu_pct:.1f}%)."
REC_RAM_PRESSURE_PSI = (
    "\u26a1 Optimization: PSI memory stall time is impacting score ({ram_pct:.1f}%)."
)
REC_RAM_PRESSURE_CLASSIC = (
    "\u26a1 Optimization: Memory utilization is impacting score ({ram_pct:.1f}%)."
)
REC_IO_PRESSURE = "\u26a1 Optimization: I/O pressure is impacting score ({io_pct:.1f}%)."
REC_DISK_SD_LOW = "\u26a0\ufe0f Disk Space: Only {free_gb:.1f} GB free on {storage_type}!"
REC_DISK_SSD_LOW = "\u26a0\ufe0f Disk Space: Less than 10% free ({free_gb:.1f} GB)!"
REC_DB_OVER_LIMIT = (
    "\U0001f5c4\ufe0f Database: DB ({db_gb:.1f} GB) exceeds dynamic limit ({limit_gb:.1f} GB)."
)
REC_BACKUP_STALE = "\U0001f6a8 Security: Stale backup detected!"
REC_BACKUP_NO_SCHEDULE = (
    "\U0001f4be Backups: No automatic backup schedule is set up in Home Assistant."
)
REC_BACKUP_UNKNOWN = (
    "\U0001f4be Backups: Home Assistant reports no successful automatic backup "
    "(none yet, or the backup sensors are unavailable)."
)
REC_BACKUP_MISSING = (
    "\U0001f4be Backups: Backup source silent since {date}; {points} points from {due}. Set up "
    "automatic backups in Home Assistant, or confirm backups made elsewhere in the HAGHS options "
    "(external backup sensor, or the switch for backups outside Home Assistant)."
)
REC_UPDATES_PENDING = "\U0001f4e6 Maintenance: {count} updates pending."
REC_UPDATES_PENDING_ONE = "\U0001f4e6 Maintenance: {count} update pending."
REC_ZOMBIES = (
    "\U0001f9df Hygiene: {count} zombies detected. "
    "Check before deleting: unavailable is not the same as unused."
)
REC_ZOMBIES_ONE = (
    "\U0001f9df Hygiene: {count} zombie detected. "
    "Check before deleting: unavailable is not the same as unused."
)
REC_CORE_LAG = "\U0001f474 Legacy: Core version is ≥3 months old."
# #256: the Core update entity carries an ignore label or matches an ignore pattern; shown, no points.
REC_CORE_LAG_IGNORED = "\U0001f474 Legacy: Core version is ≥3 months old; Core lag is ignored by label or pattern (no points)."
# C-2: the user skipped the offered Core version in Home Assistant (skipped_version == latest_version); shown,
# no points until a newer version is offered.
REC_CORE_LAG_SKIPPED = "Legacy: Core version is ≥3 months old; the update to {version} is skipped (no points until a newer version is offered)."
REC_POWER_UNSTABLE = "\u26a0\ufe0f Power: Under-voltage detected: unstable power supply!"
REC_ALL_CLEAR = "\u2705 System optimized"
REC_INTEGRATION_HEALTH = "\U0001f9e9 Integrations: {count} integration entries failed to set up."
REC_INTEGRATION_HEALTH_ONE = "\U0001f9e9 Integrations: {count} integration entry failed to set up."
# Config-Audit purge bonus (doc audit v2.4.0b4): a recorder retention of at most Home Assistant's default.
# HA always sets purge_keep_days (default 10), so "configured" alone was true on every installation.
RECORDER_GOOD_KEEP_DAYS = 10
# {missing} is 5 or 10 (two bonuses of 5 points), so the text has only the plural form.
REC_CONFIG_AUDIT = (
    "\U0001f527 Config-Audit: {missing} bonus points not earned "
    "(recorder keeps more than 10 days / no entity filter)."
)
REC_REPAIRS = "\U0001f6e0\ufe0f Repairs: {count} open repair issues detected."
REC_REPAIRS_ONE = "\U0001f6e0\ufe0f Repairs: {count} open repair issue detected."
REC_DEAD_DEVICES = (
    "\U0001f50c Devices: {count} devices with all monitored entities "
    "unavailable past the grace period."
)
REC_DEAD_DEVICES_ONE = (
    "\U0001f50c Devices: {count} device with all monitored entities "
    "unavailable past the grace period."
)
REC_EMPTY_DEVICES = "\U0001f5c2\ufe0f Devices: {count} devices without any entity."
REC_EMPTY_DEVICES_ONE = "\U0001f5c2\ufe0f Devices: {count} device without any entity."
REC_CPU_RAM_UNMEASURED = (
    "\U0001f4ca Hardware: CPU and/or RAM are not measured (no PSI, no sensor selected); "
    "the hardware score uses the other components."
)

# Where the hardware pillar's CPU and RAM values come from (attribute cpu_ram_source, #123).
CPU_RAM_SOURCE_PSI = "psi"
CPU_RAM_SOURCE_SENSORS = "sensors"
CPU_RAM_SOURCE_PARTIAL = "partial"
CPU_RAM_SOURCE_NONE = "none"
# System Monitor's unique ids for processor and memory use (slugify(f"{key}_{argument}"), no argument).
SYSTEM_MONITOR_UNIQUE_IDS = {"cpu_sensor": "processor_use", "ram_sensor": "memory_use_percent"}

# Translation keys for the recommendation templates. Maps the slug used in the
# "common" category of strings.json / translations/en.json to the English
# default. The coordinator uses this as the final fallback when no translation
# is available for the configured language.
REC_TEMPLATES: dict[str, str] = {
    "pillar_hardware": "Hardware",
    "pillar_application": "Application",
    "rec_pillar_fallback": "⚠️ Calculation: {pillars} failed or timed out; neutral fallback values are not measurements.",
    "rec_update_failed": "⚠️ Calculation: The update cycle failed; previous results or neutral initial values are shown.",
    "rec_all_clear": REC_ALL_CLEAR,
    "rec_backup_stale": REC_BACKUP_STALE,
    "rec_backup_no_schedule": REC_BACKUP_NO_SCHEDULE,
    "rec_backup_unknown": REC_BACKUP_UNKNOWN,
    "rec_backup_missing": REC_BACKUP_MISSING,
    "rec_config_audit": REC_CONFIG_AUDIT,
    "rec_core_lag": REC_CORE_LAG,
    "rec_core_lag_ignored": REC_CORE_LAG_IGNORED,
    "rec_core_lag_skipped": REC_CORE_LAG_SKIPPED,
    "rec_cpu_load_classic": REC_CPU_LOAD_CLASSIC,
    "rec_cpu_load_psi": REC_CPU_LOAD_PSI,
    "rec_cpu_ram_unmeasured": REC_CPU_RAM_UNMEASURED,
    "rec_db_over_limit": REC_DB_OVER_LIMIT,
    "rec_dead_devices": REC_DEAD_DEVICES,
    "rec_dead_devices_one": REC_DEAD_DEVICES_ONE,
    "rec_empty_devices": REC_EMPTY_DEVICES,
    "rec_empty_devices_one": REC_EMPTY_DEVICES_ONE,
    # The penalty is 5 points per watched entity, so it is never 1 point; the threshold in hours is shown as "h".
    "rec_stale": (
        "Stale reporting: {count} watched entities have not reported for more than "
        "{hours} h; application penalty {penalty} points before the configuration bonus."
    ),
    "rec_stale_one": (
        "Stale reporting: {count} watched entity has not reported for more than "
        "{hours} h; application penalty {penalty} points before the configuration bonus."
    ),
    "rec_disk_sd_low": REC_DISK_SD_LOW,
    "rec_disk_ssd_low": REC_DISK_SSD_LOW,
    "rec_integration_health": REC_INTEGRATION_HEALTH,
    "rec_integration_health_one": REC_INTEGRATION_HEALTH_ONE,
    "rec_io_pressure": REC_IO_PRESSURE,
    "rec_power_unstable": REC_POWER_UNSTABLE,
    "rec_ram_pressure_classic": REC_RAM_PRESSURE_CLASSIC,
    "rec_ram_pressure_psi": REC_RAM_PRESSURE_PSI,
    "rec_repairs": REC_REPAIRS,
    "rec_repairs_one": REC_REPAIRS_ONE,
    "rec_updates_pending": REC_UPDATES_PENDING,
    "rec_updates_pending_one": REC_UPDATES_PENDING_ONE,
    "rec_zombies": REC_ZOMBIES,
    "rec_zombies_one": REC_ZOMBIES_ONE,
}

# Maximum config-audit bonus. Kept next to the templates so the "missing
# points" message and the bonus calculation can never drift apart.
CONFIG_AUDIT_MAX_BONUS = 10

# Sources of the `score_deductions` attribute, in the order they are listed. Stable API: renaming one is a
# breaking change. Hardware: one entry per measured component, power, and the floor at 0. Application: one
# entry per deduction, the Config-Audit bonus, then what the formula adjusted (cap at 100, cap at 99, floor at 0).
# "backup_missing" (#254): no backup detected for 14 days; never together with "backup", so at most 18 entries.
SCORE_DEDUCTION_SOURCES_HARDWARE = ("cpu", "ram", "io", "disk", "power", "floor_0")
SCORE_DEDUCTION_SOURCES_APPLICATION = (
    "zombies",
    "integrations",
    "backup",
    "backup_missing",
    "updates",
    "core_lag",
    "database",
    "repairs",
    "stale",
    "config_bonus",
    "cap_100",
    "cap_99",
    "floor_0",
)

# Repairs pillar (#97). Open repair issues raised by any integration except
# HAGHS itself. 5 points per issue, capped below the integration-health cap
# because one broken backend often produces both signals.
REPAIR_PENALTY_PER_ISSUE = 5
REPAIR_PENALTY_CAP = 10
# Maximum number of "domain/issue_id" entries carried in the `repairs` state
# attribute (same 16 KB rationale as ZOMBIE_LIST_CAP). The count always
# reflects the full number.
REPAIR_LIST_CAP = 50
# Maximum number of "domain: title" entries carried in the
# `integration_unhealthy_entries` state attribute (same 16 KB rationale as
# ZOMBIE_LIST_CAP). `integration_unhealthy_count` always reflects the full number.
INTEGRATION_UNHEALTHY_LIST_CAP = 50

# Boolean recommendation flags exposed as state attributes alongside the
# existing 'recommendations' string. Dashboards and external integrations
# (e.g. HA Pulse) read these via state_attr(sensor, 'rec_*') instead of
# parsing the rendered text. Keep this in sync with _build_rec_flags() in
# coordinator.py.
REC_FLAG_KEYS: tuple[str, ...] = (
    "rec_cpu_load",
    "rec_ram_pressure",
    "rec_io_pressure",
    "rec_disk_low",
    "rec_db_over_limit",
    "rec_power_unstable",
    "rec_backup_stale",
    "rec_updates_pending",
    "rec_zombie",
    "rec_core_lag",
    "rec_integration_health",
    "rec_config_audit",
    "rec_repairs",
    "rec_dead_devices",
    "rec_empty_devices",
    "rec_stale",
    "rec_pillar_fallback",
    "rec_update_failed",
    "rec_cpu_ram_unmeasured",
    "rec_backup_unverified",
    "rec_core_lag_ignored",
    "rec_core_lag_skipped",
)

# ---------------------------------------------------------------------------
# Backup Health (#218): the Google Drive Backup add-on's stale sensor, and the
# built-in backup integration's sensors, found in the entity registry by their
# unique ids (the entity ids are translated and can be renamed).
# ---------------------------------------------------------------------------
BACKUP_PENALTY = 30
BACKUP_ADDON_ENTITY = "binary_sensor.backups_stale"
BACKUP_PLATFORM = "backup"
BACKUP_LAST_SUCCESS_KEY = "last_successful_automatic_backup"
BACKUP_NEXT_KEY = "next_scheduled_automatic_backup"
# While a schedule is set, an automatic backup older than 8 days is stale (Deniz,
# 2026-11-11: with 7 days a weekly backup would flap). The public sensors carry no
# schedule interval.
BACKUP_MAX_AGE_HOURS = 8 * 24
# The backup sensors may still be loading right after a start: no recommendation, no repair and no start of the
# "no backup detected" lead time then (#254: 15 -> 5 minutes).
BACKUP_STARTUP_GRACE_MINUTES = 5
# No backup detected (#254): the deduction starts this many days after the last working backup HAGHS saw; the repair
# shows once no backup has been seen for BACKUP_STARTUP_GRACE_MINUTES after the start grace. The time is kept in the
# entry's own store (BACKUP_MISSING_STORE_KEY).
BACKUP_MISSING_LEAD_DAYS = 14


@dataclass(frozen=True, slots=True, order=True)
class VersionInformation:
    """Version information."""

    def __repr__(self) -> str:
        return f"{self.major}.{self.minor}"

    major: int
    minor: int


class IssueIds(StrEnum):
    """Issue ids; also the translation keys. The repairs carry the entry id, see ``entry_issue_id``."""

    FALLBACK_MISSING = "fallback_missing"
    UPDATE_FIRST_SEEN_UNREADABLE = "update_first_seen_unreadable"
    BACKUP_MISSING = "backup_missing"
    BACKUP_MISSING_UNREADABLE = "backup_missing_unreadable"


def entry_issue_id(issue: IssueIds, entry_id: str) -> str:
    """The repair id of one HAGHS config entry, so several entries keep separate repairs (#217)."""
    return f"{issue}_{entry_id}"


def entry_store_key(entry_id: str) -> str:
    """The first-seen store key of one HAGHS config entry (#217)."""
    return f"{UPDATE_FIRST_SEEN_STORE_KEY}.{entry_id}"


def backup_missing_store_key(entry_id: str) -> str:
    """The "no backup detected" store key of one HAGHS config entry (#254)."""
    return f"{BACKUP_MISSING_STORE_KEY}.{entry_id}"


# Current config entry version. Bumped whenever entry.data/options need
# migration. Keep this in const.py so both config_flow and the migration
# logic in __init__.py reference the same source of truth.
_CONFIG_VERSION = VersionInformation(major=3, minor=5)
