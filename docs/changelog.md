[← Back to the README](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/README.md)

# Release summaries

A short summary per release. Every change in detail: [CHANGELOG.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/CHANGELOG.md).

## Changelog

### [v2.7.0b4] - 2027-01-02 (beta)

**The score can change for those who chose a database sensor in the HAGHS settings.** With a working sensor in MB, or with none chosen, nothing changes.

**Fixes**

* **A sensor in GB or bytes is converted.** Previously the bare number counted as MB: 3.5 GB showed as 3.5 MB and never cost points, and a small database in bytes could cost 18 points of the total by mistake. Example: 3.5 GB among 300 entities (limit 1.75 GB) now costs 10 points of the application score, so 100 can become 94.
* **A sensor without a value no longer hides the database.** If the chosen sensor has said nothing for 24 hours, or no longer exists, HAGHS measures the SQLite file of Home Assistant itself. The score can fall then too, with the same example. When the sensor is back, its value counts again. With MariaDB or PostgreSQL the size stays unknown.

**Upgrade notes:** no new attributes or settings.

### [v2.7.0b3] - 2027-01-01 (beta)

**The score can fall:** when HAGHS did not find your SQLite database until now, because `db_url` puts it in another folder than the config folder. HAGHS showed "size not measured" and never took points. Now it measures the file the recorder really writes to. Example: 3.4 GB among 300 entities (limit 1.75 GB) costs 10 points of the application score, so 100 can become 94. Above 2.5 times the limit it is 30 points, so 100 can become 82. HAGHS deletes nothing.

**Highlights**

* **The database is measured where it really is.** An old SQLite file left behind after a switch to MariaDB or PostgreSQL no longer counts; it could cost up to 18 points of the total by mistake.
* **A long history is fine when the database is not too large.** The 5 bonus points for the recorder settings now also go to those who keep more than 10 days, while the measured database is within its limit. An external database needs a size sensor for that.
* **A size sensor that is away for a moment no longer moves the score.** Its last value holds for up to 24 hours, also across a restart.
* **The recommendation says only what applies to you.** Nobody is told to keep less history when the database is within its limit.

**Upgrade notes:**
- **Attributes:** none new, renamed or removed. `recommendation_keys` stay; the text of `rec_config_audit` is new.
- **Stores:** an entry with a size sensor gets `haghs.database_size.<entry_id>`, removed with the entry.
- **Copied Lite card (YAML):** it keeps its own old tip about 10 days. The HAGHS card from the card picker does not have it.

### [v2.7.0b2] - 2027-01-01 (beta)

**Highlights**

* **The panel moves.** What you tap gives way, a page opens out of the tapped row, and what is done gets a tick while its points go to the score. The look of the pages stays as it was. With "reduce motion" switched on nothing moves.
* **Push with a finger.** On Today a row pushed to the left pauses its cause, with Undo. To the right HAGHS checks it again at once and says whether it is done. A page with a Back link goes back with a push to the right. Details: [docs/panel.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
* **Back returns to the place where you were.** Previously every page started at its top.
* **A finger on the history** shows the score and the time at every place of the line.
* **At 100 points** Today lists what was checked.
* **Ready for Home Assistant 2027.1.** The Marketplace then asks for a restart with a notice instead of repairs. Today shows it as one line, without points.
* **HAGHS in Hungarian.** The panel, the card and all other texts. Thanks to @Gyuszko55 (#371).
* **Friendlier French.** The check-up asks "volontairement" instead of "exprès". Thanks to @ji76, who tested the first beta in French.

**Upgrade notes:** the score and the attributes are the same as in v2.7.0b1.

### [v2.7.0b1] - 2026-12-28 (beta)

**Highlights**

* **Fewer wrong deductions.** A radio blind nobody has moved since the restart, a group next to its members, an ignored device whose integration waits after a restart, and the disk load of a running backup cost nothing any more.
* **Before and after an update.** The page Updates says what speaks against the next update of Home Assistant, and after an update what was fine before and has been missing since, with the last backup as the way back. Nothing is fetched from the internet. Details: [docs/panel.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md#before-and-after-an-update).
* **"It only reports when I use it" (#361).** The new answer for remotes, printers and televisions. It stays until you change it under Excluded.
* **"Port 1" says which device it belongs to (#360).**
* **Exclusions you no longer need.** After 30 days in which an exclusion did nothing, HAGHS lists it for tidying up. It never removes one by itself.
* **The setup asks one question.** Only the storage type, preselected where HAGHS recognises it.
* **Eight languages.** New: French, Dutch, Spanish and Italian. Japanese and Portuguese now cover the panel too. Corrections from native speakers are welcome.

**Upgrade notes:**
- **Score:** it rises where one of the wrong deductions above applied. Example: 6 radio blinds among 200 entities, none moved since the restart: 88 before, 100 now. It can fall in one case: an entity with `integration_health` in its ID never counted and now counts like every other one.
- **Backup:** a sensor of a backup integration you disabled no longer leads to "no backup detected" (up to 18 points of the total).
- **Recommendations:** the text for missing entities starts with "Entities:" instead of "Hygiene:"; its key `rec_zombies` stays.
- **First comparison:** what an update broke is known from the first update after this one. The first "no longer needed" exclusions can appear 30 days after the update.
- **Attributes:** none renamed or removed. New: `paused_count` and `paused_entity_count`.
- **Stores:** each entry gets `haghs.update_watch.<entry_id>` and `haghs.exclusion_days.<entry_id>`, removed with the entry.

### [v2.6.1] - 2026-12-27

**Highlights**

* **HAGHS has its own dashboard card.** Add card > HAGHS, no YAML: score, one sentence, the biggest causes and **Start check-up**, or a small arc or tile. Every user who may see the score can read it. Details: [docs/cards.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards.md).
* **One problem costs once.** An integration that cannot load because its device is off no longer costs points on top of its missing entities.
* **A restart no longer hides what is missing.** What already counted before a restart of Home Assistant counts again as soon as it has started, with the real "since".
* **Check-up.** The walk-through has a green card on Today and asks one question per cause.
* **Restarts are one line.** Everything that only waits for a restart of Home Assistant is one cause, with **Ignore** and Undo.
* **Easier to read.** What belongs together lies on one card with its name above it, and the text is smaller, so more fits on a phone. The delete dialog shows its whole list.

**Upgrade notes:**
- **Score:** it rises or stays where an integration cannot load because its device is off, by up to 9 points. Example: a system at 85 with a wall tablet that is off and could not load after a restart now shows 88.
- **After a restart** the score no longer rises for some minutes while a device stays off. The first start after the update has nothing to remember yet and works as before.
- **`zombie_since`** and "since" in the panel keep the time from before the restart. Previously they showed the time of the restart.
- **`score_deductions`:** the entry `integrations` shows the points that are left for the integrations and is missing when nothing is left. `integration_unhealthy_count` is unchanged.
- **Cards:** a card you copied as YAML keeps working. Its YAML is no longer in the documentation; a copy from v2.5 or older shows some lines twice, so add the HAGHS card and delete the old one.
- **Stores:** each entry gets `haghs.outages.<entry_id>`, removed with the entry.
- **Attributes:** none added, renamed or removed.

### [v2.6.0] - 2026-12-23

The biggest release of HAGHS so far: the new **HAGHS panel** names what costs points, asks what applies and lets you fix it. Summary of v2.6.0b1 to v2.6.0b6 and the fixes after b6; every change in detail: [CHANGELOG.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/CHANGELOG.md).

**Highlights**

* **The HAGHS panel (#267).** HAGHS's own page at `/haghs` for administrators, with three tabs. **Today** shows the score and what costs points, grouped into causes: one wall tablet that is off is one line, not 24. **History** says what moved the score. **All** has every list and measured value, the settings and a report. Option **Show HAGHS in the sidebar** (on by default). Panel texts are in English and German. Details: [The HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
* **It asks what applies.** A cause says what happened, what it costs and which automations, scripts, scenes, groups, persons and dashboards use it, and offers the answers that fit. A walk-through asks one question per cause.
* **"It is off on purpose" pauses a cause until it is back.** A pause changes nothing in Home Assistant, can be undone and ends by itself once the device or integration works again.
* **Fix it from the panel.** Ignore, disable or delete zombie entities, also several at once, delete a device, install an update (with a backup first where offered) and start a backup. These actions show a preview first and need your confirmation. Ignore, disable and a pause can be undone; a delete, an installed update and a backup cannot.
* **Settings, history and report.** Every HAGHS option is in the panel (the gear of the HAGHS entry opens it), saved at once. The history covers 24 hours, 7 days, 30 days or a year. The report for a forum or an AI assistant and the zombie list as CSV hide names by default.
* **No backup detected (#254).** An instance without a working backup no longer passes silently: a recommendation and a repair name the day, and 14 days later Backup Health deducts its 30 points. Backups made elsewhere count through an **external backup sensor** or the switch **Backups are made outside Home Assistant**.
* **Zombies by state (#301).** `unavailable` counts in every domain except the excluded ones, `unknown` only in device domains that always report a state. A greyed-out button or a configuration switch of a working device is no zombie (#316, #333).
* **Core lag follows your choice (#256, #299).** An ignore label or pattern on the Core update entity, or skipping the offered Core version in Home Assistant, switches Core lag off; it then shows without points.
* **`score_deductions` (#266).** A new attribute lists what moved each pillar away from 100, one entry per source with its points.
* **One dashboard card.** The Lite card v1.5 links into the panel; the Pro card is no longer offered.

**Upgrade notes:**
- **Backups:** instances without a working backup lose 30 application points (up to 18 points of the total) 14 days after the update, unless an external backup sensor or the switch confirms backups made outside Home Assistant. The start delay for backup recommendations drops from 15 to 5 minutes.
- **Zombies:** detection by state can move `zombie_count` and the zombie points either way: an `unknown` sensor no longer counts, an `unavailable` button, event entity, select or number now can. Check the integration, device and entity, and ignore the entity with your ignore label if its state is expected.
- **Core lag:** where the Core update entity is ignored or the offered Core version is skipped while Core is 3 or more months behind, the application score rises by up to 20 points (the total by up to 12).
- **Integration Health:** an integration already counted as failing keeps counting while Home Assistant retries it, so the score no longer jumps up for one update.
- **Global score:** computed as `(hardware × 4 + application × 6) // 10`; it rises by 1 for some pairs with a hardware score of 16 or below (for example hardware 3 and application 48 give 30 instead of 29).
- **Settings:** the gear of a HAGHS entry under Settings > Devices & services opens the panel's Settings while the panel is registered (otherwise, and for an entry with a setup problem, the options dialog).
- **Recommendations:** without emoji and with real plurals ("1 update", "2 updates"); templates that match a line by its emoji or text stop matching, use the new attribute `recommendation_keys`.
- **Cards:** copy the Lite card v1.5 again (from v2.6.1 on add the HAGHS card instead, see [docs/cards.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/cards.md)); a Lite card v1.4 or older shows the linked lines twice and no longer says "System healthy". A copied Pro card keeps working but is no longer maintained.
- **Attributes:** none renamed or removed. New: `score_deductions`, `recommendation_keys`, `backup_missing_since`, `backup_external_last_success`, `backup_external_age_hours`, `backup_external_max_age_hours`, flags `rec_core_lag_ignored` and `rec_core_lag_skipped`; `backup_status` can read `user_confirmed`.
- **Stores:** each entry gets the action log `haghs.actions.<entry_id>`, the score history `haghs.history.<entry_id>`, the pauses `haghs.pauses.<entry_id>` and the backup watch `haghs.backup_missing.<entry_id>`, all removed with the entry. The history starts with the update.
- **Coming from a beta:** three tabs instead of eight; the addresses of the lists stay valid, and the history is kept.
- **Known behaviour:** while an integration cannot load because its device is off (for example a wall tablet after a restart), HAGHS counts the integration (−5) and its entities as zombies. The panel shows both as one cause, and "It is off on purpose" pauses both. v2.6.1 counts it once.

### [v2.6.0b6] - 2026-12-18 (beta)

**Highlights**

* **Integrations in a retry attempt keep counting (#330).** An integration already counted as failing no longer drops out of `integration_unhealthy_count` for one update while Home Assistant retries it, so the score no longer jumps up and back; the panel shows it as "Setting up again".
* **A configuration switch reading unknown on a working device is no zombie (#333).** Same rule as for context buttons (#316): while another entity of the same device and integration entry reports, a `config` entity reading `unknown` does not count.
* **Eight fixed tabs, waiting updates shown (#337).** Overview, Zombies, Updates, Repairs, Devices, Excluded, History and Settings are tabs on every device; updates in their 7-day grace period are listed with the day they start to count and can be installed where Home Assistant offers it.
* **One selection mode on Zombies and Excluded (#331, #332, #336).** Checkboxes on the left, a bar at the bottom with the actions, a note for a selected row that can no longer be selected; a zombie that is the only one of its integration (or device, or area) gets its own group header.
* **History lines wrap and name what changed (#334, #335).** The points per source moved behind "How was it calculated?".
* **The ⋯ menu stays open after a long search on a phone (#339).** Before, it closed at once, so **Delete entity** could not be reached there.

**Upgrade notes:**
- Integration Health keeps counting an integration already counted as failing also during a retry attempt, so while HA retries the score can be lower than in b5 (no longer the short jump up).
- Zombies: a configuration entity reading `unknown` on a working device no longer counts, so the zombie count and points can go down. An `unavailable` configuration entity still counts; diagnostic entities and entities without a category keep the domain rule, so a normal switch reading `unknown` still counts.
- The panel shows all eight tabs on every device. Updates in their grace period are listed, installable where Home Assistant offers it, and still do not cost points.
- No attribute was added, renamed or removed.

### [v2.6.0b5] - 2026-12-16 (beta)

**Highlights**

* **History lines with names (#323).** Each history entry says what happened, with the score change at its end ("Tuya failed", "Tuya back", "2 new zombies: Kitchen light, Porch"); from b6 the text wraps instead of being cut, the points per source, caps and floor sit behind **How was it calculated?**, and **Details** appears only for what the line does not say (notes, times). A failed integration or open repair that comes back within 15 minutes is one entry ("Tuya briefly failed (12 min)").
* **Lists with a toolbar and list cards (#322).** Zombies, Excluded, Updates, Repairs and Devices start with a large title (all but Devices with one line below it); on Zombies and Excluded the search, the filters, View and Select sit in one toolbar above the list cards (on History the range); the entity ID moved into the row's ⋯ menu ("Copy entity ID"). The advisor card is gone: its notes are under "Best next step", the database facts in the database tile.
* **Light theme contrast (#322).** Green and amber text and the warning icons meet at least 4.5:1 in a light theme.
* **Best next step under the score on a phone (#320).** On a phone the best next step is the first thing under the gauge.

**Upgrade notes:** Everything in this beta is in the panel; the score, the sensor and its attributes do not change. The history keeps the names of each move from this version on (history store minor version 2); entries recorded before keep their old wording, and the first move after the update has no names yet. The advisor card is gone when the calculation is complete: its notes without points and the "Recommendations" are under "Best next step", the database line is in the database tile under Coverage, and the score sensor's entity ID is on the Settings page. The entity ID of a row moved into the ⋯ menu as "Copy entity ID" (Zombies, Updates, and Excluded rows of one entity). On Zombies a gain chip shows from one point on (no "+0").

### [v2.6.0b4] - 2026-12-14 (beta)

**Highlights**

* **Overview with one best next step (#311).** The deduction with the largest gain is the best next step, with one button to its list in the panel or its place in Home Assistant; the other rows fold under "N more improvements". Under the gauge, "reachable: N" shows the score with every deduction fixed, when it is above the score.
* **Lists with one View menu and one main action per row (#312).** On Zombies, grouping, group order and sort sit in one "View" line (a sheet at the bottom on a phone); every list row has one main action and a ⋯ menu for the rest.
* **A calmer history (#313).** The 7-day view shows one value per hour, the 30-day and year views one per day; the score axis fits the values shown, and at least three score moves in a row with the same sources, each within 15 minutes of the next, show as one entry (exclusions, setting changes and restarts are never grouped).
* **Settings and dialogs keep their state (#314).** The "Not loaded" list, the save queue per entry and the action dialogs behave the same when you leave and come back.
* **A greyed-out button of a working device is no zombie (#316).** Some integrations make a button `unavailable` while its action does not fit the device's state (for example a Petkit litter box's Pause, Continue and Reset while no cycle runs). Such a button no longer counts while another entity of the same device and integration entry, not a button, still reports a value.

**Upgrade notes:** Zombies (#316): an `unavailable` button is no zombie while another entity of the same device and integration entry, not a button, still reports a value or changed within the regular grace period; a button without a device or integration entry, of a device that is gone (once the grace period has passed), or whose state Home Assistant only restored because the integration no longer provides it stays a zombie, and event entities are unchanged. So `zombie_count` and the zombie points can go down, and the application and global score up, for setups with such buttons. Since v2.6.0b3 `unavailable` counts in every domain outside the excluded list, so buttons, event entities, selects or numbers that were not looked at before can show up; check the integration, the device and the entity, and ignore the entity with your ignore label if its state is expected. Everything else in this beta is in the panel. The history records a move caused only by failed integrations (alone or with CPU, RAM or I/O) once it held for more than 10 minutes, or after one hour if it keeps changing, so an integration that fails for a few minutes leaves no entry, and at least three score moves in a row with the same sources, each within 15 minutes of the next, show as one entry (exclusions, setting changes and restarts are never grouped); the score showed every change at the time. On the overview, the box "Everything above together" (now the "reachable" line) and the section "Already earned" (the Config-Audit bonus shows in the pillar's rows) are gone, and a row in the advisor card opens its list in the panel instead of linking into Home Assistant. Each list row has one main action and a ⋯ menu: on Zombies, Ignore stays and Disable, Delete… and Open in Home Assistant moved into ⋯; on Updates, Open in Home Assistant moved into ⋯ where Install… is offered; on Repairs and Devices the name is no longer a link, an Open in Home Assistant button replaces it. Two sentences in the v2.6.0b2 notes below were wrong and are corrected in place (Recalculate and saving a setting need no confirmation).

### [v2.6.0b3] - 2026-12-14 (beta)

**Highlights**

* **Select several and act at once (#300).** In the panel, select zombies or exclusions and ignore, disable or delete zombies, or undo exclusions, in one run, with one preview and one confirmation.
* **List pages for repairs, updates and devices (#303), sorted zombies (#302).** Each list page shows what HAGHS counts with a link to where you fix it; the zombies sort by name or since, groups by size or by name.
* **One dashboard card into the panel (#304).** The Lite card (v1.5) links into the HAGHS panel: a fixed "Open HAGHS" link and each status line to its panel page. The Pro card is removed.
* **Zombies by state (#301).** `unavailable` counts in every domain except the excluded ones, `unknown` only in device domains that always report a state.

**Upgrade notes:** Zombies follow the state rule: an `unknown` sensor no longer counts, an `unavailable` event entity now does, so `zombie_count` and the zombie points can move either way; ignore labels set only for unknown sensors, selects or numbers are no longer needed; the Excluded list also shows what you disabled or ignored in the newly counted domains (for example buttons); a dead device that also has an `unknown` sensor is no longer offered for "Delete device" in the panel, delete it on its Home Assistant device page. While the offered Core version is skipped in Home Assistant, a Core 3 or more months behind costs no points (`rec_core_lag_skipped`; up to 20 application points, 12 of the total). The recommendations carry no emoji any more and say "1 update" / "2 updates" instead of "update(s)"; templates that match a line by its emoji or text stop matching, use the new attribute `recommendation_keys`. Copy the Lite card again: a card copied before this beta (Lite v1.4 or older) shows the linked lines twice and no longer says "System healthy"; the new Lite card v1.5 also links into the panel (it needs HAGHS v2.6.0 or newer). A copied Pro card keeps working but is no longer maintained; it shows the linked lines twice and no longer says "System healthy" in the same way. If the sidebar does not show the HAGHS logo after the update, reload the browser once. No attribute is renamed or removed; new attributes: `recommendation_keys`, flag `rec_core_lag_skipped`.

### [v2.6.0b2] - 2026-12-11 (beta)

**Highlights**

* **The HAGHS panel becomes the place to work on your score (#277, #278, #280).** "What helps most" lists each deduction with where to fix it and what fixing it brings for the global score; "Coverage" says what each check measures. New pages: Zombies (grouped by integration, device or area), Excluded (every exclusion with where it was set) and History (the global score over 7 days, 30 days or a year with the reasons for each move). Details: [The HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
* **Actions with preview and log (#281, #283).** For administrators: recalculate, ignore or disable a zombie entity and undo it, delete a zombie entity or device, install a pending update (with a backup first where offered) and start a backup. Except Recalculate, which changes no data, each shows what will change and runs only after you confirm it; every confirmed action goes into the entry's action log (corrected in v2.6.0b4).
* **Settings and export in the panel (#279, #282).** Every HAGHS option in six sections, and a report for an AI assistant and the zombie list as CSV, anonymized by default.
* **Global score without a lost point (#276).** The score is computed as `(hardware × 4 + application × 6) // 10`, so 0.4 and 0.6 no longer lose a point to binary rounding.

**Upgrade notes:** The global score rises by 1 for some hardware / application pairs, all with a hardware score of 16 or below (for example hardware 3 and application 48 give 30 instead of 29); every other pair keeps its score. While the panel is registered, the gear of a HAGHS entry under Settings > Devices & services opens the panel's Settings instead of the options dialog (an entry with a setup problem still gets the options dialog). The panel can now change things, only for administrators: an action on an entity, device, update or backup only after a confirmation, a setting when you save its field (corrected in v2.6.0b4); ignore, disable and their undo can be taken back, a delete, an installed update and a backup cannot. Each entry gets two new stores, the action log `haghs.actions.<entry_id>` and the score history `haghs.history.<entry_id>`, both removed with the entry. No attribute is renamed or removed, and no new attribute.

### [v2.6.0b1] - 2026-12-10 (beta)

**Highlights**

* **No backup detected (#254).** An instance without a working backup no longer passes silently: after 5 minutes without one, a recommendation and a repair name the day the backup source went silent and the day the points start; 14 days later Backup Health deducts its 30 points (`backup_missing_since`). Backups made elsewhere count through an **external backup sensor** (a timestamp sensor or a date-and-time helper, stale after 8 days by default, 1–60 days) or the switch **Backups are made outside Home Assistant** (`backup_status` `user_confirmed`).
* **Core lag follows the ignore rules (#256).** An ignore label or pattern on the Home Assistant Core update entity switches Core lag off, as it already removed that entity from the pending updates; a Core 3 or more months behind then shows without points (`rec_core_lag_ignored`).
* **The HAGHS panel (#267).** A read-only page at `/haghs` for administrators: the score with its band, both pillars, and every deduction and bonus with its points and a link where you can act. Option **Show HAGHS in the sidebar** (on by default). Details: [The HAGHS panel](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
* **`score_deductions` (#266).** A new attribute lists what moved each pillar away from 100, one entry per source with its points.

**Upgrade notes:** Instances without a working backup lose 30 application points (18 points of the total score) 14 days after the update unless they confirm their backups in the HAGHS options (external backup sensor or the switch); a backup sensor you disabled or ignored by label or pattern, the v2.5 way, still counts as confirmed while no other source names a cause. The start delay for backup recommendations drops from 15 to 5 minutes. Where the Core update entity carries an ignore label or matches an ignore pattern while Core is 3 or more months behind, the application score rises by up to 20 points (the total by up to 12); remove the label or pattern to count Core lag again. No attribute is renamed or removed; new attributes: `score_deductions`, `backup_missing_since`, `backup_external_last_success`, `backup_external_age_hours`, `backup_external_max_age_hours`, flag `rec_core_lag_ignored`. The Lite and Pro cards show "No backup detected": copy the new YAML to get it.

### [v2.5.0] - 2026-12-03

**Highlights**

* **Backup Health reads Home Assistant's own automatic backups (#218).** Besides the Google Drive Backup add-on, HAGHS checks the built-in backup integration: while a schedule is set, a last successful automatic backup older than 8 days counts as stale (30 points once). New attributes `backup_source`, `backup_status`, `backup_last_success`, `backup_age_hours`, `backup_max_age_hours` and the flag `rec_backup_unverified`.
* **Child devices (#219).** Empty child devices are reported like other devices, and an ignore label on a parent device covers its child devices.
* **Long-term statistics for the score (#248).** The score sensor has `state_class: measurement`.
* **Japanese translation (#224, #252).**
* **Dashboard cards.** The Lite card no longer repeats a status notice in the advisor list; the Pro card's section titles have no emoji.

**Bug fixes:** HAGHS's own repairs never stop the update, and several HAGHS entries keep separate state (#217); no warning about child devices' `via_device_id` (#214); an unreadable store of update times stays visible; the option texts for ignore rules and the battery grace period describe what HAGHS does (Core lag still counts for an ignored Core update entity).

**Infrastructure:** minimum Home Assistant 2026.6.0, tested in CI (#237); the recorder is read through Home Assistant's helper (#236); psutil declared in the manifest (#238). All changes are now in one [CHANGELOG.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/CHANGELOG.md); the documentation was checked completely against the code before this release.

**Upgrade notes:** Home Assistant 2026.6.0 or newer is required; older installations stay on HAGHS 2.4.2. If Home Assistant's automatic backups are scheduled and the last successful one is older than 8 days, the score drops by 30 points; without a schedule, or while no successful backup is known, HAGHS only adds a recommendation, which a working Google Drive Backup add-on leaves out; an overdue scheduled backup costs the 30 points also with the add-on. An ignore label on a parent device now also excludes its child devices, which can raise the score. The score keeps long-term statistics from the update on (older values are not back-filled). To get the card changes, copy the new card YAML into your dashboard. All changes are now in one [CHANGELOG.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/CHANGELOG.md); the links to the former per-version changelog files in the README of 2.4.2 and older no longer work.

### [v2.4.2] - 2026-11-10

Documentation only, no integration change. The README badge names both ways to install ("Marketplace | HACS – Default") and links to the installation steps; `CONTRIBUTING.md` without em dashes. For developers: the tests run on the Core-maintained `pytest-homeassistant` (#192, #200).

### [v2.4.1] - 2026-11-10

Documentation only, no integration change. The README is much shorter (about 1 700 words): each section keeps a short version, and the full text moved word for word to [docs/scoring.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/scoring.md) and [docs/faq.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/faq.md). Released so that the Home Assistant Marketplace, which shows the README of the released version, shows the shorter one.

### [v2.4.0] - 2026-11-10

**Highlights**

* **Exclude individual integration entries from Integration Health.** The new options multi-select excludes only the selected entry IDs from the unhealthy count, penalty, recommendation and flag. The selection is empty by default, can be cleared permanently and does not affect zombie detection or Repairs.
* **Unhealthy integration entries are listed (#134).** New attribute `integration_unhealthy_entries` names the counted config entries as `domain: title`; the Pro card lists them with a link to each integration page.
* **Why and since when each zombie is reported (#154).** New attributes `zombie_count_per_integration`, `zombie_since`, `zombie_count_per_reason` and `zombie_reasons`. Only `config_entry_missing` is a strong hint of an orphaned entity; a zombie is an availability signal, not a deletion list.
* **Opt-in stale entity monitoring (discussion #79).** Passive `stale_candidates` for sensors that stopped reporting, and watch labels that make overdue entities cost points (5 each, cap 10).
* **Ignore labels on areas (discussion #96).** Ignore labels set on an area exclude the entities in that area.
* **Repairs now count in the score (#97).** Open repair issues cost 5 points each (cap 10) and hard-cap the application score at 99 while any repair is open. HA's native *Ignore* action takes a repair out of the count. New attributes `repair_count` / `repairs`, new flag `rec_repairs`.
* **Dead devices are flagged (#120).** A device whose monitored entities are all `unavailable` past the grace window is reported via `dead_device_count`, `dead_devices` and `rec_dead_devices`; `unknown` does not count (#143). Informational only, the entity-level zombie points stay authoritative.
* **Empty devices are reported (#93).** Devices without any entity are reported via `empty_device_count`, `empty_devices` and `rec_empty_devices`, using registry facts only (hubs, parents of child devices, composite devices, services and disabled devices are skipped). Informational only.
* **Device ids for the card links (#172).** `dead_device_ids` and `empty_device_ids` carry the device id next to each listed name, so the Pro card links every dead or empty device to its device page; the Lite card links the device overview.
* **Conditional ignore labels.** Extra ignore labels that apply only while a helper (`input_boolean`, `switch` or `binary_sensor`) is on, e.g. for a vacation mode, without Spook; `conditional_ignore_active` shows the state.
* **Recommendation texts are translatable (#114)**, with Brazilian Portuguese (#138) and German (#163) translations. All recommendation templates resolve through Home Assistant's translation system (category `common`) in your configured language; English is the fallback.
* **Unregistered entities are informational only (#98).** Entities without an entity-registry entry no longer count as zombies and no longer cap the score; they are reported through the `unregistered_*` attributes.
* **Every missing score point is explained (#92).** New attributes `config_audit_bonus` and `integration_unhealthy_count`, new flags `rec_integration_health` and `rec_config_audit`.
* **Calculation failures are visible (#135).** A failed or timed-out pillar sets `pillar_fallback_count`, `pillar_fallbacks` and `rec_pillar_fallback` with a warning instead of an all-clear.

**Behavior changes**

* **Entity lists no longer in recorder history.** `zombie_entities`, `unregistered_entities`, `dead_devices`, `repairs`, `pending_updates` (and the new lists) keep their current values but are no longer recorded, so large instances stay below Home Assistant's 16 KB attribute limit; counts, breakdowns, pillars and flags stay in the history.
* **CPU and RAM without PSI and without a sensor are not measured (#123).** The missing value is left out of the hardware score instead of counting as 0 % load; HAGHS always sets up, and `cpu_ram_source`, `rec_cpu_ram_unmeasured`, a recommendation line, a status line on both cards and a non-blocking repair show it.
* **The 7-day update grace survives restarts.** It counts from the first time HAGHS saw an offered version pending; it used to start again after every Home Assistant restart. A newer offered version starts its own 7 days; after updating HAGHS the first 7 days count from the update.
* **Config-Audit purge bonus only for a recorder retention of at most 10 days.** Home Assistant always reports a retention (default 10), so the +5 used to be given to every installation; a longer retention now earns no purge bonus.
* **Zombie grace default unchanged at 5 minutes.** The b1 notes claimed a change from 15 minutes; the default was already 5 minutes in v2.3.0, and existing custom values are kept.

**Bug fixes**

* Coordinator total safety net so a failing sub-component can no longer stall the sensor (#103).
* Label actions: `homeassistant.add_label_to_entity` / `homeassistant.remove_label_from_entity` come from the Spook custom integration; README example and texts corrected (#99).
* Dead-device false positives removed: `unknown` and unmonitored domains no longer count (#143).
* User-facing punctuation aligned (#136).
* Integration Health names config entries, not integrations, in its recommendation and on the cards.
* Informational checks (dead devices, empty devices, zombie reasons) can no longer take the score down when they fail.
* The device registry is read without the access patterns Home Assistant deprecated.

**Infrastructure**

* Per-pillar test coverage for the hardware and application pillars (#107); CI runs on Python 3.14 and gates the package coverage at 90 % and `coordinator.py` at 80 % (#117, #128).

**Documentation**

* Dashboard cards v1.4 (Lite and Pro): zombie reasons and since, stale lists, calculation status lines and a link to every entity, device and settings page (#133, #137, #145, #154).
* Manual smoke-test guide for live instances in `tests/README.md` (#85).
* Repository-wide documentation check ahead of this release (#130).
* Shorter README; setup, labels, attributes, cards and release summaries in full under `docs/` (#179).

**Upgrade notes:** Open repair issues now count toward the score (**5 pts each**, capped at **10 pts**) and hard-cap the application score at 99 while any repair is open, so instances with open repairs score lower than before, by design; use HA's native *Ignore* action on a repair to take it out of the score. Entities without an entity-registry entry no longer count as zombies, they are reported as informational *unregistered* entries, which can raise the score on instances that previously had such entries deducted. Without PSI, a CPU or RAM value with no sensor selected used to count as 0 % load, so it never lowered the score; now it is left out of the hardware score, which averages only the measured components and can therefore be lower. HAGHS keeps running, and a non-blocking **repair** lets you pick the sensors. Entity lists are no longer kept in the recorder history, recommendation texts follow the Home Assistant language, and new recommendation lines explain every missing point (see Highlights and Behavior changes above).

### [v2.3.0] - 2026-05-25

**Upgrade notes:** v2.3 expanded zombie detection from 9 to 22 domains, added a 7-day grace period before pending updates count, and now hard-caps the application score at 99 while a zombie exists. Fewer update penalties and disabled entities no longer counted can raise the score; previously unnoticed zombies in the new domains can lower it. The recommendations and `rec_*` flags show which factors are active; the card *Tips* block only covers the recorder bonus.

**Highlights**

* **Multi-label ignore + dynamic toggling.** `ignore_labels` now accepts a list; toggle inclusion/exclusion at runtime via the `homeassistant.add_label_to_entity` / `homeassistant.remove_label_from_entity` services of the Spook custom integration (no custom HAGHS service). Migration from the legacy single-label config is automatic.
* **Disabled-entity auto-ignore.** Entities marked *Disable entity* in the entity registry are now excluded from zombie detection and update penalties — no `haghs_ignore` label required.
* **Pattern-based ignore (#64).** New `ignore_patterns` field accepts glob patterns for entities without a unique ID (e.g. `sensor.docker_*`, `sensor.torque_*`).
* **Configurable zombie + battery grace periods.** Two new Options Flow fields (1–240 min each, defaults 5 / 60). Battery-class entities get the longer window because Zigbee / Homematic radios routinely take longer than 15 minutes to re-poll low-priority devices.
* **7-day update grace.** Pending updates only contribute to the penalty after 7 days; the list stays informational so you still see what is queued.
* **ZOMBIE_DOMAINS expanded 9 → 22.** Newly covered domains: `alarm_control_panel`, `cover`, `device_tracker`, `humidifier`, `lawn_mower`, `lock`, `number`, `remote`, `select`, `siren`, `text`, `valve`, `water_heater`. New `zombie_count_per_domain` attribute exposes a per-domain breakdown; `zombie_entities` list cap raised from 20 → 100.
* **Hard-cap at 99 with zombies (#61).** While `zombie_count > 0`, the application score cannot exceed 99 so the Config-Audit bonus can never mask a real issue.
* **Unregistered ghost zombies marked (#61).** Entities without an entity-registry entry are surfaced in `zombie_entities` with a `[unregistered]` prefix and warned in the log.
* **Power Supply Status detection (#21).** Auto-detects `binary_sensor.rpi_power_status` for Raspberry Pi under-voltage and applies a flat 20-point hardware penalty.
* **Boolean `rec_*` recommendation flags.** Ten new state attributes (e.g. `rec_cpu_load`, `rec_zombie`, `rec_backup_stale`) alongside the existing `recommendations` string — easier to consume in templates and automations.
* **PSI-aware recommendation text.** CPU and RAM advice are split into PSI ("PSI CPU stall time is impacting score (12.5%)") and classic ("CPU utilization is impacting score (65.0%)") variants so the metric source is always explicit.
* **Config Flow refactor + RepairsFlow (#49).** CPU/RAM fallback sensors are optional when PSI is available. A new Repair flow lets you recover after PSI disappears post-setup without restarting Home Assistant.

**Bug fixes**

* `async_migrate_entry` now shipped — closes the v2.2.x "Migration handler not found" failure for v1/v2 config entries (#75).
* Options Flow no longer reverts cleared optional fields (`db_sensor`, CPU/RAM fallback, ignore labels/patterns) after an HA restart.
* Registry-race guard now correctly defers zombie detection during HA's `starting` phase, not only when HA is fully shut down (previously the guard used `hass.is_running` which is `True` for both `starting` and `running`).
* Battery-class entities get a separate, longer grace window (#62).
* Zombie denominator counts only the 22 zombie-eligible domains, so instances with many automations/scripts/helpers are no longer artificially diluted (#9).
* Restart grace via boot-time baseline so `last_changed` values restored from the recorder no longer bypass the grace window (#10, #27).

**Infrastructure**

* Full test suite bootstrap (`pyproject.toml`, `requirements_test.txt`, seven test modules: zombies, updates, application, hardware-power, migration, recommendations, options-flow).
* CI workflow runs pytest + ruff on every PR.
* Release-notes augmentation workflow auto-injects a coffee-support block and a contributors list into each release body.

**Documentation**

* External database walkthrough (no-YAML SQL-sensor setup, MariaDB query).
* Pattern-Based Ignore documentation.
* Full long-form story in [CHANGELOG.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/CHANGELOG.md#v230---2026-05-25-and-earlier).

**Minimum Home Assistant version raised** to 2024.10.0 (for `IssueSeverity` and the modern `LabelSelector`).

### [v2.2.2] - 2026-03-30
* **Feature:** Added optional **Database Size Sensor** override for external databases (MariaDB, PostgreSQL). Configurable in both Setup and Options flow. When set, HAGHS uses the sensor value (in MB) instead of SQLite auto-detection. When left empty, the default SQLite behavior is unchanged. No migration needed, existing installations are unaffected.

### [v2.2.1] - 2026-03-29
* **Bugfix:** Fixed absurd percentage values in hardware recommendations (e.g. "Memory pressure is impacting score (5698.1%)") when a manually configured CPU/RAM sensor reports absolute values (MB/MHz) instead of percent. Values above 100% are now clamped and a warning is logged to help users select the correct sensor.

<details>
<summary><b>Older releases (v2.2.0 and earlier)</b></summary>

### [v2.2.0] - 2026-03-29
* **Architecture:** Full async migration to `DataUpdateCoordinator` with safety-net timeouts.
* **Zero-YAML:** Database size and disk usage are now auto-detected. No manual sensors or `configuration.yaml` changes needed.
* **PSI Integration:** Uses Linux Pressure Stall Information for CPU, Memory, and I/O with automatic fallback to classic sensors. Separate penalty tiers for PSI (stall time) vs. classic sensors (utilization), because their scales differ fundamentally.
* **I/O Scoring:** PSI I/O pressure is now actively scored. When available, the hardware pillar uses 4 components (CPU + RAM + I/O + Disk) instead of 3.
* **CPU Threshold Adjustment:** Classic CPU penalty now starts at >25% (was >10%) to avoid penalizing normal system activity.
* **Smart Disk Thresholds:** Storage-type-aware penalties (SD-Card/eMMC: absolute GB; SSD: percentage-based).
* **Dynamic Database Limit:** DB threshold scales with entity count (`1000 + entities × 2.5` MB).
* **Zombie Improvements:** Ratio-based penalties, 15-minute grace period, attribute list capped at 20.
* **Update Improvements:** Ignore label works on updates, core lag threshold raised to 3 months, pending updates listed by name.
* **Config Audit:** Bonus points for good recorder configuration (purge days + entity filters).
* **Integration Health:** Native detection of unhealthy integrations via ConfigEntry state API (SETUP_ERROR, SETUP_RETRY, FAILED_UNLOAD). 5 pts per integration, max 15 pts.
* **Options Flow:** All settings adjustable at runtime without reinstalling.
* **Configurable Interval:** Update frequency adjustable from 10s to 3600s.
* **i18n Ready:** All strings externalized to `strings.json`.
* **Removed:** Log file monitoring (deprecated since v2.0.2).

### [v2.1.1] - 2026-01-29
* **UI Migration:** Transitioned from YAML variables to a full **Config Flow (Setup Mask)**.
* **Optimization:** `haghs_ignore` label on a Device now automatically covers all its entities.

### [v2.0.2] - 2026-01-26
* **Refinement:** Made Log File monitoring explicitly optional to support HAOS users without CLI access.

### [v2.0.0] - 2026-01-26
* **Major:** Added **Database & Log Hygiene** monitoring.
* **Feature:** Implemented **Deep Label Support**.
* **Logic:** Added **Core Age** penalty (>2 months lag).
* **Logic:** Added **Cumulative Update** counting (capped at 35 pts).

### [v1.3.0] - 2026-01-24
* **NEW:** Implemented Single-Point Configuration using Template Variables.
* **NEW:** Added Heavyweight CPU Tiers.
* **Fixed:** Switched to **Floor Rounding** (Integer) for a more honest health assessment.

</details>
