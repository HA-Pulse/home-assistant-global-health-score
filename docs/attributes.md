[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Sensor attributes

Every attribute of `sensor.system_ha_global_health_score` with type and meaning. The README lists only the most used ones.

The state is the score in % with `state_class: measurement`, so Home Assistant keeps long-term statistics (mean, minimum, maximum) for it since HAGHS 2.5.0; earlier history is not back-filled. You can show them in a statistics graph card beyond the recorder history.

## Sensor Attributes

HAGHS exposes the following attributes for use in dashboard cards, automations, and templates:

<!-- BEGIN GENERATED: attributes (script/gen_docs.py) -->
| Attribute | Type | Description |
|---|---|---|
| `hardware_score` | int | Hardware pillar score (0–100): average of the measured components (CPU, RAM, I/O when PSI provides it, Disk) minus 20 points on RPi under-voltage |
| `application_score` | int | Application pillar score (0–100) |
| `score_deductions` | list | What moved each pillar away from 100, from the values the score is calculated with: one `{source, pillar, points, count}` entry per source with points (deduction negative, bonus positive), so 100 plus the points of a pillar gives its score: the application score exactly, the hardware score before `hardware_score` drops its decimals, within the rounding of each entry to one decimal. Hardware sources in this order: `cpu`, `ram`, `io`, `disk` (each component's gap to 100 divided by the number of measured components), `power`, `floor_0`. Application: `zombies`, `integrations`, `backup` (a stale backup), `backup_missing` (no backup detected for 14 days), `updates` (the 35-point cap included), `core_lag`, `database`, `repairs`, `stale`, `config_bonus`, then what the formula adjusted: `cap_100`, `cap_99`, `floor_0`. `count` is the number behind the points (zombies, unhealthy entries, counted updates, repairs, overdue watched entities), otherwise `null`. Empty in the neutral first result |
| `psi_available` | bool | `True` when PSI provides both CPU and memory data. I/O PSI is read independently and may still be present when this is `False`. Disk is always read via `psutil`, never PSI. |
| `cpu_ram_source` | str/null | Where CPU and RAM come from: `psi`, `sensors` (both measured, at least one by a selected sensor), `partial` (one not measured), `none` (neither measured; no PSI and no sensor selected). Not measured values are left out of the hardware score. `null` while the hardware pillar has no measurement (first failed update, hardware fallback). |
| `zombie_count` | int | Total number of zombie entities (past the grace period, with an entity-registry entry): `unavailable` in every domain except helpers, automations, scripts, scenes, groups, HA-internal, Assist and update entities (an unavailable button is none while another entity of its device and integration entry, not a button, still reports a reading or changed less than the regular grace period ago; a button whose state Home Assistant only restored stays a zombie; see docs/scoring.md); `unknown` only in device domains such as lights, switches and device trackers (a configuration entity, entity category `config`, reading `unknown` is none under the same condition as such a button; see the zombie rule in docs/scoring.md) |
| `zombie_entities` | list | Entity IDs of zombies (capped at 100; `zombie_count` carries the full total); current only, excluded from recorder history (`zombie_count` stays in the history) |
| `zombie_count_per_domain` | dict | Per-domain zombie breakdown (e.g. {"sensor": 3, "switch": 1}); always reflects the full count regardless of the list cap |
| `zombie_count_per_integration` | dict | Zombies per integration, keyed by the entity's integration (e.g. {"matter": 12, "mqtt": 40}); always reflects the full count regardless of the list cap; informational, no score impact |
| `zombie_since` | dict | Since when each listed zombie is unavailable/unknown (ISO timestamps, same 100 entries and order as `zombie_entities`); since v2.6.1 also across restarts of Home Assistant, for everything that already counted before the restart; for the rest counted at the earliest from the first HAGHS start in the current run, because an earlier time is not reliably known; current only, excluded from recorder history; informational, no score impact |
| `zombie_count_per_reason` | dict | Zombies per reason, keys in ranking order, only reasons that occur (e.g. {"integration_not_loaded": 3, "unavailable": 40}); always reflects the full count regardless of the list cap, the sum equals `zombie_count` (both reason attributes stay empty if the reason check fails); informational, no score impact |
| `zombie_reasons` | dict | Reason per listed zombie (same 100 entries and order as `zombie_entities`), from Home Assistant facts only, first match in this order: `config_entry_missing` (the config entry the entity belonged to no longer exists; **the only strong hint of an orphaned entity**), `integration_not_loaded` (the entry exists but is not loaded; fix the integration, not a reason to delete), `not_provided` (HA only restored the stored state because no running integration provides the entity; not a reason to delete without checking), `unavailable` (the integration runs and reports the entity as unavailable/unknown, often temporary; not a reason to delete); current only, excluded from recorder history |
| `unregistered_count` | int | Number of entities without an entity-registry entry that are in a zombie state (same rule as `zombie_count`) past the grace period (informational only, does not affect the score) |
| `unregistered_entities` | list | Entity IDs of unregistered entities (capped at 100); current only, excluded from recorder history (`unregistered_count` stays in the history) |
| `unregistered_count_per_domain` | dict | Per-domain breakdown of unregistered entities |
| `integration_unhealthy_count` | int | Number of config entries in `SETUP_ERROR`, `SETUP_RETRY`, or `FAILED_UNLOAD` (source of the Integration Health penalty, which leaves out what the zombies of these entries already cost); an entry counted in the previous update keeps counting while Home Assistant retries it (`SETUP_IN_PROGRESS`) |
| `integration_unhealthy_entries` | list | The counted config entries as `domain: title` (bare `domain` when the entry has no title), sorted, capped at 50; entries excluded in the options are not listed; current only, excluded from recorder history (`integration_unhealthy_count` stays in the history) |
| `backup_source` | string | Where Backup Health comes from: `addon` (`binary_sensor.backups_stale` of the Google Drive Backup add-on), `core` (the automatic backups of Home Assistant's built-in backup integration, found in the entity registry), `both`, `external` (only the external backup sensor from the options) or `none`; with the external sensor next to an add-on or the built-in backups, the value names those and the `backup_external_*` attributes show the external one |
| `backup_status` | string | `ok`, `stale` (costs 30 points once, whichever source reports it, the external backup sensor included), `not_configured` (no automatic backup scheduled), `unknown` (a source cannot say: no successful automatic backup known yet, the backup sensors or the external sensor unavailable or without a state, or a time in the future after a clock change), `no_source` (no usable source: no working add-on, no built-in backup sensors and no external sensor) or `user_confirmed` (no source reports ok or stale, and either the option "Backups are made outside Home Assistant" is on, or a backup sensor is disabled by the user or ignored by label or pattern while no other source names a cause, such as no schedule, a built-in backup sensor that cannot say or a silent external sensor; no deduction); a working add-on or external backup counts as `ok` without a schedule; `not_configured`, `unknown` and `no_source` mean no backup detected: 30 points 14 days after `backup_missing_since`, with a repair once it has lasted 5 minutes; `unavailable` while the application pillar uses its neutral fallback; the 5-minute start delay changes this status in one case only: while a `backup_missing_since` is stored, a backup sensor you switched off does not confirm yet (`unknown` instead of `user_confirmed`) |
| `backup_last_success` | str/null | Time of the last successful automatic backup of the built-in integration (ISO 8601), `null` without one; current only, excluded from recorder history |
| `backup_age_hours` | int/null | Hours since `backup_last_success`, `null` without one; current only, excluded from recorder history |
| `backup_max_age_hours` | int/null | Age above which an automatic backup counts as stale while a schedule is set (192 hours, 8 days); `null` without the built-in integration's sensors |
| `backup_missing_since` | str/null | Since when no working backup was seen (`backup_status` `not_configured`, `unknown` or `no_source`; ISO 8601): the last `ok`, `stale` or confirmed state HAGHS saw (without one since the start or the last reload of the entry: the first update without a backup, after a Home Assistant start or the first setup of HAGHS the first one after its 5-minute start delay), kept across restarts; the 30 points count 14 days later; `null` otherwise; current only, excluded from recorder history |
| `backup_external_last_success` | str/null | Time of the last backup the external backup sensor from the options reports (ISO 8601), `null` without the option or while the sensor cannot say; current only, excluded from recorder history |
| `backup_external_age_hours` | int/null | Hours since `backup_external_last_success`, `null` without one; current only, excluded from recorder history |
| `backup_external_max_age_hours` | int/null | Age above which the external backup counts as stale (the option's days times 24, default 192 hours); `null` without the option or while the selected sensor is no source (deleted, disabled by Home Assistant or its integration or with a device its integration disabled, hidden only by an active conditional label, or only restored) |
| `pending_updates` | list | Names of pending updates (e.g., `["Home Assistant Core Update"]` with the Supervisor, on Home Assistant OS or Supervised). Listed immediately; only counted toward the score after HAGHS has seen that version pending for 7 days (also across restarts); current only, excluded from recorder history (`rec_updates_pending` stays in the history) |
| `db_size_mb` | float | Current database size in MB, from the SQLite file or converted from the chosen size sensor; 0 means unknown |
| `repair_count` | int | Number of open repair issues counted toward the score (own domain and dismissed issues excluded) |
| `repairs` | list | `domain/issue_id` entries of the counted repair issues (capped at 50); current only, excluded from recorder history (`repair_count` stays in the history) |
| `stale_candidate_count` | int | Complete passive count of overdue sensor and binary_sensor entities |
| `stale_candidates` | list | Alphabetically sorted passive entity IDs, capped at 100; current only, excluded from recorder history |
| `stale_watch_count` | int | Complete count of overdue directly labelled watched entities in any domain |
| `stale_watch_entities` | list | Alphabetically sorted overdue watched entity IDs, capped at 100; current only, excluded from recorder history |
| `stale_penalty` | int | Raw application deduction before the configuration bonus, 5 per overdue watched entity, capped at 10 |
| `stale_threshold_hours` | int | Effective reporting threshold in whole hours, default 24 |
| `recorder_keep_days` | int/null | Days the recorder keeps history (`purge_keep_days`, Home Assistant's default is 10); null without a recorder |
| `recorder_filter_active` | bool | Whether a user include/exclude entity filter is configured for the recorder |
| `config_audit_bonus` | int | Earned Config-Audit bonus points (0–10) |
| `dead_device_count` | int | Number of devices whose monitored entities in `DEAD_DEVICE_DOMAINS` are all unavailable past their respective grace periods; unknown does not count as an outage (informational, does not affect the score) |
| `dead_devices` | list | Device names (capped at 100); current only, excluded from recorder history (`dead_device_count` stays in the history) |
| `dead_device_ids` | list | Device ids of the listed dead devices, same 100 entries and order as `dead_devices` (for links to each device page); current only, excluded from recorder history |
| `empty_device_count` | int | Number of devices without any entity (disabled entities included), not disabled, not a service, not a hub (no other device linked through it), not the parent of child devices, not a composite device nor one split from it, no ignore label on it or its area, at least one config entry and every one loaded; child devices themselves (HA 2026.11+) are counted unless they or their parent are disabled, they have no config entry or one is missing or not loaded, or an ignore label applies (child, parent, effective area); informational, no score impact |
| `empty_devices` | list | Names of those devices, sorted, capped at 100; current only, excluded from recorder history (`empty_device_count` stays in the history) |
| `empty_device_ids` | list | Device ids of the listed empty devices, same 100 entries and order as `empty_devices` (for links to each device page); current only, excluded from recorder history |
| `conditional_ignore_active` | bool | `True` while the conditional ignore labels apply (their helper is `on`); `False` when none are configured or the helper is `off`, unavailable, unknown or missing |
| `paused_count` | int | How many devices, integrations and entities are paused in the panel ("It is off on purpose") until they are back |
| `paused_entity_count` | int | How many entities do not count because of these pauses. One that something else excludes already is not in it |
| `recommendations` | string | Advisor recommendations (CPU, RAM, I/O, disk, DB, power, updates, zombies, dead and empty devices, stale reporting, backup, core lag, integration health, config audit, repairs, calculation warnings) |
| `recommendation_keys` | list | The template key of each line in `recommendations`, same order and same length (e.g. `["rec_updates_pending", "rec_zombies"]`); a counted line names its key without `_one`, the healthy line is `rec_all_clear`, calculation warnings are `rec_pillar_fallback` and `rec_update_failed`; empty only in the neutral first result. Lets cards and templates pick lines without parsing the translated text; current only, excluded from recorder history |
| `pillar_fallback_count` | int | Number of pillar calculations that failed or timed out during the current refresh attempt |
| `pillar_fallbacks` | list | Affected pillars in stable order: `hardware`, then `application`; an empty list means no observed pillar failure in this attempt |
| `update_cycle_failed` | bool | The current update attempt failed outside a guarded pillar calculation; existing numeric results are retained, or neutral values are used on the first update |
| `rec_cpu_load` | bool | CPU load (PSI stall or classic utilization) is currently penalised |
| `rec_ram_pressure` | bool | Memory pressure / utilization is currently penalised |
| `rec_io_pressure` | bool | I/O PSI stall time is currently penalised |
| `rec_disk_low` | bool | Disk free space is below the storage-type threshold |
| `rec_power_unstable` | bool | RPi under-voltage detected |
| `rec_cpu_ram_unmeasured` | bool | No PSI and no sensor selected for CPU and/or RAM: the value is not measured and left out of the hardware score (`cpu_ram_source` is `partial` or `none`) |
| `rec_zombie` | bool | At least one zombie entity is reported |
| `rec_integration_health` | bool | At least one integration config entry is in an unhealthy state (source of the Integration Health penalty) |
| `rec_backup_stale` | bool | `binary_sensor.backups_stale` is on, or a schedule is set and the last successful automatic backup is older than `backup_max_age_hours`, or the last backup of the external backup sensor is older than `backup_external_max_age_hours` (`backup_status` is `stale`) |
| `rec_backup_unverified` | bool | Backups cannot be checked: no automatic backup schedule, no usable source, or no successful backup known (`backup_status` is `not_configured`, `no_source` or `unknown`), and no working add-on or external backup; set together with its recommendation (the cause the built-in backups name, or `backup_missing_since` once no backup has been seen for 5 minutes); in the first 5 minutes after a start only with a stored `backup_missing_since` |
| `rec_updates_pending` | bool | At least one non-ignored update entity has had the same offered version pending for 7 days as seen by HAGHS (also across restarts) |
| `rec_core_lag` | bool | HA Core is ≥ 3 months behind the latest release, the Core update entity is not ignored and that release is not skipped in Home Assistant |
| `rec_core_lag_ignored` | bool | HA Core is ≥ 3 months behind the latest release, but the Core update entity is ignored by an ignore label (on the entity, its device or parent device, or its area; a conditional label while it is active) or an ignore pattern: shown without points, `rec_core_lag` stays false |
| `rec_core_lag_skipped` | bool | HA Core is ≥ 3 months behind the latest release, but that release is skipped in Home Assistant (the Core update entity's `skipped_version` equals its `latest_version`): shown without points, `rec_core_lag` stays false; a newer release counts again. An ignore label or pattern wins (`rec_core_lag_ignored`) |
| `rec_db_over_limit` | bool | Database size exceeds the dynamic limit |
| `rec_repairs` | bool | At least one open repair issue from another integration is counted |
| `rec_stale` | bool | An overdue watched entity triggers the reporting recommendation; passive candidates alone do not |
| `rec_config_audit` | bool | Config-Audit bonus points are missing (means "bonus not earned", not "config is bad") |
| `rec_dead_devices` | bool | At least one dead device (all monitored entities in `DEAD_DEVICE_DOMAINS` unavailable past their respective grace periods) is reported; unknown does not count as an outage (informational, no score impact) |
| `rec_empty_devices` | bool | At least one empty device (no entity at all, see `empty_device_count`) is reported; informational, no score impact |
| `rec_pillar_fallback` | bool | At least one pillar calculation failed or timed out during the current refresh attempt |
| `rec_update_failed` | bool | The current update attempt failed outside a guarded pillar calculation |
<!-- END GENERATED: attributes -->

**Calculation failures:** Neutral fallback values are not successful measurements. If a pillar fails or times out, `pillar_fallbacks` names the affected pillar and `recommendations` includes a warning instead of an all-clear message. The dashboard card shows the failure as a status line. If the outer update cycle fails, `update_cycle_failed` is set and the existing numeric result is retained, or neutral values are returned on the first update. A successful refresh clears the failure indicators. Failure indicators do not change the score.

## Recommendation texts

Each `rec_*` flag adds its line to `recommendations` while it is set (`rec_backup_unverified` up to two: the cause the built-in backups name, then the line with the day the backup source went silent); with no flag set the line reads as in the last row. Exception: after a failed update cycle (`update_cycle_failed`) the other flags keep their last values, and `recommendations` shows only the failure warning. The table is generated from the English texts (`strings.json`); placeholders in braces are filled at runtime.

<!-- BEGIN GENERATED: recommendations (script/gen_docs.py) -->
| Flag | Recommendation text (English template) |
|---|---|
| `rec_cpu_load` | `Optimization: PSI CPU stall time is impacting score ({cpu_pct:.1f}%).`<br>`Optimization: CPU utilization is impacting score ({cpu_pct:.1f}%).` |
| `rec_ram_pressure` | `Optimization: PSI memory stall time is impacting score ({ram_pct:.1f}%).`<br>`Optimization: Memory utilization is impacting score ({ram_pct:.1f}%).` |
| `rec_io_pressure` | `Optimization: I/O pressure is impacting score ({io_pct:.1f}%).` |
| `rec_disk_low` | `Disk Space: Only {free_gb:.1f} GB free on {storage_type}!`<br>`Disk Space: Less than 10% free ({free_gb:.1f} GB)!` |
| `rec_power_unstable` | `Power: Under-voltage detected: unstable power supply!` |
| `rec_cpu_ram_unmeasured` | `Hardware: CPU and/or RAM are not measured (no PSI, no sensor selected); the hardware score uses the other components.` |
| `rec_zombie` | `Entities: {count} entity does not answer. Check before deleting: unavailable is not the same as unused.`<br>`Entities: {count} entities do not answer. Check before deleting: unavailable is not the same as unused.` |
| `rec_integration_health` | `Integrations: {count} integration entry failed to set up.`<br>`Integrations: {count} integration entries failed to set up.` |
| `rec_backup_stale` | `Security: Stale backup detected!` |
| `rec_backup_unverified` | `Backups: No automatic backup schedule is set up in Home Assistant.`<br>`Backups: Home Assistant reports no successful automatic backup (none yet, or the backup sensors are unavailable).`<br>`Backups: Backup source silent since {date}; {points} points from {due}. Set up automatic backups in Home Assistant, or confirm backups made elsewhere in the HAGHS options (external backup sensor, or the switch for backups outside Home Assistant).` |
| `rec_updates_pending` | `Maintenance: {count} update pending.`<br>`Maintenance: {count} updates pending.` |
| `rec_core_lag` | `Legacy: Core version is ≥3 months old.` |
| `rec_core_lag_ignored` | `Legacy: Core version is ≥3 months old; Core lag is ignored by label or pattern (no points).` |
| `rec_core_lag_skipped` | `Legacy: Core version is ≥3 months old; the update to {version} is skipped (no points until a newer version is offered).` |
| `rec_db_over_limit` | `Database: DB ({db_gb:.1f} GB) exceeds dynamic limit ({limit_gb:.1f} GB).` |
| `rec_repairs` | `Repairs: {count} open repair issue detected.`<br>`Repairs: {count} open repair issues detected.` |
| `rec_stale` | `Stale reporting: {count} watched entity has not reported for more than {hours} h; application penalty {penalty} points before the configuration bonus.`<br>`Stale reporting: {count} watched entities have not reported for more than {hours} h; application penalty {penalty} points before the configuration bonus.` |
| `rec_config_audit` | `Config-Audit: {missing} bonus points not earned ({reasons}).`<br>`recorder keeps more than 10 days and the database is above its limit`<br>`recorder keeps more than 10 days and HAGHS does not know how large the database is, a size sensor in the HAGHS settings can tell`<br>`no entity filter`<br>`recorder not found` |
| `rec_dead_devices` | `Devices: {count} device with all monitored entities unavailable past the grace period.`<br>`Devices: {count} devices with all monitored entities unavailable past the grace period.` |
| `rec_empty_devices` | `Devices: {count} device without any entity.`<br>`Devices: {count} devices without any entity.` |
| `rec_pillar_fallback` | `Calculation: {pillars} failed or timed out; neutral fallback values are not measurements.` |
| `rec_update_failed` | `Calculation: The update cycle failed; previous results or neutral initial values are shown.` |
| (none set) | `System optimized` |
<!-- END GENERATED: recommendations -->
