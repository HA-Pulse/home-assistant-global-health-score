[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# The HAGHS panel

Since v2.6.0 HAGHS brings its own page at `/haghs`, without a card to install. It opens with the score, one sentence about it and what costs points, grouped into causes: one wall tablet that is off is one line, not 24 (see [Today, causes and the walk-through](#today-causes-and-the-walk-through)). Everything else, every list, every measurement, the settings and the export, is under **All**. The page reads the same score sensor as the dashboard card.

It changes something only when an administrator acts: **Recalculate** (it changes no data), a saved setting (see [Settings](#settings)) and, after a confirmation, **Ignore** or **Disable** a zombie entity or **Count again** and **Enable** to take that back (an entity's labels or its disabled state through Home Assistant's entity registry; without an ignore label, Ignore creates `haghs_ignore` and adds it to the entry's ignore labels), see [Actions](#actions), and **Delete** a zombie entity or device, **Install** an update or **Back up now**, see [Delete, install, back up](#delete-install-back-up). **Pause** a cause that is off on purpose (one tap, with Undo; it changes nothing in Home Assistant, see [Pauses](#pauses)). Ignore, Disable, a pause and saved settings can be taken back; a delete, an installed update and a backup cannot. The [report page](#export) builds a report as text and the entries without a value as CSV.

- **Who sees it:** administrators only, like the HAGHS options.
- **Sidebar:** the option **Show HAGHS in the sidebar** (on by default, see [Configuration](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/configuration.md#3-options-flow-runtime-settings)) adds the item "HAGHS" with the HAGHS logo (from HAGHS's own icon set, which Home Assistant loads on every page and which only provides that icon). Switched off, the page stays reachable directly at `/haghs` and through the gear of a loaded HAGHS entry under Settings > Devices & services (see [Settings](#settings)); for an entry with a setup problem the gear keeps the options dialog, which links to the panel at its top. Both need the panel to be registered: if it could not be registered, there is no page and the gear opens the options dialog. With several HAGHS entries the item shows while at least one of them has the option on.
- **Several HAGHS entries:** a selector in the top bar switches between them; `/haghs?entry=<entry id>` opens one directly (the older `?config_entry=` still works). A link to an entry that is not loaded opens that entry's Settings, which say that it is not loaded (see [Settings](#settings)); it never shows another entry instead.
- **Light and dark:** colours follow your Home Assistant theme; the gauge arc and the error icons use the theme's warning and error colours, the warning icons the dark amber #9a4507 in a light theme and the theme's warning colour in a dark one, the status word below the score is green when healthy, amber (#9a4507, for contrast) in the attention band in a light theme and in the theme's warning colour (like the arc) there in a dark theme, and in the text colour in the critical band. Surfaces use the theme's own colours (card, divider, page); green text (active tab, links, points) is #046c4e in a light theme and #34d399 in a dark one, amber text in a light theme #9a4507, so text reaches at least 4.5:1 against what it sits on in both. The score arc has a soft glow in both.
- **Saving options:** saving the HAGHS options reloads the entry; the open page stays, says so for a moment and updates when the entry is back.
- **Removing HAGHS:** the page goes when the last enabled HAGHS entry is deleted or disabled, and comes back when an entry is enabled again.
- **Languages:** English and German. In other languages the panel texts are English for now; names HAGHS already translates, such as the pillar names, keep their translation.
- **Renamed score entity:** the page follows the new entity ID without a restart.
- **Local only:** the page is served by Home Assistant itself and loads nothing from the internet.

Throughout, Python decides and the page only draws: every number, every "excluded because", every gain and every allowed action comes from a WebSocket command. The score sensor gets no new attributes for the page, and everything of it lives in `custom_components/haghs/panel/`.

## Shell and shared layout

| Route | Page | Drawn from |
|---|---|---|
| `/haghs` | Today | the snapshot; without a complete one, the score alone and why |
| `/haghs/cause?cause=<id>` | One cause with its answers | the snapshot |
| `/haghs/tour` | The walk-through, one question per cause | the snapshot |
| `/haghs/why` | The score as a bill | the snapshot |
| `/haghs/details` | All measured values | the score sensor's state, plus the snapshot |
| `/haghs/all` | All: every list with its number, the way to the measured values, settings and report | the snapshot |
| `/haghs/zombies` | Entries without a value (zombies) | the snapshot |
| `/haghs/updates` | Updates (see [Lists of repairs, updates and devices](#lists-of-repairs-updates-and-devices)) | the snapshot |
| `/haghs/repairs` | Repairs | the snapshot |
| `/haghs/devices` | Devices to look at (that do not answer or have no entries) | the snapshot |
| `/haghs/excluded` | Excluded | the snapshot |
| `/haghs/history` | History | the history command |
| `/haghs/settings` | Settings | the options command |
| `/haghs/export` | Report (under All) | the export commands |

- **Links:** every link the page writes keeps `?entry=<entry id>` and `?section=<id>`. `?config_entry=<entry id>` is read as well; when both are there, `entry` wins. A bare `/haghs?config_entry=<entry id>` is Home Assistant's gear link of the integration entry: it opens that entry's Settings.
- **Layout:** three tabs on every device: Today, History and All. Every other page belongs to one of them, keeps its tab marked and starts with a Back link: to the page it was opened from, or, opened by its address, to its tab. On a desktop the tabs sit in one row under the top bar, with Recalculate as an icon in the top bar; on a phone they are the bottom bar, clear of the gesture bar (safe area). Recalculate stays off until the snapshot allows it. The walk-through draws without the bars. Another page always starts at its top; an update of the page you are on keeps your place.
- **Reloads:** while the entry reloads, the page keeps the entry and its last state on screen for up to 60 seconds, says it is reloading and reads again when the entry is back.
- **Errors:** every command answers with a fixed code (`not_found`, `not_loaded`, `incomplete`, `invalid_format`, `confirm_required`, `not_a_zombie`, `not_excluded`, `not_removable`, `device_disabled`, `no_ignore_label`, `changed`, `rate_limited`, `busy`, `log_unreadable`, `ha_refused`, `error`, and Home Assistant's `unauthorized`), each with a translated text. For `ha_refused`, Home Assistant's own message follows; for `not_removable`, the panel names the reason in its own translated words.
- **Incomplete cycle:** without a complete calculation, the list pages say that gains, groups and coverage follow after the next complete cycle; Today shows the score alone and says why until then.

**WebSocket commands** (administrators only; each takes the `entry_id` of a HAGHS entry):

| Command | Result |
|---|---|
| `haghs/panel/snapshot` | the snapshot (`haghs-snapshot/1`) of the entry's last cycle: scores, formula line, gains, causes, zombies with groups, exclusions, coverage, updates, the counted repairs, dead and empty devices, backup and the allowed actions |
| `haghs/panel/subscribe` | an event `{"rev": n}` at once and after every new result; `{"rev": null}` while the entry reloads, then the new result's rev. The page reads the snapshot again after each event. |
| `haghs/options/get` | the options form of the entry (`haghs-options/1`), also for an entry that is not loaded; see [Settings](#settings) |
| `haghs/options/set` | saves changed options with the options flow's checks; see [Settings](#settings) |

The Excluded list is read live: the snapshot builds it from the entity, device, area and label registries at the time of the request, not from the last cycle. A label added a moment ago shows at once, while the score counts it from the next cycle.

## Today, causes and the walk-through

- **Causes:** Python groups what costs points by what happened (`custom_components/haghs/panel/causes.py`). It groups only: the score, its formula and every count stay as they are. In this order: an integration entry that failed takes every zombie of that entry, and a repair of the same integration when that integration has only this one entry; at least three devices of one running entry that are gone completely, and at least half of the devices it has, are one cause (more likely the stick, the bridge or the hub than each device); then one cause per device, either gone or answering with some values missing; entries nobody provides any more are "leftovers", per device or per integration; an entity without a device stands alone. Each other repair, the pending updates, the Core lag, the backup, the database, the watched sensors and each hardware part are causes of their own.
- **What it is and who uses it:** a cause names what is missing (name, kind and entity ID, up to three directly, more on request), where it is (area, maker and model, integration) and who uses it: automations, scripts, scenes, groups and persons from Home Assistant's own search (`search/related`) and the stored configurations of the dashboards, which the browser searches for the entity IDs. A dashboard that Home Assistant builds by itself has no stored configuration and is not covered; if a dashboard cannot be read, the sentence leaves the dashboards out. At most eight devices or entities are asked per cause, and an answer is kept for five minutes.
- **What a cause costs:** its share of the points missing to 100, as whole points that always add up to `100 - score`, so the score reads as a bill (**Why …?**). A cause with less than one point shows "< 1"; with a full score (the bonus covers it) it shows 0.
- **One number per cause:** what it costs. The same number stands on Today, on the cause, in the bill and at its group in the list of entries without a value; no answer promises points. After a pause the note says what it brought ("Your score rises from 78 to 82") and, when less came back than the cause cost, that the rest follows once the other causes are solved too: the score formula has steps and caps. The dialogs of Ignore and Disable say the same before you confirm. The snapshot keeps the number behind it (`gain`) for each cause.
- **Answers:** a cause asks what applies and offers only what this instance allows right now: leave it to HAGHS ("I will switch it on again"), pause it, clean up or delete with the known preview, or open the right place in Home Assistant.
- **The walk-through** asks one question per cause, up to ten, in the order of their cost. A cause that is gone by its turn is skipped; "Decide later" leaves it as it is.
- **On a desktop** the bill, the chosen cause and the score stand side by side.
- **Costs nothing right now:** updates in their 7-day grace period and what is paused follow below the causes.
- **A quiet day:** with at most five points missing and nothing serious among them (no backup, disk space or power cause) Today says that all runs well, shows the causes as plain rows without a card that asks for something, and under **Since yesterday** the last three entries of the history (or that nothing has changed).

### Pauses

"It is off on purpose" pauses a cause until it is back: a failed integration entry, one or several devices, or single entities. A paused target does not count, like one with an ignore label, but nothing in Home Assistant changes and the pause ends by itself: once the target has reported a value for the zombie grace period without a break, it counts again. A short sign of life does not end it. A pause also ends when its target is deleted. Paused targets are listed first under Excluded with **Count again**. A pause covers what an ignore label on the same target would cover (zombies, dead devices, pending updates, watched sensors) and, for an integration entry, its failed state.

Pauses are kept per HAGHS entry in `.storage/haghs.pauses.<entry id>` and survive reloads and restarts; deleting the HAGHS entry deletes them. If that file cannot be read, everything counts, a warning is logged and no new pause is taken until the next restart. The commands are `haghs/action/pause` (`cause`; without `confirm: true` it answers with the preview) and `haghs/action/resume` (`pauses`: a list of `kind` and `target`), both through the same checks, limits and log as the other [Actions](#actions).

## Measured values and lists

- **All measured values** (`/haghs/details`): the two parts of the score, "Your device" (40 percent) and "Home Assistant" (60 percent), each with its number and one row per check: fine, the points it takes from this part, or why it is not measured. The bonus for good recorder settings and a limit that applies are rows of their own, so the points add up to the part's number. The formula line follows. "Good to know" lists what costs no points: devices whose entities are all unavailable, devices without entities, sensors that have not reported for a while and are not watched, entities without a unique ID, CPU or RAM not measured, backups that cannot be verified, a backup source that has gone silent before its points, the Core lag ignored by label or pattern or skipped in Home Assistant, and active conditional ignore labels. A note opens its list in the panel, its place in Home Assistant, or its list in place. The last row opens the score sensor in Home Assistant, for dashboards and automations.
- **IDs:** entity IDs and other IDs with "." or "_" wrap after the "." and "_" inside them, not in the middle of a part (only a part wider than the whole line breaks), and are not shortened. Places that are one line by design keep their "…" (the values on the Settings page, the entry's name in the top bar).
- **One look:** every page below a tab has a Back link, its title and, where it helps, one line below it; rows without cards, each with what it is and one line of details. A tap on a row opens the entry in Home Assistant; what can be done with it is on the right or in its ⋯ menu (**More**), which also has **Copy entity ID**. Zombies and Excluded have a search field, a menu for the order or the filter, and **Select** above the list.
- **Entries without a value** (`/haghs/zombies`; the panel says "entry without a value" for what the sensor attributes and the documentation call a zombie): grouped by device (default), integration or area, or as one list; search by name, device, entity ID or integration (its domain or the name shown). The line below the title says how many of how many entries have no value and what that costs. A group's head has its name, how many entries it has, why they have no value when that is the same for all of them ("its integration is not running"), and what it costs, the same number as on Today (nothing where the group is only a part of a cause, such as one device behind a failed stick). Below it one row per entry: its name without the device's in front, since when, and its own reason where the reasons differ. The first group is open, and so is every group of one; a search opens every group with a hit. The ⋯ menu has Ignore, Disable, the deletes Home Assistant allows, **Open in Home Assistant** and **Copy entity ID**. The menu for the order sets the groups, their order (largest first, A to Z) and the order of the entries (A to Z, newest or oldest first); both orders are kept in this browser.
- **Excluded:** everything HAGHS does not count, one list per reason: what you paused, ignore labels (on the entry, its device or area), patterns, conditional labels, what you disabled, integrations left out in the settings, and a Home Assistant update you ignore or skipped. The line below the title counts all of them, also beyond the snapshot's limit. A row says its device and whether it has no value right now (then it costs points once it counts again). **Count again** removes the label or ends the pause, **Enable** enables an entry you disabled; what is set elsewhere links to its place (device, area, integration, settings). The menu **All reasons** filters by kind, with the number of each; the search covers every row of the snapshot.
- **History:** one sentence says what the line shows ("8 points less in the last 30 days"); the line covers 24 hours, 7 days, 30 days or a year. 24 hours show the points as recorded; 7 days show one value per hour, 30 days and a year one value per day in Home Assistant's time zone, each the time-weighted mean of the score in that hour or day. Triangles mark the panel's own actions, dashed lines restarts, as the legend below says; actions close together share one triangle. Below, day by day and newest first, what happened, told in devices ("Kitchen tablet failed", "Kitchen tablet back", "Terrace sensor: 3 values missing"; "no longer counts" where an ignore or a deletion took them off the list), the time, the score after it and at the end how much it moved. Repairs have their title from Home Assistant. A restart has no entry: it moved nothing, and the chart shows it as a line. Entries recorded before v2.6.0 know at most three names; where Home Assistant still knows their devices, the line names these ("25 entries no longer missing, among them Kitchen tablet"). **Details** opens only what the line does not say; **What counted how much?** stands only where several things came together and splits the change among them, in points of the score, so the lines always add up to it (what a cap of the formula or rounding held back has its own line). The same sources going up and down at least three times, each within 15 minutes of the next, are one entry ("Up and down: …"), and so is a short outage of an integration or a repair that comes back within 15 minutes. A point of the line jumps to its entry (click, tap, or the arrow keys and Enter).

How the history is recorded (`custom_components/haghs/panel/history.py`, store `haghs.history.<entry_id>`, format `haghs-history/1`):

- After each complete cycle the global score is compared with the last point. A change is a **move** with its reasons: the change of each source in `score_deductions`, points and counts. A rise after entities that counted in the previous cycle were excluded by you (a label, a pattern, or the entity, its device or its integration entry disabled by you), or after an Ignore or Disable in the panel, is marked **rise by excluding**: the devices are still offline. An action counts from the moment its result was written; one written while a calculation is running can already mark that calculation's move. It marks only the move it explains: a move it did not explain does not use it up, but once a complete calculation that started after the action has ended, the action marks nothing more, so it does not wait for a later rise. A rise because Home Assistant or an integration disabled a device is a normal move. A change after the HAGHS options were saved is marked **settings changed**. Without a change nothing is recorded, apart from one point a day to keep the line; "Recalculate now" alone is never a move.
- **Load and failed integrations are debounced:** a move caused only by CPU, RAM or I/O (the measured load, which can change every cycle; also a move no source explains while only the hardware pillar moved, a load change below the shown rounding), or only by failed integrations (alone or together with load, as an integration that fails for a few minutes and comes back), is recorded only when the score holds the same value, away from the last point, for longer than 10 minutes, then with the score and reasons of that moment; a different value starts the 10 minutes again, and if it returns to the last point, nothing is recorded. A score that keeps changing for these reasons without any value holding is recorded once it has been away from the last point for longer than one hour, with the score and reasons of that moment. So an integration that fails for less than 10 minutes leaves no history entry; the score showed it at the time. Any other reason, also together with these, and every exclusion or settings change is recorded at once; after a restart a difference of integrations is a normal move at once (see below). The waiting move is kept in memory only: a Home Assistant restart drops it. Only the recording waits; the score itself changes as before.
- **Restarts are no move:** after Home Assistant starts, nothing is recorded while a source is still settling (zombie and battery grace periods, the stale threshold when watch labels are set but at most 60 minutes, the longest default grace, so a long stale threshold never holds the history back for more than an hour; 5 minutes for the backup). Then the score is compared with the last one before the restart: equal gives a faded restart marker, different a normal move with its reasons (a difference caused only by load gives the restart marker too, and the load move waits its 10 minutes like any other). Reloading the entry (saving options) is not a restart.
- **Names (since v2.6.0b5):** a move of zombies, failed integrations, counted updates, repairs or watched stale entities also stores what came and went for that source since the last point: the display names (the entity's friendly name, else its entity ID; an update with the version it offers, an integration entry's title as Home Assistant titles the entry, else its domain, kept by entry so a renamed entry is not named as gone and back (two entries with the same title read alike in the line; a short outage and a fluctuation still tell them apart, as each name is stored with its item key: the entity ID, the config entry ID or the repair's `domain/issue_id`); a repair as "domain: issue_id", stored as `domain/issue_id` and shown so by the panel), at most three per direction, with the full counts. They are read from the result HAGHS already computed; the score, the moves and the waiting are unchanged. With them the history keeps which hardware components were measured at the last point; a CPU, RAM, I/O or Disk reason recorded while that set changed is marked as such. When one item went and another came with the same count and points (one zombie recovered, another appeared), the next recorded move also carries that swap, for example "New zombie: Hall light · No longer a zombie: Kitchen light", at the end of its line (it never counts as what moved the score, nor splits a fluctuation; with nothing else to explain the move the line starts with "Score changed"); the daily keep-alive point keeps the lists of the sources whose count stayed (also when the zombie share moved), so such a swap is not lost. The history stores a swap in a field of its own next to the move's reasons. Failed integrations come from the list the coordinator reads together with their count, so a line never names an entry that changed state in between. Names are stored only when both lists are complete: a list the sensor caps (more than 50 repairs, more than 100 watched stale entities; failed integrations come from the uncapped list kept with their count) or a source with more than 100 items at the last point gives no names, and so does the first move after the update to b5, as the lists of the last point are not known yet. Names, swaps and the mark stay in the history file and the panel; the export's history section and the report leave them out. A move of zombies also stores the devices behind them (`added_devices`, `removed_devices`, at most three with the full number in `…_devices_count`: the device's name, how many of its entities, whether the device as a whole went or came back, and for the ones that left the list whether they have a value again); this is read from Home Assistant's registries once, when the move is recorded.
- **Limits:** the newest 500 moves and nothing older than 365 days. The history is removed with its entry. A history file that is no valid JSON is renamed by Home Assistant itself (`haghs.history.<entry id>.corrupt.<time>`, with its own repair), and the history starts again. A history file that cannot be read otherwise (no JSON object, written by a newer HAGHS, or a read error) is left untouched: the panel shows no history and records nothing until the next start, and the log has a warning. In a file that can be read, points and moves that are not valid are left out.

**WebSocket command** (administrators only, with `entry_id`):

| Command | Result |
|---|---|
| `haghs/history/list` | `days` 7, 30 (default) or 365: the points and moves of that range and the panel's actions in it (`haghs-history/1`). Also while the entry is not loaded. |

### Lists of repairs, updates and devices

Three pages, opened from All, from a cause or a note, or at their own address. Each shows exactly what the last calculation counted or reported, from the snapshot (`repairs`, `updates`, `devices`). A list the sensor caps (50 repairs, 100 devices per check) ends with how many more there are; a check that did not run in the last calculation says so ("Not checked last time. The reason is under All measured values.") instead of its empty text. An empty list says what was checked and that nothing was found, without claiming more.

- **Repairs** (`/haghs/repairs`): each counted repair with its title and integration as Home Assistant's repairs page shows them, and its severity, most severe first (with more than 50 open repairs: the 50 the sensor lists, by ID, and how many more). Home Assistant has no address for a single repair (its repairs page opens one only on a click), so every row opens Settings › System › Repairs.
- **Updates** (`/haghs/updates`): the pending updates with installed and offered version in two lists: **Overdue**, available for more than a week, which cost points, and **New**, each with the day from which it counts (`counts_from` in the snapshot: the time HAGHS first saw that version offered plus 7 days; a newer version starts a new 7 days). Every update Home Assistant can install has **Install**, with the dialog and the `haghs/action/install_update` command described under [Delete, install, back up](#delete-install-back-up); on the others the row says that they cannot be installed from Home Assistant. Only one install at a time: while one runs, the other buttons wait and the page says why.
- **Devices** (`/haghs/devices`): two lists, the devices that do not answer (every monitored entity unavailable) and those without entries, each device with its area; a row opens the device's page in Home Assistant. Information only; the lists cost no points.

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
  does not solve the cause when the device is only offline. Ignore and Disable are the first two entries of the
  row's ⋯ menu (**More**), followed by the deletes and **Open in Home Assistant**.
  **Disable instead** in the delete dialog opens this same dialog. While the panel does not offer Disable, the
  menu's **Disable** and **Disable instead** open Home Assistant's entity settings instead.
- **Count again** in the Excluded list, only for rows of exactly one entity, also for ignores and disables made in Home
  Assistant before HAGHS: **Count again** removes exactly the row's label from the entity; **Enable** enables the entity
  again. Home Assistant then reloads the entity's integration after about 30 seconds (the dialog says so; an
  integration that cannot reload needs a restart). Enable is refused while the entity's device or integration entry
  is disabled, and is offered only for an entity you disabled (not one an integration or Home Assistant disabled).
  When another ignore label on the entity, its device or its area still excludes it, the dialog names it.
  Labels on a device or area, patterns and disabled devices or entries link to their place instead.
- **Only what HAGHS shows:** Ignore and Disable work only on an entity of the current zombie list that is still
  counted, Undo and Enable only on a row of the Excluded list. Ignore and Disable wait for a complete calculation
  (`incomplete` until then). The dialog shows what changes and the gain for the global score, computed with the
  score formula itself.
- **One at a time:** one action per HAGHS entry runs at a time (`busy` otherwise). After each action HAGHS
  calculates again, so the page shows the new score at once. An Ignore that adds a new ignore label reloads the
  entry instead; the dialog says so and the page updates after the reload.
- **Action log:** every confirmed action, also a refused or failed one, is kept in the entry's action log (the last
  2000, at most one year; removed with the entry). Opening a dialog (the preview) is not logged. The report
  says which exclusions were set in HAGHS.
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
**Select** in the toolbar above the list starts the selection, with the same look on both pages, on a phone and on
a wide screen: each row gets a checkbox on the left and keeps its text and
its own buttons; a selected row is tinted. Above the rows **Select all N** (a checkbox with
its text), at the bottom of the list a bar that stays in view while the list scrolls (on a phone above the tab bar):
"N selected" of how many, the actions and **Cancel**. **Cancel**, **Select** again or Escape in the list ends
the selection and clears it. The selection is never kept (not per page change, not per entry).

- **What you act on is what you see.** **Select all N** selects every row the current search and filter
  match, also in closed groups, in the order shown; a group's checkbox selects its matching rows ("3 of 7 selected"
  on a closed group). A search or filter that hides a selected row unselects it, and a line under **Select all**
  says so; so does a new calculation that takes a row off the list (for example after its own button: the rows keep
  their buttons while selecting), in its own words, and a row that stays listed but can no longer be selected after
  a new calculation (for example its label moved to its device), in its own words too. When that empties the list,
  the selection ends.
- **Zombies:** Ignore, Disable and Delete entities. **Excluded:** **Count again** (the single Undo or Enable for
  each selected row: removes the row's ignore label or enables the entity), only on rows of exactly one entity that
  the single Undo or Enable offers; the other rows keep their link and show their checkbox greyed out (screen
  readers skip it).
- **At most 100 per run**, Delete 25. With more matching rows, the first 100 in the order shown (on the Zombies page
  in the chosen group order, then the chosen sort order inside each group) are selected and the line under
  **Select all** says the rest comes after this run.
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
  same (Select, Count again; its dialog asks "Count N entities again?"). Skipped and not-run rows stay selected, so you can check them. A delete cannot be undone.
- **One entry per entity** in the action log, as a single action, with the run's `bulk_id`. HAGHS calculates once at
  the end of a run, not per entity. Devices are deleted one at a time from the row's ⋯ menu (**More**).

| Command | Parameters | Result |
|---|---|---|
| `haghs/action/bulk_preview` | `action` (`ignore`, `disable`, `undo`, `delete_entity`), `targets` (1 to 100 entity IDs, Delete 25) or `undo_of_bulk` (a run's `bulk_id`, with `undo`), `label_id` (optional) | what the dialog shows (`haghs-bulk-preview/1`): `eligible` (each with its `expected` hash), `skipped` (code, reason), `gain`, `would_count`, `reload_integrations`, `restart_needed`, `delete`, `confirm`, `limit`; changes nothing |
| `haghs/action/bulk` | `action`, `items` (`target` and `expected` from the preview), `label_id` (optional; the panel sends the previewed one), `undo_of_bulk` (with `undo`, from the preview), `run_id` (32 lowercase hex, new for each confirmed run; a `run_id` that already started is refused with `changed`), `confirm` (`true`; `"delete"` for Delete) | a subscription: `started` (`bulk_id`, `total`), one `item` per entity (`result` `ok`, `refused` or `error`, `code`, `log_id`), `done` (`ok`, `skipped`, `not_run`, `stopped`, `rev`); unsubscribing stops after the entity in hand |

With these commands the snapshot's `actions_enabled` turns on `bulk`; each bulk action also needs its single action.

## Settings

The Settings page shows every option of the HAGHS options dialog, each with a short name and one sentence in the panel's own words; **Read more** opens the full description of the dialog. They are grouped in six sections: Ignore, Missing values, Backup, Measurement, Integrations and Sidebar. Each section has its own address, `/haghs/settings?section=<id>` (`ignore`, `zombies_stale`, `backup`, `measurement`, `integrations`, `panel`), so you can bookmark it. On a desktop the sections are a list on the left, on a phone a row of pills above the fields that fades out at its right edge while more pills follow (swipe it sideways).

- **Saved at once.** A switch, a list (labels, patterns, integration entries) or a choice saves when you change it; a number or a text saves when you press Enter or leave the field. A choice whose saved value is not in its list shows "Current value: … (not in the list)" until you pick one of the list; that entry itself cannot be picked. "Saved" or the error appears next to the field. What you type while a save is running stays in the field (without "Saved" until it is saved itself). An error of a save that did not go through (for example "Another action for this entry is still running.") goes away with the next save that does, except at a field that still holds its typed text: it keeps its error until that text is saved or dropped. Changes are sent one after the other: the next one waits for the answer to the one before, and each one changes only its own field on top of what is saved (adding a value adds just that value). After every reload of the entry (every save reloads it, also one in another tab, in the options dialog or by an action on another panel page) the page reads the saved settings again, so a change made meanwhile there is kept; a new result without a reload reads nothing. When a save is refused because of a field in another section, the page names that field and its section above the fields, with a link to it, and the changed field says "Not saved".
- **Same checks as the options dialog.** The panel uses the same option table and the same checks, so it refuses exactly what the dialog refuses, with the same messages. An error inside one item of a list shows at that list's field in the panel; the options dialog shows it at the top of the form. A value of the wrong kind or outside the allowed range (for example an update interval below 10 seconds) is refused with the allowed range. Nothing is saved while a field is refused, and an emptied field that has a default is refused instead of being reset.
- **Conditional ignore.** The conditional ignore labels and their helper only work together: while only one of them is set, the page shows "Choose a helper too, or remove the labels." at the empty one and saves nothing; once both are set, or both are empty again, it saves them together.
- **Reload.** Saving reloads the HAGHS entry, as saving the options dialog does; the score is recalculated with the new settings. The page stays open. A change made while the entry is still reloading is saved right after the reload; if the reload has not ended after 30 seconds, the field says that another action is still running.
- **Action log.** Every save, and every refused attempt, is written to the panel's action log (who, when, the fields before and after).
- **Administrators only.** Like the whole panel, the settings can only be read and changed by Home Assistant administrators.
- **Gear on the integration entry.** While the panel is registered, the gear of a HAGHS entry on Settings > Devices & services opens the panel's Settings for that entry instead of the options dialog. If the panel could not be registered, the gear opens the options dialog as before. For an entry with a setup problem (not loaded, setup error, retrying) Home Assistant itself keeps the options dialog behind the gear; the panel's Settings reach such an entry through the "Not loaded" list below.
- **Entries that are not loaded.** The settings also work for an entry that failed to set up or is unloaded. Such entries are listed above the sections ("Not loaded:"; an entry that is just starting or stopping is not listed; the list is read when the page opens and again after each reload of the entry shown, so a change to another entry shows there after that; while an entry is starting or stopping and the page stays open, the list is read again after waits of 5, 10 and 20 seconds and then once a minute, for up to ten minutes) and open their settings; the page says that the entry is not loaded, and the line below the title says that changes apply once HAGHS starts again. A change is saved as the options dialog saves it and takes effect at the entry's next setup (a retrying entry at its next attempt, otherwise when you reload it). A disabled entry has no settings.

**For developers** (administrators only, each with the `entry_id` of an existing HAGHS entry; `not_found` for an unknown or foreign entry, `not_loaded` for a disabled one):

| Command | Parameters | Result |
|---|---|---|
| `haghs/options/get` | – | `haghs-options/1`: `values`, `schema` (one field per option with the serialized selector), `sections` |
| `haghs/options/set` | `changes`: the changed fields only | `{format, ok, values, errors}` |

`haghs/options/set` refuses a key that is not a field of the options form as `base` (whatever its value, `null` included), merges `changes` with the stored values, applies the options flow's form schema (a refused field: `invalid_format`, also when only one item of a list is refused), then `options_schema.validate_options` (the options flow's error keys: `invalid_stale_threshold`, `invalid_backup_max_age`, `invalid_backup_sensor`, `conditional_ignore_incomplete`). `null` or `""` clears a field that may be empty (nullable, or without a default); for a field with a default it is `invalid_format` (unlike the options dialog, which fills an empty field with its default). With errors, `ok` is false, nothing is saved and `values` are the stored values. A change that leaves the shown values as they are saves, logs and reloads nothing. Send one change at a time and wait for its answer: a second write while one runs is refused as `busy`, and so is a save while the entry's setup or reload has not ended after 30 seconds. While the action log cannot be read (see [Actions](#actions)), a save is refused as `log_unreadable` and nothing is stored. The page reads field names, descriptions and error texts with `frontend/get_translations` (category `options`), labels with `config/label_registry/list` and the entries that are not loaded with `config_entries/get`.

## Export

The report page (under All) has two parts: a report as text, for a forum or an AI assistant, and the entries without a value as a table (CSV). **Back** leads to the page the export page was opened from, the same step as the back button of the browser or the companion app; opened from a bookmark or a link, it leads to Today. Home Assistant builds both files from the last complete calculation; the page shows a preview (the report its first 40 lines, the CSV its first 40 rows: a name with a line break stays one row, as in a spreadsheet), **Copy** puts the whole file on the clipboard and **Download** saves it under the file name Home Assistant gives (`haghs-report-YYYY-MM-DD.md`, `haghs-zombies-YYYY-MM-DD.csv`). Nothing is sent anywhere. In the companion app, Copy works where a download does not; where the browser offers no clipboard access (Home Assistant without HTTPS, the companion app's web view), Copy selects the whole text in a hidden field and uses the browser's copy command. If that fails too, the page says so and shows the whole file in a text field with **Select all**, to copy it by hand; that field always holds the same file as Copy and Download (a new calculation updates it) and closes when a copy works or the switch changes. Each part reads its file again after every new calculation; meanwhile it keeps showing the last file, and Copy and Download stay usable. Before the first complete calculation after a start, both parts say that there is no complete calculation yet (`incomplete`); other errors show their text with **Try again**.

**Hide names** is on by default in both parts. Entity IDs, names, devices, areas, integration titles, labels and ignore patterns become pseudonyms: `sensor.entity_001` and `Entity 001`, `device_001`, `area_001`, `integration_001`, `label_001`, `pattern_001`. Within one file the same original always gets the same pseudonym, and the report and the CSV of the same calculation number the zombies the same way. The numbers and the order of the anonymized lists follow a fixed order of their own, not the alphabet of the real names, so they give no hint at them. Domains (`sensor`), integration domains (`zha`), reasons and all numbers stay, so advice still fits. Switch it off to see your real names, for example before you act on the CSV yourself.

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
| `## Notes for AI` | fixed notes in the language of Home Assistant: HAGHS computed the score, do not recompute it; what only informs; a zombie is not a deletion order; prefer disabling over deleting; never advise removing an integration a device still uses; check release notes before updates; the report holds no secrets; with anonymized names, that the names are pseudonyms to use as they are |
| `## Data` | one JSON block with the same data (scores, `score_deductions`, gains, lists, versions, format id) |

The report lists at most 100 zombies and 100 exclusion rows (the rows for a disabled device or integration entry, an ignored integration entry and the Core lag (ignored or skipped) come first, so the limit only cuts rows of single entities); the totals stay complete, and the CSV has every zombie. The body is a fixed format: field names stay English like the headings, only the notes are translated. The same holds for the few fixed words in the body (`unnamed device`, `no device`, `none`, `more`, `no moves`, `names anonymized: yes`/`no`): they are part of the machine format and stay English in every language. Names show as plain text (no links, web or e-mail addresses that turn into links, images or HTML), entity IDs as code. A device without a name shows as `unnamed device` with the first six characters of its ID, so it is never mistaken for the zombies without a device (`no device`). If the history cannot be read, the report goes out without its history section.

**Zombie list (CSV):** every zombie of the last calculation, one row each. Columns (fixed English names): `entity_id`, `name`, `domain`, `integration` (the integration domain), `device`, `area`, `reason`, `since` (ISO 8601 in the time zone of Home Assistant), `group_gain` (what removing every zombie of the same device would bring for the global score; empty for a zombie without a device). Quoted as RFC 4180 describes: a name with a comma, a quote or a line break stays one field. A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading apostrophe, so a spreadsheet shows it instead of running it as a formula; numbers and times stay as they are (a `since` that is not a readable time is treated like text). The downloaded file starts with a UTF-8 byte order mark, so spreadsheets read umlauts and accents correctly; the copied text has none.

| Command | Parameters | Result |
|---|---|---|
| `haghs/export/report` | `anonymize` (default `true`) | `{markdown, filename}` |
| `haghs/export/zombies_csv` | `anonymize` (default `true`) | `{csv, filename}` |

## Delete, install, back up

The three actions in the panel that cannot be undone. Each opens a dialog that shows exactly what will happen, and each makes one call to Home Assistant's own API, the same one Home Assistant's own pages use. Administrators only; every action lands in the entry's action log.

- **Delete a zombie entity:** the zombie row's ⋯ menu (**More**) offers **Delete entry** only where Home Assistant itself would offer it: the entity has no state, or its state was restored because the integration no longer provides it. While the integration still provides the entity, **Delete entry** in the menu is greyed out with the reason, and **Disable** above it is the way instead.
- **Delete a device:** **Delete device** is offered when every enabled entity of the device is a zombie and still does not work right now (no state, unavailable or unknown; one that works again since the last check keeps the device, and so does an `unknown` entity outside the device domains, where `unknown` is a normal value: a sensor, binary sensor, camera, number, select or text (no zombie since v2.6.0) or, for example, a button or an event entity), the device belongs to one integration and that integration supports removing devices, as on Home Assistant's device page. Otherwise the entry is greyed out with "Home Assistant does not allow this here." The integration still has the last word: if it declines for this device, the dialog says so and points to the device page. The dialog lists the device and every entity that goes with it, disabled ones marked "disabled, deleted too"; entities of other integrations stay and only lose the link to the device.
- **The delete dialog** names what will be removed, why HAGHS reports it, and offers **Disable instead** as the softer way (the same Disable dialog as **Disable** in the row's ⋯ menu, with its gain and an entry in the action log; if Disable cannot be offered for this entity, a dialog says why; while the panel does not offer Disable, Home Assistant's entity settings). Deleting needs a tick on "I understand that this cannot be undone". If the list changed since the dialog opened (a new cycle, an entity came back), nothing is deleted: the dialog shows the new list.
- **Install an update:** **Install** sits on every row of the updates list that Home Assistant can install, counted or waiting (see [Lists of repairs, updates and devices](#lists-of-repairs-updates-and-devices)); a cause for pending updates leads there. It shows the installed and the new version, the release notes (as plain text, or a link) and, where the update offers it, **Make a backup first**, ticked by default (untick it to update without a backup; updates without a backup option show no box). The progress follows live; the result also lands in the action log: **ok** once the update reports the new version, **error** only when Home Assistant reported an error for the install, and otherwise **Result unknown** with a link to Home Assistant's updates page, for example when the new version did not show within a minute or after a restart, or when the update entity was removed or disabled after a restart. When the new version shows later, also after a restart, the entry turns **ok**. An install that Home Assistant still runs after one hour is no longer followed: its entry stays **pending** while Home Assistant reports the install running (nothing in the Home Assistant log says so), and the next time the panel reads its data after that (also after a restart) it turns **ok** with the new version, otherwise **Result unknown**. A Core update says first that Home Assistant restarts and the page disconnects; it needs its own confirmation: Install stays off until "I understand that Home Assistant restarts" is ticked. In the dialog, an install that ended shows "Result unknown" only when the new version did not show within a minute; once the new version shows, the dialog says so and stops following. A cause for updates offers it while at least one pending update of the last calculation (also one not counted yet) is one Home Assistant can install; if the counted update itself is not, its dialog says that Home Assistant cannot install this update itself and the Install button stays off. On the updates list such a row has no **Install** and says the same.
- **Back up now:** is an answer of the backup cause when Home Assistant offers its automatic backup and the backup status is neither `ok` nor `user_confirmed`. Home Assistant makes the backup with your automatic backup settings (locations, what is included); the dialog links to them. Without a backup location Home Assistant refuses and the dialog shows its message. The action log keeps the result: **ok** only when Home Assistant recorded a successful automatic backup after this one started, **error** only when Home Assistant reported this backup as failed, and otherwise **Result unknown** with a link to Home Assistant's backup page, for example when Home Assistant restarted during the backup, when another automatic backup ran before the panel could check, when its attempt sensor is disabled, or when the backup was still running after two hours. "Result unknown" is no failure: check the backup page.

What cannot be undone: a deleted entity or device is gone from Home Assistant with its name, area, labels and settings (it comes back as new only if its integration provides it again); an installed update has no downgrade, the backup made before is the way back; a backup stays until you delete it on Home Assistant's backup page. HAGHS counts the result from the next cycle like any other change: fewer zombies, fewer pending updates, a newer backup.

| Command | Does |
|---|---|
| `haghs/action/delete_entity` | removes one zombie entity from the entity registry |
| `haghs/action/delete_device` | removes one device whose entities are all zombies, with those entities |
| `haghs/action/install_update` | calls `update.install` for one pending update, optionally with a backup |
| `haghs/action/start_backup` | calls `backup.create_automatic` |

Each takes the `entry_id` and its target (`entity_id` or `device_id`; `start_backup` has none; an install also the `version` the dialog showed, refused with `changed` when Home Assistant offers another one, and `backup`). Without the confirmation (`confirm: true`; a delete `"delete"` with `expected`, the list it confirmed; a Core update `"core"`) it changes nothing and answers `{"ok": false, "confirm_required": true, "preview": …}` with what the dialog shows. A delete refuses with `changed` when its list is no longer current, with `not_a_zombie` when an ignore label or pattern now excludes a zombie of the list (a label on the entity, its device, its parent device or its area), and with `incomplete` while the calculation that listed the zombie was incomplete. Errors use the codes above; `not_removable` names the reason (still provided, other entities still work, several integrations, no integration, a composite device, the integration does not allow it); for several integrations, no integration or a composite device the panel says that Home Assistant removes the device only on its device page.
