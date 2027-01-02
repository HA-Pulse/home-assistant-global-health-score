[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Configuration and labels

Setup, every option, external databases, ignore labels, dynamic exclusions, pattern-based ignore and stale reporting in full. The README has the short version.

## Configuration

HAGHS needs Home Assistant 2026.6 or newer. It is installed via the **Marketplace** (Home Assistant 2026.11 and later) or **HACS** (2026.6 to 2026.10) and configured via the **UI**.

### 1. Prerequisites

Where the Linux kernel provides PSI, nothing is needed. Otherwise install the built-in [**System Monitor**](https://www.home-assistant.io/integrations/systemmonitor/) integration via **Settings > Devices & Services > Add Integration** and search for "System Monitor". This is a **native HA integration**, it is not in the Marketplace or HACS.

After adding it, navigate to its entity list and **manually enable** the processor and memory usage entities (they are disabled by default), for example:
* `sensor.system_monitor_processor_use` (Percentage %)
* `sensor.system_monitor_memory_usage` (Percentage %)

> **Note:** Where the Linux kernel provides PSI, HAGHS uses it automatically and these sensors are only a safety net. They are optional in the setup flow; without PSI the System Monitor sensors are suggested when HAGHS finds them, but HAGHS never selects them by itself.
> > **Without PSI and without these sensors:** HAGHS still sets up and keeps running. CPU and/or RAM are left out of the hardware score, a recommendation line says so, and a non-blocking **Repair** in *Settings > System > Repairs* lets you pick the missing sensor (System Monitor's processor and memory sensors are pre-filled when found; both fields are optional, an empty field keeps its setting). Submitting it includes them without restarting Home Assistant.

**That's it.** Database size and disk usage are detected automatically. No `configuration.yaml` changes needed.

### 2. Installation & Setup
1.  **Home Assistant 2026.11 and later:** open **Settings > Marketplace**, search for **HAGHS** and select **Install**; the setup opens right away, no restart needed (continue with step 3). **2026.6 to 2026.10:** download **HAGHS** in **HACS** and **Restart Home Assistant**.
> **Note on manual installation:** Each release attaches a pre-built `haghs.zip` asset (see the GitHub Releases page) that can be downloaded manually and extracted into `<config>/custom_components/` (it contains the `haghs` folder). The Marketplace and HACS install straight from the repository content.
2.  Go to **Settings > Devices & Services > Integrations > Add Integration** and search for **HAGHS**.
3.  Check the one question HAGHS asks (since v2.7.0; everything else has a default and is in the settings):
    * **Storage type** (SD card / SSD or hard disk / eMMC): preselected with what Linux says about the device Home Assistant stores its data on. A volume (LVM), an encrypted disk or a RAID is what lies below it. Where that is not to be found out (a network share, some containers), SD card is preselected, so please check it.
    * **CPU** and **RAM** sensors only appear when your host has no PSI data; the sensors of System Monitor are preselected if they are there.
4.  Open **HAGHS** in the sidebar. The first score is there within a minute, and the check-up goes through what costs points. For five minutes after a start of Home Assistant, missing entities do not count yet.

The label `haghs_ignore` is created with the setup. An external database, labels, patterns and everything else: [Options Flow](#3-options-flow-runtime-settings).

#### Updates and beta versions
- **Updates:** new HAGHS versions appear under **Settings > Updates**. An update needs a restart of Home Assistant; on 2026.11 and later a repair reminds you and can restart for you. Installations made with HACS move to the Marketplace automatically when you update Home Assistant to 2026.11 and keep receiving updates.
- **Beta versions on Home Assistant 2026.11 and later:** go to **Settings > Devices & Services > Marketplace**, open the HAGHS device, enable the **Pre-release** entity (disabled by default) and turn it on. The Marketplace checks for new versions every 6 hours.
- **Beta versions on 2026.6 to 2026.10 (HACS):** open HAGHS in HACS, use the three-dot menu, **Redownload**, turn on **Show beta versions**, pick the version and restart Home Assistant.

### 3. Options Flow (Runtime Settings)
After setup, open the HAGHS settings to adjust the fields below: select the gear of the HAGHS entry under **Settings > Devices & Services > Integrations > HAGHS**. Since v2.6.0 the gear of a loaded entry opens the [Settings of the HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#settings) (in the panel under **All > Settings**, with the sections Ignore, Zombies and silent sensors, Backup, Measurement, Integrations and Sidebar); for an entry with a setup problem, or when the panel could not be registered, it opens the options dialog with the same fields (the table is generated from the options form; "none" means the field has no default, the form shows your current values).

<!-- BEGIN GENERATED: options (script/gen_docs.py) -->
| Option | Default | Range | Description |
|---|---|---|---|
| **CPU usage sensor** | none | – | Smart fallback only. HAGHS uses high-precision Linux PSI (Pressure Stall Information) values from your host system by default to calculate the score. This manual sensor is only used if your system does not provide PSI data (e.g. Windows, older Docker setups, or non-Linux hosts). Without PSI, an empty field is not measured and is left out of the hardware score; HAGHS still sets up. Select the sensor that reports CPU usage in percent (e.g. 'Processor Use'). |
| **RAM usage sensor** | none | – | Smart fallback only. HAGHS uses high-precision Linux PSI (Pressure Stall Information) values from your host system by default to calculate the score. This manual sensor is only used if your system does not provide PSI data (e.g. Windows, older Docker setups, or non-Linux hosts). Without PSI, an empty field is not measured and is left out of the hardware score; HAGHS still sets up. Select the sensor that reports memory usage in percent (e.g. 'Memory usage'). |
| **Storage type** | `sd-card` | `sd-card`, `ssd`, `emmc` | Choose the type of storage your HA instance runs on. SD card is the safe default for Raspberry Pi setups. SSD uses percentage-based thresholds instead of absolute free space. |
| **Ignore labels** | none | – | Select one or more labels from your Home Assistant labels. Entities, devices and areas carrying any of these labels are excluded from zombie detection, update penalties (Core 3 or more months behind the latest release included: it is then shown without points), stale reporting, the empty device check and Backup Health, and a dead device is hidden once all of its monitored entities are ignored; a label on a parent device also covers its child devices. Toggle exclusions dynamically from an automation with the 'homeassistant.add_label_to_entity' and 'homeassistant.remove_label_from_entity' service actions provided by the Spook custom integration (Home Assistant itself has no label service), e.g. switch a 'vacation' label on while you are away. Create the labels first under Settings → Labels if they do not exist yet. |
| **Ignore entity-id patterns** | none | – | Optional list of glob patterns matched against the entity_id (one per line). Entities whose id matches any pattern are excluded from zombie detection, the unregistered listing, update penalties (Core 3 or more months behind the latest release included: it is then shown without points), stale reporting and Backup Health (the only way to switch off the add-on's binary_sensor.backups_stale), and a dead device is hidden once all of its monitored entities are ignored. Use this for entities without a unique ID, which cannot carry a label (e.g. 'sensor.docker_*'). Wildcards * and ? are supported. |
| **Database size sensor (optional)** | none | – | Only needed for external databases (MariaDB, PostgreSQL). Leave empty to use the built-in SQLite auto-detection. The sensor must report the database size, in MB, GB or another unit for data (e.g. 'sensor.mariadb_size'). |
| **Stale threshold (hours)** | `24` | 1–8760 h | Time since the last state report, not the last value change. Whole hours from 1 to 8760; default: 24. Passive findings cover sensor and binary_sensor only and do not affect the score. |
| **Stale watch labels** | none | – | Opt entities in to stale scoring using labels applied directly to entities in any domain. Device and area labels do not opt in. Ignore rules take priority. Each overdue watched entity costs 5 application points, capped at 10 before the configuration bonus; application score is at most 99 while any are overdue. Leave empty to disable stale scoring. |
| **Conditional ignore labels** | none | – | Extra ignore labels that apply only while the helper below is on, e.g. a 'vacation' label during a vacation mode. They exclude entities, devices and areas like the ignore labels above, except in Backup Health: a backup sensor hidden only by a conditional label is not read, like a missing one, and does not confirm backups made elsewhere. Leave empty to disable. |
| **Active while (helper)** | none | – | An input_boolean, switch or binary_sensor. While it is 'on', the conditional ignore labels apply; 'off', unavailable, unknown or a deleted helper means they do not. Switch it from an automation with a normal Home Assistant action (e.g. input_boolean.turn_on), no Spook needed. HAGHS updates right after the helper changes. |
| **Update interval** | `60` | 10–3600 s | How often HAGHS recalculates the health score, in seconds. Lower values mean faster updates but slightly more CPU usage. Default: 60 seconds. |
| **Zombie grace period (minutes)** | `5` | 1–240 min | How long an entity must stay 'unavailable' (in device domains such as lights or switches also 'unknown') before HAGHS counts it as a zombie. Allowed range: 1 to 240 minutes. Lower values make detection more aggressive (more false positives from briefly-offline devices). Higher values mask short outages but let real failures linger. Default: 5 minutes. |
| **Battery-class grace period (minutes)** | `60` | 1–240 min | Extended grace period specifically for entities with 'device_class: battery'. Zigbee and Homematic radios routinely take longer than the regular window to re-poll battery devices, so flagging them as zombies after only the regular grace period (default 5 minutes) produces false positives. Allowed range: 1 to 240 minutes. If you set this lower than the regular grace, battery-class entities count as zombies sooner than other entities. Default: 60 minutes. |
| **External backup sensor** | none | – | For backups made outside Home Assistant (for example Proxmox or a NAS): a timestamp sensor or a date-and-time helper (input_datetime) with the time of the last successful backup. HAGHS checks it like its own backup sources: older than the maximum age below costs 30 application points, once for all sources. An unavailable sensor never counts as stale; if it stays silent and no other source reports a working backup, the 14 days of "no backup detected" run. HAGHS reads it locally and never guesses backups by entity names. |
| **Maximum age of the external backup (days)** | `8` | 1–60 d | How old the last backup from the external sensor may be. Whole days from 1 to 60; default: 8. |
| **Backups are made outside Home Assistant and cannot be checked** | `False` | – | Switch on when your backups run outside Home Assistant and nothing in Home Assistant reports them. As long as no source reports ok or stale, HAGHS then shows the backup status as confirmed by you and deducts nothing, a deduction already due included. Otherwise, without a working backup, the 30 points count 14 days after the last working backup HAGHS saw; a repair shows once no backup has been seen for 5 minutes. A stale backup that Home Assistant or the external sensor reports still counts. |
| **Show HAGHS in the sidebar** | `True` | – | Shows the HAGHS panel (score, what costs points, history and settings) as an item in the sidebar for administrators. Switched off, the panel stays reachable through the gear of the HAGHS entry under Settings > Devices & services, or at /haghs. |
| **Exclude integration entries from Integration Health** | none | – | Select individual integration entries to exclude from the Integration Health count, penalty and recommendation. Each entry is identified by its title, domain and entry ID. Leave empty to include all entries. This does not exclude entities or devices from zombie detection, and does not ignore Repairs. Device and entity ignore labels do not exclude integration entries. |
<!-- END GENERATED: options -->

Changes apply immediately, no restart required. The conditional ignore labels and their helper are set together, see [Dynamic exclusions via automation](#dynamic-exclusions-via-automation); the stale options are explained under [Stale reporting](#stale-reporting).

### Excluding individual integration entries

If an integration entry is expected to fail while a device is powered off, select that specific entry in **Exclude integration entries from Integration Health** (in the panel **Leave out integrations**). For example, excluding one ADB entry does not exclude another ADB entry. Entries remain selectable even if setup failed before any devices or entities were created. The entry ID distinguishes entries with the same name.

Excluded entries no longer contribute to Integration Health's unhealthy count, penalty, recommendation or rec_integration_health flag. Other entries still cost up to 5 points each, capped at 15 (less what their own zombie entities already cost, see [Scoring](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/scoring.md)). Clear the entire selection to include all entries again; the empty selection persists after restart. Removed entries do not cause errors.

This exclusion only affects Integration Health. Zombie and device detection, update checks and Repairs are separate. Ignore labels do not apply to integration entries, with one exception (since v2.7.0): an entry that waits for its device does not count when you ignore every enabled entity it has that could count as missing. HAGHS does not detect intentional power-off or test network reachability.

<details>
<summary><b>External Database (MariaDB / PostgreSQL)</b> - full SQL-sensor walkthrough</summary>

### External Database (MariaDB)

If you use an **external database** (MariaDB) instead of the built-in SQLite, HAGHS cannot auto-detect the database size. To enable database monitoring for your setup:

**1. Create a SQL sensor (no YAML needed):**

Go to **Settings > Devices & Services > Add Integration > search "SQL"** and fill in (see the [SQL integration docs](https://www.home-assistant.io/integrations/sql/) for every field):

- **Database URL:** `mysql://USER:PASSWORD@IP_ADDRESS/homeassistant?charset=utf8mb4`
  *(Leave empty if MariaDB is already configured as your Recorder database)*
- **Name:** `MariaDB Size`
- **Query:**
  ```sql
  SELECT ROUND(SUM(data_length + index_length) / 1024 / 1024, 2) AS size_mb
  FROM information_schema.tables
  WHERE table_schema = 'homeassistant';
  ```
  *(Replace `homeassistant` with your actual database name)*
- **Column:** `size_mb`

In **Advanced Options:**

- **Unit of Measurement:** `MB`
- **Device Class:** `Data size`
- **State Class:** `Measurement`

### Alternative (PostgreSQL)

If you use PostgreSQL instead of MariaDB, replace the SQL query with:

```sql
SELECT ROUND(pg_database_size('homeassistant') / 1024.0 / 1024.0, 2) AS size_mb;
```

(Replace `homeassistant` with your actual database name.)

Credit: [@cryptomilk](https://github.com/cryptomilk) in [#82](https://github.com/HA-Pulse/home-assistant-global-health-score/issues/82).


**2. Select the sensor in HAGHS:**

Open the HAGHS settings (the gear of the HAGHS entry, see [Options Flow](#3-options-flow-runtime-settings); in the panel the section Measurement) and select your new sensor in the **"Database size sensor (optional)"** field (in the panel **Size of an external database**).

> **Note:** If left empty, HAGHS uses the built-in SQLite auto-detection. Since v2.7.0 that is the file the recorder writes to, also when `db_url` puts it in another folder. With an external database and no sensor the database part is neutral, and a leftover SQLite file from before the switch does not count, nor does one without a running recorder. The sensor must report the size in a unit for data that Home Assistant knows (MB, GB, GiB, bytes and so on); since v2.7.0 HAGHS converts it, and a number without a unit counts as MB. A sensor in any other unit counts as unknown. If the sensor has no value, or no longer exists, its last value holds for 24 hours; after that HAGHS measures the SQLite file itself until the sensor is back (since v2.7.0). With an external database the size is then unknown. With a size sensor a history longer than 10 days earns its [bonus points](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/scoring.md) too, while the database is within its limit.

</details>

## Label Configuration (Smart Whitelisting)
To prevent false positives from sleeping tablets or seasonal devices, you have three ways to exclude entities from HAGHS scoring - pick whichever feels most natural:

1. **Disable the entity** (*Settings > Devices & Services > Entity > Disable entity*). HAGHS respects `entity_registry.disabled_by` automatically, so disabled entities never count as zombies or contribute to update penalties. No HAGHS configuration needed.
2. **Apply an ignore label** (described below) for entities you want to keep enabled but exclude from scoring (e.g. vacation devices, tablets that sleep).
3. **Use a glob pattern** (see *Pattern-Based Ignore* further down) for entities without a unique ID, which cannot carry a label.

If a device or an integration is off on purpose for a while and costs points, pause it in the HAGHS panel instead: it does not count until it is back, then it counts again by itself (see [Pauses](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#pauses)).

To use ignore labels:
1.  Go to **Settings > Areas, labels & zones > Labels**.
2.  The `haghs_ignore` label is created automatically during setup. Create additional labels if needed (e.g. `vacation`, `guest_mode`).
3.  Open the HAGHS settings (the gear of the HAGHS entry, see [Options Flow](#3-options-flow-runtime-settings); in the panel the section Ignore) and add every label you want HAGHS to honour to the **Ignore labels** field. The field accepts a list, so all listed labels are evaluated.
4.  Assign any of those labels to any **Area**, **Device**, **Entity**, or **Update Entity**.
    * **Tip:** Assigning a label to a **Device** automatically whitelists **all underlying entities** belonging to that specific device. On a parent device (Home Assistant 2026.11+) the label also covers the entities of its child devices, for example every socket of a power strip.
    * **Area Tip:** An ignore label on an area excludes entities whose effective Home Assistant area is that area. An entity's own area takes precedence over its device's area; entities without their own area inherit the effective device area. Existing entity and device ignore labels remain independent exclusion rules. Area and label changes take effect on the next regular evaluation.
    * **Update Tip:** Labelled update entities are excluded from the update count and penalty. Since v2.6.0 this includes Core lag (Home Assistant Core 3 or more months behind): with an ignore label on the Core update entity, its device or its area (a conditional label while it is active, or an ignore pattern, too) it costs no points and is shown as a note without points (disabling that entity turns the Core lag check off). A Core version you skip in Home Assistant (**Skip** on the Core update) costs no Core lag points either and shows the same kind of note, until a newer version is offered.
    * **Note on `hidden_by`:** Hiding an entity from auto-generated dashboards does **not** exclude it from HAGHS. To exclude a hidden entity, disable it or apply an ignore label.

### Dynamic exclusions via automation

Area, device and entity ignore labels do not exclude whole integration entries from Integration Health. Use the separate integration-entry selection in the HAGHS options for that purpose.

**Conditional ignore labels.** In the HAGHS options, put a label like
`vacation` into **Conditional ignore labels** and pick a helper (for example
`input_boolean.vacation_mode`) in **Active while (helper)**. While the helper is `on`,
entities, devices and areas with that label are excluded like with a normal ignore
label (except a backup sensor: hidden only by a conditional label it is not read, like a
missing one, see [Backup Health](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/scoring.md#pillar-2-application-hygiene-60));
when it is `off`, `unavailable`, `unknown` or deleted, they count again.
An automation only switches the helper with a normal Home Assistant action, and HAGHS
updates right after the change. The sensor attribute `conditional_ignore_active` shows
whether the labels currently apply.

```yaml
# Vacation mode on: the conditional ignore labels apply
- alias: HAGHS vacation start
  triggers:
    - trigger: time
      at: "08:00:00"
  actions:
    - action: input_boolean.turn_on
      target:
        entity_id: input_boolean.vacation_mode
```

**Switch the label on the entities.** The label actions used below come from the
[Spook](https://spook.boo) custom integration; Home Assistant has none of its own.
Without it, assign or remove the labels in the UI. List a label like `vacation` in the HAGHS *Ignore labels* field, then
assign/remove it from automations:

```yaml
# Toggle the `vacation` label on a group of entities (requires Spook)
# (use homeassistant.remove_label_from_entity with the same data when vacation ends)
- alias: HAGHS vacation start
  triggers:
    - trigger: time
      at: "08:00:00"
  actions:
    - action: homeassistant.add_label_to_entity
      data:
        label_id: vacation
        entity_id:
          - light.terrace
          - switch.coffee_machine
          - vacuum.robot
```

For device labels, Spook provides `homeassistant.add_label_to_device` and
`homeassistant.remove_label_from_device` with `label_id` and `device_id` (see the [Spook documentation](https://spook.boo)).

HAGHS picks up the change automatically on its next refresh; no reload needed.

### Pattern-Based Ignore (for entities without a unique ID)

Some integrations create entities without a unique ID. These exist only in the state machine, have no entity-registry entry, and therefore cannot carry a label. When such an entity is in a zombie state past the grace period (the zombie rule in [Scoring](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/scoring.md)), it is reported as *unregistered* (informational only, no score impact, see [Sensor Attributes](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/attributes.md)) and never counted as zombies.

Open the HAGHS settings (the gear of the HAGHS entry, see [Options Flow](#3-options-flow-runtime-settings); in the panel the section Ignore) and fill the **Ignore entity-id patterns** field (in the panel **Ignore by pattern**) with one glob pattern per line. Matching entities are excluded from zombie detection, the unregistered listing, update penalties (Core 3 or more months behind the latest release included: it is then shown without points), stale reporting and Backup Health (an ignore pattern is the only way to switch off the add-on's `binary_sensor.backups_stale`), and a dead device is hidden once all of its monitored entities are ignored.

Examples:
- `sensor.docker_*` - every Docker monitor sensor
- `sensor.torque_*` - every Torque OBD sensor
- `binary_sensor.test_?` - `binary_sensor.test_` followed by exactly one character (e.g. `binary_sensor.test_1`)

Wildcards `*` and `?` are supported (standard glob syntax). A malformed pattern does not raise an error; it simply matches literally (e.g. an unclosed `[`), so a single typo never disables the rest of the list.


### Stale reporting

HAGHS checks when Home Assistant last received a state report, not when the value last changed. Passive checks cover only sensor and binary_sensor entities. The default stale threshold is 24 hours; you can set it from 1 to 8760 whole hours in the integration options. A state is a candidate only after this threshold has been exceeded.

The passive list does not affect your score. To opt in to scoring, select Stale watch labels in the integration options and apply one of those labels directly to each entity that must keep reporting. Watched entities can belong to any domain. Device and area labels do not opt entities in. Ignore rules take priority. Each overdue watched entity costs 5 application points, capped at 10 before the configuration bonus. While a watched entity is overdue, the application score cannot exceed 99. These are explicit project rules, not validated failure probabilities.

The sensor exposes stale_candidate_count and stale_candidates for passive findings in sensor and binary_sensor, stale_watch_count and stale_watch_entities for opted-in findings in any domain, stale_penalty for the raw application deduction, stale_threshold_hours for the active threshold, and rec_stale for the watched-entity recommendation. Both lists are sorted and limited to 100 entity IDs; their counts remain complete. Watched entities outside sensor and binary_sensor appear only in the watched list and count, not in the passive list and count. The two entity-ID lists remain visible as current attributes but are excluded from recorder history; the counts remain recorded.

Unknown, unavailable, disabled, ignored and HAGHS-owned entities are excluded from this check. Entities without registry entries may appear in the passive list only if they belong to sensor or binary_sensor, but cannot opt in through entity labels. Old reports are a reason to investigate, not proof of a broken device: quiet integrations and devices can legitimately stop reporting.

Data source: Home Assistant state.last_reported. No recorder queries, external requests or device polling are added.
