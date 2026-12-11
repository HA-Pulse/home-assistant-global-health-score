[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Dashboard cards

Installation, entity ID, the Lite vs. Pro comparison and the HAGHS panel. The card configurations are [docs/cards/lite.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/lite.yaml) and [docs/cards/pro.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/pro.yaml): open the file, copy its content into a manual card (Edit dashboard → Add card → Manual; see the [dashboard docs](https://www.home-assistant.io/dashboards/cards/)).

## UI Integration

HAGHS provides all data as sensor attributes. The dashboard cards below are Lovelace configurations, keeping a clean separation between backend (sensor) and frontend (UI); since v2.6.0 HAGHS also brings its own page, see [The HAGHS panel](#the-haghs-panel). It shows the score and, for administrators, changes the HAGHS options (the gear of the integration opens it, see [Settings](#settings)) and, after a confirmation, can ignore, disable or recalculate (see [Actions](#actions)).

Below are two ready-to-use card configurations:

Both configurations are wired to the entity ID `sensor.system_ha_global_health_score`. If your sensor has a different ID (the ID comes from the sensor name "System: HA - Global Health Score"; it differs when you renamed the entity or another entity already had that ID), replace it everywhere it appears: the `entity:` line of the gauge card and the `{% set e = ... %}` line at the top of each markdown card.

A link to a single entity opens its more-info dialog directly on Home Assistant 2026.9 to 2026.12 (checked in a browser before each release). On 2026.6, the oldest supported version, the same link opens the entity list without the dialog; 2026.7 and 2026.8 were not checked. All other card links behaved the same on all checked versions.

### HAGHS Lite v1.4 (Quick Check)

A compact card for a fast overview, score, sub-scores, and actionable links.

<img width="492" height="403" alt="HAGHS Lite v1.4 dashboard card" src="https://raw.githubusercontent.com/HA-Pulse/home-assistant-global-health-score/main/docs/images/dashboard-lite.png" />

Configuration: [docs/cards/lite.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/lite.yaml)

### HAGHS Pro v1.4 (Command Center)

A comprehensive dashboard with full score breakdown, grouped zombies, database monitoring, recorder health, and deep-links.

<img width="328" height="1165" alt="HAGHS Pro v1.4 dashboard card" src="https://raw.githubusercontent.com/HA-Pulse/home-assistant-global-health-score/main/docs/images/dashboard-pro.png" />

Configuration: [docs/cards/pro.yaml](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards/pro.yaml)

### Lite vs. Pro Comparison

| Feature | Lite | Pro |
|---|:---:|:---:|
| Gauge with score | Yes | Yes |
| Hardware / Application score | One line | One line + live formula |
| Calculation failure (failed pillar, failed update cycle) | Status line | Status line |
| Conditional ignore labels active | No | Status line |
| Advisor recommendations (CPU, RAM, I/O, ...) | Inline | Dedicated card |
| Pending updates (by name) | Count + link | Full list + deep-link |
| Stale backup | Status line + link | Status line + link |
| No backup detected, no automatic backup schedule, no successful automatic backup reported, or a silent external backup sensor (links to the HAGHS options) | Status line + link | Status line + link |
| Zombie details | Count by reason + link | Grouped by domain, reason and "for" per entity, breakdown by reason and integration |
| Stale reporting (watched and passive) | Advisor line (watched only) | Watched list with a link per entity, passive list expandable |
| Repairs & unhealthy integrations | Count + link | Count + list + deep-link per integration |
| Dead devices (informational) | Count + link | Expandable list, link per device |
| Empty devices (informational) | Count + link | Expandable list, link per device |
| Unregistered entities (informational) | No | Expandable list, link per entity |
| Config-Audit bonus (earned) | No | Yes |
| Database size + warning | Warning line | Yes |
| Recorder health (purge + filter) | Tips + docs link | Yes + docs link |
| Metric source (PSI vs. Classic, CPU/RAM not measured) | Yes (detailed) | Yes (detailed) |
| Deep-links to HA settings | Yes | Yes |

## The HAGHS panel

Since v2.6.0 HAGHS brings its own page at `/haghs`, without a card to install. It shows the score with its band, both pillars with what lowers them (up to four rows per pillar; with more, three rows and "+N more", which opens the rest) and, under "what moves the score", every deduction and bonus with its points, largest first; where you can act, a link opens the matching Home Assistant page (the "no backup detected" row opens the HAGHS integration page), the database and the Config-Audit bonus link to the scoring docs, and the hardware rows and formula adjustments have no link. Notes that cost no points (dead devices, devices without entities, sensors that have not reported for a while and are not watched, entities without a unique ID, CPU/RAM not measured, backup not verified, no backup detected during the 14 days before its points, Core lag ignored by label or pattern) follow without points. The page reads the same score sensor as the cards. It changes something only when an administrator confirms an action: recalculate now, ignore or disable a zombie entity, or undo an ignore or disable (an entity's labels or its disabled state through Home Assistant's entity registry; without an ignore label, Ignore creates `haghs_ignore` and adds it to the entry's ignore labels). See [Actions](#actions).

- **Who sees it:** administrators only, like the HAGHS options.
- **Sidebar:** the option **Show HAGHS in the sidebar** (on by default, see [Configuration](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/configuration.md#3-options-flow-runtime-settings)) adds the item "HAGHS". Switched off, the page stays reachable through the link at the top of the HAGHS options or directly at `/haghs`. With several HAGHS entries the item shows while at least one of them has the option on.
- **Several HAGHS entries:** a selector in the top bar switches between them; `/haghs?entry=<entry id>` opens one directly (the older `?config_entry=` still works). A link to an entry that is not loaded says so and links to the integration page; it never shows another entry instead.
- **Light and dark:** colours follow your Home Assistant theme; the gauge arc and the advisor icons use the theme's warning and error colours, the status word below the score is green when healthy, in the theme's warning colour (like the arc) in the attention band and in the text colour in the critical band.
- **Saving options:** saving the HAGHS options reloads the entry; the open page stays, says so for a moment and updates when the entry is back.
- **Removing HAGHS:** the page goes when the last enabled HAGHS entry is deleted or disabled, and comes back when an entry is enabled again.
- **Languages:** English and German. In other languages the panel texts are English for now; names HAGHS already translates, such as the pillar names, keep their translation.
- **Renamed score entity:** the page follows the new entity ID without a restart.
- **Local only:** the page is served by Home Assistant itself and loads nothing from the internet.

The page is built in parts during the v2.6.0 betas. Each part below says what it adds. Throughout, Python decides and the page only draws: every number, every "excluded because", every gain and every allowed action comes from a WebSocket command. The score sensor gets no new attributes for the page, and everything of it lives in `custom_components/haghs/panel/`.

### Shell and shared layout

| Route | Page | Drawn from |
|---|---|---|
| `/haghs` | Overview | the score sensor's state |
| `/haghs/zombies` | Zombies | the snapshot |
| `/haghs/excluded` | Excluded | the snapshot |
| `/haghs/history` | History | the history command |
| `/haghs/settings` | Settings | the options command |
| `/haghs/export` | Export (toolbar icon) | the export commands |

- **Links:** every link the page writes keeps `?entry=<entry id>` and `?section=<id>`. `?config_entry=<entry id>` is read as well; when both are there, `entry` wins. A bare `/haghs?config_entry=<entry id>` is Home Assistant's gear link of the integration entry: it opens that entry's Settings when the settings page is there, else the overview.
- **Pages not shipped yet** stay hidden: no tab, and their URL shows the overview.
- **Layout:** on a desktop, five tabs sit under the top bar (Overview, Zombies with the zombie count, Excluded with the number of excluded rows, History, Settings), with Export and Recalculate as icons in the top bar. Recalculate stays off until the snapshot allows it. On a phone the tabs become a bottom bar with icon and label, clear of the home indicator. With only one page available there are no tabs.
- **Reloads:** while the entry reloads, the page keeps the entry and its last state on screen for up to 60 seconds, says it is reloading and reads again when the entry is back.
- **Errors:** every command answers with a fixed code (`not_found`, `not_loaded`, `incomplete`, `invalid_format`, `confirm_required`, `not_a_zombie`, `not_excluded`, `not_removable`, `device_disabled`, `no_ignore_label`, `changed`, `rate_limited`, `busy`, `log_unreadable`, `ha_refused`, `error`, and Home Assistant's `unauthorized`), each with a translated text. For `ha_refused`, Home Assistant's own message follows; for `not_removable`, the panel names the reason in its own translated words.
- **Incomplete cycle:** without a complete calculation, the list pages say that gains, groups and coverage follow after the next complete cycle; the overview keeps its own banner.

**WebSocket commands so far** (administrators only; each takes the `entry_id` of a HAGHS entry):

| Command | Result |
|---|---|
| `haghs/panel/snapshot` | the snapshot (`haghs-snapshot/1`) of the entry's last cycle: scores, formula line, gains, zombies with groups, exclusions, coverage, updates, backup and the allowed actions |
| `haghs/panel/subscribe` | an event `{"rev": n}` at once and after every new result; `{"rev": null}` while the entry reloads, then the new result's rev. The page reads the snapshot again after each event. |
| `haghs/options/get` | the options form of the entry (`haghs-options/1`), also for an entry that is not loaded; see [Settings](#settings) |
| `haghs/options/set` | saves changed options with the options flow's checks; see [Settings](#settings) |

The Excluded list is read live: the snapshot builds it from the entity, device, area and label registries at the time of the request, not from the last cycle. A label added a moment ago shows at once, while the score counts it from the next cycle.

### Overview and lists

The overview, the Zombies, Excluded and History pages read and show; they change nothing. Buttons on their rows (ignore, disable, undo, delete, install, back up) come with the parts that bring those actions; without them the rows link to the place in Home Assistant where the change is made.

- **What helps most** (overview, under the score): one row per deduction, in the order of its gain: what it is, its points on its pillar ("changes with load" for CPU, RAM and I/O), where to fix it, and the gain chip, the number of points the global score would rise if only this were fixed, computed with the score formula itself. A "+0" row says why: the cap at 99 (with what holds it), the cap at 100, a deduction at its cap, the floor at 0, or less than one point after rounding. The zombie row names the biggest integration group and links to the Zombies page. "Everything above together" gives the exact score with all rows fixed, since single gains do not always add up. "Held already" lists the Config-Audit bonus. Without a deduction one line says so. The rows replace the advisor's list of deductions; the advisor card keeps the notes without points and the sensor text.
- **Coverage** (overview): one tile per check with what was measured: CPU and RAM (PSI or a sensor), I/O, disk (storage type), power (the Raspberry Pi sensor), zombies (the number of entities checked), integrations, backup (its source), updates, database (size sensor or found automatically), repairs, stale reporting (with the threshold) and the three informational checks. A sentence below names what is not measured and why, and what that means: the hardware pillar is then the average of the measured parts; without the power sensor under-voltage costs no points; without a watch label missing reports cost none. Checks still waiting for the start of Home Assistant and checks that failed in the last cycle get their own line.
- **Formula line:** the score card ends with `(96.67 × 0.4) + (84 × 0.6) → 89`, the global score from both pillars.
- **Zombies:** grouped by integration (default), device or area, or as one list; search by name or entity ID. Each group shows its count, its devices and the gain of fixing the whole group ("+5 together"; a group of one shows its own gain; "+0" with the reason). The first group is open. Each zombie shows why it counts (its integration entry is gone or not loaded, the integration no longer provides it, or unavailable), since when, and the neutral chip "can be deleted" where Home Assistant would allow it. Long lists show 100 rows and "Show more".
- **Excluded** ("Disabled or ignored by you"): every entity HAGHS does not count, with filters per kind and their counts: ignore labels (on the entity, its device, the parent device or the area), patterns, conditional labels (with their helper), disabled entities, devices and integration entries, ignored integration entries and Core lag ignored. Each row says where it was set (and, for one entity's own label or disable, whether in HAGHS or in Home Assistant) and shows "would count as zombie" (or "as pending update") when it would count without the exclusion. Rows for a device, an area or an integration link to that page; patterns and ignored integration entries link to the setting. Lists page by 100; above the snapshot's limit the page says how many it shows.
- **History:** the global score over 7 days, 30 days or a year as a step line (the score holds until it moves), with a marker at every move, a dashed one for a rise by ignoring or disabling, a dotted line at each Home Assistant restart and small ticks for actions taken in the panel. Below, the moves newest first: when, what moved (per source, with points and counts before and after), from → to. Panel actions in the range whose result is unknown (an install or a backup the panel could not follow to the end) are listed under the moves with **Result unknown** and the link to Home Assistant's updates or backup page. The history starts with v2.6.0b2; earlier days are not filled in from the recorder.

How the history is recorded (`custom_components/haghs/panel/history.py`, store `haghs.history.<entry_id>`, format `haghs-history/1`):

- After each complete cycle the global score is compared with the last point. A change is a **move** with its reasons: the change of each source in `score_deductions`, points and counts. A rise after entities that counted in the previous cycle were excluded (or after an Ignore or Disable in the panel) is marked **rise by excluding**: the devices are still offline. A change after the HAGHS options were saved is marked **settings changed**. Without a change nothing is recorded, apart from one point a day to keep the line; "Recalculate now" alone is never a move.
- **Restarts are no move:** after Home Assistant starts, nothing is recorded while a source is still settling (zombie and battery grace periods, the stale threshold when watch labels are set but at most 60 minutes, the longest default grace, so a long stale threshold never holds the history back for more than an hour; 5 minutes for the backup). Then the score is compared with the last one before the restart: equal gives a faded restart marker, different a normal move with its reasons. Reloading the entry (saving options) is not a restart.
- **Limits:** the newest 500 moves and nothing older than 365 days. The history is removed with its entry. A history file that cannot be read (damaged, or written by a newer HAGHS) is left untouched: the panel shows no history and records nothing until the next start, and the log has a warning.

**WebSocket command** (administrators only, with `entry_id`):

| Command | Result |
|---|---|
| `haghs/history/list` | `days` 7, 30 (default) or 365: the points and moves of that range and the panel's actions in it (`haghs-history/1`). Also while the entry is not loaded. |

### Actions

Recalculate, Ignore, Disable and their undo. Every action can be taken back, asks for confirmation (except
Recalculate, which changes no data) and goes through Home Assistant's own entity registry, the same change Home
Assistant's entity settings make. Only administrators can run them.

- **Recalculate** (the toolbar icon): calculates the score now instead of at the next interval. At most once every
  10 seconds per HAGHS entry; a recalculation is not a move of the score by itself.
- **Ignore** (per zombie): adds the ignore label to the entity, so HAGHS stops counting it. The label is the first of
  your ignore labels; with several, the dialog lets you pick one. Without any ignore label, the dialog says that HAGHS
  creates the label `haghs_ignore` (or reuses it, if a label of that name exists) and adds it to the ignore labels of
  this entry (the entry reloads); undoing the Ignore later leaves that label and the setting in place.
- **Disable** (per zombie): disables the entity in Home Assistant (`disabled by: user`). The dialog says that this
  hides the problem and does not fix it: the device stays offline.
- **Undo** in the Excluded list, only for rows of exactly one entity, also for ignores and disables made in Home
  Assistant before HAGHS: **Undo** removes exactly the row's label from the entity; **Enable** enables the entity
  again. Home Assistant then reloads the entity's integration after about 30 seconds (the dialog says so; an
  integration that cannot reload needs a restart). Enable is refused while the entity's device or integration entry
  is disabled, and is offered only for an entity you disabled (not one an integration or Home Assistant disabled).
  When another ignore label on the entity, its device or its area still excludes it, the Undo dialog names it.
  Labels on a device or area, patterns and disabled devices or entries link to their place instead.
- **Only what HAGHS shows:** Ignore and Disable work only on an entity of the current zombie list that is still
  counted, Undo and Enable only on a row of the Excluded list. Ignore and Disable wait for a complete calculation
  (`incomplete` until then). The dialog shows what changes and the gain for the global score, computed with the
  score formula itself.
- **One at a time:** one action per HAGHS entry runs at a time (`busy` otherwise). After each action HAGHS
  calculates again, so the page shows the new score at once. An Ignore that adds a new ignore label reloads the
  entry instead; the dialog says so and the page updates after the reload.
- **Action log:** every confirmed action, also a refused or failed one, is kept in the entry's action log (the last
  500, at most one year; removed with the entry). Opening a dialog (the preview) is not logged. The Excluded list
  marks rows set in HAGHS.
- **A damaged action log:** a log that is no valid JSON (for example after an unclean shutdown) is handled by Home
  Assistant itself: it renames the file to `haghs.actions.<entry id>.corrupt.<time>`, raises its own repair and
  HAGHS starts an empty log. That repair is Home Assistant's and counts in the score like any other repair. A log
  that loads but is not one HAGHS wrote (wrong shape or type) is never overwritten: HAGHS renames it to
  `haghs.actions.<entry id>.unreadable-<date>-<time>` in the `.storage` folder, logs a warning, raises its own repair
  for that file (it stays until you confirm it, also across restarts and after the entry is deleted) and starts a new log. A log that stays unreadable where it is pauses all actions: one that cannot be renamed (a
  repair says so), one written by a newer HAGHS after going back a version (a repair says so) and one that cannot be
  read at all because of an I/O or permission error (a warning in the Home Assistant log says so). Then HAGHS never
  writes into the file or over it, and every action, also Recalculate and saving the settings, is refused with the message that the action
  log cannot be read right now (`log_unreadable`); nothing is changed or logged. Each refused action reads the file
  once more: as soon as it can be read again (for example restored from a backup, or after updating HAGHS), the
  next action runs as usual and the repair goes away. HAGHS's own repairs do not count in the score. Removing the
  entry leaves a file that HAGHS kept this way in place.

**WebSocket commands of the actions** (administrators only; each takes the `entry_id` of a loaded HAGHS entry).
Without `confirm: true` a write changes nothing and answers `{"ok": false, "code": "confirm_required",
"preview": …}` with what the dialog shows (`haghs-action-preview/1`); with it, `{"ok": true, "log_id", "rev"}`.

| Command | Parameters | Result |
|---|---|---|
| `haghs/recalculate` | – | `{ok, log_id, rev}`; `rate_limited` within 10 s |
| `haghs/action/ignore` | `entity_id`, `label_id` (optional), `confirm` | `{ok, log_id, rev, reloading}` (`reloading` is `true` and `rev` `null` when the entry reloads for a new ignore label) |
| `haghs/action/unignore` | `entity_id`, `label_id`, `confirm` | `{ok, log_id, rev}` |
| `haghs/action/disable` | `entity_id`, `confirm` | `{ok, log_id, rev}` |
| `haghs/action/enable` | `entity_id`, `confirm` | `{ok, log_id, rev, reload_after_s}` (30, or `null` when Home Assistant needs a restart) |

With these commands the snapshot's `actions_enabled` turns on `recalculate`, `ignore`, `unignore`, `disable` and
`enable`.

### Settings

The Settings tab shows every option of the HAGHS options dialog, with the dialog's names and descriptions (long descriptions start folded; "More" unfolds them), grouped in six sections: Ignore, Zombies & stale, Backup, Measurement, Integrations and Panel. Each section has its own address, `/haghs/settings?section=<id>` (`ignore`, `zombies_stale`, `backup`, `measurement`, `integrations`, `panel`), so you can bookmark it. On a desktop the sections are a list on the left, on a phone a row of chips above the fields.

- **Saved at once.** A switch, a list (labels, patterns, integration entries) or a choice saves when you change it; a number or a text saves when you press Enter or leave the field. A choice whose saved value is not in its list shows "Current value: … (not in the list)" until you pick one of the list. "saved ✓" or the error appears next to the field. Changes are sent one after the other: the next one waits for the answer to the one before, and each one changes only its own field on top of what is saved (adding a chip adds just that chip). After every new result and every reload of the entry the page reads the saved settings again, so a change made meanwhile in another tab or in the options dialog is kept. When a save is refused because of a field in another section, the page names that field and its section above the fields, with a link to it, and the changed field says "Not saved".
- **Same checks as the options dialog.** The panel uses the same option table and the same checks, so it refuses exactly what the dialog refuses, with the same messages. A value of the wrong kind or outside the allowed range (for example an update interval below 10 seconds) is refused with the allowed range. Nothing is saved while a field is refused, and an emptied field that has a default is refused instead of being reset.
- **Conditional ignore.** The conditional ignore labels and their helper only work together: while only one of them is set, the page shows "Choose a helper, or remove the conditional labels (both or neither)" at the empty one and saves nothing; once both are set, or both are empty again, it saves them together.
- **Reload.** Saving reloads the HAGHS entry, as saving the options dialog does; the score is recalculated with the new settings. The page stays open. A change made while the entry is still reloading is saved right after the reload; if the reload has not ended after 30 seconds, the field says that another action is still running.
- **Action log.** Every save, and every refused attempt, is written to the panel's action log (who, when, the fields before and after).
- **Administrators only.** Like the whole panel, the settings can only be read and changed by Home Assistant administrators.
- **Gear on the integration entry.** While the panel is registered, the gear of a HAGHS entry on Settings > Devices & services opens the panel's Settings for that entry instead of the options dialog. If the panel could not be registered, the gear opens the options dialog as before. For an entry with a setup problem (not loaded, setup error, retrying) Home Assistant itself keeps the options dialog behind the gear; the panel's Settings reach such an entry through the "Not loaded" list below.
- **Entries that are not loaded.** The settings also work for an entry that failed to set up or is unloaded. Such entries are listed above the sections ("Not loaded:") and open their settings; the page says that the entry is not loaded. A change is saved as the options dialog saves it and takes effect at the entry's next setup (a retrying entry at its next attempt, otherwise when you reload it). A disabled entry has no settings.

**For developers** (administrators only, each with the `entry_id` of an existing HAGHS entry; `not_found` for an unknown or foreign entry, `not_loaded` for a disabled one):

| Command | Parameters | Result |
|---|---|---|
| `haghs/options/get` | – | `haghs-options/1`: `values`, `schema` (one field per option with the serialized selector), `sections` |
| `haghs/options/set` | `changes`: the changed fields only | `{format, ok, values, errors}` |

`haghs/options/set` refuses a key that is not a field of the options form as `base` (whatever its value, `null` included), merges `changes` with the stored values, applies the options flow's form schema (a refused field: `invalid_format`), then `options_schema.validate_options` (the options flow's error keys: `invalid_stale_threshold`, `invalid_backup_max_age`, `invalid_backup_sensor`, `conditional_ignore_incomplete`). `null` or `""` clears a field that may be empty (nullable, or without a default); for a field with a default it is `invalid_format` (unlike the options dialog, which fills an empty field with its default). With errors, `ok` is false, nothing is saved and `values` are the stored values. A change that leaves the shown values as they are saves, logs and reloads nothing. Send one change at a time and wait for its answer: a second write while one runs is refused as `busy`, and so is a save while the entry's setup or reload has not ended after 30 seconds. While the action log cannot be read (see [Actions](#actions)), a save is refused as `log_unreadable` and nothing is stored. The page reads field names, descriptions and error texts with `frontend/get_translations` (category `options`), labels with `config/label_registry/list` and the entries that are not loaded with `config_entries/get`.

### Export

The Export page (the download icon in the top bar) has two cards: a report for an AI assistant and the zombie list as CSV. Home Assistant builds both files from the last complete calculation; the page shows a preview, **Copy** puts the whole file on the clipboard and **Download** saves it under the file name Home Assistant gives (`haghs-report-YYYY-MM-DD.md`, `haghs-zombies-YYYY-MM-DD.csv`). Nothing is sent anywhere. In the companion app, Copy works where a download does not; where the browser offers no clipboard access (Home Assistant without HTTPS), Copy falls back to the browser's copy command and says so if that fails too. Each card reads its file again after every new calculation; meanwhile it keeps showing the last file, and Copy and Download stay usable. Before the first complete calculation after a start, both cards say that there is no complete calculation yet (`incomplete`); other errors show their text with **Try again**.

**Anonymize names** is on by default in both cards. Entity IDs, names, devices, areas, integration titles, labels and ignore patterns become pseudonyms: `sensor.entity_001` and `Entity 001`, `device_001`, `area_001`, `integration_001`, `label_001`, `pattern_001`. Within one file the same original always gets the same pseudonym, and the report and the CSV of the same calculation number the zombies the same way. The numbers and the order of the anonymized lists follow a fixed order of their own, not the alphabet of the real names, so they give no hint at them. Domains (`sensor`), integration domains (`zha`), reasons and all numbers stay, so advice still fits. Switch it off to see your real names, for example before you act on the CSV yourself.

**Report for an AI assistant** (format `haghs-report/1`): fixed headings, always English, in this order:

| Heading | Content |
|---|---|
| `# HAGHS report` | |
| `## Summary` | global, hardware and application score, the formula line, when it was computed, zombies, pending updates, backup status, HAGHS and Home Assistant version, whether names are anonymized |
| `## What moves the score` | every entry of the `score_deductions` attribute (source, pillar, points, count), plus the counts that only inform (dead and empty devices, entities without a unique ID, sensors that have not reported for a while) |
| `## What helps most` | the gain of each row for the global score and of all rows together; a held bonus |
| `## Zombies` | total, the device groups with their gain, then the zombies with integration, device, area, reason and since when |
| `## Excluded` | what is not counted and why (label, pattern, disabled, ignored integration entry, Core lag), with who set it |
| `## Coverage` | each check: measured, not measured, deferred, failed or off |
| `## History (30 days)` | the moves of the last 30 days; only once the History page is there (until then the heading is left out) |
| `## Notes for AI` | fixed notes in the language of Home Assistant: HAGHS computed the score, do not recompute it; what only informs; a zombie is not a deletion order; prefer disabling over deleting; never advise removing an integration a device still uses; check release notes before updates; the report holds no secrets |
| `## Data` | one JSON block with the same data (scores, `score_deductions`, gains, lists, versions, format id) |

The report lists at most 100 zombies and 100 exclusion rows (the rows for a disabled device or integration entry, an ignored integration entry and the Core lag come first, so the limit only cuts rows of single entities); the totals stay complete, and the CSV has every zombie. The body is a fixed format: field names stay English like the headings, only the notes are translated. Names show as plain text (no links, web or e-mail addresses that turn into links, images or HTML), entity IDs as code. A device without a name shows as `unnamed device` with the first six characters of its ID, so it is never mistaken for the zombies without a device (`no device`). If the history cannot be read, the report goes out without its history section.

**Zombie list (CSV):** every zombie of the last calculation, one row each. Columns (fixed English names): `entity_id`, `name`, `domain`, `integration` (the integration domain), `device`, `area`, `reason`, `since` (ISO 8601 in the time zone of Home Assistant), `group_gain` (what removing every zombie of the same device would bring for the global score; empty for a zombie without a device). Quoted as RFC 4180 describes: a name with a comma, a quote or a line break stays one field. A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe, so a spreadsheet shows it instead of running it as a formula; numbers and times stay as they are (a `since` that is not a readable time is treated like text). The downloaded file starts with a UTF-8 byte order mark, so spreadsheets read umlauts and accents correctly; the copied text has none.

| Command | Parameters | Result |
|---|---|---|
| `haghs/export/report` | `anonymize` (default `true`) | `{markdown, filename}` |
| `haghs/export/zombies_csv` | `anonymize` (default `true`) | `{csv, filename}` |

### Delete, install, back up

The three actions in the panel that cannot be undone. Each opens a dialog that shows exactly what will happen, and each makes one call to Home Assistant's own API, the same one Home Assistant's own pages use. Administrators only; every action lands in the entry's action log.

- **Delete a zombie entity:** the zombie row's **More ▾** menu offers **Delete entity…** only where Home Assistant itself would offer it: the entity has no state, or its state was restored because the integration no longer provides it. While the integration still provides the entity, the row says "Can't delete: <integration> still provides it" and offers Disable instead.
- **Delete a device:** **Delete device…** is offered when every enabled entity of the device is a zombie and still does not work right now (no state, unavailable or unknown; one that works again since the last check keeps the device), the device belongs to one integration and that integration supports removing devices, as on Home Assistant's device page. Otherwise the entry is greyed out with "Home Assistant doesn't allow deleting this device here." The integration still has the last word: if it declines for this device, the dialog says so and points to the device page. The dialog lists the device and every entity that goes with it, disabled ones marked "disabled, deleted too"; entities of other integrations stay and only lose the link to the device.
- **The delete dialog** names what will be removed, why HAGHS reports it, and offers **Disable instead** as the softer way. Deleting needs a tick on "I understand that this cannot be undone". If the list changed since the dialog opened (a new cycle, an entity came back), nothing is deleted: the dialog shows the new list.
- **Install an update:** **Install…** on a pending update shows the installed and the new version, the release notes (as plain text, or a link) and, where the update offers it, **Create a backup before updating**, ticked by default (untick it to update without a backup; updates without a backup option show no box). The progress follows live; the result also lands in the action log: **ok** once the update reports the new version, **failed** only when Home Assistant reported an error for the install, and otherwise **Result unknown** with a link to Home Assistant's updates page, for example when the new version did not show within a minute or after a restart, or when the update entity was removed or disabled after a restart. When the new version shows later, also after a restart, the entry turns **ok**. A Core update says first that Home Assistant restarts and the page disconnects; it needs its own confirmation. For an update Home Assistant cannot install itself, the dialog says so and the Install button stays off.
- **Back up now:** shows when the backup integration is set up and the backup pillar is not healthy. Home Assistant makes the backup with your automatic backup settings (locations, what is included); the dialog links to them. Without a backup location Home Assistant refuses and the dialog shows its message. The action log keeps the result: **ok** only when Home Assistant recorded a successful automatic backup after this one started, **failed** only when Home Assistant reported this backup as failed, and otherwise **Result unknown** with a link to Home Assistant's backup page, for example when Home Assistant restarted during the backup, when another automatic backup ran before the panel could check, when its attempt sensor is disabled, or when the backup was still running after two hours. "Result unknown" is no failure: check the backup page.

What cannot be undone: a deleted entity or device is gone from Home Assistant with its name, area, labels and settings (it comes back as new only if its integration provides it again); an installed update has no downgrade, the backup made before is the way back; a backup stays until you delete it on Home Assistant's backup page. HAGHS counts the result from the next cycle like any other change: fewer zombies, fewer pending updates, a newer backup.

| Command | Does |
|---|---|
| `haghs/action/delete_entity` | removes one zombie entity from the entity registry |
| `haghs/action/delete_device` | removes one device whose entities are all zombies, with those entities |
| `haghs/action/install_update` | calls `update.install` for one pending update, optionally with a backup |
| `haghs/action/start_backup` | calls `backup.create_automatic` |

Each takes the `entry_id` and the target; without the confirmation it only returns the preview the dialog shows (`confirm_required`). A delete also carries the list it confirmed and refuses with `changed` when that list is no longer current. Errors use the codes above; `not_removable` names the reason (still provided, other entities still work, several integrations, the integration does not allow it).
