"""Type and meaning of every sensor attribute, the source of the table in docs/attributes.md.

`script/gen_docs.py` renders the table from this file and fails when an attribute the sensor publishes has
no entry here, or an entry names an attribute the sensor no longer publishes. Placeholders are filled from
code (string.Template syntax):

- `$unrecorded`: the recorder note; allowed (and required) only for attributes in
  `HaghsSensor._unrecorded_attributes`.
- `${NAME}`: the value of the constant `NAME` in `custom_components/haghs/const.py` (caps, defaults).
"""

from __future__ import annotations

INT_OR_NULL = "int/null"

# attribute: (type, description); the table keeps the order the sensor publishes the attributes in.
ATTRIBUTES: dict[str, tuple[str, str]] = {
    "hardware_score": (
        "int",
        "Hardware pillar score (0\u2013100): average of the measured components (CPU, RAM, I/O when PSI provides it, Disk) minus 20 points on RPi under-voltage",
    ),
    "application_score": ("int", "Application pillar score (0\u2013100)"),
    "score_deductions": (
        "list",
        "What moved each pillar away from 100, from the values the score is calculated with: one `{source, pillar, points, count}` entry per source with points (deduction negative, bonus positive), so 100 plus the points of a pillar gives its score: the application score exactly, the hardware score before `hardware_score` drops its decimals, within the rounding of each entry to one decimal. Hardware sources in this order: `cpu`, `ram`, `io`, `disk` (each component's gap to 100 divided by the number of measured components), `power`, `floor_0`. Application: `zombies`, `integrations`, `backup` (a stale backup), `backup_missing` (no backup detected for 14 days), `updates` (the 35-point cap included), `core_lag`, `database`, `repairs`, `stale`, `config_bonus`, then what the formula adjusted: `cap_100`, `cap_99`, `floor_0`. `count` is the number behind the points (zombies, unhealthy entries, counted updates, repairs, overdue watched entities), otherwise `null`. Empty in the neutral first result",
    ),
    "stale_candidate_count": (
        "int",
        "Complete passive count of overdue sensor and binary_sensor entities",
    ),
    "stale_candidates": (
        "list",
        "Alphabetically sorted passive entity IDs, capped at ${STALE_LIST_CAP}; $unrecorded",
    ),
    "stale_watch_count": (
        "int",
        "Complete count of overdue directly labelled watched entities in any domain",
    ),
    "stale_watch_entities": (
        "list",
        "Alphabetically sorted overdue watched entity IDs, capped at ${STALE_LIST_CAP}; $unrecorded",
    ),
    "stale_penalty": (
        "int",
        "Raw application deduction before the configuration bonus, ${STALE_PENALTY_PER_ENTITY} per overdue watched entity, capped at ${STALE_PENALTY_CAP}",
    ),
    "stale_threshold_hours": (
        "int",
        "Effective reporting threshold in whole hours, default ${DEFAULT_STALE_THRESHOLD_HOURS}",
    ),
    "zombie_count": (
        "int",
        "Total number of zombie entities (past the grace period, with an entity-registry entry): `unavailable` in every domain except helpers, automations, scripts, scenes, groups, HA-internal, Assist and update entities (an unavailable button is none while another entity of its device and integration entry, not a button, still reports a reading or changed less than the regular grace period ago; a button whose state Home Assistant only restored stays a zombie; see docs/scoring.md); `unknown` only in device domains such as lights, switches and device trackers (a configuration entity, entity category `config`, reading `unknown` is none under the same condition as such a button; see the zombie rule in docs/scoring.md)",
    ),
    "zombie_entities": (
        "list",
        "Entity IDs of zombies (capped at ${ZOMBIE_LIST_CAP}; `zombie_count` carries the full total); $unrecorded (`zombie_count` stays in the history)",
    ),
    "zombie_count_per_domain": (
        "dict",
        'Per-domain zombie breakdown (e.g. {"sensor": 3, "switch": 1}); always reflects the full count regardless of the list cap',
    ),
    "zombie_count_per_integration": (
        "dict",
        'Zombies per integration, keyed by the entity\'s integration (e.g. {"matter": 12, "mqtt": 40}); always reflects the full count regardless of the list cap; informational, no score impact',
    ),
    "zombie_since": (
        "dict",
        "Since when each listed zombie is unavailable/unknown (ISO timestamps, same ${ZOMBIE_LIST_CAP} entries and order as `zombie_entities`); since v2.6.1 also across restarts of Home Assistant, for everything that already counted before the restart; for the rest counted at the earliest from the first HAGHS start in the current run, because an earlier time is not reliably known; $unrecorded; informational, no score impact",
    ),
    "zombie_count_per_reason": (
        "dict",
        'Zombies per reason, keys in ranking order, only reasons that occur (e.g. {"integration_not_loaded": 3, "unavailable": 40}); always reflects the full count regardless of the list cap, the sum equals `zombie_count` (both reason attributes stay empty if the reason check fails); informational, no score impact',
    ),
    "zombie_reasons": (
        "dict",
        "Reason per listed zombie (same ${ZOMBIE_LIST_CAP} entries and order as `zombie_entities`), from Home Assistant facts only, first match in this order: `config_entry_missing` (the config entry the entity belonged to no longer exists; **the only strong hint of an orphaned entity**), `integration_not_loaded` (the entry exists but is not loaded; fix the integration, not a reason to delete), `not_provided` (HA only restored the stored state because no running integration provides the entity; not a reason to delete without checking), `unavailable` (the integration runs and reports the entity as unavailable/unknown, often temporary; not a reason to delete); $unrecorded",
    ),
    "unregistered_count": (
        "int",
        "Number of entities without an entity-registry entry that are in a zombie state (same rule as `zombie_count`) past the grace period (informational only, does not affect the score)",
    ),
    "unregistered_entities": (
        "list",
        "Entity IDs of unregistered entities (capped at ${UNREGISTERED_LIST_CAP}); $unrecorded (`unregistered_count` stays in the history)",
    ),
    "unregistered_count_per_domain": ("dict", "Per-domain breakdown of unregistered entities"),
    "dead_device_count": (
        "int",
        "Number of devices whose monitored entities in `DEAD_DEVICE_DOMAINS` are all unavailable past their respective grace periods; unknown does not count as an outage (informational, does not affect the score)",
    ),
    "dead_devices": (
        "list",
        "Device names (capped at ${DEAD_DEVICE_LIST_CAP}); $unrecorded (`dead_device_count` stays in the history)",
    ),
    "dead_device_ids": (
        "list",
        "Device ids of the listed dead devices, same ${DEAD_DEVICE_LIST_CAP} entries and order as `dead_devices` (for links to each device page); $unrecorded",
    ),
    "empty_device_count": (
        "int",
        "Number of devices without any entity (disabled entities included), not disabled, not a service, not a hub (no other device linked through it), not the parent of child devices, not a composite device nor one split from it, no ignore label on it or its area, at least one config entry and every one loaded; child devices themselves (HA 2026.11+) are counted unless they or their parent are disabled, they have no config entry or one is missing or not loaded, or an ignore label applies (child, parent, effective area); informational, no score impact",
    ),
    "empty_devices": (
        "list",
        "Names of those devices, sorted, capped at ${EMPTY_DEVICE_LIST_CAP}; $unrecorded (`empty_device_count` stays in the history)",
    ),
    "empty_device_ids": (
        "list",
        "Device ids of the listed empty devices, same ${EMPTY_DEVICE_LIST_CAP} entries and order as `empty_devices` (for links to each device page); $unrecorded",
    ),
    "backup_source": (
        "string",
        "Where Backup Health comes from: `addon` (`binary_sensor.backups_stale` of the Google Drive Backup add-on), `core` (the automatic backups of Home Assistant's built-in backup integration, found in the entity registry), `both`, `external` (only the external backup sensor from the options) or `none`; with the external sensor next to an add-on or the built-in backups, the value names those and the `backup_external_*` attributes show the external one",
    ),
    "backup_status": (
        "string",
        '`ok`, `stale` (costs 30 points once, whichever source reports it, the external backup sensor included), `not_configured` (no automatic backup scheduled), `unknown` (a source cannot say: no successful automatic backup known yet, the backup sensors or the external sensor unavailable or without a state, or a time in the future after a clock change), `no_source` (no usable source: no working add-on, no built-in backup sensors and no external sensor) or `user_confirmed` (no source reports ok or stale, and either the option "Backups are made outside Home Assistant" is on, or a backup sensor is disabled by the user or ignored by label or pattern while no other source names a cause, such as no schedule, a built-in backup sensor that cannot say or a silent external sensor; no deduction); a working add-on or external backup counts as `ok` without a schedule; `not_configured`, `unknown` and `no_source` mean no backup detected: 30 points 14 days after `backup_missing_since`, with a repair once it has lasted 5 minutes; `unavailable` while the application pillar uses its neutral fallback; the 5-minute start delay changes this status in one case only: while a `backup_missing_since` is stored, a backup sensor you switched off does not confirm yet (`unknown` instead of `user_confirmed`)',
    ),
    "backup_last_success": (
        "str/null",
        "Time of the last successful automatic backup of the built-in integration (ISO 8601), `null` without one; $unrecorded",
    ),
    "backup_age_hours": (
        INT_OR_NULL,
        "Hours since `backup_last_success`, `null` without one; $unrecorded",
    ),
    "backup_max_age_hours": (
        INT_OR_NULL,
        "Age above which an automatic backup counts as stale while a schedule is set (192 hours, 8 days); `null` without the built-in integration's sensors",
    ),
    "backup_missing_since": (
        "str/null",
        "Since when no working backup was seen (`backup_status` `not_configured`, `unknown` or `no_source`; ISO 8601): the last `ok`, `stale` or confirmed state HAGHS saw (without one since the start or the last reload of the entry: the first update without a backup, after a Home Assistant start or the first setup of HAGHS the first one after its 5-minute start delay), kept across restarts; the 30 points count 14 days later; `null` otherwise; $unrecorded",
    ),
    "backup_external_last_success": (
        "str/null",
        "Time of the last backup the external backup sensor from the options reports (ISO 8601), `null` without the option or while the sensor cannot say; $unrecorded",
    ),
    "backup_external_age_hours": (
        INT_OR_NULL,
        "Hours since `backup_external_last_success`, `null` without one; $unrecorded",
    ),
    "backup_external_max_age_hours": (
        INT_OR_NULL,
        "Age above which the external backup counts as stale (the option's days times 24, default 192 hours); `null` without the option or while the selected sensor is no source (deleted, disabled by Home Assistant or its integration or with a device its integration disabled, hidden only by an active conditional label, or only restored)",
    ),
    "db_size_mb": (
        "float",
        "Current database size in MB, from the SQLite file or converted from the chosen size sensor; 0 means unknown",
    ),
    "psi_available": (
        "bool",
        "`True` when PSI provides both CPU and memory data. I/O PSI is read independently and may still be present when this is `False`. Disk is always read via `psutil`, never PSI.",
    ),
    "cpu_ram_source": (
        "str/null",
        "Where CPU and RAM come from: `psi`, `sensors` (both measured, at least one by a selected sensor), `partial` (one not measured), `none` (neither measured; no PSI and no sensor selected). Not measured values are left out of the hardware score. `null` while the hardware pillar has no measurement (first failed update, hardware fallback).",
    ),
    "recorder_keep_days": (
        INT_OR_NULL,
        "Days the recorder keeps history (`purge_keep_days`, Home Assistant's default is 10); null without a recorder",
    ),
    "recorder_filter_active": (
        "bool",
        "Whether a user include/exclude entity filter is configured for the recorder",
    ),
    "paused_count": (
        "int",
        'How many devices, integrations and entities are paused in the panel ("It is off on purpose") until they are back',
    ),
    "paused_entity_count": (
        "int",
        "How many entities do not count because of these pauses. One that something else excludes already is not in it",
    ),
    "conditional_ignore_active": (
        "bool",
        "`True` while the conditional ignore labels apply (their helper is `on`); `False` when none are configured or the helper is `off`, unavailable, unknown or missing",
    ),
    "integration_unhealthy_count": (
        "int",
        "Number of config entries in `SETUP_ERROR`, `SETUP_RETRY`, or `FAILED_UNLOAD` (source of the Integration Health penalty, which leaves out what the zombies of these entries already cost); an entry counted in the previous update keeps counting while Home Assistant retries it (`SETUP_IN_PROGRESS`)",
    ),
    "integration_unhealthy_entries": (
        "list",
        "The counted config entries as `domain: title` (bare `domain` when the entry has no title), sorted, capped at ${INTEGRATION_UNHEALTHY_LIST_CAP}; entries excluded in the options are not listed; $unrecorded (`integration_unhealthy_count` stays in the history)",
    ),
    "config_audit_bonus": (
        "int",
        "Earned Config-Audit bonus points (0\u2013${CONFIG_AUDIT_MAX_BONUS})",
    ),
    "repair_count": (
        "int",
        "Number of open repair issues counted toward the score (own domain and dismissed issues excluded)",
    ),
    "repairs": (
        "list",
        "`domain/issue_id` entries of the counted repair issues (capped at ${REPAIR_LIST_CAP}); $unrecorded (`repair_count` stays in the history)",
    ),
    "pending_updates": (
        "list",
        'Names of pending updates (e.g., `["Home Assistant Core Update"]` with the Supervisor, on Home Assistant OS or Supervised). Listed immediately; only counted toward the score after HAGHS has seen that version pending for ${UPDATE_GRACE_DAYS} days (also across restarts); $unrecorded (`rec_updates_pending` stays in the history)',
    ),
    "recommendations": (
        "string",
        "Advisor recommendations (CPU, RAM, I/O, disk, DB, power, updates, zombies, dead and empty devices, stale reporting, backup, core lag, integration health, config audit, repairs, calculation warnings)",
    ),
    "recommendation_keys": (
        "list",
        'The template key of each line in `recommendations`, same order and same length (e.g. `["rec_updates_pending", "rec_zombies"]`); a counted line names its key without `_one`, the healthy line is `rec_all_clear`, calculation warnings are `rec_pillar_fallback` and `rec_update_failed`; empty only in the neutral first result. Lets cards and templates pick lines without parsing the translated text; $unrecorded',
    ),
    "pillar_fallback_count": (
        "int",
        "Number of pillar calculations that failed or timed out during the current refresh attempt",
    ),
    "pillar_fallbacks": (
        "list",
        "Affected pillars in stable order: `hardware`, then `application`; an empty list means no observed pillar failure in this attempt",
    ),
    "update_cycle_failed": (
        "bool",
        "The current update attempt failed outside a guarded pillar calculation; existing numeric results are retained, or neutral values are used on the first update",
    ),
    "rec_cpu_load": ("bool", "CPU load (PSI stall or classic utilization) is currently penalised"),
    "rec_ram_pressure": ("bool", "Memory pressure / utilization is currently penalised"),
    "rec_io_pressure": ("bool", "I/O PSI stall time is currently penalised"),
    "rec_disk_low": ("bool", "Disk free space is below the storage-type threshold"),
    "rec_db_over_limit": ("bool", "Database size exceeds the dynamic limit"),
    "rec_power_unstable": ("bool", "RPi under-voltage detected"),
    "rec_backup_stale": (
        "bool",
        "`binary_sensor.backups_stale` is on, or a schedule is set and the last successful automatic backup is older than `backup_max_age_hours`, or the last backup of the external backup sensor is older than `backup_external_max_age_hours` (`backup_status` is `stale`)",
    ),
    "rec_updates_pending": (
        "bool",
        "At least one non-ignored update entity has had the same offered version pending for ${UPDATE_GRACE_DAYS} days as seen by HAGHS (also across restarts)",
    ),
    "rec_zombie": ("bool", "At least one zombie entity is reported"),
    "rec_core_lag": (
        "bool",
        "HA Core is ≥ 3 months behind the latest release, the Core update entity is not ignored and that release is not skipped in Home Assistant",
    ),
    "rec_integration_health": (
        "bool",
        "At least one integration config entry is in an unhealthy state (source of the Integration Health penalty)",
    ),
    "rec_config_audit": (
        "bool",
        'Config-Audit bonus points are missing (means "bonus not earned", not "config is bad")',
    ),
    "rec_repairs": ("bool", "At least one open repair issue from another integration is counted"),
    "rec_dead_devices": (
        "bool",
        "At least one dead device (all monitored entities in `DEAD_DEVICE_DOMAINS` unavailable past their respective grace periods) is reported; unknown does not count as an outage (informational, no score impact)",
    ),
    "rec_empty_devices": (
        "bool",
        "At least one empty device (no entity at all, see `empty_device_count`) is reported; informational, no score impact",
    ),
    "rec_stale": (
        "bool",
        "An overdue watched entity triggers the reporting recommendation; passive candidates alone do not",
    ),
    "rec_pillar_fallback": (
        "bool",
        "At least one pillar calculation failed or timed out during the current refresh attempt",
    ),
    "rec_update_failed": (
        "bool",
        "The current update attempt failed outside a guarded pillar calculation",
    ),
    "rec_cpu_ram_unmeasured": (
        "bool",
        "No PSI and no sensor selected for CPU and/or RAM: the value is not measured and left out of the hardware score (`cpu_ram_source` is `partial` or `none`)",
    ),
    "rec_backup_unverified": (
        "bool",
        "Backups cannot be checked: no automatic backup schedule, no usable source, or no successful backup known (`backup_status` is `not_configured`, `no_source` or `unknown`), and no working add-on or external backup; set together with its recommendation (the cause the built-in backups name, or `backup_missing_since` once no backup has been seen for 5 minutes); in the first 5 minutes after a start only with a stored `backup_missing_since`",
    ),
    "rec_core_lag_ignored": (
        "bool",
        "HA Core is ≥ 3 months behind the latest release, but the Core update entity is ignored by an ignore label (on the entity, its device or parent device, or its area; a conditional label while it is active) or an ignore pattern: shown without points, `rec_core_lag` stays false",
    ),
    "rec_core_lag_skipped": (
        "bool",
        "HA Core is ≥ 3 months behind the latest release, but that release is skipped in Home Assistant (the Core update entity's `skipped_version` equals its `latest_version`): shown without points, `rec_core_lag` stays false; a newer release counts again. An ignore label or pattern wins (`rec_core_lag_ignored`)",
    ),
}

# Recommendation flag: the `common` keys of strings.json whose template the coordinator renders for it.
# Every `rec_*` key of `common` belongs to exactly one flag, except `rec_all_clear` (no flag set).
RECOMMENDATION_TEXTS: dict[str, tuple[str, ...]] = {
    "rec_cpu_load": ("rec_cpu_load_psi", "rec_cpu_load_classic"),
    "rec_ram_pressure": ("rec_ram_pressure_psi", "rec_ram_pressure_classic"),
    "rec_io_pressure": ("rec_io_pressure",),
    "rec_disk_low": ("rec_disk_sd_low", "rec_disk_ssd_low"),
    "rec_db_over_limit": ("rec_db_over_limit",),
    "rec_power_unstable": ("rec_power_unstable",),
    "rec_backup_stale": ("rec_backup_stale",),
    "rec_updates_pending": ("rec_updates_pending_one", "rec_updates_pending"),
    "rec_zombie": ("rec_zombies_one", "rec_zombies"),
    "rec_core_lag": ("rec_core_lag",),
    "rec_integration_health": ("rec_integration_health_one", "rec_integration_health"),
    "rec_config_audit": (
        "rec_config_audit",
        "rec_config_audit_large",
        "rec_config_audit_unknown",
        "rec_config_audit_filter",
        "rec_config_audit_no_recorder",
    ),
    "rec_repairs": ("rec_repairs_one", "rec_repairs"),
    "rec_dead_devices": ("rec_dead_devices_one", "rec_dead_devices"),
    "rec_empty_devices": ("rec_empty_devices_one", "rec_empty_devices"),
    "rec_stale": ("rec_stale_one", "rec_stale"),
    "rec_pillar_fallback": ("rec_pillar_fallback",),
    "rec_update_failed": ("rec_update_failed",),
    "rec_cpu_ram_unmeasured": ("rec_cpu_ram_unmeasured",),
    "rec_backup_unverified": ("rec_backup_no_schedule", "rec_backup_unknown", "rec_backup_missing"),
    "rec_core_lag_ignored": ("rec_core_lag_ignored",),
    "rec_core_lag_skipped": ("rec_core_lag_skipped",),
}
ALL_CLEAR_TEXT = "rec_all_clear"
