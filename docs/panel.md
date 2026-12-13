[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# The HAGHS panel

Since v2.6.0 HAGHS brings its own page at `/haghs`, without a card to install. It shows the score with its band, both pillars with what lowers them (up to four rows per pillar; with more, three rows and "+N more", which opens the rest) and, under "What helps most", every deduction with its points, its way to fix and its gain for the global score (see [Overview and lists](#overview-and-lists)). Without a complete calculation the advisor lists the deductions and the bonus instead, under "what moves the score", largest first; there a link opens the matching Home Assistant page (the "no backup detected" row opens the HAGHS integration page), the database and the Config-Audit bonus link to the scoring docs, and the hardware rows and formula adjustments have no link. Notes that cost no points (dead devices, devices without entities, sensors that have not reported for a while and are not watched, entities without a unique ID, CPU/RAM not measured, backup not verified, no backup detected during the 14 days before its points, Core lag ignored by label or pattern, Core lag of a Core version skipped in Home Assistant, which opens the Core update's dialog, where the skip shows and can be cleared) follow without points. The page reads the same score sensor as the dashboard card.

It changes something only when an administrator acts: **Recalculate** (it changes no data), a saved setting (see [Settings](#settings)) and, after a confirmation, **Ignore** or **Disable** a zombie entity or **Undo** an ignore or disable (an entity's labels or its disabled state through Home Assistant's entity registry; without an ignore label, Ignore creates `haghs_ignore` and adds it to the entry's ignore labels), see [Actions](#actions), and **Delete** a zombie entity or device, **Install** an update or **Back up now**, see [Delete, install, back up](#delete-install-back-up). Ignore, Disable and saved settings can be taken back; a delete, an installed update and a backup cannot. The [Export](#export) page builds a report for an AI assistant and the zombie list as CSV.

- **Who sees it:** administrators only, like the HAGHS options.
- **Sidebar:** the option **Show HAGHS in the sidebar** (on by default, see [Configuration](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/configuration.md#3-options-flow-runtime-settings)) adds the item "HAGHS" with the HAGHS logo (from HAGHS's own icon set, which Home Assistant loads on every page and which only provides that icon). Switched off, the page stays reachable through the gear of the HAGHS entry under Settings > Devices & services (see [Settings](#settings); for an entry with a setup problem the gear keeps the options dialog, which links to the panel at its top) or directly at `/haghs`. With several HAGHS entries the item shows while at least one of them has the option on.
- **Several HAGHS entries:** a selector in the top bar switches between them; `/haghs?entry=<entry id>` opens one directly (the older `?config_entry=` still works). A link to an entry that is not loaded opens that entry's Settings, which say that it is not loaded (see [Settings](#settings)); it never shows another entry instead.
- **Light and dark:** colours follow your Home Assistant theme; the gauge arc and the advisor icons use the theme's warning and error colours, the status word below the score is green when healthy, in the theme's warning colour (like the arc) in the attention band and in the text colour in the critical band.
- **Saving options:** saving the HAGHS options reloads the entry; the open page stays, says so for a moment and updates when the entry is back.
- **Removing HAGHS:** the page goes when the last enabled HAGHS entry is deleted or disabled, and comes back when an entry is enabled again.
- **Languages:** English and German. In other languages the panel texts are English for now; names HAGHS already translates, such as the pillar names, keep their translation.
- **Renamed score entity:** the page follows the new entity ID without a restart.
- **Local only:** the page is served by Home Assistant itself and loads nothing from the internet.

Throughout, Python decides and the page only draws: every number, every "excluded because", every gain and every allowed action comes from a WebSocket command. The score sensor gets no new attributes for the page, and everything of it lives in `custom_components/haghs/panel/`.

## Shell and shared layout

| Route | Page | Drawn from |
|---|---|---|
| `/haghs` | Overview | the score sensor's state |
| `/haghs/zombies` | Zombies | the snapshot |
| `/haghs/excluded` | Excluded | the snapshot |
| `/haghs/history` | History | the history command |
| `/haghs/settings` | Settings | the options command |
| `/haghs/export` | Export (toolbar icon) | the export commands |
| `/haghs/repairs` | Repairs (no tab, see [Lists of repairs, updates and devices](#lists-of-repairs-updates-and-devices)) | the snapshot |
| `/haghs/updates` | Updates (no tab) | the snapshot |
| `/haghs/devices` | Dead and empty devices (no tab) | the snapshot |

- **Links:** every link the page writes keeps `?entry=<entry id>` and `?section=<id>`. `?config_entry=<entry id>` is read as well; when both are there, `entry` wins. A bare `/haghs?config_entry=<entry id>` is Home Assistant's gear link of the integration entry: it opens that entry's Settings.
- **Layout:** on a desktop, five tabs sit under the top bar (Overview, Zombies with the zombie count, Excluded with the number of excluded rows, History, Settings), with Export and Recalculate as icons in the top bar. Recalculate stays off until the snapshot allows it. On a phone the tabs become a bottom bar with icon and label, clear of the home indicator. Another tab always starts at the top of its page; an update of the page you are on keeps your place.
- **Reloads:** while the entry reloads, the page keeps the entry and its last state on screen for up to 60 seconds, says it is reloading and reads again when the entry is back.
- **Errors:** every command answers with a fixed code (`not_found`, `not_loaded`, `incomplete`, `invalid_format`, `confirm_required`, `not_a_zombie`, `not_excluded`, `not_removable`, `device_disabled`, `no_ignore_label`, `changed`, `rate_limited`, `busy`, `log_unreadable`, `ha_refused`, `error`, and Home Assistant's `unauthorized`), each with a translated text. For `ha_refused`, Home Assistant's own message follows; for `not_removable`, the panel names the reason in its own translated words.
- **Incomplete cycle:** without a complete calculation, the list pages say that gains, groups and coverage follow after the next complete cycle; the overview keeps its own banner.

**WebSocket commands** (administrators only; each takes the `entry_id` of a HAGHS entry):

| Command | Result |
|---|---|
| `haghs/panel/snapshot` | the snapshot (`haghs-snapshot/1`) of the entry's last cycle: scores, formula line, gains, zombies with groups, exclusions, coverage, updates, the counted repairs, dead and empty devices, backup and the allowed actions |
| `haghs/panel/subscribe` | an event `{"rev": n}` at once and after every new result; `{"rev": null}` while the entry reloads, then the new result's rev. The page reads the snapshot again after each event. |
| `haghs/options/get` | the options form of the entry (`haghs-options/1`), also for an entry that is not loaded; see [Settings](#settings) |
| `haghs/options/set` | saves changed options with the options flow's checks; see [Settings](#settings) |

The Excluded list is read live: the snapshot builds it from the entity, device, area and label registries at the time of the request, not from the last cycle. A label added a moment ago shows at once, while the score counts it from the next cycle.

## Overview and lists

The overview and the Zombies and Excluded pages change something only through the buttons on their rows, each after a confirmation (the History page only shows): Ignore and Disable on a zombie and Undo and Enable in Excluded (see [Actions](#actions)), Delete, Install… and Back up now (see [Delete, install, back up](#delete-install-back-up)); everything else links to the place in Home Assistant where the change is made.

- **What helps most** (overview, under the score): one row per deduction, in the order of its gain: what it is, its points on its pillar ("changes with load" on the CPU, RAM and I/O rows, the same load the history waits for; not on disk or power), where to fix it, and the gain chip, the number of points the global score would rise if only this were fixed, computed with the score formula itself. A "+0" row says why: the cap at 99 (with what holds it), the cap at 100, a deduction at its cap, the floor at 0, or less than one point after rounding. The zombie row names the biggest integration group and links to the Zombies page. "Everything above together" gives the exact score with all rows fixed, since single gains do not always add up; how a gain is computed is behind the (i) of the line "How the gains are computed" under the rows. "Already earned" lists the Config-Audit bonus with the chip "earned". Without a deduction one line says so. The rows replace the advisor's list of deductions; the advisor card keeps the notes without points ("No notes without points right now." when there are none) and the sensor's recommendations ("Recommendations", the text of the `recommendations` attribute).
- **Lists behind the rows** (overview): a row or note with a list behind it opens it in place with "Show the list". Failed integrations: each entry with its name, its integration, its state (failed to set up, retrying setup, failed to unload) and the reason Home Assistant gives (read again after each update of the score sensor), the name linking to that entry on the integration's page. An entry you told HAGHS to ignore is never shown in its place, even with the same name; until the panel has its data the entries link to the integration's page. Repairs: the integration and the issue ID. Updates: each counted update with its installed and offered version. Stale reporting and sensors not watched: each sensor with a link to it. Dead devices and devices without entities: each device with a link to its page. Entities without a unique ID: each with a link to it. The lists are the sensor's attributes (at most 50 to 100 entries each, see [Attributes](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/attributes.md)); beyond that the list says how many more there are. Integration names are the ones Home Assistant shows ("Mobile App", not `mobile_app`).
- **Advisor card** (overview): besides the notes without points, a note when conditional ignore labels are active (it links to Excluded), and one line with the database size ("Database size not measured" when HAGHS has none), how many days the recorder keeps, whether an entity filter is set (left out when no recorder was found) and the Config-Audit bonus (for example "Database 412.3 MB · recorder keeps 10 days · entity filter on · Config-Audit bonus 5/10"). The banner of an incomplete calculation names the pillar that fell back.
- **Coverage** (overview): one tile per check with what was measured: CPU and RAM (PSI or a sensor), I/O, disk (storage type), power (the Raspberry Pi sensor), zombies (the number of entities checked), integrations, backup (its source), updates, database (size sensor or found automatically), repairs, stale reporting (with the threshold) and the three informational checks. A sentence below names what is not measured and why, and what that means: the hardware pillar is then the average of the measured parts; without the power sensor under-voltage costs no points; without a watch label missing reports cost none. Checks still waiting for the start of Home Assistant and checks that failed in the last cycle get their own line.
- **Formula line:** the score card ends with `(96.67 × 0.4) + (84 × 0.6) → 89`, the global score from both pillars.
- **Zombies:** grouped by integration (default), device or area, or as one list; search by name or entity ID. An integration group is headed by the integration's name as Home Assistant shows it (its domain when Home Assistant has none); groups are ordered by size, groups of the same size by that name, the group without an integration last among them. Each group shows its count, its devices and the gain of fixing the whole group ("+5 together"; a group of one shows its own gain; "+0" with the reason). Without a search the first group shown is open. **Group order** next to the grouping puts the groups by size (the default, as above) or by name (the name the group is headed by, case-insensitive; equal names by their key); without groups it is not shown. **Sort** orders the zombies inside each group and in the list without groups: Name A to Z (the default), Since, newest first, or Since, oldest first; zombies without a since time come last in both, equal times by name. The browser remembers both choices for the next visit (its local storage, for every HAGHS entry; a tab that is already open keeps its own choice until it is reloaded); where the browser keeps nothing, the page starts with groups by size and Name A to Z. Each zombie shows why it counts (its integration entry is gone or not loaded, the integration no longer provides it, or unavailable), since when, and the neutral chip "can be deleted" where Home Assistant would allow it. Long lists show 100 rows and "Show more". The hint on gains, undo and Delete is behind the (i) under the list.
- **The (i) buttons:** a short line with an (i) holds a longer explanation. With a mouse it opens when you point at it; on a phone or tablet a tap opens and closes it, a tap beside it closes it too, and scrolling the page keeps it open. A click opens it on every device, the keyboard focus opens it, and Escape closes it. A note you opened stays open while the page updates and is closed again when you come back after leaving the page.
- **Excluded** ("Disabled or ignored by you"): every entity HAGHS does not count, with one filter per group and its count: ignore labels (on the entity, its device, the parent device or the area), patterns, conditional labels (with their helper), disabled (entities, devices and integration entries) and "Integrations and Core" (ignored integration entries, Core lag ignored and Core lag of a version skipped in Home Assistant; the skipped row has no undo in HAGHS, its link opens the Core update's dialog). Each row says where it was set (and, for one entity's own label or disable, whether in HAGHS or in Home Assistant) and shows "would count as zombie" (or "as pending update") when it would count without the exclusion. A row for a disabled device or integration entry shows how many of its entities are excluded (never "0 entities"). Rows for a device, an area or an integration link to that page; patterns and ignored integration entries link to the setting. Lists page by 100; above the snapshot's limit the page says how many it shows. A search field next to the filters finds rows by name, entity ID, device or integration among all rows of the snapshot, not only the page shown, together with the chosen filter; the filter counts stay complete and "Show more" pages through the hits. Above the snapshot's limit the search covers only the rows listed, and an empty result says so.
- **History:** the global score over 24 hours, 7 days, 30 days or a year. 24 hours and 7 days show a step line (the score holds until it moves); 30 days and a year show one entry per day in Home Assistant's time zone: a band from the day's lowest to its highest score and a line at the score at the end of the day. A history shorter than the range starts the axis at its first point, labelled "History since <date>"; a history younger than an hour gets an axis of one hour with the label under its first point. The score axis always has at least three lines (steps of 5 when the lowest score is 92 or more). Markers only for actions taken in the panel (small triangles at the bottom; one per bulk run, for example "Disabled 4 zombies · Dec 12, 14:02", instead of one per entity) and for Home Assistant restarts after which the score settled where it was (a dotted line); the 100 line is always drawn, and the labels carry the year when the range crosses a year boundary. Clicking or tapping a point jumps to its entry in the list (in the 30-day and year views to the day); with the keyboard, Tab reaches the newest point (or the one last clicked or chosen, also after the page redraws), the arrow keys move between points and Enter jumps. Screen readers get a summary of the range (first and last score, lowest and highest, number of moves and restarts). Below, the moves newest first, grouped by day under a day header: the time, what moved (per source, with points and counts before and after), from → to; a move whose sources all show the same points as before (the change is below their rounding) is titled **Score changed**. Panel actions in the range whose result is unknown (an install or a backup the panel could not follow to the end) are listed under the moves with **Result unknown** and the link to Home Assistant's updates or backup page. The history starts with v2.6.0b2; earlier days are not filled in from the recorder.

How the history is recorded (`custom_components/haghs/panel/history.py`, store `haghs.history.<entry_id>`, format `haghs-history/1`):

- After each complete cycle the global score is compared with the last point. A change is a **move** with its reasons: the change of each source in `score_deductions`, points and counts. A rise after entities that counted in the previous cycle were excluded by you (a label, a pattern, or the entity, its device or its integration entry disabled by you), or after an Ignore or Disable in the panel, is marked **rise by excluding**: the devices are still offline. An action counts from the moment its result was written; one written while a calculation is running can already mark that calculation's move. It marks only the move it explains: a move it did not explain does not use it up, but once a complete calculation that started after the action has ended, the action marks nothing more, so it does not wait for a later rise. A rise because Home Assistant or an integration disabled a device is a normal move. A change after the HAGHS options were saved is marked **settings changed**. Without a change nothing is recorded, apart from one point a day to keep the line; "Recalculate now" alone is never a move.
- **Load is debounced:** a move caused only by CPU, RAM or I/O (the measured load, which can change every cycle; also a move no source explains while only the hardware pillar moved, a load change below the shown rounding) is recorded only when the score holds the same value, away from the last point, for longer than 10 minutes, then with the score and reasons of that moment; a different value starts the 10 minutes again, and if it returns to the last point, nothing is recorded. A load score that keeps changing without any value holding is recorded once it has been away from the last point for longer than one hour, with the score and reasons of that moment. Any other reason, also together with load, and every exclusion or settings change is recorded at once. The waiting move is kept in memory only: a Home Assistant restart drops it. Only the recording waits; the score itself changes as before.
- **Restarts are no move:** after Home Assistant starts, nothing is recorded while a source is still settling (zombie and battery grace periods, the stale threshold when watch labels are set but at most 60 minutes, the longest default grace, so a long stale threshold never holds the history back for more than an hour; 5 minutes for the backup). Then the score is compared with the last one before the restart: equal gives a faded restart marker, different a normal move with its reasons (a difference caused only by load gives the restart marker too, and the load move waits its 10 minutes like any other). Reloading the entry (saving options) is not a restart.
- **Limits:** the newest 500 moves and nothing older than 365 days. The history is removed with its entry. A history file that is no valid JSON is renamed by Home Assistant itself (`haghs.history.<entry id>.corrupt.<time>`, with its own repair), and the history starts again. A history file that cannot be read otherwise (no JSON object, written by a newer HAGHS, or a read error) is left untouched: the panel shows no history and records nothing until the next start, and the log has a warning. In a file that can be read, points and moves that are not valid are left out.

**WebSocket command** (administrators only, with `entry_id`):

| Command | Result |
|---|---|
| `haghs/history/list` | `days` 7, 30 (default) or 365: the points and moves of that range and the panel's actions in it (`haghs-history/1`). Also while the entry is not loaded. |

### Lists of repairs, updates and devices

Three pages without a tab, opened from the overview ("Open the repairs list" and "Open the updates list" under "What helps most"; without a complete calculation the advisor's repairs and updates rows; the notes on dead devices and devices without entities) or at their own address. Each shows exactly what the last calculation counted or reported, from the snapshot (`repairs`, `updates`, `devices`), with **Back** to the page it was opened from, as on the export page. A list the sensor caps (50 repairs, 100 devices per check) ends with how many more there are; a check that did not run in the last calculation says so instead of "none".

- **Repairs** (`/haghs/repairs`): each counted repair with its title and integration as Home Assistant's repairs page shows them, and its severity (critical, error, warning), most severe first (with more than 50 open repairs: the 50 the sensor lists, by ID, and how many more). Home Assistant has no address for a single repair (its repairs page opens one only on a click), so every row opens Settings › System › Repairs.
- **Updates** (`/haghs/updates`): the counted pending updates with installed and offered version, and a link to Settings › Updates. With more than one, each row Home Assistant can install has **Install…**: the same dialog and the same `haghs/action/install_update` command as the single Install on the overview (preview, backup choice, progress, see [Delete, install, back up](#delete-install-back-up)). Only one install at a time: while that dialog is open, or Home Assistant reports an install running on one of the updates, every Install button waits and the page says why. With one counted update, its Install stays on the overview.
- **Dead and empty devices** (`/haghs/devices`): two cards, dead devices (every entity unavailable) and devices without any entity, each device's name linked to its page in Home Assistant, with its area. Information only; they cost no points.

## Actions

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
  hides the problem and does not fix it: the device stays offline. Disable is a button on the zombie row; the
  row's **More ▾** menu holds the deletes. **Disable instead** in the delete dialog opens this same dialog. While
  the panel does not offer Disable (no Disable button on the row), **More ▾** lists Disable, and it and **Disable
  instead** open Home Assistant's entity settings instead.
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
  2000, at most one year; removed with the entry). Opening a dialog (the preview) is not logged. The Excluded list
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

### Select several

The Zombies and Excluded lists can act on several rows at once, as Home Assistant's own entity table does.
**Select** in the filter row starts the selection: each row gets a checkbox, the row buttons hide and a bar shows
the count with the actions. **×** in the bar, **Select** again or Escape in the list ends it and clears the
selection. The selection is never kept (not per page change, not per entry).

- **What you act on is what you see.** The checkbox in the bar selects every row the current search and filter
  match, also in closed groups, in the order shown; a group's checkbox selects its matching rows ("3 of 7 selected"
  on a closed group). A search or filter that hides a selected row unselects it, and the bar says so; so does a new
  calculation that takes a row off the list.
- **Zombies:** Ignore, Disable and Delete entities. **Excluded:** Undo (removes the row's ignore label or enables
  the entity, per row), only on rows of exactly one entity that the single Undo or Enable offers; the other rows
  keep their link and get no checkbox.
- **At most 100 per run**, Delete 25. With more matching rows, the first 100 in the order shown (on the Zombies page
  in the chosen group order, then the chosen sort order inside each group) are selected and the bar says the rest comes after this run.
- **One dialog per run.** It lists what changes and what is skipped and why (no longer a zombie, changed since,
  not removable, device disabled). Ignore and Disable show the gain of the whole selection, computed with the score
  formula itself; Undo says how many count as zombies again and how many integrations Home Assistant reloads
  (about 30 seconds after the last change, once per integration; one that cannot reload needs a restart). The bulk
  delete shows the single delete's message for all of them (what is removed, why HAGHS reports them, that it
  cannot be undone, the tick before the button) and offers **Disable instead**; it shows no gain.
- **Each one checked again.** The run checks every entity again right before it changes it, with the same checks as
  a single action; one that changed since the dialog is skipped, the others run. The dialog shows the progress
  ("2 of 5 done"); **Stop after this one** finishes the entity in hand and changes nothing more; the result
  shows how that entity ended as the action log has it ("unknown" when the panel cannot read it within 15 seconds,
  and for the first entity when Stop comes before the run reported its start).
  A lost connection (a closed browser tab, for example) stops the run the same way. A run stops by itself when the
  calculation becomes incomplete, the entry is no longer loaded or the action log cannot be read. A run that ended
  never starts again as the same run (also not after a reconnect): every run needs its own dialog.
- **The result** shows how many were changed and the new score. After Ignore or Disable, **Undo these** opens the
  Undo dialog for exactly the entities of that run that are still excluded by it (after Ignore it removes the label
  that run added, never another ignore label on the entity); later the Excluded list does the
  same (Select, Undo). Skipped and not-run rows stay selected, so you can check them. A delete cannot be undone.
- **One entry per entity** in the action log, as a single action, with the run's `bulk_id`. HAGHS calculates once at
  the end of a run, not per entity. Devices are deleted one at a time from the row's **More ▾** menu.

| Command | Parameters | Result |
|---|---|---|
| `haghs/action/bulk_preview` | `action` (`ignore`, `disable`, `undo`, `delete_entity`), `targets` (1 to 100 entity IDs, Delete 25) or `undo_of_bulk` (a run's `bulk_id`, with `undo`), `label_id` (optional) | what the dialog shows (`haghs-bulk-preview/1`): `eligible` (each with its `expected` hash), `skipped` (code, reason), `gain`, `would_count`, `reload_integrations`, `restart_needed`, `delete`, `confirm`, `limit`; changes nothing |
| `haghs/action/bulk` | `action`, `items` (`target` and `expected` from the preview), `label_id` (optional; the panel sends the previewed one), `undo_of_bulk` (with `undo`, from the preview), `run_id` (32 lowercase hex, new for each confirmed run; a `run_id` that already started is refused with `changed`), `confirm` (`true`; `"delete"` for Delete) | a subscription: `started` (`bulk_id`, `total`), one `item` per entity (`result` `ok`, `refused` or `error`, `code`, `log_id`), `done` (`ok`, `skipped`, `not_run`, `stopped`, `rev`); unsubscribing stops after the entity in hand |

With these commands the snapshot's `actions_enabled` turns on `bulk`; each bulk action also needs its single action.

## Settings

The Settings tab shows every option of the HAGHS options dialog, with the dialog's names and descriptions (long descriptions start folded; "More" unfolds them), grouped in six sections: Ignore, Zombies & stale, Backup, Measurement, Integrations and Panel. Each section has its own address, `/haghs/settings?section=<id>` (`ignore`, `zombies_stale`, `backup`, `measurement`, `integrations`, `panel`), so you can bookmark it. On a desktop the sections are a list on the left, on a phone a row of chips above the fields that fades out at its right edge while more chips follow (swipe it sideways).

- **Saved at once.** A switch, a list (labels, patterns, integration entries) or a choice saves when you change it; a number or a text saves when you press Enter or leave the field. A choice whose saved value is not in its list shows "Current value: … (not in the list)" until you pick one of the list; that entry itself cannot be picked. "saved" or the error appears next to the field. What you type while a save is running stays in the field (without "saved" until it is saved itself). An error of a save that did not go through (for example "another action is still running") goes away with the next save that does, except at a field that still holds its typed text: it keeps its error until that text is saved or dropped. Changes are sent one after the other: the next one waits for the answer to the one before, and each one changes only its own field on top of what is saved (adding a chip adds just that chip). After every new result and every reload of the entry the page reads the saved settings again, so a change made meanwhile in another tab or in the options dialog is kept. When a save is refused because of a field in another section, the page names that field and its section above the fields, with a link to it, and the changed field says "Not saved".
- **Same checks as the options dialog.** The panel uses the same option table and the same checks, so it refuses exactly what the dialog refuses, with the same messages. An error inside one item of a list shows at that list's field in the panel; the options dialog shows it at the top of the form. A value of the wrong kind or outside the allowed range (for example an update interval below 10 seconds) is refused with the allowed range. Nothing is saved while a field is refused, and an emptied field that has a default is refused instead of being reset.
- **Conditional ignore.** The conditional ignore labels and their helper only work together: while only one of them is set, the page shows "Choose a helper, or remove the conditional labels (both or neither)" at the empty one and saves nothing; once both are set, or both are empty again, it saves them together.
- **Reload.** Saving reloads the HAGHS entry, as saving the options dialog does; the score is recalculated with the new settings. The page stays open. A change made while the entry is still reloading is saved right after the reload; if the reload has not ended after 30 seconds, the field says that another action is still running.
- **Action log.** Every save, and every refused attempt, is written to the panel's action log (who, when, the fields before and after).
- **Administrators only.** Like the whole panel, the settings can only be read and changed by Home Assistant administrators.
- **Gear on the integration entry.** While the panel is registered, the gear of a HAGHS entry on Settings > Devices & services opens the panel's Settings for that entry instead of the options dialog. If the panel could not be registered, the gear opens the options dialog as before. For an entry with a setup problem (not loaded, setup error, retrying) Home Assistant itself keeps the options dialog behind the gear; the panel's Settings reach such an entry through the "Not loaded" list below, and the note at the top of its Settings does not mention the gear.
- **Entries that are not loaded.** The settings also work for an entry that failed to set up or is unloaded. Such entries are listed above the sections ("Not loaded:") and open their settings; the page says that the entry is not loaded. A change is saved as the options dialog saves it and takes effect at the entry's next setup (a retrying entry at its next attempt, otherwise when you reload it). A disabled entry has no settings.

**For developers** (administrators only, each with the `entry_id` of an existing HAGHS entry; `not_found` for an unknown or foreign entry, `not_loaded` for a disabled one):

| Command | Parameters | Result |
|---|---|---|
| `haghs/options/get` | – | `haghs-options/1`: `values`, `schema` (one field per option with the serialized selector), `sections` |
| `haghs/options/set` | `changes`: the changed fields only | `{format, ok, values, errors}` |

`haghs/options/set` refuses a key that is not a field of the options form as `base` (whatever its value, `null` included), merges `changes` with the stored values, applies the options flow's form schema (a refused field: `invalid_format`, also when only one item of a list is refused), then `options_schema.validate_options` (the options flow's error keys: `invalid_stale_threshold`, `invalid_backup_max_age`, `invalid_backup_sensor`, `conditional_ignore_incomplete`). `null` or `""` clears a field that may be empty (nullable, or without a default); for a field with a default it is `invalid_format` (unlike the options dialog, which fills an empty field with its default). With errors, `ok` is false, nothing is saved and `values` are the stored values. A change that leaves the shown values as they are saves, logs and reloads nothing. Send one change at a time and wait for its answer: a second write while one runs is refused as `busy`, and so is a save while the entry's setup or reload has not ended after 30 seconds. While the action log cannot be read (see [Actions](#actions)), a save is refused as `log_unreadable` and nothing is stored. The page reads field names, descriptions and error texts with `frontend/get_translations` (category `options`), labels with `config/label_registry/list` and the entries that are not loaded with `config_entries/get`.

## Export

The Export page (the download icon in the top bar) has two cards: a report for an AI assistant and the zombie list as CSV. **Back** above the cards leads to the page the export page was opened from, the same step as the back button of the browser or the companion app; opened from a bookmark or a link, it leads to the overview. Home Assistant builds both files from the last complete calculation; the page shows a preview (the report its first 40 lines, the CSV its first 40 rows: a name with a line break stays one row, as in a spreadsheet), **Copy** puts the whole file on the clipboard and **Download** saves it under the file name Home Assistant gives (`haghs-report-YYYY-MM-DD.md`, `haghs-zombies-YYYY-MM-DD.csv`). Nothing is sent anywhere. In the companion app, Copy works where a download does not; where the browser offers no clipboard access (Home Assistant without HTTPS, the companion app's web view), Copy selects the whole text in a hidden field and uses the browser's copy command. If that fails too, the card says so and shows the whole file in a text field with **Select all**, to copy it by hand; that field always holds the same file as Copy and Download (a new calculation updates it) and closes when a copy works or the switch changes. Each card reads its file again after every new calculation; meanwhile it keeps showing the last file, and Copy and Download stay usable. Before the first complete calculation after a start, both cards say that there is no complete calculation yet (`incomplete`); other errors show their text with **Try again**.

**Anonymize names** is on by default in both cards. Entity IDs, names, devices, areas, integration titles, labels and ignore patterns become pseudonyms: `sensor.entity_001` and `Entity 001`, `device_001`, `area_001`, `integration_001`, `label_001`, `pattern_001`. Within one file the same original always gets the same pseudonym, and the report and the CSV of the same calculation number the zombies the same way. The numbers and the order of the anonymized lists follow a fixed order of their own, not the alphabet of the real names, so they give no hint at them. Domains (`sensor`), integration domains (`zha`), reasons and all numbers stay, so advice still fits. Switch it off to see your real names, for example before you act on the CSV yourself.

**Report for an AI assistant** (format `haghs-report/1`): fixed headings, always English, in this order:

| Heading | Content |
|---|---|
| `# HAGHS report` | |
| `## Summary` | global, hardware and application score, the formula line, when it was computed, zombies, pending updates, backup status, HAGHS and Home Assistant version, whether names are anonymized |
| `## What moves the score` | every entry of the `score_deductions` attribute (source, pillar, points, count), plus the counts that only inform (dead and empty devices, entities without a unique ID, sensors that have not reported for a while) |
| `## What helps most` | the gain of each row for the global score and of all rows together; a held bonus |
| `## Zombies` | total, the device groups with their gain, then the zombies with integration, device, area, reason and since when |
| `## Excluded` | what is not counted and why (label, pattern, disabled, ignored integration entry, Core lag ignored or skipped), with who set it |
| `## Coverage` | each check: measured, not measured, deferred, failed or off |
| `## History (30 days)` | the moves of the last 30 days ("no moves" without one); left out while the history has no point yet (until the first complete calculation after the settling time) or cannot be read |
| `## Notes for AI` | fixed notes in the language of Home Assistant: HAGHS computed the score, do not recompute it; what only informs; a zombie is not a deletion order; prefer disabling over deleting; never advise removing an integration a device still uses; check release notes before updates; the report holds no secrets |
| `## Data` | one JSON block with the same data (scores, `score_deductions`, gains, lists, versions, format id) |

The report lists at most 100 zombies and 100 exclusion rows (the rows for a disabled device or integration entry, an ignored integration entry and the Core lag (ignored or skipped) come first, so the limit only cuts rows of single entities); the totals stay complete, and the CSV has every zombie. The body is a fixed format: field names stay English like the headings, only the notes are translated. The same holds for the few fixed words in the body (`unnamed device`, `no device`, `none`, `more`, `no moves`, `names anonymized: yes`/`no`): they are part of the machine format and stay English in every language. Names show as plain text (no links, web or e-mail addresses that turn into links, images or HTML), entity IDs as code. A device without a name shows as `unnamed device` with the first six characters of its ID, so it is never mistaken for the zombies without a device (`no device`). If the history cannot be read, the report goes out without its history section.

**Zombie list (CSV):** every zombie of the last calculation, one row each. Columns (fixed English names): `entity_id`, `name`, `domain`, `integration` (the integration domain), `device`, `area`, `reason`, `since` (ISO 8601 in the time zone of Home Assistant), `group_gain` (what removing every zombie of the same device would bring for the global score; empty for a zombie without a device). Quoted as RFC 4180 describes: a name with a comma, a quote or a line break stays one field. A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe, so a spreadsheet shows it instead of running it as a formula; numbers and times stay as they are (a `since` that is not a readable time is treated like text). The downloaded file starts with a UTF-8 byte order mark, so spreadsheets read umlauts and accents correctly; the copied text has none.

| Command | Parameters | Result |
|---|---|---|
| `haghs/export/report` | `anonymize` (default `true`) | `{markdown, filename}` |
| `haghs/export/zombies_csv` | `anonymize` (default `true`) | `{csv, filename}` |

## Delete, install, back up

The three actions in the panel that cannot be undone. Each opens a dialog that shows exactly what will happen, and each makes one call to Home Assistant's own API, the same one Home Assistant's own pages use. Administrators only; every action lands in the entry's action log.

- **Delete a zombie entity:** the zombie row's **More ▾** menu offers **Delete entity…** only where Home Assistant itself would offer it: the entity has no state, or its state was restored because the integration no longer provides it. While the integration still provides the entity, the row says "Can't delete: <integration> still provides it" and offers Disable instead.
- **Delete a device:** **Delete device…** is offered when every enabled entity of the device is a zombie and still does not work right now (no state, unavailable or unknown; one that works again since the last check keeps the device, and so does an `unknown` sensor or button, which is no zombie since v2.6.0), the device belongs to one integration and that integration supports removing devices, as on Home Assistant's device page. Otherwise the entry is greyed out with "Home Assistant doesn't allow deleting this device here." The integration still has the last word: if it declines for this device, the dialog says so and points to the device page. The dialog lists the device and every entity that goes with it, disabled ones marked "disabled, deleted too"; entities of other integrations stay and only lose the link to the device.
- **The delete dialog** names what will be removed, why HAGHS reports it, and offers **Disable instead** as the softer way (the same Disable dialog as the row's button, with its gain and an entry in the action log; if Disable cannot be offered for this entity, a dialog says why; without the row's button, Home Assistant's entity settings). Deleting needs a tick on "I understand that this cannot be undone". If the list changed since the dialog opened (a new cycle, an entity came back), nothing is deleted: the dialog shows the new list.
- **Install an update:** **Install…** sits on the updates row of "What helps most" while exactly one counted update is pending (with several, that row links to Home Assistant's updates page). It shows the installed and the new version, the release notes (as plain text, or a link) and, where the update offers it, **Create a backup before updating**, ticked by default (untick it to update without a backup; updates without a backup option show no box). The progress follows live; the result also lands in the action log: **ok** once the update reports the new version, **error** only when Home Assistant reported an error for the install, and otherwise **Result unknown** with a link to Home Assistant's updates page, for example when the new version did not show within a minute or after a restart, or when the update entity was removed or disabled after a restart. When the new version shows later, also after a restart, the entry turns **ok**. A Core update says first that Home Assistant restarts and the page disconnects; it needs its own confirmation: Install stays off until "I understand that Home Assistant restarts" is ticked. In the dialog, an install that ended shows "Result unknown" only when the new version did not show within a minute; once the new version shows, the dialog says so and stops following. For an update Home Assistant cannot install itself, the dialog says so and the Install button stays off.
- **Back up now:** sits on the backup row of "What helps most" (a row with points) when Home Assistant offers its automatic backup and the backup status is neither `ok` nor `user_confirmed`. Home Assistant makes the backup with your automatic backup settings (locations, what is included); the dialog links to them. Without a backup location Home Assistant refuses and the dialog shows its message. The action log keeps the result: **ok** only when Home Assistant recorded a successful automatic backup after this one started, **error** only when Home Assistant reported this backup as failed, and otherwise **Result unknown** with a link to Home Assistant's backup page, for example when Home Assistant restarted during the backup, when another automatic backup ran before the panel could check, when its attempt sensor is disabled, or when the backup was still running after two hours. "Result unknown" is no failure: check the backup page.

What cannot be undone: a deleted entity or device is gone from Home Assistant with its name, area, labels and settings (it comes back as new only if its integration provides it again); an installed update has no downgrade, the backup made before is the way back; a backup stays until you delete it on Home Assistant's backup page. HAGHS counts the result from the next cycle like any other change: fewer zombies, fewer pending updates, a newer backup.

| Command | Does |
|---|---|
| `haghs/action/delete_entity` | removes one zombie entity from the entity registry |
| `haghs/action/delete_device` | removes one device whose entities are all zombies, with those entities |
| `haghs/action/install_update` | calls `update.install` for one pending update, optionally with a backup |
| `haghs/action/start_backup` | calls `backup.create_automatic` |

Each takes the `entry_id` and its target (`entity_id` or `device_id`; `start_backup` has none; an install also the `version` the dialog showed, refused with `changed` when Home Assistant offers another one, and `backup`). Without the confirmation (`confirm: true`; a delete `"delete"` with `expected`, the list it confirmed; a Core update `"core"`) it changes nothing and answers `{"ok": false, "confirm_required": true, "preview": …}` with what the dialog shows. A delete refuses with `changed` when its list is no longer current, with `not_a_zombie` when an ignore label or pattern now excludes a zombie of the list (a label on the entity, its device, its parent device or its area), and with `incomplete` while the calculation that listed the zombie was incomplete. Errors use the codes above; `not_removable` names the reason (still provided, other entities still work, several integrations, the integration does not allow it).
