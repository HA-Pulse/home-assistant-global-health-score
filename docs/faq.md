[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# FAQ

Every frequently asked question in full. The README keeps the most important ones.

## What is the HAGHS panel?

Since v2.6.0 HAGHS has its own page at `/haghs` for administrators, with an optional sidebar item; the gear of the HAGHS entry under **Settings > Devices & services** opens its settings there. **Today** shows the score and what costs points, grouped into causes: one tablet that is off is one line. Each cause says what happened, what it costs and who uses it, and asks what applies; "It is off on purpose" pauses it until it is back. **History** says what moved the score. **All** has every list (zombie entities, updates, repairs, devices, excluded), the measured values, every HAGHS setting and a report for a forum or an AI assistant, with the zombie entities as CSV. From there you can also recalculate, ignore, disable or undo, delete, install updates and start a backup. It runs locally and loads nothing from the internet. Details in [The HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).

## Why do I still see zombies or Repairs after excluding an integration entry?

The integration-entry exclusion only changes Integration Health. It does not suppress entity or device detection, update checks or Repairs. Review those findings separately and use their existing exclusion or ignore mechanisms where appropriate. Since v2.6.1 an entry whose missing entities already cost 5 points or more costs nothing on top (unless the missing entities of other devices already cost the full 20), so excluding only the entry often does not change the score. To take a device that is off on purpose out of the score as a whole, use **It is off on purpose** in the panel.

## How do I hide entities during a vacation?

Use the **Conditional ignore labels** with a helper such as `input_boolean.vacation_mode`. While the helper is `on`, the labels act as ignore labels (a backup sensor hidden only by them is not read, like a missing one, see [Backup Health](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/scoring.md#pillar-2-application-hygiene-60)); switch it from your vacation automation. Details in [Dynamic exclusions via automation](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/configuration.md#dynamic-exclusions-via-automation).

## Can I delete all zombie entities?

No, not without checking them. A zombie only means that the entity has been `unavailable` (in device domains such as lights, switches and device trackers also `unknown`) for longer than the grace period. That also happens during a temporary outage, for an idle device or for an entity that only reports in some operating modes. Check the entity's integration, device and config entry before deleting it; for entities you want to keep, use an ignore label or disable them. With more than 100 zombies, `zombie_count_per_integration` shows which integration they come from. `zombie_reasons` tells you why each one is listed: only `config_entry_missing` is a strong hint of an orphaned entity; `integration_not_loaded`, `not_provided` and `unavailable` are no reason to delete.

## Can HAGHS delete something in my Home Assistant?

Only when an administrator asks for it in the HAGHS panel, after a preview and a confirmation; HAGHS never deletes an entity or device on its own. The panel offers **Delete entry** only where Home Assistant itself would allow it (the entity has no state, or its state was restored because its integration no longer provides it). **Delete device** needs every enabled entity of the device to be a zombie that still does not work right now (an `unknown` sensor or button is no zombie and keeps the device), the device to belong to one integration and that integration to support removing devices. The dialog lists everything that goes, disabled entities marked "(disabled)", offers **Disable instead** and needs a tick on "I understand that this cannot be undone". If the list changed since the dialog opened, nothing is deleted and the dialog shows the new list. Each delete is one call to Home Assistant's own API and lands in the panel's action log. Details in [Delete, install, back up](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#delete-install-back-up).

## How do I find and remove empty devices?

An empty device has no entity at all, often a leftover after removing or re-pairing a device. HAGHS lists them in `empty_devices` and `empty_device_ids` (first 100, same order; `empty_device_count` has the full number). The HAGHS panel lists them under **All > Devices to look at**; a tap opens the device in Home Assistant. In **Developer tools > Template** you get the same list:

```jinja
{% set e = 'sensor.system_ha_global_health_score' %}
{% set names = state_attr(e, 'empty_devices') or [] %}
{% set ids = state_attr(e, 'empty_device_ids') or [] %}
{% for name in names %}
- {{ name }}: /config/devices/device/{{ ids[loop.index0] }}
{% endfor %}
```

To remove one, open its device page and use **⋮ > Delete**. This option only appears when the integration supports removing devices; otherwise remove the device in the integration itself (for example exclude or remove it there, or delete the integration entry it belongs to). To keep a device and stop the report, give the device (or its area) the `haghs_ignore` label; on a parent device the label also covers its child devices, and a label on the parent's area covers a child device that has no area of its own. Empty devices never cost points.

## Why is my score so low?
Open the HAGHS panel: **Today** lists what costs points, the biggest cause first, and **Why …?** shows the score as a bill. Without the panel, the `recommendations` attribute says in one sentence each what costs points (for example "5 updates pending" or "Stale backup detected").

## Does HAGHS send any data to external servers?
No. All data collection is strictly local. HAGHS reads directly from Linux kernel interfaces (`/proc/pressure/*`), `psutil`, and the HA internal state machine. HAGHS sends nothing to outside servers. An update or a backup you start from the panel is handled by Home Assistant itself, as from its own pages.

## How many people use HAGHS?
The installs badge shows Home Assistant's opt-in analytics ([custom_integrations.json](https://analytics.home-assistant.io/custom_integrations.json), key `haghs`). Only installations whose owners enabled analytics are counted, and most do not. Home Assistant estimates "4-5x more installations than people that opt-in to analytics" ([100,000 installations in analytics!](https://www.home-assistant.io/blog/2021/11/12/100k-analytics/)), so the real number of HAGHS installations is higher than the badge.

## Does HAGHS work with Docker / Kubernetes?
Yes. HAGHS reads disk usage via `psutil` and the database size from the SQLite file or the configured sensor. The Core update entity is detected dynamically, no Supervisor dependency.

## How does PSI work and why does HAGHS use it?
[PSI (Pressure Stall Information)](https://docs.kernel.org/accounting/psi.html) is a Linux kernel feature that measures how long tasks wait for CPU, memory, or I/O, rather than how busy a resource is. HAGHS uses PSI as the primary metric where available, falling back to classic utilization sensors on systems without PSI support. Because their scales differ fundamentally, HAGHS uses separate penalty thresholds for each. When PSI is active, I/O monitoring is also included, giving a 4-component hardware score (CPU + RAM + I/O + Disk). Without PSI, the score averages Disk with the CPU and RAM values that have a sensor selected (1 to 3 components, plus I/O pressure when the kernel provides it). The classic sensors selected during setup are only used when PSI is unavailable.

## I use an external database (MariaDB / PostgreSQL). How do I monitor it?
See [External Database](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/configuration.md#external-database-mariadb) for full setup instructions. The sensor must report the database size in **MB**. Without a sensor HAGHS measures `home-assistant_v2.db` in the config folder; only when that file does not exist is the database part neutral. A leftover SQLite file from before the switch is still measured.

## Do I still need a disk usage sensor?
No. HAGHS reads disk usage directly via `psutil`. No manual sensor selection required.

## How are update penalties calculated?
Each update whose offered version HAGHS has seen pending for at least 7 days (also across restarts) costs **5 pts**. A Core version lag (≥3 months behind) adds **20 pts**; since v2.6.0 an ignore label on the Core update entity, its device or its area (also a conditional label while it is active, or an ignore pattern) switches it off like disabling that entity, and the lag is then shown as a note without points; a Core version you skip in Home Assistant costs no Core lag points either until a newer version is offered. The combined penalty is capped at **35 pts**.

## How does the zombie grace period work?
Entities that just entered a zombie state (`unavailable`, in device domains also `unknown`) are ignored for **5 minutes by default**, configurable in the Options Flow from 1 to 240 minutes. This prevents your score from dropping during brief network hiccups or device reboots. Battery-class entities (`device_class: battery`) get a separate, longer window (default 60 minutes).

What already counted before a restart of Home Assistant and is still missing counts again as soon as Home Assistant has started, with its real "since" (since v2.6.1). What is missing only since the restart gets the full grace period.

## Why is my score capped at 99 right after a restart?
A cap at 99 means a zombie, an open repair or an overdue watched entity is reported; the Config-Audit bonus can never lift it to 100. A restart itself does not create zombies: zombie detection waits for `EVENT_HOMEASSISTANT_STARTED` before its first run, and an entity that did not count before the restart gets the full grace window from there (`max(last_changed, boot_time)`).

## Do I need to remove and re-add HAGHS after an update?
No. Config entries of every older version (1.x, 2.x, 3.0–3.4) are migrated to the current layout automatically on the next restart, also for users who saw the *"Migration handler not found"* warning on v2.2.x (#75).

## Why did my score change after an update?
The [release summaries](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/changelog.md) list the behavior changes per release; v2.3.0, v2.4.0, v2.5.0, v2.6.0 and v2.6.1 include upgrade notes. The recommendations and `rec_*` flags show which factors cost points right now.

## A pending update from yesterday is in the list but doesn't change my score yet. Why?
Because of the 7-day update grace period. The list is informational and shows every pending update that is not ignored or disabled; the **score** only deducts after HAGHS has seen that version pending for at least 7 days, also across restarts. If HAGHS cannot read its stored times, pending updates count from that moment and a HAGHS repair names the copy it kept of the unreadable file (if no copy could be kept, the repair says so and HAGHS does not overwrite the file).

## Can I change the update interval?
Yes. Open the HAGHS settings with the gear of the HAGHS entry under **Settings > Devices & Services > Integrations > HAGHS** (since v2.6.0 it opens the [Settings of the HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#settings), section Measurement; for an entry with a setup problem, or when the panel could not be registered, the options dialog) and adjust the update interval (10–3600 seconds). Lower values give faster updates, higher values save resources.

## What happens if a sub-calculation fails?
HAGHS wraps the whole update cycle in a safety net: a pillar that fails or times out (time limit 10 seconds) falls back to a neutral score (100 / no penalty) for that refresh and the failure is logged, so the sensor keeps updating. If a failure happens outside the two guarded pillars, the **last valid result is kept** instead, and only before the first successful update is a fully neutral result returned.
