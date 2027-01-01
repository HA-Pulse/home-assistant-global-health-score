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
# What each HAGHS entry remembers (memory.py), kept across reloads.
DATA_KEPT = "_kept"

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

# When each pending update was seen first (#26), one store per HAGHS config entry (#217): "<key>.<entry_id>". Only updates
# that have been available longer than UPDATE_GRACE_DAYS cost points; this avoids punishing normal user behaviour (most
# updates land within a few days). The shared store of HAGHS 2.4 is copied once, when an existing entry migrates to
# config version 3.5.
UPDATE_FIRST_SEEN_STORE_KEY = "haghs.update_first_seen"
UPDATE_FIRST_SEEN_LEGACY_STORE_KEY = UPDATE_FIRST_SEEN_STORE_KEY
UPDATE_FIRST_SEEN_STORE_VERSION = 1
# Translation key of the repair for a store that could not be copied.
UPDATE_FIRST_SEEN_NO_BACKUP_KEY = "update_first_seen_unreadable_no_backup"
# Since when "no backup detected" (#254) applies, one store per entry ("<key>.<entry_id>", data {"since": ISO UTC}), so the
# lead time survives restarts.
BACKUP_MISSING_STORE_KEY = "haghs.backup_missing"
BACKUP_MISSING_STORE_VERSION = 1
UPDATE_GRACE_DAYS = 7

# Where the hardware pillar's CPU and RAM values come from (attribute cpu_ram_source, #123).
CPU_RAM_SOURCE_PSI = "psi"
CPU_RAM_SOURCE_SENSORS = "sensors"
CPU_RAM_SOURCE_PARTIAL = "partial"
CPU_RAM_SOURCE_NONE = "none"
# System Monitor's unique ids for processor and memory use (slugify(f"{key}_{argument}"), no argument).
SYSTEM_MONITOR_UNIQUE_IDS = {"cpu_sensor": "processor_use", "ram_sensor": "memory_use_percent"}

# Maximum config-audit bonus: 5 points each for a history that does not take too much space and an entity filter.
CONFIG_AUDIT_MAX_BONUS = 10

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
