# HAGHS Changelog

Every change per release, newest first. A short summary per release with upgrade notes:
[docs/changelog.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/changelog.md).

## v2.7.0 (betas v2.7.0b1 2026-12-28, v2.7.0b2 2027-01-01, v2.7.0b3 2027-01-01, v2.7.0b4 2027-01-02)

### Behavior changes

- **A database sensor counts in its own unit (since v2.7.0b4).** HAGHS converts GB, GiB, bytes and every other unit for data
  to MB. Previously the bare number counted as MB. Example: a sensor that says 3.5 GB among 300 entities (limit 1.75 GB)
  showed as 3.5 MB and cost nothing; now the score can go from 100 to 94. The other way round, 500,000,000 bytes took the
  score from 100 to 82 by mistake; now they cost nothing. A number without a unit is MB as before, and a unit that is no
  size ("%") means unknown.
- **A database sensor without a value no longer hides the database (since v2.7.0b4).** When the sensor chosen in the
  settings has said nothing for 24 hours, or no longer exists, HAGHS measures the SQLite file of the recorder itself. When
  the sensor is back, its value counts again. Previously the size stayed unknown and never cost points. Example: 3.5 GB
  among 300 entities: the score can go from 100 to 94. With MariaDB or PostgreSQL the size stays unknown.
- **The score can fall when HAGHS did not find your database before (since v2.7.0b3).** HAGHS now asks Home Assistant's
  recorder which SQLite file it writes to. Previously it only looked for `home-assistant_v2.db` in the config folder, so a
  database that `db_url` puts in another folder showed as "size not measured" and never cost points. Example: 3.4 GB among
  300 entities (limit 1.75 GB) now costs 10 points of the application score, 6 of the total; above 2.5 times the limit it
  is 30 points, 18 of the total. HAGHS deletes nothing. A size sensor chosen in the settings still goes first.
- **An old SQLite file next to another database no longer counts (since v2.7.0b3).** Previously a file left in the config
  folder after a switch to MariaDB or PostgreSQL was still measured. Example: a forgotten file of 5 GB among 300 entities
  took the score from 100 to 82; now it costs nothing.
- **An entity counts whatever its name is.** Previously an entity with `integration_health` in its entity ID never
  counted as missing, a leftover from a sensor HAGHS no longer has. Example: `sensor.fronius_integration_health` of
  another integration that stays unavailable now counts like every other sensor.
- **A radio blind nobody has moved yet is not missing.** Covers, valves, switches and other devices that tell Home
  Assistant they only assume their state (`assumed_state`) no longer count while they read `unknown`: they never report
  back, so that is no failure. `unavailable` still counts. Previously they counted after every restart until somebody
  used them. Example: 6 radio blinds among 200
  entities, none moved since the restart, took the score from 100 to 88; now it stays at 100.
- **A group does not count next to its members.** A group of lights, switches, covers, sensors and so on is unavailable
  only because its members are, and those count themselves. That holds for groups made in Home Assistant and for those of
  integrations that name their members (Zigbee, Hue, MQTT, WLED). Previously only the old `group.*` entities were left
  out. Example: 2 lamps without power and their group among 300 entities took the score from 100 to 95; now to 97.
  A group whose members no longer exist still counts, because nothing else says so.
- **A device you ignore costs nothing after a restart either.** When its integration waits for it and you ignore every
  entity it has, the waiting integration does not count. Previously it cost up to 5 points of the application score.
  Example: an ignored printer that is off took the score from 100 to 97 after every restart; now it stays at 100.
- **A long history earns its bonus when the database is not too large (since v2.7.0b3).** The 5 bonus points for the
  recorder settings now also go to those who keep more than 10 days, as long as the measured database is within its limit
  (1000 MB + 2.5 MB per entity). Previously only a retention of at most 10 days earned them. Example: 365 days in 1.2 GB
  among 400 entities, with 10 points of deductions: the score went from 94 to 97. No score falls. A size nobody has
  measured earns nothing: an external database needs a size sensor.
- **A size sensor that is away for a moment no longer moves the score (since v2.7.0b3).** Its last value holds for up to
  24 hours, also across a restart. Previously the points for a too large database vanished with the sensor and came back
  with it.
- **The database limit no longer shrinks while Home Assistant starts (since v2.7.0b3).** Entities without a state yet count
  too. Previously a database within its limit could cost 10 points for some minutes after a restart. Example: 1.5 GB among
  400 entities (limit 2 GB), of which 120 were there already.
- **A backup in progress costs no points.** While Home Assistant writes a backup (and one minute after), waiting for the
  disk costs nothing: copying a large file keeps every disk busy, a healthy one too. Previously the score fell for as
  long as the backup ran. Example: tasks wait for the disk 27 % of the time during the nightly backup, the score went
  from 100 to 97, on a slow disk (over 50 %) to 92; now it stays at 100. Home Assistant's own backups are recognised,
  a snapshot of the whole machine from outside is not.
- **Back shows a page where you left it.** Previously every page started at its top, also on the way back. Example:
  after opening an entry far down in the list of zombie entities, Back shows the list at that entry again. Tabs and links
  still start at the top.
- **On a phone, a row on Today can be pushed to the left to pause its cause**, where the page of the cause offers "It is
  off on purpose". It is the same pause with the same Undo. **To the right it checks the cause again**, for something you
  have just taken care of: HAGHS recalculates at once and says whether it is gone. A line above the rows says which way
  does what until you have used it. **A page can be pushed to the right to go back.** Previously a push
  sideways did nothing. The edges of the screen stay with the phone's own Back gesture.
- **At 100 points Today lists what was checked.** Previously it said only that all runs well. The list has only checks
  that ran in the last calculation, and since v2.7.0b3 the database only when its size is known.
- **From Home Assistant 2027.1 on, a restart the Marketplace asks for costs no points, and Today still says it.** Home
  Assistant then shows one notice in its settings instead of a repair per integration. HAGHS reads it: one line on
  Today names what waits and leads to the settings, where the restart button is. Previously HAGHS saw only the repairs.
  The repairs of HACS count as before, and so does everything on older versions of Home Assistant.

### New

- **What an update broke.** After a restart with a new version of Home Assistant or of a custom integration, HAGHS
  compares before and after: what was fine and has been missing since is listed on the page Updates, with the last
  backup from before the update as the way back. If nothing is missing, it says that too. Today shows it as one line. It
  stays careful: what was already missing in the week before is not listed, and it says that there can be another
  reason. The first comparison comes with the first update after this one.
- **What speaks against the next one.** Above a waiting update of Home Assistant: how old the backup is, open repairs
  (one that names this version means "better wait"), custom integrations with an update of their own, and the changes in
  the new version that are about your integrations. HAGHS ships that list, checked since 2026.7, and says "not checked"
  for a version that is not in it. Nothing is fetched from the internet, and the score stays the same.
- **The setup asks one question.** Only the storage type, and that is preselected with what your system says about its
  disk or card. Everything else has a default and is in the settings: labels, patterns, an external database. The
  sensors for processor and memory only appear where they are needed. Existing setups stay as they are.
- **HAGHS in your language.** The panel, the card and all other texts are now in Japanese and Portuguese as a whole
  (previously the panel was English there), and new in French, Dutch, Spanish, Italian and, since v2.7.0b2,
  Hungarian (thanks to @Gyuszko55, #371). If a word sounds wrong in
  your language, please open an issue. Since v2.7.0b2 the French check-up asks "volontairement" instead of "exprès",
  which sounded harsh; thanks to @ji76 for testing it.
- **"Port 1" says which device it belongs to (#360).** When a device has only a number for a name or shares its name with
  another device, HAGHS shows the device it is part of next to it ("Port 1 · Core switch"), else its area or its
  integration: in the causes, the lists, the history and on the dashboard card, also in the attributes `dead_devices` and
  `empty_devices` (their IDs stay). Previously it was only "Port 1".
- **A new answer: "It only reports when I use it" (#361).** For remotes, printers, televisions and everything else that is
  unavailable until somebody uses it. HAGHS then ignores it for good (with a preview; you can count it again under
  Excluded). Previously only "It is off on purpose" was offered, and that ended with every use.
- Ignoring several entries at once works without an ignore label too: HAGHS creates `haghs_ignore`, as it does for a
  single one. Previously the dialog asked you to ignore a single entry first.
- **Exclusions you no longer need.** Under Excluded HAGHS says how many of your exclusions did nothing for 30 days in a
  row, because the device works again or that kind of entity no longer counts, and lists them for tidying up. It never
  removes one by itself, and the score stays the same. The first ones can appear 30 days after the update.
- The score sensor says how much is paused: `paused_count` (devices, integrations and entities you paused) and
  `paused_entity_count` (entities that do not count because of it), for cards and automations.
- **The panel moves.** What is tapped gives way, a page opens out of the tapped row and closes back into it, what is done
  gets a tick and folds away while its points go to the score, the check-up brings one question after the other. The look
  of the pages stays as it was. Each movement takes 0.3 seconds or less, only a row a finger lets go, a done row and the
  points take a little longer, and none holds up a tap. With "reduce motion" switched on nothing moves, a slow device
  gets simpler movements.
- **A finger on the history** shows the score and the time at every place of the line, and the line moves from one range
  to the next.
- **A short vibration** when something is done, on phones and apps that support it. It follows **Vibrate** in the Home
  Assistant profile.

### Changed

- The history is easier to use on a phone: tapping anywhere above or below a point finds the nearest one. Previously
  only a small circle around it did. The title bar is marked for screen readers.
- The word "zombie" is left for the list of zombie entities itself. Everywhere else the texts say what is going on:
  "3 entities are missing", in the history "Missing: Kitchen tablet". The recommendation reads "Entities: 3 entities do
  not answer. ..." instead of "Hygiene: 3 zombies detected. ..."; its key `rec_zombies` and all attribute names stay.
- The recommendation about the recorder bonus names only what is missing for you: no entity filter, a database above its
  limit, a size nobody knows, or no recorder (since v2.7.0b3). Previously it always said "recorder keeps more than 10 days /
  no entity filter". Its key `rec_config_audit` stays. A Lite card you once copied as YAML keeps its own old tip about 10 days;
  the HAGHS card from the card picker does not have it.

### Fixed

- The HAGHS item in the sidebar no longer blinks while HAGHS reloads, for example after you saved a setting.
- Two rounding errors in the score: with 11 zombies among exactly 700 entities the share cost 12 points instead of 11, and
  a database exactly at its limit already cost 10 points, without a recommendation.
- A double tap on Ignore or Disable no longer opens two dialogs over a slow connection.
- The settings page names the storage types like the setup ("SSD or hard disk"). Previously it said `ssd` in every
  language.
- The day in the dialogs for deleting is the one in Home Assistant's time zone. Previously it was the browser's, so it
  could be one day off while you were travelling.
- Long installs and backups are followed to their end. Previously HAGHS stopped after one hour (a backup: two hours),
  and a restart in the middle of an update could leave the entry in the action log pending or without a result.
- If a newer version comes out while the dialog of an update is open, the dialog starts over with that one. Previously
  it only said that something had changed and had to be closed. When an install fails after it began, the dialog shows
  what Home Assistant said.
- A pause of a whole integration no longer ends while a conditional label hides everything that integration has.
  Previously it ended as soon as the integration loaded, although its device was still away, so everything counted at
  once when the holiday mode was over.
- Backup: a disabled backup integration counts as switched off by you, also for a sensor that belongs to a device.
  Previously such a sensor was "no backup detected", which costs 18 points of the score after 14 days.
- Backup: a sensor with an impossible date (month 13) only means "unknown". Previously the whole application score could
  not be calculated while it was there.
- Backup: a damaged file with the stored backup time is replaced at the next check, so it warns once. Previously the
  warning and its repair came back with every restart. Disabling and enabling HAGHS keeps that repair.

### Technical

- All movements are in one place (`panel/frontend/feel*.js`, called by the shell around every drawing); pages draw only
  their final state. No new library, no change to the score, the data the panel reads or its commands.

## v2.6.1 - 2026-12-27 (beta v2.6.1b1 2026-12-27)

### Behavior changes

- **A device that is off costs its points once.** An integration that cannot load because
  its device is off no longer costs 5 points on top of its missing entities: it costs 5
  points or what these cost, whichever is more. Previously both counted, so the same tablet
  cost more after a restart than before it. Example: a wall tablet with 24 entities among 900
  took the score from 100 to 88 while it was off and to 85 after a restart; now it stays at
  88. An integration that cannot load and misses no entities still costs 5 points (100 to 97),
  several still at most 15.
- The score rises or stays, it never falls through this change: by up to 9 points (three
  such integrations). Where the missing entities of other devices, whose integration still
  loads, already reach the limit of 20 points, nothing changes.
- Ignoring or pausing something never lowers the score any more, and restarting Home
  Assistant while a device stays off does not improve it. Both are fixed as tests over random
  systems (`tests/test_one_problem_one_price.py`).
- **A restart no longer hides what is missing.** What already counted before a restart of Home
  Assistant and is still missing counts again as soon as Home Assistant has started.
  Previously everything got a new grace period (5 minutes, batteries 60), so the score rose
  after every restart and fell again some minutes later. Example: a system at 88 because of a
  wall tablet that is off showed 97 for five minutes after a restart; now it stays at 88.
- "Since" in the panel, on the card and in `zombie_since` is the real time for these
  entities. Previously it was the time of the last restart.
- What is missing only since the restart gets the full grace period as before, and what has a
  value again is forgotten. The first start after the update has nothing to remember yet and
  works as before. The times are kept in `.storage/haghs.outages.<entry id>`.
- `integrations` in `score_deductions` shows the points that are left for the integrations;
  the entry is missing when nothing is left. `integration_unhealthy_count` is unchanged.

### Dashboard card

- **HAGHS has its own dashboard card.** Add card > HAGHS, with a preview of your own score;
  Home Assistant also suggests it for the HAGHS score under "By entity". Previously a card had
  to be copied as YAML. Three displays: **Today** (score, one sentence, the two biggest causes,
  **Start check-up**), **Arc** and **Tile**. Settings: display, check-up button, hide when all
  is well, and which HAGHS when there are several.
- Every user who may see the score sensor can read the card. Links into the panel and the
  check-up button are only there for administrators; the panel and every action stay with them.
  New read-only command `haghs/card/subscribe`.
- **A card you copied as YAML keeps working**: the sensor attributes are unchanged. Its YAML is
  no longer in the documentation. A copy from v2.5 or older shows some lines twice since
  v2.6.0: add the new card and delete the old one.

### Panel: the check-up

- The walk-through is now called **Check-up** and has a green card on Today as soon as two
  things cost points. Previously it was a text link ("Solve all 6, one after the other").
  Below the card every cause is a row, each with since when and what is missing. With a
  single cause Today still shows that one as a card, except on a quiet day (at most five
  points missing). The address `/haghs/tour` stays.

### Panel: one line for everything that waits for a restart

- "Restart required" repairs of HACS and of Home Assistant's Marketplace are one cause,
  "Home Assistant needs a restart", with the names of what waits. Previously each was a cause
  of its own. What they cost is unchanged (5 points each, at most 10).
- The cause has **Ignore**: one tap, with Undo. It uses Home Assistant's own Ignore for all of
  them and leaves every other repair alone. They are one row under Excluded with
  **Count again**. After the restart the Ignore ends, so the next change counts again. New
  commands `haghs/action/ignore_restart` and `haghs/action/count_restart`.
- The Repairs page says what each repair is about when several have the same title.
  Previously "Restart required" stood there several times without a difference.

### Panel: easier to read

- What belongs together lies on one card, with its name above it, on every page: Today, all
  readings, updates, repairs, devices, zombies, excluded and history. Previously headings and
  rows stood on the bare page and were hard to tell apart.
- The text is one to two sizes smaller throughout, so more fits on a phone. Buttons and rows
  keep their size for the thumb, and fields keep their text size, because an iPhone zooms in
  on smaller ones.

### Panel: smaller corrections

- In a light theme the buttons of the selection (**Ignore** and others) are readable.
  Previously their text was white on light grey.
- Tapping **Back** or **Close** twice in quick succession goes back once. Previously the second
  tap could lead out of HAGHS to the page before it.
- Who answers a cause ("It is off on purpose") and opens a dashboard before HAGHS has finished
  stays there. Previously the panel came back by itself.
- On a very narrow phone a name such as "Zigbee2MQTT" no longer breaks in the middle.
- The dialog that deletes or disables several entries shows its whole list on a phone and
  scrolls as one, with the buttons always in view. Previously a list of five showed three.
- History says "Kitchen tablet failed" once when the integration and its device have the same
  name.
- A **⋯** menu stays open for up to 10 seconds while new values arrive. Previously every
  calculation closed it at once.
- A line of details no longer ends with a loose "·" where it breaks on a phone.
- When the devices behind a history entry cannot be read, the log warns once per start.
  Previously it warned with every entry.

### Documentation

- New pictures of the panel and the card: one invented house whose score, causes and history fit together.
  Previously the start page and the history gave different numbers and times for the same
  tablet.

### Panel: the History page says correctly when the history starts

- **History** no longer ends with "The history starts with HAGHS v2.6.". On an installation
  that began with a later version the sentence was wrong. The chart already names the start
  of your own history ("History since ...").
- Until the first point is recorded, usually about an hour after HAGHS has started,
  the page now says that there is no history yet and when it starts. Previously it said
  "Nothing has changed yet.".
- A range without a change says "No change was recorded in this period.". Previously it said
  "Nothing has changed yet." there too, also when the history before it has entries.
- **Today** leaves out "Nothing has changed since yesterday." until the history reaches back to
  yesterday. Previously a new installation said so on its first day.
- When the stored history cannot be read, the page now says so, that nothing is recorded and that
  HAGHS tries again at the next start of Home Assistant (`haghs/history/list` answers with
  `read_only`).

## v2.6.0 - 2026-12-23 (betas v2.6.0b1 2026-12-10, v2.6.0b2 2026-12-11, v2.6.0b3 2026-12-14, v2.6.0b4 2026-12-14, v2.6.0b5 2026-12-16, v2.6.0b6 2026-12-18)

### Panel: a new start page that names causes and asks what applies (stable)

- The panel opens with **Today**: the score, one sentence about it and what costs points,
  grouped into causes. A wall tablet that is off used to be 24 zombies, a failed integration
  and a repair; now it is one line. Each cause shows its share of the points missing to 100;
  the shares always add up, and **Why …?** shows them as a bill.
- A cause opens with what happened, why it costs points and the answers that fit: leave it to
  HAGHS, "It is off on purpose", clean up or delete with the known preview, or the right place
  in Home Assistant.
- A cause names exactly what is missing, where it is and **who uses it**: automations,
  scripts, scenes, groups, persons and your dashboards. So you can tell whether it matters.
- **"It is off on purpose" pauses a cause until it is back.** A pause does not count, changes
  nothing in Home Assistant, can be undone and ends by itself once the device has answered for
  the grace period. Paused targets are listed under Excluded with **Count again**. New
  commands `haghs/action/pause` and `haghs/action/resume`, new file
  `.storage/haghs.pauses.<entry id>`.
- A pause ends only when the paused device answers itself: an update entity, a button, an
  ignored entity or one that another integration attached to the device does not end it.
  Backup Health reads a paused backup sensor as before, an outdated Home Assistant Core and
  open repairs keep counting.
- The **walk-through** asks one question per cause, one after the other.
- On a desktop the score, the bill and the chosen cause stand side by side.
- Three tabs instead of eight: Today, History, All. **All** has every list with its number,
  the measured values, the settings and the report; every page below a tab has a Back link.
  **All measured values** replaces the overview of the betas: one row per check in the two
  parts of the score, and what is good to know without points. The addresses of the lists
  stay valid.
- **Every page has the same look:** rows instead of cards, one line of details below a name,
  one tap to open the entry in Home Assistant, everything else in the ⋯ menu.
- **One number per problem:** what it costs, the same on Today, on the cause and in the lists.
  What an answer brought is said once it is done ("Your score rises from 78 to 82").
- **A quiet day** looks quiet: with hardly any points missing Today says that all runs well and
  shows what happened since yesterday instead of a task.
- **Zombie entities** are grouped by device; the head says why they have no value and what that
  costs, and one line under the title says what a zombie entity is.
- **Excluded** says in orange what would count as a zombie once it counts again, also on a whole
  device and on a device whose entries are folded.
- **Updates** are two lists: overdue ones, which cost points, and new ones with the day from
  which they count.
- The **history** starts with one sentence ("12 points less in the last 30 days") and says per
  entry what happened, the score after it and how much it moved. It speaks of devices: "Kitchen
  tablet back" instead of 25 entry names (the moves store the devices behind them from now on).
  Restarts are lines in the chart only, without words that overlap.
  Where several things came together, **What counted how much?** splits the change among them in
  points of the score. Repairs have their title from Home Assistant, also once they are gone.
- **Settings** have a short name and one sentence each; the full description is behind
  **Read more**. The number fields say their unit in words.
- All dialogs share one look: what happens, what it brings, one main button.
- The panel's texts are rewritten in plain words, in English and German.
- The snapshot carries `causes`; the actions `pause` and `resume` join `actions_enabled`, and
  exclusion rows carry `since`. The score, its formula and the sensor attributes are unchanged.
- Notes go by themselves: "… is paused" and "… counts again" stand at the bottom of every page
  for 6 seconds (10 with Undo or an error), "Saved" in the settings for 4, "Too soon" for 10,
  and "Just checked" follows the clock. What went wrong on a page is forgotten when you leave it.
- **Excluded** has one list per ignore label: a label on a device or an area is one row for the
  whole instead of one per entry, and four or more single entries of a device are one row that
  opens. Every ignore label, also one of your own, has its own filter.
- Today changes between one and two columns at once when a tablet is turned or the window is
  resized.
- Deleting a HAGHS entry now also deletes its stored update times
  (`haghs.update_first_seen.<entry id>`), which stayed behind before.

### Tests: Bluetooth helper library pinned for the test runs (stable)

- Since habluetooth 10 (December 2026) the test setup of Home Assistant failed before any
  HAGHS test ran, because it patches `habluetooth.util.recover_adapter`, which version 10 no
  longer has. Both test environments now install the version Home Assistant itself pins:
  `habluetooth==7.1.2` for Home Assistant 2026.11.0 and `habluetooth==6.8.1` for the minimum
  version 2026.6.0.
- Test environment only: the integration, its score and its texts do not change.
- Files changed: `requirements_test.txt`, `requirements_test_min.txt`, `CHANGELOG.md`.

### Panel: "zombie entities" is the one name; Excluded says what would count (stable)

- The panel says **Zombie entities** where it said "Entries without a value": the tile under All,
  the page, the bill, the measured values, the history, the settings ("Zombies and silent
  sensors") and the CSV. It is the name of the sensor attributes, the options and the docs.
  The page has one line that explains it: "Entities that have not answered for a while."
- **Excluded** says "counts as a zombie otherwise" (an update: "counts as a pending update
  otherwise") again, in the warning colour, instead of a grey "has no value right now". A device
  or area listed as one row, and a device whose entries are folded, say how many.
- Before the first complete calculation the page no longer says that there are none.
- Display only: no score, count or address change.
- Files changed: `custom_components/haghs/strings.json`, `translations/*.json`,
  `panel/frontend/texts.js`, `displays.js`, `displays-styles.js`, `list-pages.js`,
  `pages/excluded.js`, `pages/zombies.js`, `tests/test_panel_displays.py`,
  `tests/js/*.test.mjs` (the new wording), `tests/js/panel-z14-excluded.test.mjs`,
  `tests/js/panel-b6-zombie-groups.test.mjs`, `docs/panel.md`, `docs/configuration.md`,
  `docs/faq.md`, `docs/changelog.md`, `CHANGELOG.md`.

### Panel: entity IDs no longer break in the middle of a word (stable)

- Long technical IDs broke at any letter, so on a tablet a single letter could end up alone
  on the next line, for example the "s" of `binary_sensor.galaxy_tab_a9_kioskmodus` in the
  overview's zombie list. IDs with "." or "_" (entity, issue and label IDs, helper entity IDs)
  now break only after the "." and "_" inside them (a line break opportunity there); a part
  breaks only when it alone is wider than the line. One shared helper does this for the texts
  the pages, dialogs and ⋯ menus draw (names, ID lines, details, dialog lines and notes, and
  Home Assistant's messages), also for IDs whose object ID starts with a digit
  (`sensor.0x00158d…_battery`) and for names in any script (`Küchen_Übersicht`). IDs without
  "." or "_" (device IDs, entry IDs) have no such place and wrap as before. The full ID stays
  visible; places that are one line by design keep their "…" as before (for example the
  Settings value chips and the toolbar's entry name), and drop-down choices (the entry
  switcher, the Settings selects) show the text as the browser does.
- The overview's lists (Best next step) show the name on top and the ID on its own line
  below (the entity ID; in the repairs list the issue ID), as the other pages do.
- Version numbers, clock times ("2026.12.3", "v2.5", "17.40"), short abbreviations ("e.g.")
  and a sentence's full stops before a space wrap as before. Names and texts get the same
  break points where they hold an ID-shaped "." or "_": a name that is an ID or contains
  one (`Kitchen_Tablet`), a file name (`configuration.yaml`), or a word joined to the next
  by a "." without a space. Export, copy, tooltips and screen reader labels keep the raw
  ID.
- Display only: no score, count or text change.
- Files changed: `custom_components/haghs/panel/frontend/id-text.js` (new), `dom.js`,
  `list-pages.js`, `dialogs.js`, `bulk-dialog.js`, `row-actions-irreversible.js`,
  `displays-styles.js`, `styles.js`, `pages/overview.js`, `tests/js/panel-id-wrap.test.mjs` (new), `tests/js/panel-z14-overview.test.mjs`,
  `tests/js/panel-290-review-menu.test.mjs`, `tests/js/actions-support.mjs`,
  `tests/js/settings-support.mjs`, `tests/js/export-page.test.mjs`,
  `tests/js/panel-q7-keep.test.mjs`, `tests/js/panel-q7-page.test.mjs`, `docs/panel.md`,
  `CHANGELOG.md`.

### Docs: one voice for README and docs, stable doc sentences, panel pictures (stable)

- README, HAGHS_PHILOSOPHY.md (vision line) and the docs speak with one voice: the
  question "Is your Home Assistant healthy, and what should you do next?", a calm tone, no
  superlatives, and undo is named only for the actions that have one. The FAQ points to the
  panel's Best next step and says that an update or a backup started from the panel is
  handled by Home Assistant itself. "(beta)" is gone from the README and the FAQ.
- docs/panel.md: the Devices page has its title below its Back link; History and Settings
  do not start with cards; the Updates page lists the pending updates. docs/changelog.md:
  waiting updates are installable where Home Assistant offers it.
- The three README pictures show the panel of the stable candidate.
- Docs only: no code, score or behaviour change.
- Files changed: `README.md`, `HAGHS_PHILOSOPHY.md`, `docs/faq.md`,
  `docs/configuration.md`, `docs/cards.md`, `docs/scoring.md`, `docs/panel.md`,
  `docs/changelog.md`, `docs/images/panel-overview-dark.png`, `docs/images/panel-zombies.png`,
  `docs/images/panel-phone.png`, `CHANGELOG.md`.

### Panel: the settings sections no longer show their path (stable)

- The head of each settings section showed its address, for example
  "/haghs/settings?section=backup", next to its name, which read like developer text. The
  head now shows only the section's name. Each section keeps its own address, so a
  bookmark or a link to it works as before. The "// " before list captions stays.
- Display only: no score, count, option or text changes.

### Panel: "1 update that counts" in the singular (stable)

- The line under the Updates and Repairs titles read "1 · updates that count" (German "1 ·
  Aktualisierungen, die zählen") for a single entry. One entry now reads in the singular:
  "1 · update that counts", "1 · repair that counts" (German "1 · Aktualisierung, die
  zählt", "1 · Reparatur, die zählt"); none and several stay in the plural.
- The same for a single update in its grace period on the Updates page: "1 · pending,
  1 of them waiting to count" now reads "1 · pending, waiting to count" (German "1 ·
  ausstehend, in der Wartezeit").
- Texts only: no score or count changes. New texts `panel_cap_updates_one`,
  `panel_cap_repairs_one`, `panel_cap_updates_waiting_one`.

### Panel: a zombie of its own integration gets its own group; details wrap; the actions note in three lines (b6)

- A zombie that is the only one of its integration (or device, or area) is no longer drawn
  as a plain row without a header, which right under another group read as part of that
  group. It gets the same header as every group: its name, "1 entity · 1 device" and its
  gain chip (from one point on), open at first; the header closes and opens it, and while
  selecting it has its group checkbox like the others. Its row no longer repeats the
  group's name, and grouped by device no longer the device its header names.
- On a phone the second line of a Zombies or Excluded row (device · why · since when ·
  "can be deleted") wraps onto a further line instead of being cut with an ellipsis, so the
  time at its end stays readable.
- The note under the zombie list is titled "How the actions work" (German "So
  funktionieren die Aktionen") with three short lines in sight: what a chip like +3 means,
  that Ignore and Disable can be undone in Excluded, and that Delete cannot be undone and
  is offered only where Home Assistant allows it. Its (i) keeps why the gains of several
  groups do not always add up and what "can be deleted" means.
- The line under the page title names whose points it gives: "cost 2 points of the global
  score" (German "kosten 2 Punkte im Gesamtscore"), the same number as before. The zombies'
  own deduction on the application pillar (for example −3) is a different number: the
  global score weighs the application pillar at 60 % and rounds down.
- Display and texts only: no score, gain or counting changes. New texts
  `panel_zombies_actions_title`, `panel_zombies_actions_gain`, `panel_zombies_actions_undo`,
  `panel_zombies_actions_delete`; `panel_zombies_note` holds the (i) text, `panel_zombies_cost`
  and `panel_zombies_cost_one` name the global score; `panel_zombies_note_short` is gone.
  Japanese and Portuguese show English, like their neighbours.
- Files: `panel/frontend/pages/zombies.js`, `displays.js`, `displays-styles.js`, `info.js`,
  `list-pages.js`, `texts.js`, `strings.json`, `translations/*.json`, `docs/panel.md`;
  tests `tests/js/panel-b6-zombie-groups.test.mjs`, `displays.test.mjs`,
  `panel-b4-lists-rows.test.mjs`, `panel-q2-info.test.mjs`, `panel-q4-lists.test.mjs`,
  `panel-z14-codereview.test.mjs`, `panel-z14-design.test.mjs`, `panel-z14-excluded.test.mjs`,
  `panel-z14-zombies.test.mjs`.

### Panel: the ⋯ menu of a list row stays on a narrow screen (stable)

- On a phone or a narrow window (390 to 500 px) the ⋯ menu of an Updates row (and of a
  Zombies or Excluded row without the zombie actions) could open past the left edge of the
  screen, with "Open in Home Assistant" and "Copy entity ID" only half visible. The menu
  now moves right until it keeps a small gap to the left edge and is never wider than the
  screen. It is placed like the zombie actions menu: measured at its final width first,
  inside the screen without its scrollbar, above the phone's bottom tab bar (it opens
  upwards when the room below the bar is too small and there is more room above), no
  taller than the room on its side (a longer menu scrolls), and corrected when the page
  sits in a container that shifts fixed elements.
- Display only: no score, count or action changes.
- Files: `panel/frontend/view-menu.js` (`rowMenuPlacement`, `placeRowMenu`), `dom.js`
  (`menuViewport`, moved), `row-actions-irreversible.js`; test
  `tests/js/panel-s1-menu-clamp.test.mjs`.

### Panel: the ⋯ menu stays open after a long search on a phone (b6)

- On a phone, a search longer than the search field (for example a full entity ID) made
  every ⋯ menu close at once: when the focus left the field, the browser scrolled the
  field's text back, and the menu closed on every scroll in the panel. Delete entity and
  the other entries were out of reach until the search was cleared. Already so in b5.
- Now a scroll closes the menu only when it can move the ⋯ button: a scroll of the page or
  of a container holding the row. The text of a field or a scroller beside the button
  leaves it open. Wheel, touch move, resize, a click outside and a button that moves still
  close it, as before.
- Both ⋯ menus: a zombie row's, and the row menu of Updates, Repairs and Devices.
- Display only: no score, gain or counting changes, no new texts.
- Files: `panel/frontend/dom.js` (`scrollMovesAnchor`), `row-actions-irreversible.js`,
  `view-menu.js`; test `tests/js/panel-b6-menu-field-scroll.test.mjs`.

### Panel: one selection mode on Zombies and Excluded (b6)

- Every row gets its checkbox on the left while selecting (on Zombies in the place of the
  amber dot) and keeps its text and its own buttons; a selected row is tinted with a green
  edge. On Excluded, rows that cannot be selected together (a label on a device or an area,
  a pattern, a link) show their checkbox greyed out instead of none, so every row keeps its
  layout (screen readers skip those boxes). A selected row that leaves the list with an
  update (for example after its own button) is unselected with its own note instead of the
  note about the search or filter; a selected row that stays listed but can no longer be
  selected after an update (for example its label moved to its device) gets a note of its
  own too. When the last row leaves that way and the list is empty, the selection ends.
- Above the rows "Select all N matching" with its text; at the bottom of the list a bar that
  stays in view while the list scrolls (on a phone above the tab bar): "N selected", the
  actions and "Cancel" (before: a bar at the top with "×" and, on a phone, floating
  buttons that looked like a notice with "Undo").
- The bulk action on Excluded reads "Count again" (German "Wieder mitzählen") instead of
  "Undo"; it does the same, and its dialog uses the same words from the question to the
  result ("Count 3 entities again?", "Count 3 again", "3 of 3 counted again"); "Undo these"
  after a run keeps "Undo". Checkboxes and buttons have a 44 px
  hit area; "Cancel" is named "Cancel: Leave the selection" for screen readers. A row control
  reached with Tab while selecting scrolls clear of the bar above and the dock below.
- New texts `panel_bulk_action_undo`, `panel_bulk_left_one`, `panel_bulk_left_other`,
  `panel_bulk_changed_one`, `panel_bulk_changed_other`,
  `panel_bulk_count_title_one`, `panel_bulk_count_title_other`, `panel_bulk_confirm_count`,
  `panel_bulk_running_count_one`, `panel_bulk_running_count_other`, `panel_bulk_result_count`; `panel_bulk_undo_note`
  names the new button. Japanese and Portuguese show English, like the other bulk texts.
- Files: `panel/frontend/row-actions-bulk.js`, `bulk-page.js`, `pages/zombies.js`,
  `pages/excluded.js`, `texts.js`, `strings.json`, `translations/*.json`, `docs/panel.md`;
  tests `tests/js/panel-q8-bulk.test.mjs`, `panel-spacing.test.mjs`,
  `panel-z14-design.test.mjs`, `tests/js/panel-b6-select-*.test.mjs`.

### Panel: eight fixed tabs; updates in their grace period are shown and can be installed (b6)

- All eight pages are tabs, always there and in the same order on every device: Overview,
  Zombies, Updates, Repairs, Devices, Excluded, History, Settings (before: Overview,
  Zombies, Excluded, History, Settings; the lists of updates, repairs and devices only
  opened from the overview). A tab shows its number only above 0 (Excluded no longer shows
  "0"): Zombies, Updates (counted updates plus those in their 7-day grace period), Repairs,
  Devices (dead devices plus devices without entities; a check that did not run adds
  nothing) and Excluded.
- On a desktop the tabs are one row under the top bar; a row wider than the panel scrolls
  sideways with a thin scrollbar, so the mouse reaches every tab. On a phone they are the bottom bar,
  with icon above a short name and the number on the icon; it holds all eight and scrolls
  sideways under the thumb. Each tab keeps a fixed width (about four and a half fit, at
  least 64 px, at least 44 px high), so the tab at the edge is cut off and shows that there
  is more; the current tab is brought into view when a page opens and when the panel comes
  back (for example after the app was in the background), and an update of the page leaves
  the bar where it was scrolled, also in the middle of a swipe. The bar stays clear of the gesture bar (safe area).
- Tab names are short and the page titles read the same: "Devices" (was "Dead and empty
  devices"); in German "Zombies" (tab was "Zombieliste", title "Zombie-Entitäten"),
  "Updates" (was "Aktualisierungen") and "Geräte" (was "Tote und leere Geräte").
- An empty list says what was checked and that nothing was found: "No pending updates
  found." (was "No counted updates pending."), "No open repairs found.", "No dead devices
  found.", "No devices without entities found.", "No zombies found." (was "No zombies:
  every counted entity reports."), "No exclusions found." (was "Nothing is excluded.";
  Excluded also lists integration entries, devices and Core lag, not only entities); German
  "Keine ausstehenden Updates gefunden." and so on. "Not checked" keeps its own text.
- Updates and Repairs no longer show a Back button, now that they are tabs like Zombies;
  Devices keeps it.
- The updates list offers **Install…** on every row Home Assistant can install, counted or
  waiting, also when it is the only one (before: only with more than one counted update);
  "Open in Home Assistant" moves into the row's ⋯ menu there. The overview's own Install is
  unchanged.
- Updates in their 7-day grace period (#26) no longer stay hidden: the overview has a note
  without points ("1 update is waiting, counts from Dec 23", or "N updates are waiting, the
  first counts from …") that opens the updates list, and the updates list shows them after
  the counted ones with "counts from" and the day, with the same actions. The count under
  the title includes them; a list with only such updates is not empty. The overview's
  updates row, its count, the score and the sensor attributes do not change.
- The snapshot gives every pending update `counts_from`: when an update in its grace period
  starts to count (ISO 8601, UTC), `null` on a counted one. The export is unchanged.
- New texts `panel_tab_updates`, `panel_tab_repairs`, `panel_tab_devices`,
  `panel_note_updates_waiting_one`, `panel_note_updates_waiting_other`,
  `panel_note_updates_waiting_row`, `panel_cap_updates_waiting`; changed
  `panel_tab_zombies` (German), `panel_zombies_title` (German), `panel_updates_title`
  (German), `panel_devices_title`, `panel_zombies_empty`, `panel_updates_empty`,
  `panel_repairs_empty`, `panel_devices_dead_none`, `panel_devices_empty_none`,
  `panel_excluded_empty`. Japanese and Portuguese show English, like the other panel texts.
- Files: `coordinator.py` (read-only `update_counts_from`), `panel/snapshot.py`,
  `panel/frontend/router.js`, `haghs-panel.js`, `styles.js`, `list-pages.js`,
  `overview-lists.js`, `pages/overview.js`, `pages/updates.js`, `pages/repairs.js` (no
  Back button), `pages/devices.js` (comment only), `texts.js`, `strings.json`,
  `translations/*.json`, `docs/panel.md`; tests `tests/test_panel_snapshot_counts_from.py`,
  `tests/js/panel-b6-tabs.test.mjs`, `panel-b6-waiting-updates.test.mjs`,
  `shell-router.test.mjs`, `shell-pages.test.mjs`, `panel-q4c-pages.test.mjs`,
  `panel-b4-overview.test.mjs`, `panel-q2-scroll.test.mjs` (shared panel loader),
  `panel-b6-zombie-groups.test.mjs` (waits until the bulk module is ready), the helpers
  `panel-shell-fixtures.mjs` (new) and `panel-q4c-fixtures.mjs`,
  `tests/test_de_translations.py`, `tests/test_panel.py`,
  `tests/test_panel_q4c_snapshot.py` (German "Zombies" and "Updates" read as in English), the
  snapshot schema and fixtures.

### Fix: integrations that Home Assistant retries no longer drop out for one update (b6)

- Home Assistant sets a config entry to "setup in progress" for every retry attempt and back
  to "setup retry" when the attempt fails. An update of HAGHS during the attempt did not count
  the entry, so `integration_unhealthy_count` dropped for one update interval and the score
  jumped up and back (for example three retrying entries: 95, then 99 for one minute, then 95).
- Now an entry counted in the previous update keeps counting while it is in "setup in
  progress". An entry that was not counted before (first setup, start of Home Assistant,
  reload of a working entry) still does not count while it sets up; an entry that recovers
  stops counting at the next update. Excluded entries stay excluded. "Previous update" is the
  published result: after a fallback of the application pillar nothing carries over.
- Panel: such an entry shows as "Setting up again" in the list of failed integrations (before, the
  row showed no state while the attempt ran); of two entries with the same name the failed one is
  matched first. New text `panel_failed_setup_in_progress` (German translated; Japanese and
  Portuguese show English, like the other states).
- Files: `coordinator.py`, `panel/frontend/overview-lists.js`, `panel/frontend/texts.js`,
  `strings.json`, `translations/*.json`, `script/docs_attributes.py`
  (source of `docs/attributes.md`), `docs/attributes.md`, `docs/scoring.md`, `docs/panel.md`,
  `tests/test_integration_retry_window.py`, `tests/js/panel-b6-retry-attempt.test.mjs`.

### Fix: a configuration switch that reads unknown on a working device is no zombie (b6)

**Score change:** a configuration entity (entity category `config` in its
entity-registry entry) that reads `unknown` is no zombie while another entity of
the same device and the same integration entry shows that the device is still
reachable, by the same rule as a context button (#316): an enabled entity
outside the excluded domains and other than a button that reports a real
reading or changed less than the regular zombie grace period ago. Example: a
speaker's crossfade switch reads `unknown` since a Home Assistant restart while
the speaker's media player and its other entities report; it counted as a
zombie because `unknown` counts for switches. Only `unknown`: an `unavailable`
configuration entity stays a zombie (the integration cannot reach it). Only the
`config` category: diagnostic entities and entities without a category keep
the domain rule, so a normal switch reading `unknown` still counts. The entity
still counts in the zombie denominator; one without a device or integration
entry, or of a device where no vouching entity of its entry is left, stays a
zombie. A state Home Assistant only restored because the integration no longer
provides the entity reads `unavailable` and stays a zombie (reason
`not_provided`). As for buttons, a sibling that keeps its last value while the
device is offline still vouches. Buttons are unchanged. The panel's zombie
list, the Excluded list's "would count" and the actions' previews follow the
same rule (one shared check, `context_entity`).
Files changed: `custom_components/haghs/coordinator.py`,
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/actions_api.py`, `script/docs_attributes.py`,
`docs/attributes.md`, `docs/scoring.md`,
`tests/test_zombie_config_context.py` (new), `CHANGELOG.md`.

### Panel: the history says "Update counts now" when an update starts to count (stable)

- An update enters the history when it starts to count, usually when its grace period
  ends. The line read "Update available: <name>", although the update had been available
  for days.
  It now reads "Update counts now: <name>" ("2 updates count now: …"; German "Update zählt
  jetzt: …").
- Texts only: the score, and when an update starts to count, stay the same. Changed texts
  `panel_event_updates_added_one`, `panel_event_updates_added_other`.

### Panel: history lines wrap and name what changed (b6)

- **Lines wrap.** An entry of the History page was one line, cut with "…" on a phone
  ("1 weitere Integration a…") and readable in full only when opened. Its text now wraps
  over as many lines as it needs, open or not.
- **Shorter count words.** A move without names says "Integration failed" / "Integration
  back" (German "Integration ausgefallen" / "Integration wieder da") instead of "1 more
  integration failed" / "1 integration back"; the other counted sources follow the same
  pattern ("New zombie", "3 new zombies", "One zombie fewer", "Update counted", "2 updates
  counted", "Update no longer counted", "New repair", "Repair solved", "Stopped reporting",
  "Reporting again").
- **No text twice, points one step away.** The line says what happened; "Details" now
  appears only when it says something the line does not, never points: the note of a rise
  by excluding or of "Score changed", both moves of a short outage with their times
  ("10:00 Tuya failed · 10:04 Tuya back"), a fluctuation's first and last time, or what a
  "Settings changed" entry moved ("New zombie: Kitchen light"). The points per source with
  their counts and the formula's caps and floor ("Zombies −2 → −3 (count 2 → 3)") moved
  behind a new button "How was it calculated?" (German "Wie gerechnet?", 44 px to tap,
  kept open across updates): inside Details where there are Details, otherwise on the
  line itself. An entry with neither has no button. The line lost its tooltip (it is
  never cut now). The entry's own points stay its from → to. On a phone a button that
  would squeeze the text moves below it. When entries are grouped into a short outage or a
  fluctuation, the keyboard focus of a line's calculation button moves to the entry's
  Details button while the calculation is hidden or gone. Display and texts only: the
  score, what is counted and the stored history do not change.
- Files: `panel/frontend/history-model.js`, `panel/frontend/pages/history.js`,
  `panel/frontend/displays-styles.js`, `panel/frontend/dom.js`,
  `panel/frontend/haghs-panel.js` (focus kept by `focusTarget`), `panel/history.py`
  (comment), `panel/frontend/texts.js`, `strings.json`,
  `translations/*.json`, `docs/panel.md`, `docs/changelog.md`,
  `tests/js/panel-b6-history-lines.test.mjs`, `tests/js/panel-b5-history.test.mjs`,
  `tests/js/displays-history.test.mjs`, `tests/js/actions-support.mjs` (`parentElement`
  in the test DOM), `CHANGELOG.md`.

### Docs: README pictures of the panel from b5

The three panel pictures in the README (overview, zombie list and phone) show the
panel of this beta: the page heads, the toolbar and the list cards, and "Tips
without points" under the best next step. The README text is unchanged.
Files changed: `docs/images/panel-overview-dark.png`, `docs/images/panel-zombies.png`,
`docs/images/panel-phone.png`, `CHANGELOG.md`.

### Panel: the devices note names the row's action (b5)

- The note on the Devices page said "Each name opens the device in Home Assistant"; since
  b4 the name is plain text and "Open in Home Assistant" on the row opens the device page.
  The note now says so, and it shows only while one of the two lists shows a device (not
  when both are empty or not checked). Text only, the score does not change.
- Files: `panel/frontend/pages/devices.js`, `panel/frontend/list-pages.js` (comment),
  `panel/frontend/texts.js`, `strings.json`, `translations/*.json`.

### Panel: calmer lists and no advisor card (b5)

- **No advisor card** with a complete calculation: its notes without points and the
  sensor's "Recommendations" sit under "Best next step", the database line (size,
  recorder days, entity filter, Config-Audit bonus) in the database tile under
  Coverage, and the score sensor's entity ID on the Settings page ("Score sensor").
  The line "No notes without points right now." is gone; without a complete
  calculation the advisor card stays as before, without the sensor ID.
- **Page heads and toolbar** (owner design 2026-12-14): Zombies, Excluded, Updates,
  Repairs and Devices start with a large title outside any card, all but Devices with
  one line below it (no monospace "// …" captions on these pages and the overview;
  History keeps its "// moves with reasons"); list headings stand above their cards in
  small capitals. On Zombies and Excluded the search, the filter or View pill and
  Select, on History the range, stand in their own framed area above the list cards:
  on Zombies and Excluded the search across the full width with a magnifier ("Search
  name or device"; screen readers hear all it covers: "Search name, device, entity ID
  or integration"), below it the filter or View pill on the left and Select with a
  checkbox icon on the right. Rows show the name, one line of details and one main
  action (an Excluded row that would count otherwise adds its chip on a line of its
  own); the entity ID moved from the row into the ⋯ menu as "Copy entity ID" on
  Zombies, on every Updates row and on every Excluded row of one entity (copies in the
  browser, changes nothing; where the browser refuses, the entry says so and the ID
  stays shown, until the menu opens again).
- **Zombies:** no "+0" chip and no "less than one point after rounding" text; a gain
  chip only from one point on. The line under the title reads "4 of 64 entities · cost
  12 points" (the gain of fixing all of them, from one point on); below one point it
  keeps the application points the zombies take ("−20 application points"). Each row starts with
  an amber dot (the checkbox while selecting); its second line names the device, or
  without one its integration (grouped by area or as one list). The search also finds
  a zombie by its device's name and by its integration (domain or name shown). The View pill shows "By integration · Name A to Z".
  Grouped by device, a row leaves its device to the heading (a group of one zombie has
  no heading and keeps it on the row).
- **Excluded:** titled "Excluded" with the total and "Not counted in the score · grouped
  by reason" ("11 entries · …"); the filters sit in the pill "All reasons", which opens
  them with their counts (a click anywhere else closes them; closed again for another
  HAGHS entry or when the last exclusion is undone; screen readers hear the list as
  "Filter by reason"). Where
  an exclusion was set is a second-level heading above one card per reason instead of a line on
  every row. Rows show name and device (an ignored integration entry "integration
  entry"; a skipped Core version, and a disabled device or integration entry without
  listed entities, no second line); Undo (an arrow back) and Enable (an eye) are icon
  buttons (44 px, named with the entity ID for screen readers, for example "Undo:
  sensor.x", as is a link in their place); the ⋯ menu holds "Copy entity ID", also on a
  row without an action, and the entity ID is the row's tooltip. "Would count as zombie" reads "counts as a zombie
  otherwise" (or "counts as a pending update otherwise"), an amber outlined chip on a
  line of its own, only on rows that would count.
- **Overview:** "Tips without points" under the best next step after a divider;
  Coverage under the heading "What HAGHS measures" above its card, each tile a status
  dot, its name and one line, the database tile first and across the row with the
  database facts in short ("412.3 MB · 10 days · filter on · audit 5/10", one line, the
  size's source ("size sensor", "found automatically") and the whole sentence as tooltip;
  "size not measured" and "recorder not found" stay; the size
  written as in the panel's language, "412,3 MB" in German); the tile opens the scoring
  docs in a new tab (screen readers hear "opens in a new tab").
- **Light and dark:** the list cards are the card colour with a divider border; the
  toolbar is a light green tint with white fields in a light theme and a slightly
  lighter neutral surface in a dark one; Coverage's tiles are light grey on the white
  card (HA's secondary text 4.57:1 on them) and darker than the card in dark. Green
  text is #046c4e and amber text and the warning icons #9a4507 in a light theme (at least 4.5:1). The ⋯
  buttons are 44 px targets.

Files: `panel/frontend/pages/{overview,settings,zombies,excluded,updates,repairs,devices,history}.js`,
`panel/frontend/{haghs-panel,displays,displays-styles,styles,dom,list-pages,list-filter,overview-lists,row-actions,row-actions-bulk,row-actions-irreversible,view-menu,texts}.js`,
`strings.json`, `translations/*.json`, `docs/panel.md`. No change to the score, the
sensor, its attributes, the snapshot or any WebSocket command.

### Panel: readable history lines

The History page says what happened instead of how it was computed: "Tuya failed",
"Tuya back", "Update available: Home Assistant Core Update 2026.12.3", "2 new
zombies: Kitchen light, Porch" (at most three names, then "+N more"), one line per
entry with the score change at its end. The points per source, the caps and floor of
the formula and the notes moved behind **Details** on each line (a button, opened by
click, tap or Enter). A drop and the return of the same failed integrations or open repairs within 15
minutes are one entry ("Tuya briefly failed (12 min)"; zombies, stale entities and
updates count only after their grace, so theirs stay two lines); a fluctuation names what fluctuates in
one format ("Tuya fluctuating, 6× in 21 min", without names "CPU fluctuating, 6× in
21 min"; the times moved under Details). Every other line says which way its source
went: "CPU load high", "CPU load normal again", "Backup overdue", "Backup up to date
again", "Database above its size limit", "Core update overdue (3+ months)", "1 more
integration failed" (older moves, by their counts); the caps and floor of the
formula never get a line of their own (only they: "Score changed"); CPU, RAM, I/O or
Disk points that moved because the set of measured components changed read "Measured
hardware components changed" (with "CPU load higher" when that load moved too); a
fluctuation over 90 minutes counts hours ("7 h"), over 48 hours days; an open
Details entry stays open when a move joins it. A swap of names with the same count
("New zombie: Hall light · No longer a zombie: Kitchen light") comes along with the
next move, stored in a `swaps` field of the move (not among its reasons, so an older
version reading the file ignores it). From this version on the history stores the
names with each move of zombies, failed integrations, counted updates, repairs and
watched stale entities (store `haghs.history.<entry_id>` minor version 2: `added`,
`removed`, `added_count`, `removed_count` on a reason, with `added_keys` and
`removed_keys`, the item keys of the names (entity ID, config entry ID, repair ID), so
a short outage or a fluctuation pairs two entries with the same title as two items, the lists of the last point
as `baseline_items`, failed integrations by entry from the list the coordinator now keeps with its count
(`cycle_failed_entries`, no attribute); repairs stored as `domain/issue_id`, shown as "domain: issue_id" by the panel; `components_changed` (with `load`) or
`components_unknown` (the components known on one side only: the first move after the update, or a result without
measured components next to a point with them, or the other way round) on a CPU, RAM,
I/O or Disk reason, the measured components of the last point as `baseline_measured`);
moves recorded before keep the general text, and the first
move after the update has no names yet. The export leaves the names and the mark out. Files:
`coordinator.py` (keeps the counted failed entries), `panel/history.py`,
`panel/frontend/history-model.js`,
`panel/frontend/pages/history.js`, `panel/frontend/displays-styles.js`,
`panel/frontend/texts.js`, `strings.json`, `translations/*.json`, `docs/panel.md`.
No change to the score, the sensor, its attributes or the recommendations.

### Panel: best next step right under the score on a phone

On a phone the overview shows "Best next step" right under the gauge and "reachable",
before the Hardware and Application tiles and the formula, which follow as a card of
their own; on a desktop the score card stays one card beside it. The zombie row's
"biggest group" line names the integration and its count only; the gain stays in the
row's chip (it showed twice). Files: `panel/frontend/pages/overview.js`,
`panel/frontend/displays.js`, `panel/frontend/displays-styles.js`,
`panel/frontend/texts.js`, `strings.json`, `translations/*.json`, `docs/panel.md`.
No change to the score, the sensor or its attributes.

### Zombies: a context button of a working device is no zombie (#316)

**Score change:** an `unavailable` button is no zombie while another entity of
the same device and the same integration entry shows that the device is still
reachable: an enabled entity outside the excluded domains and other than a
button that either reports a real reading (not `unavailable`, not `unknown`,
and no connectivity sensor reading `off`) or changed less than the regular
zombie grace period ago, so a short outage of the device does not turn its
buttons into zombies at once. A device that is gone (its sensors `unavailable`
or `unknown`, its online sensor `off`) takes its buttons with it once that
grace period has passed. A sibling that keeps its last value while the device
is offline still counts as a reading, also when a connectivity sensor of the
device reads `off`. Entities another integration attached to the device (for
example Battery Notes) do not count; ignored entities of the same entry do, as
the rule is about whether the device is reachable. Some integrations turn a
button unavailable on purpose while its action does not fit the device's
current state; example: a Petkit litter box's Pause, Continue and Reset
buttons are unavailable while no cycle runs. The button still counts in the
zombie denominator; a button without a device or integration entry, or whose
state Home Assistant only restored because the integration no longer provides
it, stays a zombie, and `event` entities are not affected. The panel's zombie
list, the Excluded list's "would count" and the actions' previews follow the
same rule.
Files changed: `custom_components/haghs/coordinator.py`,
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/actions_api.py`,
`custom_components/haghs/panel/actions_bulk.py`, `script/docs_attributes.py`,
`docs/attributes.md`, `docs/scoring.md`,
`tests/test_zombie_context_buttons.py` (new), `CHANGELOG.md`.

### Docs: corrections from the v2.6.0b4 documentation audit

Documentation and option texts only; no behaviour change. The texts on the
history click target in the 7-day view, the waits before the "Not loaded" list
is read again, the best-next-step row, the layout of the list rows, Install…
with several updates, where "Can't delete" shows, and the description of the
sidebar option ("best next step") now match the panel. The README says "best
next step" and shows the overview, zombie and phone pictures of this beta. Two
sentences of the released v2.6.0b2 notes are corrected in place: Recalculate
and a settings save need no confirmation.
Files changed: `CHANGELOG.md`, `README.md`, `docs/panel.md`, `docs/configuration.md`,
`docs/changelog.md`, `docs/images/panel-overview-dark.png`, `docs/images/panel-zombies.png`,
`docs/images/panel-phone.png`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`.

### Panel: settings and action dialogs keep their state

Panel only; scores, counts, attributes, options, the saves and the actions stay
as they are. Settings: an entry that is just setting up or unloading is no
longer listed under "Not loaded:"; for an entry that is not loaded the note at
the top says "Changes are saved at once and take effect at the entry's next
setup." instead of "recalculate the score"; a failed read of the labels draws
the page again; the saved settings and the "Not loaded" list are read again
after a reload of the entry only (every save reloads it, also one that passed
while another panel page was open), no longer on every new result; while an
entry is setting up or unloading, the "Not loaded" list is read again while
Settings is open, after waits of 5, 10 and 20 seconds, then once a minute, for
up to ten minutes, so an entry that is retrying or hanging in its setup still
shows there; each entry keeps one save queue, so an entry you leave and pick
again while a save runs sends its next change after that save, built on what
it saved, and a change from before that was not saved shows its error at its
field (unless you have typed new text there); options texts that failed to load are tried again the next time the
page is drawn. Dialogs: a row button stays off while its dialog is open, also
when the page draws the row anew (no second run); with more than one ignore
label the Ignore dialog says "the chosen ignore label" instead of naming the
first; a second Escape while "Working…" shows no longer closes the dialog or
the dialog of Select several (it opens again and waits for the result).
Files changed: `custom_components/haghs/panel/frontend/pages/settings.js`,
`custom_components/haghs/panel/frontend/row-actions.js`,
`custom_components/haghs/panel/frontend/dialogs.js`,
`custom_components/haghs/panel/frontend/bulk-dialog.js`,
`custom_components/haghs/panel/frontend/ws.js`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/js/panel-b4-v261-settings.test.mjs` (new), `tests/js/panel-b4-v261-dialogs.test.mjs` (new),
`tests/js/settings-review.test.mjs`, `tests/js/panel-q6-settings.test.mjs`, `docs/panel.md`, `CHANGELOG.md`.

### Panel: one best next step and the reachable score on the overview

Panel layout and texts only; scores, gains, counts, attributes and options stay
as they are (the panel reads them from the snapshot as before). The score card
says "reachable: N" under the gauge, the score with every deduction fixed
(`gains.together.score_after`), only when it is above the score. "What helps
most" becomes "Best next step": the row with the largest gain with one link
button to its list in the panel (zombies, repairs, updates) or, without one, to
its place in Home Assistant (Install… and Back up now stay on their rows where
offered); the other rows are folded under "N more improvements" and stay as
before. The box "Everything above together" (its value is now the
reachable line) and the section "Already earned" (the Config-Audit bonus shows
in the pillar's rows and the database line) are gone, with their texts. A row
or note with a list behind it in the advisor card links to its list page in the
panel where there is one (the zombie row now opens the Zombies page and its own
list too) and otherwise only opens its list; it no longer links into Home
Assistant itself, the entries inside the list do. The folded rows of "Best next
step" keep their own links. The updates list without counted updates says
"No counted updates pending.". On a desktop the score card and "Best next step"
sit side by side, coverage and the advisor card full width below; on a phone
the cards are stacked (since the entry "Panel: best next step right under the
score on a phone" above, "Best next step" comes before the pillar tiles).
Files changed: `custom_components/haghs/panel/frontend/pages/overview.js`,
`custom_components/haghs/panel/frontend/displays.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/overview-lists.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/en.json`,
`custom_components/haghs/translations/de.json`,
`custom_components/haghs/translations/ja.json`,
`custom_components/haghs/translations/pt-BR.json`,
`tests/js/panel-b4-overview.test.mjs` (new), `tests/js/displays.test.mjs`,
`tests/js/panel-q4c-overview.test.mjs`, `tests/js/panel-q9.test.mjs`,
`tests/js/shell-pages.test.mjs`, `docs/panel.md`, `CHANGELOG.md`.

### Panel: one View menu on Zombies, one main action per row

Panel only; scores, counts, attributes, actions and their dialogs stay as they
are. On the Zombies page the three rows of buttons for grouping, group order
and sort become one line, for example "View: By integration · Name A to Z",
that opens the same choices: under the line on a wide screen, as a sheet at
the bottom on a phone. The button says whether the menu is open, Escape and
Close shut it and put the focus back on the button, a click elsewhere on the
page shuts it too; the group order is left out without groups. The browser
still remembers group order and sort as before. A group of one zombie is now a
plain row with its gain chip (and, by integration or area, the group's name)
instead of a header with one entry to open. The rows of Zombies, Excluded and
the lists of repairs, updates and devices share one layout: the name, its
details (on Zombies and Excluded the device, "No device" without one; since
when where the list has a time, for example "3 days ago", the exact time as
tooltip), the entity ID small below the name where the row has one, one main
action and a ⋯ menu where there is more. Zombies: Ignore,
with Disable, Delete… and Open in Home Assistant in ⋯ (Disable opens the same
dialog as before). Excluded: Undo or Enable as before. Updates: Install… where
the panel offers it, with Open in Home Assistant in ⋯, else Open in Home
Assistant. Repairs and devices: Open in Home Assistant (the name is no longer
the link). Select several stays as it is.
Files changed: `custom_components/haghs/panel/frontend/view-menu.js` (new),
`custom_components/haghs/panel/frontend/pages/zombies.js`,
`custom_components/haghs/panel/frontend/pages/excluded.js`,
`custom_components/haghs/panel/frontend/pages/repairs.js`,
`custom_components/haghs/panel/frontend/pages/updates.js`,
`custom_components/haghs/panel/frontend/pages/devices.js`,
`custom_components/haghs/panel/frontend/list-pages.js`,
`custom_components/haghs/panel/frontend/displays.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/dom.js`,
`custom_components/haghs/panel/frontend/row-actions.js`,
`custom_components/haghs/panel/frontend/row-actions-irreversible.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/js/panel-b4-lists-view.test.mjs` (new), `tests/js/panel-b4-lists-rows.test.mjs` (new),
`tests/js/actions-row.test.mjs`, `tests/js/actions-support.mjs`, `tests/js/displays-shell.test.mjs`,
`tests/js/displays.test.mjs`, `tests/js/panel-290-fixtures.mjs`, `tests/js/panel-290-review-menu.test.mjs`,
`tests/js/panel-290-search.test.mjs`, `tests/js/panel-q2-menus-dialogs.test.mjs`,
`tests/js/panel-q2-review.test.mjs`, `tests/js/panel-q3.test.mjs`, `tests/js/panel-q4-lists.test.mjs`,
`tests/js/panel-q4-rebase.test.mjs`, `tests/js/panel-q4-round2.test.mjs`, `tests/js/panel-q4-round3.test.mjs`,
`tests/js/panel-q4b-group-order.test.mjs`, `tests/js/panel-q4b-sort.test.mjs`,
`tests/js/panel-q4c-install.test.mjs`, `tests/js/panel-q4c-pages.test.mjs`, `docs/panel.md`, `CHANGELOG.md`.

### Panel: a calmer history with hourly and daily values

Panel history only; the score, the sensor, every attribute and every deduction
stay as they are, and the history store keeps its format `haghs-history/1`.
The 24-hour view draws the points as recorded; the 7-day view draws one value
per hour, the 30-day and year views one value per day in Home Assistant's time
zone. A value is the time-weighted mean of the score in that hour or day, with
one decimal; the point labels and the screen-reader summary give its lowest
and highest score. The line has no fill below it and no band any more. The
score axis runs from the lowest to the highest value shown, padded by 2 and
rounded outwards to steps of 5, at least 10 points high; the 100 line is drawn
only when the range reaches 100. In the moves list, at least three moves in a
row with the same sources, each within 15 minutes of the next, become one entry
"Integrations fluctuating, 24× between 00:29 and 00:44" with the score before
the first and after the last; a point of the chart inside it jumps to that
entry. In the 7-day view every hour is a point: it jumps to the hour's first
move, or to its day when the hour has no move, and on a day without an entry
in the list to the next newer entry (the next older one when there is none);
in a week without any move the points cannot be clicked. Older histories are
grouped the same way. The history now also waits for a move caused only by
failed integrations (alone or with CPU, RAM or I/O),
like a load move: it is recorded once it held for longer than 10 minutes (at
most one hour away), so an integration that fails for a few minutes leaves no
entry; the score showed it at the time. Any other source with it is recorded
at once, and a difference after a restart is handled as before.
Files changed: `custom_components/haghs/panel/history.py`,
`custom_components/haghs/panel/frontend/history-chart.js`,
`custom_components/haghs/panel/frontend/history-model.js`,
`custom_components/haghs/panel/frontend/pages/history.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/js/panel-b4-history.test.mjs` (new), `tests/test_panel_history_b4.py` (new),
`tests/js/panel-q5-history.test.mjs`, `tests/js/panel-q5-history-r1.test.mjs`,
`tests/js/panel-q5-history-r2.test.mjs`, `tests/js/displays-history.test.mjs`,
`tests/test_panel_q5_history.py`, `docs/panel.md`, `CHANGELOG.md`.

### Panel: the "try again" read is marked as not awaited

The panel's "try again" button starts a new snapshot read without waiting for it;
the call is now marked with `void` (the read never rejects). No visible change;
SonarCloud rule S9383 flagged the unmarked promise in the release PR of v2.6.0b3.
Files changed: `custom_components/haghs/panel/frontend/ws.js`, `CHANGELOG.md`.

### One README section for a lead feature

`CONTRIBUTING.md` "Where things go" allows one exception at a time: on the
maintainer's explicit request, one lead feature may have its own README
section with, besides the short-section notice, one intro sentence, at most
three images, a short list, a short safety note and the link to its docs page,
within the length budget; every other new feature keeps one to three sentences
and a link. The current one is "The HAGHS panel"; the exception is checked in
review. No change to code, score or `docs/` pages.
Files changed: `CONTRIBUTING.md`, `CHANGELOG.md`.

### Panel: a zombie icon and the HAGHS logo in the sidebar

Looks only; scores, attributes and rights stay as they are. The ghost on the
Zombies tab and on the zombie row of "What helps most" was too close to
Spook's; it is now a zombie head of its own (stitched forehead, drooping lid,
round eye, a row of teeth), filled like the other tab icons and drawn with the
even-odd rule for its cut-outs. The sidebar item shows the HAGHS logo (the
squircle with the ECG line, in one colour) instead of `mdi:heart-pulse`: like
HACS, HAGHS ships its own icon set `haghs` (`iconset.js`), which Home
Assistant loads on every page once the panel is set up; the module only adds
`haghs:logo` to `window.customIcons` and does nothing else. Without the
frontend's module list (a stripped setup) the sidebar keeps
`mdi:heart-pulse`. The three panel images of the README and the panel gallery
are taken again.
Files changed: `custom_components/haghs/panel/__init__.py`,
`custom_components/haghs/panel/frontend/iconset.js` (new),
`custom_components/haghs/panel/frontend/dom.js`,
`custom_components/haghs/panel/frontend/router.js`,
`custom_components/haghs/panel/frontend/pages/overview.js`,
`tests/js/shell-router.test.mjs`, `tests/js/panel-icons.test.mjs` (new),
`tests/test_panel_iconset.py` (new), `docs/panel.md`,
`docs/images/panel-overview-dark.png`, `docs/images/panel-zombies.png`,
`docs/images/panel-phone.png`, `CHANGELOG.md`.

### Panel: the "More" menu on the last rows, search in Excluded (#290)

Panel only; scores, counts, attributes and options stay as they are. The
"More" menu of a zombie row was cut off at the bottom edge of the card on the
last rows. It now sits in front of the card next to its button and opens
upward when there is not enough room below (on a phone: above the bottom tab
bar); scrolling (also inside Home Assistant's own scroll area, by keys or the
scrollbar) or resizing closes it. The Excluded page gets a search field
like the Zombies page: it finds rows by name, entity ID, device or
integration among all rows of the snapshot, not only the 100 shown, together
with the chosen filter; the filter counts stay complete, "Show more" pages
through the hits, and an empty result says so (above the snapshot's limit:
that the search covers only the rows listed). A click into the field keeps
the caret where it lands. For the search every
exclusion row of the snapshot (`haghs/panel/snapshot`) now carries
`device_name` and `integration` (the domain), the fields the zombie rows
already have; the row of a disabled device names every integration of its
entities, separated by spaces.
Files changed: `custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/frontend/list-filter.js` (new),
`custom_components/haghs/panel/frontend/displays.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/pages/excluded.js`,
`custom_components/haghs/panel/frontend/row-actions-irreversible.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/fixtures/panel/schema/snapshot.schema.json`,
`tests/fixtures/panel/exclusions-all-kinds.json`,
`tests/js/panel-290-search.test.mjs` (new), `tests/js/panel-290-menu.test.mjs` (new),
`tests/js/panel-290-review-search.test.mjs` (new),
`tests/js/panel-290-review-menu.test.mjs` (new),
`tests/test_panel_290_search_fields.py` (new),
`tests/test_panel_290_device_integrations.py` (new), `docs/panel.md`, `CHANGELOG.md`.

### Panel actions: rollback, undo matching, delete guards, awaited refresh

Scores and what counts stay as they are. A failed Ignore takes back what it
wrote (the label on the entity, and `haghs_ignore` if it created it and
nothing else, no entity, device, area or HAGHS option, uses it; a failed
rollback logs a WARNING, the action log keeps the original failure); an Undo is linked only to the Ignore of the same
label; Delete refuses a zombie ignored since the calculation (`not_a_zombie`)
and an incomplete calculation (`incomplete`); after an action the dialog
waits for the new snapshot (at most 15 seconds) and says when it could not
be read, also when the entry was reloading. The Excluded
list's "set in HAGHS" mark ends only with the Undo of the same label.
Files changed: `custom_components/haghs/panel/actions.py`,
`custom_components/haghs/panel/actions_api.py`,
`custom_components/haghs/panel/actions_irreversible.py`,
`custom_components/haghs/panel/frontend/ws.js`,
`custom_components/haghs/panel/frontend/row-actions.js`,
`custom_components/haghs/panel/frontend/row-actions-irreversible.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/test_panel_q3.py` (new), `tests/test_panel_q3_review.py` (new),
`tests/test_panel_q3_round2.py` (new), `tests/js/panel-q3.test.mjs` (new),
`tests/js/panel-q3-review.test.mjs` (new), `tests/js/panel-q3-round2.test.mjs` (new),
`docs/panel.md`, `CHANGELOG.md`.

### Core lag ignores a skipped Core version

**Behaviour change:** a Core version you skip in Home Assistant (**Skip** on
the Core update, which sets the update entity's `skipped_version` to its
`latest_version`) no longer costs the 20 Core lag points; until now only the
pending-update count left a skipped update out. So the points do not vanish
silently, a Core 3 or more months behind such a version is shown without points
like an ignored one (#256): the new flag `rec_core_lag_skipped`, the
recommendation "Core version is ≥3 months old; the update to {version} is
skipped (no points until a newer version is offered)" in the dashboard card's
advisor lines, a note in the HAGHS panel that opens the Core update's dialog
(where the skip shows and can be cleared; the updates page hides skipped
updates by default), and a row "Skipped in Home Assistant" under "Integrations
and Core" on the Excluded page and in the AI report, listed first like the
other special rows, without an undo in HAGHS. `score_deductions` has no
`core_lag` entry then and `rec_core_lag` stays false. Once a newer version than
the skipped one is offered, Core lag counts again. Each skipped version stays
without points until a newer one is offered, so skipping every release keeps
Core lag off for good; the note stays visible. An ignore label or pattern wins:
then only `rec_core_lag_ignored` and its row are set. Upgrade note: the
application score rises by up to 20 points (the total by up to 12) while the
offered Core version is skipped and Core is 3 or more months behind.
Files changed: `custom_components/haghs/coordinator.py`,
`custom_components/haghs/const.py`, `custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`,
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/export.py`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/displays.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/panel/frontend/view-model.js`,
`custom_components/haghs/panel/frontend/pages/overview.js`,
`custom_components/haghs/panel/frontend/pages/excluded.js`,
`script/docs_attributes.py`, `docs/attributes.md`, `docs/scoring.md`,
`docs/configuration.md`, `docs/panel.md`, `tests/factories.py`,
`tests/fixtures/panel/{clean,critical,mixed,sketch}.json`,
`tests/fixtures/panel/schema/snapshot.schema.json`,
`tests/fixtures/panel/schema/export/report.schema.json`,
`tests/js/displays.test.mjs`, `tests/test_core_lag_skipped.py` (new),
`tests/test_core_lag_skipped_panel.py` (new),
`tests/js/core-lag-skipped.test.mjs` (new), `CHANGELOG.md`.

### Panel settings: typing, errors and the gear note

Text typed while a save is running stays in its field when the save ends
(without "saved" until it is saved itself); an error of a save that did not go through (a failed command, a failure on the
page) goes away with the next successful save; `haghs/options/set` names the
field when only one item of a list is refused instead of `base`; the note at
the top names the gear only for a loaded entry; the extra "Current value: …
(not in the list)" entry of a choice cannot be picked and is never sent.
Saved values, scores and the options form stay as they are.
Files changed: `custom_components/haghs/panel/options_api.py`,
`custom_components/haghs/panel/frontend/pages/settings.js`, `docs/panel.md`,
`tests/test_panel_q6_options.py` (new),
`tests/js/panel-q6-settings.test.mjs` (new),
`tests/js/panel-q6-settings-review.test.mjs` (new),
`tests/js/panel-q6-settings-settle.test.mjs` (new),
`tests/js/panel-q6-settings-settle-table.test.mjs` (new), `CHANGELOG.md`.

### Panel: menus, dialogs and the (i) notes

Panel only; scores, attributes, counted entities and rights stay as they
are, and no command is added. The zombie row's **More ▾** menu no longer
repeats Disable, which is a button on the row; a row with nothing to delete
has no "More". **Disable instead** in the delete dialog opens the panel's own
Disable dialog (preview with the gain, confirmation, action-log entry)
instead of Home Assistant's entity settings. While the panel does not offer
Disable (no button on the row), "More" keeps Disable, and both open Home
Assistant's entity settings as before; when the panel's Disable has no
preview to confirm, an error dialog says why instead of nothing. A Core update gets its own tick,
"I understand that Home Assistant restarts", as a delete has one: Install
stays off until it is ticked (the server still asks for the Core token). The
install progress counts from the server's answer (Home Assistant started the
install), so a very fast update no longer stays on "Installing…"; after
"Installed" the dialog refreshes once and stops following, and an install
that ended shows "Result unknown" only when the new version did not show
within a minute. New building block (i): a short line with a button that
opens the long explanation (on hover with a mouse, by tap on a phone or
tablet, by click everywhere, by keyboard focus; Escape, a second click
or a tap beside it closes it, scrolling the page does not; an opened note stays open while the page updates, not after
leaving the page), used for
how the gains of "What helps most" are computed and for the hint on the
Zombies page. A tab change starts the new page at the top (top tabs, the
bottom bar on a phone, Export and the browser's back and forward), while an
update of the same page keeps the place.
Files changed: `custom_components/haghs/panel/frontend/info.js` (new),
`custom_components/haghs/panel/frontend/row-actions-irreversible.js`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/pages/overview.js`,
`custom_components/haghs/panel/frontend/pages/zombies.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`,
`tests/js/panel-q2-menus-dialogs.test.mjs` (new),
`tests/js/panel-q2-info.test.mjs` (new),
`tests/js/panel-q2-review.test.mjs` (new),
`tests/js/panel-q2-round2.test.mjs` (new),
`tests/js/panel-q2-round3.test.mjs` (new),
`tests/js/panel-q2-scroll.test.mjs` (new),
`tests/js/panel-q2-fallback.test.mjs` (new),
`tests/js/panel-q2-touch-scroll.test.mjs` (new),
`tests/js/panel-q2-fixtures.mjs` (new, shared test scaffolding),
`docs/panel.md`, `CHANGELOG.md`.

### Panel export: Copy on iPhone and in the companion app, Back, CSV rows

Scores, attributes, the report format and rights stay as they are. Without
the clipboard API (Home Assistant over plain HTTP, the companion app's web
view) Copy now focuses a hidden read-only field (16px, so iOS does not zoom),
selects its whole text with `setSelectionRange` and copies, then tries a
Range selection if the browser refuses; focus and scroll position come back.
If both fail, the card shows the whole file in a text field with
**Select all** to copy it by hand; redraws leave that field in place, so its
scroll position and selection stay. **Back** on the export page leads to the
page it was opened from, the same step as the browser's or the app's back
button. The CSV preview hint says "rows" and counts rows (a name with a line
break is one row, as in a spreadsheet); the report's still says "lines". The
docs say that the fixed English words of the report body are machine format.
Files changed: `custom_components/haghs/panel/frontend/pages/export.js`,
`custom_components/haghs/panel/frontend/pages/export-model.js`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/router.js`,
`custom_components/haghs/panel/frontend/dom.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`,
`tests/js/panel-q7-copy.test.mjs` (new), `tests/js/panel-q7-page.test.mjs`
(new), `tests/js/panel-q7-keep.test.mjs` (new),
`tests/js/panel-q2-fixtures.mjs`, `tests/js/panel-q2-round2.test.mjs`, `docs/panel.md`,
`CHANGELOG.md`.

### Panel: lists in the overview, integration names

Display only; scores, counts, attributes and rights stay as they are. Rows and
notes of the overview with a list behind them open it in place: failed
integration entries with their state, Home Assistant's reason (read again after
each sensor update) and a link to the entry (never to an entry you ignored),
repairs, counted updates with their versions, overdue sensors, dead and empty
devices and entities without a unique ID. The advisor card adds a note while
conditional ignore labels are active and one line with database size, recorder
days, entity filter and the Config-Audit bonus; the banner of an incomplete
calculation names the pillar. Integration groups on the Zombies page (and the
biggest group on the overview) show the integration's name instead of its
domain, groups of equal size ordered by that name; an unmeasured database size
reads "Database size not measured"; without a search the first group shown is
always open; a disabled device row never says "0 entities"; the search on the
Excluded page also finds a row by the integration name the Zombies page shows.
Files changed: `custom_components/haghs/panel/frontend/displays.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/integration-names.js` (new),
`custom_components/haghs/panel/frontend/list-filter.js`,
`custom_components/haghs/panel/frontend/overview-lists.js` (new),
`custom_components/haghs/panel/frontend/pages/excluded.js`,
`custom_components/haghs/panel/frontend/pages/overview.js`,
`custom_components/haghs/panel/frontend/pages/zombies.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/js/panel-q4*.test.mjs` (new, among them `tests/js/panel-q4-rebase.test.mjs`),
`docs/panel.md`, `CHANGELOG.md`.

### Panel history: load debounced, a chart per range, moves by day

Scores, attributes and the history format stay as they are; only what the
history records and how the History page draws it change. A move caused only by
CPU, RAM or I/O is recorded once the same value held for longer than 10 minutes
(a new value starts the wait again, a flip back records nothing, a restart drops
a waiting one; a load score that keeps changing is recorded after one hour away
from the last point; a move no source explains while only the hardware pillar
moved, a load flicker below the shown rounding, waits the same), so a busy host no longer fills
the 500 moves in hours; everything else is recorded at once. An Ignore or Disable
counts from when its result was written (one written while a calculation is
running can already mark that calculation's move; the coordinator now notes when
its cycle started, the action log when it wrote a result, in memory only), marks
only the move it explains and marks nothing more once a complete calculation
that started after it has ended, and a rise because Home
Assistant or an integration disabled a device is a normal move instead of "rise
by excluding". The page has 24 h, 7 d, 30 d and 1 y (daily band and end-of-day
line for 30 d and 1 y), starts a short history at its first point ("History
since", under the point when the history is younger than an hour), keeps at
least three lines on the score axis, marks only panel actions and restarts,
always draws the 100 line, shows
the year across a year boundary, has no glow, jumps from a point to its list
entry (also by keyboard), groups the moves by day (#290) and titles a move
without reasons "Score changed".
Files changed: `custom_components/haghs/panel/history.py`,
`custom_components/haghs/coordinator.py`,
`custom_components/haghs/panel/actions.py`,
`custom_components/haghs/panel/frontend/history-chart.js` (new),
`custom_components/haghs/panel/frontend/history-model.js`,
`custom_components/haghs/panel/frontend/pages/history.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`docs/panel.md`, `CHANGELOG.md`, `tests/test_panel_q5_history.py` (new),
`tests/test_panel_q5_history_r1.py` (new), `tests/js/panel-q5-history.test.mjs` (new),
`tests/js/panel-q5-history-r1.test.mjs` (new),
`tests/test_panel_q5_history_r2.py` (new), `tests/js/panel-q5-history-r2.test.mjs` (new),
`tests/test_panel_q5_history_r3.py` (new), `tests/test_panel_q5_history_r4.py` (new).

### Panel: select several zombies or exclusions

The Zombies and Excluded lists get a Select mode: checkboxes, a bar with the
count and the bulk actions, "select all" for exactly the rows the search and
filter match (also in closed groups), at most 100 per run and 25 for Delete.
Zombies: Ignore, Disable and Delete entities; Excluded: Undo for rows of one
entity. One dialog per run lists what changes and what is skipped; Ignore and
Disable show the gain of the whole selection from the score formula, Undo the
integrations Home Assistant reloads, the bulk delete the single delete's
message without a gain. The run checks each entity again right before it
changes it, shows its progress, can stop after the entity in hand and ends
with the new score and "Undo these" for Ignore and Disable. Each entity gets
its own action-log entry with the run's `bulk_id`, HAGHS calculates once per
run, and the action log keeps the last 2000 entries instead of 500. Devices
are still deleted one at a time. New admin-only WebSocket commands
`haghs/action/bulk_preview` and `haghs/action/bulk` (a subscription, with a
`run_id` per confirmed run: the same run never starts twice);
snapshot `actions_enabled.bulk`. The History chart draws one tick per bulk
run ("Disabled 4 zombies · Dec 12, 14:02") instead of one per entity.
Scoring, counting and sensor attributes stay as they are.
Files changed: `custom_components/haghs/panel/actions.py`,
`custom_components/haghs/panel/actions_api.py`,
`custom_components/haghs/panel/actions_bulk.py` (new),
`custom_components/haghs/panel/api.py`,
`custom_components/haghs/panel/history.py`,
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/frontend/bulk-dialog.js` (new),
`custom_components/haghs/panel/frontend/bulk-page.js` (new),
`custom_components/haghs/panel/frontend/displays.js`,
`custom_components/haghs/panel/frontend/history-chart.js`,
`custom_components/haghs/panel/frontend/history-model.js`,
`custom_components/haghs/panel/frontend/pages/excluded.js`,
`custom_components/haghs/panel/frontend/pages/zombies.js`,
`custom_components/haghs/panel/frontend/row-actions-bulk.js` (new),
`custom_components/haghs/panel/frontend/row-actions-irreversible.js`,
`custom_components/haghs/panel/frontend/row-hooks.js`,
`custom_components/haghs/panel/frontend/selection.js` (new),
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/fixtures/panel/` (schemas and regenerated snapshots),
`tests/test_panel_actions.py`, `tests/test_panel_actions_api.py`,
`tests/test_panel_api.py`, `tests/test_panel_shell.py`,
`tests/test_panel_q8_bulk.py` (new), `tests/test_panel_q8_support.py` (new),
`tests/js/panel-q8-bulk.test.mjs` (new), `tests/js/panel-q8-fixtures.mjs` (new),
`tests/js/panel-q8-history.test.mjs` (new), `tests/test_panel_q8_review.py` (new),
`tests/js/panel-q8-review.test.mjs` (new),
`docs/panel.md`, `CHANGELOG.md`.

### Zombie detection by state

**Score change:** which states make a zombie now depends on the domain instead
of a fixed list of 22 domains. `unavailable` counts in every domain except
automations, scripts, scenes, `person`, `zone`, `sun`, the helpers
(`input_*`, `counter`, `timer`, `schedule`), groups, the Assist services
(`conversation`, `ai_task`, `stt`, `tts`, `wake_word`) and `update`;
`unknown` counts only in device domains that always report a state once
connected (`alarm_control_panel`, `climate`, `cover`, `device_tracker`, `fan`,
`humidifier`, `lawn_mower`, `light`, `lock`, `media_player`, `remote`, `siren`,
`switch`, `vacuum`, `valve`, `water_heater`). Example: an unknown sensor no
longer counts; an unavailable event entity now counts. **New zombies after
the update:** since v2.6.0b3 `unavailable` counts in every domain outside the
excluded list, so buttons, event entities, selects, numbers and similar that
were not looked at before can now show up. First check the integration, the
device and the entity; if the state is expected, ignore the entity with the
ignore label. The zombie share is
taken of every entity outside the excluded domains, so `zombie_count`, the
zombie points, `zombie_entities` and the other zombie attributes, the
unregistered list, the panel's zombie and Excluded lists and the actions'
"would count" follow the new rule; ignore labels set only for unknown sensors,
selects or numbers are no longer needed. The Excluded list therefore also
shows what you disabled or ignored in the newly counted domains (for example
buttons or event entities). On the measured instance the result stayed the
same (2 zombies, 2 points). Dead devices keep their 22 domains
(`DEAD_DEVICE_DOMAINS`). The panel's "Delete device" still needs every enabled
entity of the device to be a zombie, so a dead device that also has an
`unknown` sensor (no zombie any more) is no longer offered there; delete it on
Home Assistant's device page. The export note and the grace-period help in
the options name the new rule.
Files changed: `custom_components/haghs/coordinator.py`,
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/actions_api.py`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`script/docs_attributes.py`,
`README.md` (two sentences), `docs/attributes.md`, `docs/scoring.md`, `docs/configuration.md`,
`docs/faq.md`, `tests/test_zombie_by_state.py` (new),
`tests/test_zombie_by_state_panel.py` (new),
`tests/test_zombie_by_state_measurement.py` (new),
`tests/test_zombie_by_state_removal.py` (new),
`tests/fixtures/panel/report-sample*.md` (regenerated), `tests/test_zombies.py`,
`tests/test_zombie_reasons.py`, `tests/test_zombie_reasons_recorder.py`,
`tests/test_panel_actions_api.py`, `CHANGELOG.md`.

### Panel: sort the zombies (#290)

The Zombies page gets two choices next to the grouping: the group order, by
size (the default, as before) or by name (the name shown, case-insensitive),
for the integration, device and area groupings, and the row sort, Name A to Z
(the default and the order so far), Since, newest first, or Since, oldest
first, inside each group and in the list without groups (zombies without a
since time last, equal times by name); the browser remembers both, and "select
all" takes the first 100 in the order shown. Panel only; scoring, counting and
sensor attributes stay as they are.
Files changed: `custom_components/haghs/panel/frontend/zombie-sort.js` (new),
`custom_components/haghs/panel/frontend/displays.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/pages/zombies.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/js/panel-q4b-sort.test.mjs` (new), `tests/js/panel-q4b-group-order.test.mjs` (new),
`tests/js/panel-q4b-fixtures.mjs` (new), `tests/js/panel-q4b-layout.test.mjs` (new),
`docs/panel.md`, `CHANGELOG.md`.

### Panel: lists of repairs, updates and dead or empty devices

Three panel pages without a tab, reached from the overview and at their own
address (`/haghs/repairs`, `/haghs/updates`, `/haghs/devices`), each with
**Back** like the export page. **Repairs:** every counted repair with its
title and integration as Home Assistant's repairs page shows them and its
severity; Home Assistant has no address for a single repair, so each row
opens the repairs page. **Updates:** the counted pending updates with their
versions; with more than one, each row has **Install…**, the same dialog and
command as the single Install on the overview (preview, backup choice,
progress), and only one install at a time: while the dialog is open or Home
Assistant reports an install running, the other buttons wait and say why.
**Devices:** dead devices and devices without entities, each name linked to
the device in Home Assistant, with its area. "What helps most" links to the
repairs and updates lists next to Home Assistant's page; the advisor's
repairs and updates rows and the notes on dead and empty devices open the
lists while a snapshot is there. The snapshot gains `repairs`, `devices` and
`installable` per update (lists capped as the sensor caps them, with full
counts). Read-only apart from the existing install; no new command or right;
scoring, counting and sensor attributes stay as they are.
Files changed: `custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/issue-titles.js` (new),
`custom_components/haghs/panel/frontend/list-pages.js` (new),
`custom_components/haghs/panel/frontend/pages/devices.js` (new),
`custom_components/haghs/panel/frontend/pages/overview.js`,
`custom_components/haghs/panel/frontend/pages/repairs.js` (new),
`custom_components/haghs/panel/frontend/pages/updates.js` (new),
`custom_components/haghs/panel/frontend/router.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`tests/fixtures/panel/` (snapshot schema and regenerated snapshots),
`tests/js/shell-pages.test.mjs`, `tests/js/shell-router.test.mjs` (the route lists),
`tests/test_panel_q4c_snapshot.py` (new), `tests/js/panel-q4c-fixtures.mjs` (new),
`tests/js/panel-q4c-pages.test.mjs` (new), `tests/js/panel-q4c-install.test.mjs` (new),
`tests/js/panel-q4c-overview.test.mjs` (new),
`tests/js/panel-q4c-errors.test.mjs` (new), `docs/panel.md`, `CHANGELOG.md`.

### Texts and look: singular and plural, "already earned", contrast

The recommendations (the `recommendations` attribute your dashboards show) say
"1 update pending" and "2 updates pending" instead of "update(s)", in English,
German and Brazilian Portuguese, for updates, zombies, integration entries,
repairs, dead and empty devices and stale reporting; the stale threshold reads
"24 h". Each counted text has a second key `<key>_one` that HAGHS picks for
exactly 1 (Japanese uses one text). The panel: "// already earned" with the
chip "earned" (German "// bereits erreicht", "erreicht"), the chip fits its
text on phones, "Recommendations" instead of "Sensor text", "saved" without
the check mark, the advisor card says when it has no notes, German dialog
titles quote names with „…“. The status word "Needs attention" and white text
on the primary dialog buttons reach WCAG AA (amber 700 #b45309 for the word in
the light theme, emerald 700 #047857 for the buttons). On phones the settings
section chips fade out at the right edge while more follow. The options form
description and the help of "Show HAGHS in the sidebar" are translated into
Japanese and Brazilian Portuguese. Scores, counted entities, `rec_*` flags and
the other attributes stay as they are.

**Breaking for templates that match a recommendation by its emoji:** the
recommendations carry no emoji any more, in every language ("📦 Maintenance: 1
update pending." is now "Maintenance: 1 update pending."). A new attribute
`recommendation_keys` lists the template key of each line, in the same order
(for example `["rec_updates_pending", "rec_zombies"]`; a counted line names its
key without `_one`, the healthy line is `rec_all_clear`, the calculation notices
`rec_pillar_fallback` and `rec_update_failed`); it is not recorded in the
history. The Lite dashboard card hides the lines it already shows as a
linked status line by this key instead of by the emoji, finds the healthy case by
`rec_all_clear`, shows no emoji of its own and says "1 update" / "2 updates"
instead of "update(s)"; with an older HAGHS without the attribute it shows
every line. **Copy the card again:** a card copied from v2.5 or older shows
the linked lines twice and no longer says "System healthy".
Files changed: `custom_components/haghs/const.py`,
`custom_components/haghs/coordinator.py`, `custom_components/haghs/sensor.py`,
`custom_components/haghs/panel/frontend/dialogs.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/pages/overview.js`,
`custom_components/haghs/panel/frontend/row-actions-irreversible.js`,
`custom_components/haghs/panel/frontend/styles.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`script/docs_attributes.py`, `docs/attributes.md` (generated), `docs/panel.md`,
`docs/faq.md`, `docs/cards.md`, `docs/cards/lite.yaml`,
`README.md` (one example), `tests/test_q9_texts.py` (new),
`tests/test_q9_recommendation_keys.py` (new), `tests/js/panel-q9.test.mjs` (new),
`tests/js/panel-q9-fixtures.mjs` (new, the overview's test document and context, shared
with `tests/js/panel-q4-lists.test.mjs`),
existing tests and pinned data with the new wording, the new attribute and the
key filter of the cards (`tests/js/displays.test.mjs`, `tests/js/shell-pages.test.mjs`,
`tests/test_backup_health_cards.py`, `tests/test_backup_health_v26.py`,
`tests/test_backup_health_v26_cards.py`, `tests/test_cards_v14_rendering.py`,
`tests/test_config_audit_keep_days.py`, `tests/test_coordinator_resilience.py`,
`tests/test_core_lag_ignore_v26.py`, `tests/test_core_lag_skipped.py`,
`tests/test_cpu_ram_source_cards.py`, `tests/test_cpu_ram_source_cards_line.py`,
`tests/test_cpu_ram_source_unchanged.py`, `tests/test_de_translations.py`,
`tests/test_dead_devices.py`, `tests/test_empty_devices.py`,
`tests/test_informational_isolation.py`, `tests/test_integration_entries_wording.py`,
`tests/test_lite_card_no_duplicate_notices.py`, `tests/test_pillar_fallback_cards.py`,
`tests/test_pillar_fallback_visibility.py`, `tests/test_recommendations_i18n.py`,
`tests/test_recorder_attribute_size.py`, `tests/test_score_deductions_unchanged.py`,
`tests/test_score_explainability.py`, `tests/test_score_state_class.py`,
`tests/test_stale_entities.py`, `tests/test_update_grace_restart_pins.py`,
`tests/test_zombie_reasons.py`, `tests/test_zombie_since.py`,
`tests/data/cpu_ram_source_dev.json`, `tests/data/recorder_attribute_size_dev.json`,
`tests/data/score_deductions_dev.json`, `tests/data/update_grace_dev.json`,
`tests/fixtures/panel/{clean,critical,mixed,sketch}.json`), `CHANGELOG.md`.

### One dashboard card: the Lite card links into the HAGHS panel

The Pro card is removed: `docs/cards/pro.yaml` and its screenshot are gone, and
the README and the docs describe only the Lite card. Upgrade note: if you copied
the Pro card into a dashboard, it keeps working as it is, but it is no longer
maintained. The Lite card (now v1.5) still shows little, and its links lead into
the HAGHS panel instead of Home Assistant's settings pages: a fixed "Open HAGHS"
link above the scores, shown also when everything is healthy, and each status
line to its panel page: zombies to `/haghs/zombies`, updates to
`/haghs/updates`, repairs to `/haghs/repairs`, dead and empty devices to
`/haghs/devices`, integration entries and backup to the overview (`/haghs`);
the recorder tips keep their link to the recorder docs.
**Copy the card again** to get the new links; the v1.5 card needs HAGHS v2.6.0
or newer (with an older HAGHS it shows every recommendation line and no "System
healthy"). The panel is for administrators
only: on a dashboard for other users, show the card only to administrators with
Home Assistant's "User" condition (see `docs/cards.md`). Scores and attributes
stay as they are.
Files changed: `docs/cards/lite.yaml`, `docs/cards/pro.yaml` (deleted),
`docs/images/dashboard-pro.png` (deleted), `docs/images/dashboard-lite.png` (new
screenshot of v1.5), `docs/cards.md`, `docs/panel.md`,
`docs/faq.md`, `docs/attributes.md` (prose), `README.md`, `CONTRIBUTING.md`,
`custom_components/haghs/panel/frontend/overview-lists.js` and
`custom_components/haghs/panel/frontend/pages/overview.js` (comments only),
`tests/test_q9_lite_panel_links.py` (new), `tests/test_pro_card_titles.py` and
`tests/test_cards_recorder_line.py` (deleted, Pro card only), the card tests
without their Pro cases and with the panel links (`tests/test_backup_health_cards.py`,
`tests/test_backup_health_v26_cards.py`, `tests/test_cards_psi_components.py`,
`tests/test_cards_readable_lists.py`, `tests/test_cards_v14_rendering.py`,
`tests/test_config_audit_keep_days_cards.py`, `tests/test_core_lag_ignore_v26.py`,
`tests/test_core_lag_skipped.py`, `tests/test_cpu_ram_source_cards.py`,
`tests/test_cpu_ram_source_cards_line.py`, `tests/test_docs_layout.py`,
`tests/test_lite_card_no_duplicate_notices.py`, `tests/test_pillar_fallback_cards.py`,
`tests/test_q9_recommendation_keys.py`), `CHANGELOG.md`.

### Documentation follows the code before v2.6.0b3; the disk row without "changes with load"

In "What helps most" only the CPU, RAM and I/O rows say "changes with load",
the same sources the history waits for as load; the disk row (free storage)
no longer does. Only this flag changes, in the label and in the `volatile`
field of the AI report's data: scores, gains, attributes and what is counted
stay as they are. The rest is documentation:
- `docs/panel.md`: the sidebar and the gear need a registered panel and a
  loaded entry; what changes something (row buttons, the Select bar, the
  updates list; Recalculate without confirmation; History only shows); the
  history list titles "Rise by excluding" and "Settings changed", without a
  marker of their own in the chart; an install still running after one hour
  stays `pending` until the panel reads its data after the install ended; when
  the updates row offers Install… for an update Home Assistant cannot install;
  the delete reasons no integration and composite device; the pseudonym note
  of the AI report.
- `docs/configuration.md`, `docs/faq.md`, `README.md`: the HAGHS settings
  open through the gear of the entry (the panel's Settings), no longer
  "Configure"; the README names that the gear opens the panel only while it
  is registered.
- `docs/cards.md`: the first line links the panel page again.
- `docs/scoring.md`, `docs/changelog.md`, this file: the rounding fix of the
  global score changed pairs with a hardware score of 16 or below (not just
  "below 20"); the b2 panel highlight names #277, #278 and #280.
- `CONTRIBUTING.md`: the lead feature section shrinks to one to three
  sentences once a new lead feature takes its place, at the latest with v3.
- This file: the v2.6.0 entries are ordered by beta (the entries since b2
  above "Release v2.6.0b2", the history entry at its merge place), the new
  files of "Panel overview and lists" are listed exactly, and the actions
  entry says where its buttons show and that Enable is also refused while the
  integration entry is disabled.
Files changed: `custom_components/haghs/panel/snapshot.py`, `docs/panel.md`,
`docs/configuration.md`, `docs/faq.md`, `docs/cards.md`, `docs/scoring.md`,
`docs/changelog.md`, `README.md`, `CONTRIBUTING.md`,
`tests/test_panel_load_rows.py` (new), `CHANGELOG.md`.

### Panel: spacing at the card edges

No text in the panel sits closer to a card edge than the card's own inner
padding of 20 px. On phones the settings fields, the rows of "What helps most"
and the notes, and an open "Show the list" now keep 20 px on both sides (they
had 16), and the list starts under the row text. The empty-state lines ("No
moves yet.") align with the card head and the note below them (20 instead of
22 px). The single-choice option fields (for example "Active while (helper)";
not the pickers that add a chip) draw their own arrow 13 px from the border,
and a long value stops 13 px before the arrow, with an ellipsis where the
browser supports one for a select, instead of being cut mid-word at the arrow;
with forced colours the browser's own select stays. The search placeholder in
Excluded ends in an ellipsis instead of being cut through a letter. On phones
the Excluded card head puts its caption on its own line like the other list
pages, and the floating buttons in select mode keep 12 px from the bar's border
(they had 8).
In select mode the rows keep 20 px from the card edge (they had 10 in Zombies
and 18 in Excluded), and so do the group heads in Zombies; a long entity ID in
the delete dialog wraps inside its box instead of running past the border. Only
spacing and edge fixes: colours, texts, scores and attributes stay as they
are.
Files changed: `custom_components/haghs/panel/frontend/styles.js`,
`custom_components/haghs/panel/frontend/displays-styles.js`,
`custom_components/haghs/panel/frontend/row-actions-bulk.js`,
`custom_components/haghs/panel/frontend/row-actions-irreversible.js`,
`custom_components/haghs/panel/frontend/pages/excluded.js`,
`tests/js/panel-spacing.test.mjs` (new), `CHANGELOG.md`.

### Documentation follows v2.6.0b3 (doc audit before the beta)

The doc audit before the beta found eight places that no longer matched the
code. The devices page now says what it counts: a dead device has every
monitored entity unavailable (only the domains HAGHS watches for dead devices),
in the card note `// every monitored entity unavailable` in English and German
(Japanese and Brazilian Portuguese keep the English text, like the other panel
texts). `docs/panel.md`: the status word of the attention band is amber
(#b45309) in a light theme and the theme's warning colour in a dark theme; the
updates list comes from the panel's snapshot, without a limit; the busy error
is quoted as the panel shows it; an `unknown` entity outside the device domains
keeps a device from Delete device: since v2.6.0 also a sensor, binary sensor,
camera, number, select or text, while a button or an event entity never was a
zombie. `CONTRIBUTING.md`: recommendation texts start with a word, the
dashboard card hides lines by `recommendation_keys`. This file: two entries no
longer mention the removed Pro card, and the spacing entry names the group
heads for Zombies only. The three panel pictures in the README (overview,
zombies, phone) are taken again from one gallery run on the test instance, with
the spacing of v2.6.0b3.
Files changed: `custom_components/haghs/strings.json`,
`custom_components/haghs/translations/en.json`,
`custom_components/haghs/translations/de.json`,
`custom_components/haghs/translations/ja.json`,
`custom_components/haghs/translations/pt-BR.json`,
`custom_components/haghs/panel/frontend/texts.js`, `docs/panel.md`,
`CONTRIBUTING.md`, `docs/images/panel-overview-dark.png`,
`docs/images/panel-zombies.png`, `docs/images/panel-phone.png`, `CHANGELOG.md`.

### Release v2.6.0

Stable tag `v2.6.0`, the manifest stays at 2.6.0; the release summary with upgrade notes in
`docs/changelog.md`; the heading of this section gets the release date. `ROADMAP.md` moves the
v2.6 entries from "Planned" to "Completed in v2.6". README, FAQ, configuration and card docs
describe the new panel (Today, History, All, pauses), with three new pictures taken from a test
instance with invented devices.
Files changed: `README.md`, `ROADMAP.md`, `docs/faq.md`, `docs/configuration.md`,
`docs/cards.md`, `docs/changelog.md`, `docs/images/panel-today.png` (new),
`docs/images/panel-history.png` (new), `docs/images/panel-phone.png`,
`docs/images/panel-overview-dark.png` (removed), `docs/images/panel-zombies.png` (removed),
`CHANGELOG.md`.

### Docs: stable doc audit corrections

The docs now match the code in six places: the RAM ramp, the disk thresholds and the zombie
formula in `docs/scoring.md`; an Ignore, Disable or Delete run over several rows also stops when
the calculation becomes incomplete (`docs/panel.md`); `rec_backup_unverified` adds up to two
recommendation lines (`docs/attributes.md`); the ways to switch off the Core lag (`docs/faq.md`).
The gear opens the panel's Settings only while the panel is registered (`README.md`), and the
upgrade notes name all four new stores (`docs/changelog.md`). Back on the report page leads to
All without a page to go back to, and a cause for updates leads to the updates list (`docs/panel.md`).
Files changed: `docs/scoring.md`, `docs/panel.md`, `docs/attributes.md`, `docs/faq.md`,
`README.md`, `docs/changelog.md`, `CHANGELOG.md`.

### Release v2.6.0b6

Beta tag `v2.6.0b6`, the manifest stays at 2.6.0; the release summary with
upgrade notes in `docs/changelog.md`; the heading of this section names all
six betas. `docs/panel.md` says which list pages start with a large title
named like their tab (the release doc audit found the old sentence too broad).
The summary also names #339 (the ⋯ menu on a phone), which was merged after
the first head of this branch.
Files changed: `docs/changelog.md`, `docs/panel.md`, `CHANGELOG.md`.

### Release v2.6.0b5

Beta tag `v2.6.0b5`, the manifest stays at 2.6.0; the release summary with
upgrade notes in `docs/changelog.md`; the heading of this section names all
five betas. The date of v2.6.0b1 is corrected to 2026-12-10, the day it was
published, in the heading and in `docs/changelog.md`.
Files changed: `docs/changelog.md`, `CHANGELOG.md`.

### Release v2.6.0b4

Beta tag `v2.6.0b4`, the manifest stays at 2.6.0; the release summary with
upgrade notes in `docs/changelog.md`; the heading of this section names all
four betas.
Files changed: `docs/changelog.md`, `CHANGELOG.md`.

### Release v2.6.0b3

Beta tag `v2.6.0b3`, the manifest stays at 2.6.0; the release summary with
upgrade notes in `docs/changelog.md`; the heading of this section names all
three betas.
Files changed: `docs/changelog.md`, `CHANGELOG.md`.

### Release v2.6.0b2

Beta tag `v2.6.0b2`, the manifest stays at 2.6.0; the release summary with
upgrade notes in `docs/changelog.md`; the heading of this section names both
betas.
Files changed: `docs/changelog.md`, `CHANGELOG.md`.

### Global score without a lost point

**Behaviour change:** the global score is now computed as
`(hardware × 4 + application × 6) // 10` instead of `floor(hardware × 0.4 +
application × 0.6)`. The weights stay 40/60 and the score is still rounded
down, but 0.4 and 0.6 have no exact binary value, so a few pairs came out one
point too low (hardware 3 and application 48 gave 29 instead of 30). All of
them have a hardware score of 16 or below; every other pair keeps its score.
Files changed: `custom_components/haghs/scoring.py` (new),
`custom_components/haghs/coordinator.py`, `docs/scoring.md`, `CHANGELOG.md`,
`tests/test_global_score_rounding.py` (new).

### Panel foundations (no visible change)

Groundwork for the panel of v2.6.0b2; scores, attributes, recommendations and
the options form stay as they are. The pillar formulas live in one module that
the coordinator and a new gain engine share ("what does fixing this bring":
the change of the global score, with the reason when it is 0); why an entity
is not counted is one exclusion model behind the existing ignore check; the
options form is built from one option table, which also gives the panel its
settings schema and the same checks. The coordinator keeps the facts of its
last cycle in memory (every zombie, every pending update), and the new
administrator-only WebSocket command `haghs/panel/snapshot` returns them with
the gains, the exclusions and the coverage of each check. The write layer the
panel actions will use (one runner, an action log per entry kept for 365 days
and 500 entries, removed with the entry) has no command yet. Shared test data:
JSON Schemas and payload fixtures from real coordinator runs, checked in
Python and JavaScript.
Files changed: `custom_components/haghs/__init__.py`,
`custom_components/haghs/config_flow.py`,
`custom_components/haghs/coordinator.py`,
`custom_components/haghs/exclusions.py` (new),
`custom_components/haghs/options_schema.py` (new),
`custom_components/haghs/panel/__init__.py`,
`custom_components/haghs/panel/actions.py` (new),
`custom_components/haghs/panel/api.py` (new),
`custom_components/haghs/panel/snapshot.py` (new),
`custom_components/haghs/repairs.py`, `custom_components/haghs/scoring.py`,
`script/gen_docs.py`, `requirements_test.txt`, `requirements_test_min.txt`,
`tests/fixtures/panel/schema/*.schema.json` (new),
`tests/fixtures/panel/*.json` (new payload fixtures), `tests/js/schema.mjs`
(new), `tests/js/panel-payloads.test.mjs` (new), `tests/panel_fixtures.py`
(new), `tests/test_scoring_formulas.py`, `tests/test_gain_engine.py`,
`tests/test_gain_invariant_e2e.py`, `tests/test_exclusion_model.py`,
`tests/test_options_schema.py`, `tests/test_panel_actions.py`,
`tests/test_panel_api.py`, `tests/test_panel_cycle_facts.py`,
`tests/test_panel_payloads.py`, `tests/test_panel_snapshot.py` (all new),
`CHANGELOG.md`.

### Panel shell

The frame of the panel pages of v2.6.0b2. Routes `/haghs`, `/haghs/zombies`,
`/haghs/excluded`, `/haghs/history`, `/haghs/settings` and `/haghs/export`,
one module per page; a page whose part is not shipped yet stays hidden, so
this part alone still shows the overview only. Tabs under the toolbar (on
phones a bottom bar with icon and label, clear of the home indicator), Export
and Recalculate as toolbar icons (Recalculate stays off until its command
exists). The page reads the new administrator-only subscription
`haghs/panel/subscribe` (a new revision after every result; it follows the
entry through a reload) and then the snapshot again; it shows loading,
reloading, offline, error (one translated text per error code) and
"not loaded" states. Saving options no longer blanks the open page: it keeps
the entry and its last state until the reload is done. Links into the panel
use `?entry=<id>` (the options dialog too); the older `?config_entry=` still
works, and a bare `/haghs?config_entry=<id>`, Home Assistant's gear link,
opens that entry's settings once the settings page is there. A link to an
entry that is not loaded never shows another entry. On the overview the
status word in the "needs attention" band now uses the theme's warning
colour like the gauge arc, and the pillar tiles keep "/100" on the line of
their number. All panel texts of v2.6.0b2 in English and German. Fixes from
the foundations review: gains stay off for a cycle whose zombie check waited
for the start even when Home Assistant finished starting during that cycle,
and the formula line of an incomplete result keeps the unrounded hardware
pillar. The panel section of `docs/cards.md` now has one part per package:
the shell with routes, links, errors and the WebSocket commands so far, and a
line for each part still to come. A later part whose module fails to load is
logged as an error and left out; the page and the other parts keep working.
Files changed: `custom_components/haghs/config_flow.py`,
`custom_components/haghs/coordinator.py`,
`custom_components/haghs/panel/__init__.py`,
`custom_components/haghs/panel/api.py`,
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/dom.js` (new),
`custom_components/haghs/panel/frontend/router.js` (new),
`custom_components/haghs/panel/frontend/ws.js` (new),
`custom_components/haghs/panel/frontend/pages/*.js` (new),
`custom_components/haghs/panel/frontend/styles.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/panel/frontend/view-model.js`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`, `docs/cards.md`,
`tests/test_panel_shell.py`, `tests/test_panel_shell_reload.py`,
`tests/js/shell-router.test.mjs`, `tests/js/shell-ws.test.mjs`,
`tests/js/shell-pages.test.mjs` (all new), `CHANGELOG.md`.

### Panel settings: the options in the panel

New Settings tab in the HAGHS panel (`/haghs/settings`): every option of the
options dialog, with the dialog's names and descriptions, in six sections
(Ignore, Zombies & stale, Backup, Measurement, Integrations, Panel), each with
its own address `/haghs/settings?section=<id>`; a list on the left on a
desktop, chips on a phone. Switches, choices and lists save on change, numbers
and texts on Enter or when the field is left, one change after the other;
"saved ✓" or the error shows next to the field. The conditional ignore labels
and their helper are held on the page with the "both or neither" error and
saved together once both or neither are set. HAGHS entries that are not
loaded are listed on the page and open their settings, with a note that the
entry is not loaded. Typing survives the page's live updates. Each change
is applied to the saved values when it is sent, and the page reads the saved
values again after every new result or reload of the entry, so a change made
in another tab or in the options dialog is never undone; a save refused
because of a field in another section names that field and its section with
a link. A key that is not an option is refused as `base` also when it is
empty.
Fixed: an error on the page while handling the answer to one save no longer
stops the saves after it; that save's field shows the error and the next save
runs. Fixed: a choice whose saved value is not in its list shows "Current
value: … (not in the list)" instead of silently showing the first choice, so
picking the first choice saves it.

Two new administrator-only WebSocket commands for the settings page of the
panel. `haghs/options/get` returns the options form of an entry (values,
fields, sections). `haghs/options/set` takes the changed fields, checks them
with the options flow's own form schema and the same checks as the options
flow (same error keys; a field of the wrong type or out of range is refused
as `invalid_format`), and saves nothing while anything is refused, so the
conditional ignore labels and their helper are saved together or not at
all. A valid change is stored exactly as the options flow stores it and
reloads the entry as before; every save and every refused save is written to
the panel's action log (action `options`). Emptying a field that has a
default (for example the update interval) is refused instead of silently
resetting it; fields that may be empty are cleared as before. Resending
values that do not change anything saves, logs and reloads nothing. A change
sent while the entry still reloads from the last save waits for that reload
and is refused as `busy` if the reload does not end. The settings also
work for an entry that is not loaded (setup error, setup retry, unloaded):
the options are stored as the options flow stores them and take effect at the
entry's next setup; a disabled entry has no settings, as in Home Assistant.
**Behaviour change:** while the HAGHS panel is registered, the gear of a
HAGHS entry on Settings > Devices & services opens the panel's Settings for
that entry instead of the options dialog (Home Assistant still opens the options dialog
for an entry with a setup problem, and always when the panel could not be
registered). The options flow is unchanged.
Files changed: `custom_components/haghs/panel/options_api.py` (new),
`custom_components/haghs/panel/__init__.py`,
`custom_components/haghs/panel/api.py` (docstring),
`custom_components/haghs/panel/frontend/pages/settings.js`,
`custom_components/haghs/panel/frontend/haghs-panel.js` (no "reloading"
banner for an entry that is not loaded),
`custom_components/haghs/panel/frontend/styles.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`custom_components/haghs/options_schema.py`, `docs/cards.md`,
`tests/test_panel.py`, `tests/test_panel_shell.py`,
`tests/js/shell-pages.test.mjs`, `tests/js/settings.test.mjs` (new),
`tests/js/settings-render.test.mjs` (new),
`tests/js/settings-review.test.mjs` (new),
`tests/js/settings-fix.test.mjs` (new),
`tests/js/settings-support.mjs` (new, the stand-ins the settings tests share),
`tests/test_panel_options.py` (new),
`tests/test_panel_options_flow_parity.py` (new),
`tests/test_panel_options_states.py` (new),
`tests/test_panel_options_gear.py` (new),
`tests/test_panel_options_review.py` (new), `CHANGELOG.md`.

### Panel export: report for an AI assistant and zombie CSV

The panel's Export page (download icon in the top bar) shows both files with
a preview, an anonymize switch per card (on by default), Copy (clipboard,
with a fallback where Home Assistant runs without HTTPS) and Download (file
name with the date); in the companion app Copy is the reliable way. Two new
administrator-only WebSocket commands build the files from the last complete
calculation, in Home Assistant and without any outbound call.
`haghs/export/report` returns a
markdown report (`haghs-report/1`) with fixed English headings (summary,
what moves the score, what helps most, zombies, excluded, coverage, notes for
AI, data); the history section follows with the History tab. The notes for
AI are translated (English, German; Portuguese and Japanese English for now),
and the data section is one JSON block with the scores, `score_deductions`,
gains, lists and versions. `haghs/export/zombies_csv` returns every zombie as
CSV (RFC 4180, `since` in ISO 8601, the device group's gain). Both anonymize
by default: entity IDs, names, devices, areas, integration titles, labels and
patterns become stable pseudonyms (`sensor.entity_001`, `device_001`,
`area_001`), numbered and listed in an order of their own, not the alphabet of
the real names; domains, reasons and numbers stay. A CSV text cell that would
start a formula gets an apostrophe; names in the report show as plain text.
A history that cannot be read leaves the report without its history section.
No score, attribute or option changes.
Files changed: `custom_components/haghs/panel/export.py` (new),
`custom_components/haghs/panel/frontend/pages/export.js`,
`custom_components/haghs/panel/frontend/pages/export-model.js` (new),
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json`,
`docs/cards.md`, `tests/panel_fixtures.py`,
`tests/fixtures/panel/schema/export/report.schema.json` (new),
`tests/fixtures/panel/report-sample*.md`,
`tests/fixtures/panel/zombies-sample*.csv` (new), `tests/test_panel_export.py`,
`tests/test_panel_export_fixtures.py`, `tests/js/export-model.test.mjs`,
`tests/js/export-page.test.mjs` (new), `tests/test_panel_shell.py`,
`tests/js/shell-pages.test.mjs`, `CHANGELOG.md`.

### Panel actions: recalculate, ignore, disable, undo

The first writes of the panel, all reversible and for administrators only.
Recalculate in the toolbar (at most every 10 seconds per entry); Ignore and
Disable per zombie; Undo (remove exactly that label) and Enable for the rows
of one entity in the Excluded list, also for ignores and disables made in
Home Assistant before. Each action shows a dialog with what changes, the gain
for the global score (from the score formula) and the way back, and runs only
after it is confirmed. HAGHS changes the entity's labels or its disabled state
through Home Assistant's entity registry, the same change Home Assistant's own
entity settings make; Ignore and Disable only for an entity of the current
zombie list, Undo and Enable only for a row of the Excluded list (the buttons
show on the Zombies and Excluded pages of "Panel overview and lists"); Enable is
refused while the device or the integration entry is disabled and says that Home Assistant reloads the
integration about 30 seconds later; it is offered only for entities the user
disabled. Undo names another label that still excludes the entity. Without
any ignore label, Ignore creates the label `haghs_ignore` (or reuses an
existing one of that name) and adds it to the ignore labels of the entry (as
the setup does; the entry reloads and the dialog says so). A row button stays
disabled while its dialog is open. Every confirmed
action, also a refused one, goes into the entry's action log (opening a
dialog does not), and HAGHS calculates again right after it. An action log
that loads but is not one HAGHS wrote is no longer started over in place: it
is renamed with the date and time, a warning and a HAGHS repair say so, and a
new log starts. A log that stays unreadable in place (it cannot be renamed,
it is of a newer HAGHS after a downgrade, or an I/O or permission error) is
never written into or over: every action, also Recalculate and saving the
settings, is refused with
the new error `log_unreadable` ("the action log can't be read right now")
until a new read finds it readable again; removing the entry keeps such a
file too. HAGHS's own repairs do not count in the score. A log
that is no valid JSON is still handled by Home Assistant itself (renamed to
`.corrupt.<time>`, Home Assistant's repair, which counts like any other
repair). New administrator-only WebSocket commands
`haghs/recalculate` and `haghs/action/ignore`, `unignore`, `disable`,
`enable`; the snapshot's `actions_enabled` turns on each of these five once
its own command is registered. The
shared dialog of the panel (confirmation, preview, error, destructive style
in the theme's error colour) and the row hooks the zombie and Excluded pages
use. Texts in English and German.
Files changed: `custom_components/haghs/panel/actions_api.py` (new),
`custom_components/haghs/panel/actions.py`,
`custom_components/haghs/panel/api.py`,
`custom_components/haghs/panel/__init__.py`,
`custom_components/haghs/panel/frontend/dialogs.js` (new),
`custom_components/haghs/panel/frontend/row-actions.js` (new),
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/panel/frontend/ws.js` (the code `log_unreadable`),
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`, `docs/cards.md`,
`tests/test_panel_actions_api.py`,
`tests/test_panel_actions_api_log_blocked.py`,
`tests/test_panel_action_log_unreadable.py`,
`tests/fixtures/panel/schema/actions_api/*.schema.json`,
`tests/js/actions-dialogs.test.mjs`, `tests/js/actions-row.test.mjs`,
`tests/js/actions-support.mjs` (all new), `tests/test_panel_api.py`,
`tests/test_panel_shell.py`, `tests/fixtures/panel/errors-all-codes.json`,
`tests/fixtures/panel/schema/error.schema.json`, `CHANGELOG.md`.

### Panel overview and lists

The overview gets "What helps most" (each deduction with its points, where to
fix it and its gain for the global score, "+0" with the reason, everything
together, the bonus held already) and "Coverage" (one tile per check with
what was measured, and a sentence on what is not measured and what that
means); the formula line `(96.67 × 0.4) + (84 × 0.6) → 89` moves into the
score card. With them the advisor card keeps its notes and the sensor text.
New pages: Zombies (grouped by integration, device or area or as one list,
search, the gain per group, reason and since per zombie, the neutral "can be
deleted" chip), Excluded (every exclusion with where it was set, "would
count", filters with counts, links to the device, area, integration or
setting) and History (the global score over 7 days, 30 days or a year with
the moves and their reasons; a rise by excluding is marked, a restart is no
move). The history is recorded per entry in `haghs.history.<entry_id>` (the
newest 500 moves, at most 365 days, removed with the entry) and read with the
new administrator-only command `haghs/history/list`. Buttons on the rows come
with the action parts; a part that is not shipped means no buttons. Scores,
deductions and what is counted do not change. Fixes from the shell review:
the panel commands of later parts register again after a cancelled first
setup; a page that gets no snapshot because its entry stays not loaded says
so after 60 seconds instead of loading forever; a tab click while the entry
reloads no longer ends the reload hold.
Files changed: `custom_components/haghs/panel/__init__.py`,
`custom_components/haghs/panel/history.py` (new),
`custom_components/haghs/panel/frontend/displays.js` (new),
`custom_components/haghs/panel/frontend/displays-styles.js` (new),
`custom_components/haghs/panel/frontend/history-model.js` (new),
`custom_components/haghs/panel/frontend/row-hooks.js` (new),
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/router.js`,
`custom_components/haghs/panel/frontend/ws.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/panel/frontend/pages/overview.js`,
`custom_components/haghs/panel/frontend/pages/zombies.js`,
`custom_components/haghs/panel/frontend/pages/excluded.js`,
`custom_components/haghs/panel/frontend/pages/history.js`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`, `docs/cards.md`,
`tests/panel_fixtures.py`, `tests/test_panel_export.py`,
`tests/test_panel_shell.py`, `tests/js/shell-pages.test.mjs`, the new tests
`tests/fixtures/panel/history/*.json`,
`tests/fixtures/panel/schema/history/history.schema.json`,
`tests/test_panel_history.py`, `tests/test_panel_history_api.py`,
`tests/test_panel_history_fixtures.py`, `tests/test_panel_displays.py`,
`tests/js/displays.test.mjs`, `tests/js/displays-history.test.mjs` and
`tests/js/displays-shell.test.mjs`, `CHANGELOG.md`.

### Panel: delete, install, back up

The panel's irreversible actions, administrators only, each behind a dialog
that shows what will happen: delete a zombie entity (only where Home
Assistant's own rule allows it: no state, or a restored state), delete a
device whose entities are all zombies (only when its integration allows
removing it; entities of other integrations stay and lose only the link),
install a pending update (with a backup first, ticked by default where the
update offers one; live progress; a Core update needs its own confirmation)
and start a backup with the automatic
backup settings. New WebSocket commands `haghs/action/delete_entity`,
`haghs/action/delete_device`, `haghs/action/install_update` and
`haghs/action/start_backup`; without the confirmation they only return the
preview, and a delete refuses with `changed` when the confirmed list is no
longer current. Each call goes to Home Assistant's own API (the registries as
HA's config pages use them, `update.install` and `backup.create_automatic`
with the administrator's context). The action log records what was removed;
an install or a backup stays `pending` until Home Assistant's call ends and
is finished after a restart from the update entity or Home Assistant's backup
entities. A backup is `ok` only when Home Assistant recorded a successful
automatic backup after it started and `error` only when Home Assistant
reported it as failed (its backup event); otherwise the new log result
`unknown` shows "Result unknown" with a link to the backup page, also when
the backup still ran after two hours.
An install is `error` only when Home Assistant's call failed; when the new
version does not show (within a minute, or after a restart) it is `unknown`
with a link to the updates page, and it turns `ok` once the version shows
later. An install or backup that was running when Home Assistant restarted
also ends as `unknown` when the entity it waits for does not come back (the
update entity was removed or disabled, or the backup's attempt sensor is
disabled), instead of staying `pending`.
The History page lists the actions of its range with the result `unknown`
under the moves, each with its link. While the action log cannot be read,
the four commands are refused with `log_unreadable` like every other action,
and an install or backup is not finished into it.
The snapshot offers each action only while it has a target in the last cycle,
and its zombie rows (`removable`, `device_removable`) now apply the same Home
Assistant rules the delete commands check: an entity only when no integration
provides it (no state, or a restored one), a device only when it belongs to one
integration that supports removing devices and is no composite device, and
whose enabled entities all still do not work right now (one that works again
since the last cycle keeps the device). So the menu offers exactly what the
server accepts. The delete dialog marks a disabled entity that goes with its
device as "disabled, deleted too".
Scores and their rules do not change; HAGHS counts the result from the next
cycle.
Files changed: `custom_components/haghs/panel/actions.py`,
`custom_components/haghs/panel/actions_irreversible.py` (new),
`custom_components/haghs/panel/removal.py` (new),
`custom_components/haghs/panel/api.py`,
`custom_components/haghs/panel/snapshot.py`,
`custom_components/haghs/panel/frontend/row-actions-irreversible.js` (new),
`custom_components/haghs/panel/frontend/history-model.js`,
`custom_components/haghs/panel/frontend/pages/history.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`, `docs/cards.md`,
`tests/fixtures/panel/snapshot-*.json`,
`tests/fixtures/panel/schema/actions.schema.json`, `tests/test_panel_shell.py`,
`tests/test_panel_snapshot.py`, `tests/test_panel_actions_api.py`,
`tests/js/displays.test.mjs`, `tests/js/displays-shell.test.mjs`,
`tests/test_panel_irreversible.py` (new),
`tests/test_panel_irreversible_updates.py` (new),
`tests/test_panel_irreversible_log_blocked.py` (new),
`tests/js/irreversible.test.mjs` (new), `tests/js/actions-support.mjs`,
`CHANGELOG.md`.

### The panel in the README and its own docs page

The README gets a section "The HAGHS panel" right after the introduction, with
three screenshots from a test instance, what the panel shows, what it can do
and how it keeps changes safe. The panel part of `docs/cards.md` moves to its
own page `docs/panel.md`; its introduction now names every action, including
delete, install and back up, and the notes about the page being built in parts
during the betas are gone. `docs/cards.md` keeps a pointer under its old
heading. The README no longer calls the panel read-only, and the configuration
part says that the gear of the entry opens the panel's settings. Two new FAQ
entries: what the panel is, and whether HAGHS can delete something in Home
Assistant. No change to code, score or attributes.
Files changed: `README.md`, `docs/panel.md` (new), `docs/cards.md`,
`docs/faq.md`, `docs/changelog.md`, `docs/images/panel-overview-dark.png`
(new), `docs/images/panel-zombies.png` (new), `docs/images/panel-phone.png`
(new), `tests/data/readme_sections.json`, `CHANGELOG.md`.

### Documentation follows the panel of v2.6.0b2 (doc audit before the beta)

The panel page and one option text now say what the code of v2.6.0b2 does:
"changes with load" is on every hardware row except power; the Excluded page
has one filter per group (disabled and "Integrations and Core" each gather
several kinds); the history's dotted restart line only shows when the score
settled where it was; a history file that is no valid JSON is renamed by Home
Assistant itself and the history starts again; **Install…** and **Back up
now** sit on their rows of "What helps most" (Install only for exactly one
counted update); the action log writes `error`, not "failed"; the commands
take `version` and `backup` for an install and answer `confirm_required: true`
with the preview. The help text of **Show HAGHS in the sidebar** names the
gear of the HAGHS entry instead of a link at the top of the options form, in
English and German (Japanese and Portuguese (Brazil) get the new English
text); `docs/configuration.md` is regenerated from it.
Files changed: `custom_components/haghs/strings.json`,
`custom_components/haghs/translations/en.json`,
`custom_components/haghs/translations/de.json`,
`custom_components/haghs/translations/ja.json`,
`custom_components/haghs/translations/pt-BR.json`, `docs/panel.md`,
`docs/configuration.md`, `CHANGELOG.md`.

### Release v2.6.0b1

Version 2.6.0 in the manifest (beta tag `v2.6.0b1`); the release summary with
upgrade notes in `docs/changelog.md`; the FAQ names v2.6.0 among the releases
with upgrade notes; the README section "UI Integration" names the HAGHS panel; the upgrade notes
name the points of the application score and of the total.
Files changed: `custom_components/haghs/manifest.json`, `README.md`,
`docs/changelog.md`, `docs/faq.md`, `CHANGELOG.md`.

### Documentation follows v2.6 (doc audit before the beta)

The docs and two option texts now say what the code of v2.6 does: a backup
sensor hidden only by a conditional ignore label is not read, like a missing
one, and does not confirm backups made elsewhere (options, configuration, FAQ);
a silent external backup sensor starts the 14 days only while no other source
reports a working backup; `user_confirmed`, `backup_missing_since`,
`backup_external_max_age_hours`, `rec_backup_stale` and `rec_core_lag_ignored`
name every case; Backup Health names the start delay, a built-in backup sensor
that cannot say as a cause, and ignore labels on the parent device or area; the
panel section names which rows link where, every note without points and the
sidebar item with several entries. No change to the score, the attributes or the
recommendations. Files changed: `custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`, `script/docs_attributes.py`,
`docs/attributes.md`, `docs/cards.md`, `docs/configuration.md`, `docs/faq.md`,
`docs/scoring.md`, `CHANGELOG.md`.

### Core lag follows the ignore rules (#256)

**Behaviour change:** an ignore label (on the entity, its device or its area,
conditional labels included) or an ignore pattern on the Home Assistant Core
update entity now switches Core lag off too, the same way it already removes
that entity from the pending updates. Until v2.5.0 Core lag kept its 20 points
unless the entity was disabled. So the 20 points do not vanish silently, a Core
3 or more months behind is then shown without points: the new flag
`rec_core_lag_ignored`, the recommendation "Core version is ≥3 months old; Core
lag is ignored by label or pattern (no points)", which both dashboard cards
show in the Advisor, and a note in the HAGHS panel that links to the updates
page. `score_deductions` has no `core_lag` entry then, and `rec_core_lag` stays
false. Upgrade note: the application score rises by up to 20 points (the total
by up to 12) on instances whose Core
update entity carries an ignore label or matches an ignore pattern while Core
is 3 or more months behind; remove the label or pattern to count Core lag
again. The setup and option texts for ignore labels and patterns say so in all
languages. Files changed: `custom_components/haghs/const.py`,
`custom_components/haghs/coordinator.py`, `custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/panel/frontend/view-model.js`,
`script/docs_attributes.py`, `docs/attributes.md`, `docs/cards.md`,
`docs/configuration.md`, `docs/faq.md`, `docs/scoring.md`, `tests/factories.py`,
`tests/fixtures/panel/*.json`, `tests/js/core-lag-ignored.test.mjs`,
`tests/test_core_lag_ignore_v26.py`, `tests/test_core_lag_ignore_pins.py`,
`tests/test_option_texts_core_lag_battery.py`, `tests/test_cpu_ram_source_unchanged.py`,
`tests/test_recorder_attribute_size.py`, `tests/test_score_deductions_unchanged.py`,
`tests/test_score_state_class.py`, `tests/test_update_grace_restart_pins.py`,
`tests/test_zombie_reasons.py`, `tests/test_zombie_since.py`, `CHANGELOG.md`.

### The HAGHS panel

HAGHS brings its own page at `/haghs` for administrators: the score with its
band, both pillars with what lowers them, and under "what moves the score"
every deduction and bonus from `score_deductions` with its points and a link to
the Home Assistant page where you can act. Notes that cost no points follow
without points. The page reads the score sensor and changes nothing; it is
served by Home Assistant itself, follows the light or dark theme and comes in
English and German (other languages show the panel texts in English for now). The new option
**Show HAGHS in the sidebar** (on by default) adds the sidebar item; switched
off, the page stays reachable through a link at the top of the HAGHS options.
The band colour marks the gauge arc; the status word below the score is green
when healthy and in the text colour in the attention and critical bands, so it
stays readable. The page goes when the last enabled HAGHS
entry is deleted or disabled, and comes back when an entry is enabled again.
Score, partial scores, attributes and recommendations are unchanged. Details:
[docs/panel.md](https://github.com/HA-Pulse/home-assistant-global-health-score/blob/main/docs/panel.md).
Files changed: `custom_components/haghs/__init__.py`,
`custom_components/haghs/config_flow.py`, `custom_components/haghs/const.py`,
`custom_components/haghs/manifest.json`,
`custom_components/haghs/panel/__init__.py`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/package.json`,
`custom_components/haghs/panel/frontend/styles.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/panel/frontend/view-model.js`,
`custom_components/haghs/strings.json`,
`custom_components/haghs/translations/de.json`,
`custom_components/haghs/translations/en.json`,
`custom_components/haghs/translations/ja.json`,
`custom_components/haghs/translations/pt-BR.json`, `docs/cards.md`,
`docs/configuration.md`, `tests/fixtures/panel/*.json`,
`tests/js/view-model.test.mjs`, `tests/test_panel.py`,
`tests/test_panel_js.py`, `CHANGELOG.md`. The two score deduction tests
replace sub-calculations with `return_value` instead of `lambda`, no
expected value changed: `tests/test_score_deductions.py`,
`tests/test_score_deductions_unchanged.py`.

### Backup Health: no backup detected, backups outside Home Assistant (#254)

An instance without a working backup no longer passes silently. Every state
that is not ok, stale or confirmed by the user (no source, no automatic backup
schedule, a source that cannot say) counts as "no backup detected": once it has lasted 5 minutes, HAGHS shows
a recommendation and a repair, both with the day the backup source went
silent and the day the points start, and deducts the 30 backup points 14 days
after the last ok, stale or confirmed state it saw (new attribute
`backup_missing_since`, stored per entry, so a restart, a disabled entry or a
switched-off Home Assistant neither resets nor pauses it; a new installation or the update to v2.6.0 starts with these 14
days; a stored time that cannot be read or used starts them again and raises a
repair). A working backup that shows up ends it. Backups made elsewhere count in
two ways: an **external backup sensor** in the options (a timestamp sensor or a
date-and-time helper with the time of the last backup, stale after a maximum
age of 8 days by default, 1-60 days; attributes `backup_external_last_success`,
`backup_external_age_hours`, `backup_external_max_age_hours`), or the switch
**Backups are made outside Home Assistant** (new `backup_status`
`user_confirmed`, no recommendation, no deduction, a due deduction ends at
once). A backup sensor you disabled or ignored by label or pattern, the
documented way in v2.5, counts as `user_confirmed` too, unless another source
names a cause (no schedule, a silent external backup sensor). The start delay for
backup recommendations drops from 15 to 5 minutes; a deduction that was already
due keeps counting during it. `score_deductions` names the new deduction
`backup_missing` (never together with `backup`); the panel shows "Backup source
silent since …" as its own row and, during the 14 days, as a note with the day
the points start and the way to confirm external backups; the Lite and Pro
cards show "No backup detected", or "External backup sensor silent" with a
link to the HAGHS options. Upgrade note: instances without a working
backup lose 30 application points (18 of the total) 14 days after the update
unless they confirm their
backups in the HAGHS options (external backup sensor or the switch).
Files changed:
`custom_components/haghs/__init__.py`, `custom_components/haghs/config_flow.py`,
`custom_components/haghs/const.py`, `custom_components/haghs/coordinator.py`,
`custom_components/haghs/sensor.py`, `custom_components/haghs/strings.json`,
`custom_components/haghs/translations/*.json`,
`custom_components/haghs/panel/frontend/haghs-panel.js`,
`custom_components/haghs/panel/frontend/texts.js`,
`custom_components/haghs/panel/frontend/view-model.js`, `README.md`,
`script/docs_attributes.py`, `docs/attributes.md`, `docs/configuration.md`,
`docs/scoring.md`, `docs/cards.md`, `docs/cards/lite.yaml`,
`docs/cards/pro.yaml`, `tests/factories.py`, `tests/fixtures/panel/*.json`,
`tests/js/backup-missing.test.mjs`, `tests/test_backup_health_core.py`,
`tests/test_backup_health_v26.py`, `tests/test_backup_health_v26_cards.py`,
`tests/test_cpu_ram_source_unchanged.py`, `tests/test_recommendations_i18n.py`,
`tests/test_recorder_attribute_size.py`, `tests/test_score_deductions_unchanged.py`,
`tests/test_score_state_class.py`, `tests/test_update_grace_restart_pins.py`,
`tests/test_zombie_reasons.py`, `tests/test_zombie_since.py`, `CHANGELOG.md`.

### Score deductions as an attribute

New sensor attribute `score_deductions`: what moved each pillar away from 100,
one entry per source with its points (deduction negative, bonus positive) and,
where there is one, the number behind them. Hardware lists each measured
component's share of the average, the power deduction and the floor at 0;
application lists zombies, integration health, backup, updates (with the
35-point cap), Core lag, database, repairs, stale reporting, the Config-Audit
bonus and what the formula adjusted (cap at 100, hard cap at 99, floor at 0).
100 plus the points of a pillar gives the application score exactly and the
hardware score before its decimals are dropped, within the rounding of each
entry to one decimal. Built from the values the
score is calculated with: score, partial scores, the other attributes and the
recommendations stay the same. The list is small and stays in the recorder
history. The dashboard cards are unchanged. Files changed:
`custom_components/haghs/const.py`, `custom_components/haghs/coordinator.py`,
`custom_components/haghs/sensor.py`, `script/docs_attributes.py`,
`docs/attributes.md`, `docs/scoring.md`, `tests/factories.py`,
`tests/test_score_deductions.py`, `tests/test_score_deductions_unchanged.py`,
`tests/data/score_deductions_dev.json`, `tests/test_cpu_ram_source_unchanged.py`,
`tests/test_update_grace_restart_pins.py`, `tests/test_recorder_attribute_size.py`,
`tests/test_score_state_class.py`, `tests/test_zombie_reasons.py`,
`tests/test_zombie_since.py`, `CHANGELOG.md`.

### Roadmap: v2.6 issues

The roadmap lists the issues of the v2.6 milestone: Backup Health when no
backup is detected (#254), the question whether ignore rules on the Core
update entity switch off Core lag (#256), score deductions as an attribute
(#266) and the HAGHS panel (#267). Documentation only. Files changed:
`ROADMAP.md`, `CHANGELOG.md`.

### Code cleanup before v2.6

Internal refactoring ahead of the Backup Health work (#254). Each HAGHS entry
now keeps its coordinator on the config entry (`entry.runtime_data`) instead of
in `hass.data`; the boot time and the update first-seen records that must
outlive a reload stay in `hass.data`. The dead and empty device checks return a
small frozen dataclass (names, count, ids) instead of a tuple subclass. Which
pillar fell back to its neutral result is reset in one place per update and
read through two helpers. No behavior change: score, partial scores,
attributes and recommendations stay the same. Files changed:
`custom_components/haghs/__init__.py`, `custom_components/haghs/sensor.py`,
`custom_components/haghs/coordinator.py`, `tests/factories.py`,
`tests/test_child_device_via_warning.py`, `tests/test_child_devices_empty.py`,
`tests/test_child_devices_ignore.py`, `tests/test_dead_devices.py`,
`tests/test_device_ids_for_cards.py`, `tests/test_device_registry_iteration.py`,
`tests/test_empty_devices.py`, `tests/test_empty_devices_child_parents.py`,
`tests/test_repair_optional_sensors.py`, `tests/test_runtime_data.py`,
`tests/test_pillar_fallback_state.py`, `tests/test_device_list.py`,
`CHANGELOG.md`.

### Release notes workflow

The release notes workflow no longer runs when a release is edited (#262).
Files changed: `.github/workflows/release-notes.yml`.

## v2.5.0 - 2026-12-03

All changes on the `dev` branch after the v2.4.2 release.

### One changelog file

All changes now live in one file, `CHANGELOG.md` in the repository root, newest
release first. It holds the entries of the former `v2.5.0_CHANGELOG.md`,
`v2.4.0_CHANGELOG.md` and `v2.3_CHANGELOG.md` with their text unchanged (the
file titles and intro lines became version headings, and the headings below
them moved one level down); the three files are removed. Older entries keep the file names of their time in their "Files
changed" lists. New entries go into an `Unreleased` section at the top of
`CHANGELOG.md`. The version is 2.5.0. No behavior change. Files changed:
`CHANGELOG.md` (new), `v2.5.0_CHANGELOG.md`, `v2.4.0_CHANGELOG.md`,
`v2.3_CHANGELOG.md` (removed), `custom_components/haghs/manifest.json`,
`README.md`, `ROADMAP.md`, `CONTRIBUTING.md`, `RELEASING.md`,
`docs/changelog.md`, `docs/faq.md`, `docs/cards.md`.

### Card links on Home Assistant 2026.6; beta steps for HACS

`docs/cards.md` names what the browser check before each release found: on
Home Assistant 2026.9 to 2026.12 a link to a single entity opens its more-info
dialog; on 2026.6, the oldest supported version, the same link opens the entity list
without the dialog; 2026.7 and 2026.8 were not checked. The beta steps in
`RELEASING.md` name HACS for Home Assistant 2026.6 to 2026.10. No behavior
change. Files changed: `docs/cards.md`, `RELEASING.md`.

### Japanese wording (#252)

Five Japanese texts read more naturally and use the same terms as the rest of
`ja.json`: 未報告判定 for stale reporting, バックアップヘルス for Backup Health,
the menu path in quotes, and a clearer backup notice when no successful
automatic backup is known. Keys and placeholders are unchanged. Thanks to
@rogervokma-stack. Files changed: `custom_components/haghs/translations/ja.json`.

### Option texts: Core lag and the battery grace period

The ignore labels and ignore patterns texts (setup and options) and the
battery grace text now describe what HAGHS does, in every language. Ignore
labels and patterns remove update entities from the update penalty, but Core
lag (Core 3 or more months behind the latest release) still counts, because
HAGHS reads it from the Core update entity without the ignore check; only
disabling that entity switches it off. The texts, the FAQ and the
configuration page now say so, and tests pin this behaviour (issue #256 asks
whether it should change). A battery grace period below the regular grace
makes battery-class entities count as zombies sooner than other entities; the
option text and the roadmap no longer say it switches the extension off, and
the text names the regular grace period instead of a fixed 5 minutes. Text
only, no behavior change. Files changed:
`custom_components/haghs/strings.json`, `translations/en.json`, `de.json`,
`pt-BR.json`, `ja.json`, `docs/configuration.md` (generated table and the
pattern section), `docs/faq.md`, `ROADMAP.md`,
`tests/test_option_texts_core_lag_battery.py`,
`tests/test_core_lag_ignore_pins.py`, `v2.5.0_CHANGELOG.md`.

### Documentation audit before v2.5.0

A complete check of the README and every docs page against the code found
outdated or wrong statements; they are corrected. The manual installation
extracts `haghs.zip` into `<config>/custom_components/` (the zip contains the
`haghs` folder; the old text said to drop it into `custom_components/haghs/`).
The README and the setup steps name the minimum Home Assistant 2026.6 and HACS
for 2026.6 to 2026.10. The penalty tier tables have no gaps between tiers.
Core lag counts even when the Core update entity carries an ignore label
(disabling the entity turns it off), and the docs now say so. Dead and empty
devices name all ignore rules that apply (device, parent device, effective
area; composite and split devices are skipped). The pending-updates example
shows a real update entity name. The calculation-failure note matches the
cards since the Lite fix. System Monitor is needed only without PSI. The
automation examples use the current `triggers:`/`actions:` syntax. No behavior
change. Files changed: `README.md`, `docs/scoring.md`,
`docs/configuration.md`, `docs/attributes.md`, `script/docs_attributes.py`,
`v2.5.0_CHANGELOG.md`.

### Pro card section titles without emoji

The Pro card's section titles are plain text now: "Advisor", "Repairs &
Integrations", "Updates & Maintenance", "Stale Reporting" and "Zombie
Entities" lost their leading emoji ("Score Breakdown" had none). The emojis on
the smaller lines inside the sections stay. To update, copy the new
`docs/cards/pro.yaml` into your dashboard; the header still reads "HAGHS Pro
v1.4". The Pro screenshot shows the new titles. Files changed:
`docs/cards/pro.yaml`, `docs/images/dashboard-pro.png`, `docs/cards.md`,
`README.md` (image height), `tests/test_pro_card_titles.py`,
`v2.5.0_CHANGELOG.md`.

### Lite card no longer repeats its status notices in the advisor list

The Lite card showed three notices twice: "CPU/RAM not measured" (📊) and a
failed pillar or a failed update cycle (⚠️) appeared as a status line under
the scores and again as a recommendation in the advisor list. The status lines
stay where they are, so these warnings remain directly under the scores; the
advisor list now hides the matching recommendation. The status lines are in
English like the rest of the Lite card; the translated wording of these three
notices is still in the sensor's `recommendations` attribute and on the Pro
card. Other recommendations, such as low disk space or under-voltage, still
show; after a failed update cycle only the ⚠️ lines are hidden. The "Metric
source" line keeps naming the CPU/RAM source. The filter relies on HAGHS'
order of the recommendations (the failed-pillar notice comes last); a test
pins that order. The Pro card is unchanged. To update, copy the new
`docs/cards/lite.yaml` into your dashboard; the header still reads
"HAGHS Lite v1.4". Files changed: `docs/cards/lite.yaml`,
`tests/test_cpu_ram_source_cards.py`, `tests/test_pillar_fallback_cards.py`,
`tests/test_lite_card_no_duplicate_notices.py`, `v2.5.0_CHANGELOG.md`.

### Clearer wording for child devices; documentation audit before v2.5.0

Two sentences about child devices (#219) said too little or could be misread:
`docs/scoring.md` (Empty Devices) now says that for a child device the
ignore labels of its parent and of its effective area (its own, otherwise the
parent's) apply, and the `empty_device_count` row in `docs/attributes.md`
says that parents of child devices are skipped while the child devices
themselves are counted. Both now name the facts checked for a child device
(disabled, parent disabled, own config entries present and loaded);
`docs/faq.md` adds the area rule, and a code comment and a test docstring
name Home Assistant 2026.11 instead of 2026.9.

Documentation audit before v2.5.0 (wording only, no behavior change):
- The setup and options texts for **Ignore labels** and **Ignore entity-id
  patterns** now list everything they exclude (zombies, updates, stale
  reporting, empty devices, Backup Health; a dead device once all of its
  monitored entities are ignored; labels also on areas and parent devices; a
  pattern is the only way to switch off the add-on's
  `binary_sensor.backups_stale`), in all translations; the **Conditional
  ignore labels** text names areas too; the setup text no longer speaks of
  "the two fields below" (only the storage type is required). The Empty
  Devices texts say that a device needs at least one config entry, all
  loaded.
- `docs/configuration.md` names the minimum Home Assistant 2026.6 and that
  `?` matches exactly one character; `docs/faq.md` names config entry
  versions 3.0–3.4 as migrated; two attribute rows are more precise
  (`zombie_count_per_reason` when the reason check fails, `backup_status`
  `no_source`); `ROADMAP.md` lists the Japanese translation (#224) and the
  score statistics (#248) under v2.5; two notes in this changelog are
  corrected (the per-entry store copy path, the superseded backup note).

Files changed: `custom_components/haghs/coordinator.py` (comment only),
`custom_components/haghs/strings.json`, `translations/en.json`, `de.json`,
`pt-BR.json`, `ja.json`, `docs/scoring.md`, `docs/faq.md`,
`docs/configuration.md`, `docs/attributes.md`, `script/docs_attributes.py`,
`ROADMAP.md`, `tests/test_recommendations_i18n.py` (the pinned setup text),
`tests/test_empty_devices_child_parents.py` (docstring only),
`v2.5.0_CHANGELOG.md`.

### Backup Health from Home Assistant's built-in backups (#218)

Behavior change. Backup Health now also reads the automatic backups of Home
Assistant's built-in backup integration, not only the Google Drive Backup
add-on's `binary_sensor.backups_stale`. HAGHS finds the integration's sensors
in the entity registry, so translated or renamed entity ids still work.

- **Stale after 8 days.** While a schedule is set, an automatic backup is
  stale when the last successful one is older than 8 days
  (`backup_max_age_hours`). Example: a weekly backup that fails once is stale
  from day 9 until the next successful run. Home Assistant's backup sensors do
  not expose the schedule's interval, so daily schedules use the same 8 days,
  and a schedule turned back on after a long pause counts the old backup until
  its first run.
- **30 points once.** A stale backup from either source costs 30 points once,
  also when both report it. A failed automatic backup still raises Home
  Assistant's own repair, which counts under Repairs.
- **No deduction without a schedule.** Without scheduled automatic backups,
  while no successful one is known, or while the backup sensors are
  unavailable, HAGHS only adds a recommendation ("💾 Backups: No automatic
  backup schedule is set up in Home Assistant." or "💾 Backups: Home Assistant
  reports no successful automatic backup (none yet, or the backup sensors are
  unavailable).") and the flag `rec_backup_unverified`; the
  Lite and Pro cards show it with a link to the backup settings. With a
  working add-on, and in the first 15 minutes after a start, this hint is left
  out. HAGHS reads two backup sensors (last success, next scheduled run); if
  one is disabled or ignored, the check is off. If you back up
  another way, an ignore label (or pattern) on the Backup device or one of
  its sensors switches it off. The add-on's sensor has no entity registry
  entry, so only an ignore pattern (for example `binary_sensor.backups_stale`)
  switches it off; before, it was always read.
- **Who loses points after the update:** anyone whose scheduled automatic
  backups in Home Assistant are overdue as described above (30 points), also
  with the add-on installed; ignore the Backup device to switch that off.
- **New attributes:** `backup_source` (`addon`, `core`, `both`, `none`),
  `backup_status` (`ok`, `stale`, `not_configured`, `unknown`, `no_source`;
  `unavailable` in the calculation fallback),
  `backup_last_success`, `backup_age_hours` (both not in the recorder
  history) and `backup_max_age_hours`.

Two new texts in all translations (en, de, pt-BR, ja). Files changed:
`custom_components/haghs/const.py`, `coordinator.py`, `sensor.py`,
`strings.json`, `translations/en.json`, `de.json`, `pt-BR.json`, `ja.json`,
`docs/cards/lite.yaml`, `docs/cards/pro.yaml`, `docs/cards.md`, `README.md`,
`docs/scoring.md`, `docs/attributes.md`, `script/docs_attributes.py`,
`tests/factories.py`, `tests/test_backup_health_core.py`,
`tests/test_backup_health_cards.py`, `tests/test_cpu_ram_source_unchanged.py`,
`tests/test_zombie_reasons.py`, `tests/test_zombie_since.py`,
`tests/test_recorder_attribute_size.py`, `tests/test_score_state_class.py`,
`tests/test_update_grace_restart_pins.py`, `v2.5.0_CHANGELOG.md`.

### Long-term statistics for the score

Behavior change. The score sensor `sensor.system_ha_global_health_score` now
has `state_class: measurement`, so Home Assistant keeps long-term statistics
(mean, minimum and maximum per 5 minutes and per hour) for it, beyond the
recorder history. Example: a statistics graph card can show the score over
the last months; before, the history ended after the recorder's keep days
(10 by default). The statistics start with the update; older values are not
back-filled. The entity shows `state_class: measurement` among its state
attributes. No change to the score, the unit or any HAGHS attribute. Files
changed: `custom_components/haghs/sensor.py`, `docs/attributes.md`,
`tests/test_score_state_class.py`, `v2.5.0_CHANGELOG.md`.

### HAGHS's own repairs never stop the update; several entries keep separate state (#217)

- **A failing repair no longer stops the update.** HAGHS keeps its "CPU and
  RAM are not measured" repair in step in every update. If Home Assistant's
  issue registry fails there, HAGHS now logs one warning per failure streak,
  calculates score and attributes as usual and tries again in the next
  update; before, the whole update failed and the last result stayed. The
  same applies to the repair about unreadable stored update times.
- **Several HAGHS entries no longer interfere.** Each entry has its own
  repairs (`fallback_missing_<entry id>`, `update_first_seen_unreadable_<entry
  id>`) and its own record of when pending updates were first seen (stored as
  `haghs.update_first_seen.<entry id>`). Before, one entry could remove the
  other entry's repair, and an ignore label in one entry restarted the 7-day
  update grace of the other.
- **Updating keeps every running 7-day window.** When an existing entry is
  updated (config entry version 3.5), HAGHS copies the shared store of HAGHS
  2.4 into the entry's own store once; the old file stays untouched, and
  entries added later start empty. If the old file cannot be read, HAGHS
  warns and raises its "could not read its stored update times" repair. An
  old shared CPU/RAM repair is replaced by the entry's own. Removing a HAGHS
  entry removes its repairs.

No change to scores, attributes or repair texts. Files changed:
`custom_components/haghs/__init__.py`, `const.py`, `coordinator.py`,
`repairs.py`, `tests/factories.py`, `tests/test_repair_sync_guarded.py`,
`tests/test_entries_separate_state.py`, `tests/test_repairs_pillar.py`,
`tests/test_repair_optional_sensors.py`, `tests/test_setup_fallback.py`,
`tests/test_cpu_ram_source_update.py`, `tests/test_update_first_seen_unreadable.py`,
`tests/test_update_grace_restart.py`, `tests/test_update_grace_restart_pins.py`,
`tests/test_updates.py`, `tests/test_child_devices_ignore.py`,
`v2.5.0_CHANGELOG.md`.

### Full support for child devices (#219)

Home Assistant 2026.11 can split a device into child devices, one per part
(for example each socket of a power strip). HAGHS now treats them as devices
of their own:

- **Empty child devices are reported.** A child device without any entity is
  listed in `empty_devices` / `empty_device_ids` and counted in
  `empty_device_count`, under the same rules as other devices (not disabled,
  config entry loaded, not ignored); a child of a disabled parent is skipped.
  The parent itself is still never reported. Informational, no score impact.
- **Dead child devices** were already reported by their own name; tests now
  cover it.
- **Behavior change: an ignore label on a parent device covers its child
  devices.** Entities on the child devices are excluded from zombie
  detection, update penalties, stale watch labels and the dead and empty
  device checks, exactly like entities on the labeled device itself. Example:
  a power strip labeled `haghs_ignore` with a socket child device whose switch
  has been unavailable for an hour: before, the switch counted as a zombie and
  could cost points; now it is ignored, so the score can rise. Labels on the
  parent's area already applied to child entities through Home Assistant's
  area inheritance.

Home Assistant 2026.6 to 2026.10 has no child devices; nothing changes there.
Files changed: `custom_components/haghs/coordinator.py`,
`tests/test_child_devices_empty.py`, `tests/test_child_devices_ignore.py`,
`tests/test_empty_devices_child_parents.py`, `docs/scoring.md`,
`docs/attributes.md`, `script/docs_attributes.py`, `docs/faq.md`,
`docs/configuration.md`, `v2.5.0_CHANGELOG.md`.

### No warning about child devices' `via_device_id` (#214)

Since Home Assistant 2026.11, HAGHS logged "accesses ChildDeviceEntry.via_device_id,
which does not exist on child devices" once after every restart; the access would
stop working in Home Assistant 2027.9.0. The empty-device check now reads child
devices only through their `parent_device_id`, as Home Assistant intends; a child
device never has a via device, so the result is unchanged. No change to scores or
attributes. Files changed: `custom_components/haghs/coordinator.py`,
`tests/test_child_device_via_warning.py`,
`tests/test_empty_devices_child_parents.py`, `v2.5.0_CHANGELOG.md`.

### Code cleanup from SonarCloud findings

The config and options flow build their form with `_flow_schema()`, which
takes no PSI parameter any more: since 2.4 the form is the same with and
without PSI, and the flow step decides whether System Monitor's sensors are
suggested. The docstring now says so. One test patches the PSI read with
`return_value` instead of a lambda, and two code comments no longer name
Home Assistant 2024.10. No behavior change. Files changed:
`custom_components/haghs/config_flow.py`, `coordinator.py`, `repairs.py`,
`tests/test_cpu_ram_source_update.py`, `v2.5.0_CHANGELOG.md`.

Two more findings from the Backup Health change: the attribute table's
source names the type `int/null` once as a constant instead of three times,
and one Backup Health test puts its actual tuple into a named value before
comparing it. The order of that comparison was already right; SonarCloud read
the tuple on the left as the expected value. The generated docs and every test
assertion stay the same; the docs test keeps its own `int/null` spelling, so it
still checks the published type name. Files changed:
`script/docs_attributes.py`, `tests/test_backup_health_core.py`,
`v2.5.0_CHANGELOG.md`.

### Minimum Home Assistant 2026.6.0, tested in CI (#237)

Behavior change for installation and updates. HAGHS now needs Home Assistant
2026.6.0 or newer (`hacs.json`; before: 2024.10.0). Installations on an older
Home Assistant stay on HAGHS 2.4.2: HACS does not offer this version there, and
the installed version keeps working. The test suite now runs on the current
Home Assistant and on 2026.6.0 (`requirements_test_min.txt`, used by a separate
CI job); tests that need child devices (Home Assistant 2026.11) are skipped on
2026.6 with that reason. No change to scores or attributes. Files changed:
`hacs.json`, `requirements_test_min.txt`, `docs/cards.md`, `tests/conftest.py`,
`tests/factories.py`, `tests/test_min_ha_version.py`, `tests/test_empty_devices.py`,
`tests/test_empty_devices_child_parents.py`, `tests/test_recorder_attribute_size.py`,
`tests/test_repairs_fix_flow.py`, `tests/test_update_first_seen_unreadable.py`,
`tests/test_zombie_reasons.py`, `tests/test_zombie_reasons_recorder.py`,
`tests/test_zombie_since.py`, `v2.5.0_CHANGELOG.md`.

### psutil declared in the manifest (#238)

`manifest.json` lists `psutil>=5.9.0` as a requirement. HAGHS uses psutil for
disk usage; Home Assistant already installs psutil, so nothing is installed or
changed. Only a lower bound is given, never an exact version, so the psutil
version Home Assistant's own integrations use stays as it is. Files changed:
`custom_components/haghs/manifest.json`, `tests/test_manifest_requirements.py`,
`v2.5.0_CHANGELOG.md`.

### Recorder read through Home Assistant's helper (#236)

The config audit reads the recorder settings (keep days, entity filter)
through `homeassistant.helpers.recorder.get_instance()` instead of an internal
`hass.data` key. Without a recorder the audit behaves as before (no recorder
bonus) and logs one debug line. No change to scores or attributes. Files
changed: `custom_components/haghs/coordinator.py`,
`tests/test_recorder_get_instance.py`, `v2.5.0_CHANGELOG.md`.

### Repair confirmation never fails; type findings cleared

A HAGHS repair whose id this version does not know (for example one left by
another HAGHS version) can now always be confirmed and removed; before, opening
it failed. The "CPU and RAM are not measured" repair without stored entry data
now ends with "The HAGHS configuration entry no longer exists." instead of an
error. Type hints in the integration code are corrected so pyright (with the
project settings) reports no errors; six checks that do not fit Home Assistant's
types are ignored line by line with the rule name and a reason. No change to
scores, attributes or options. Files changed: `custom_components/haghs/repairs.py`,
`coordinator.py`, `config_flow.py`, `sensor.py`, `tests/test_repairs_fix_flow.py`,
`v2.5.0_CHANGELOG.md`.

### Developer tooling: pyright settings

`pyproject.toml` gets a `[tool.pyright]` section (Python 3.12 as Ruff's
target, `standard` checking, the local `.venv` for Home Assistant), so editors
and language servers that use pyright check `custom_components/` with the
project's settings (`tests/` is left out for now). No behavior change and no
new CI check; type hints are still checked in review. Files changed: `pyproject.toml`,
`v2.5.0_CHANGELOG.md`.

### An unreadable update-times store stays visible

Behavior change. If HAGHS cannot read the stored times when it first saw each
pending update (for example a file it has no permission to read, or a file
written by a newer HAGHS version after a downgrade), it no longer only writes
a debug line. It keeps a copy of the file next to it
(`.storage/haghs.update_first_seen.<entry id>.unreadable.<UTC time>` since #217;
for the shared HAGHS 2.4 store during the update
`.storage/haghs.update_first_seen.unreadable.<UTC time>`), logs one warning
with the traceback, and raises a HAGHS repair "HAGHS could not read its stored
update times" that names the copy; confirming the repair removes it. As
before, pending updates then count from that moment, so for up to 7 days they
do not lower the score. If no copy can be kept, the repair says so and HAGHS
does not save the file in that Home Assistant run, so it is never overwritten;
the warning then names why the copy failed, with the traceback of the copy
error and of the read error. The repair is HAGHS's own and does not count in the score. A file with broken
JSON is still handled by Home Assistant itself (it keeps a `.corrupt` copy and
raises its own repair). Files changed: `custom_components/haghs/const.py`,
`coordinator.py`, `repairs.py`, `strings.json`, `translations/en.json`,
`de.json`, `pt-BR.json`, `docs/faq.md`, `tests/test_update_grace_restart.py`,
`tests/test_update_first_seen_unreadable.py`, `v2.5.0_CHANGELOG.md`.

### Japanese translation (#224)

`translations/ja.json` translates every string of `translations/en.json` into
Japanese, with the same keys and placeholders as English. Other languages keep
English as the fallback. No code or score change. Files changed:
`custom_components/haghs/translations/ja.json`, `docs/scoring.md`,
`v2.5.0_CHANGELOG.md`.

## Documentation between v2.4.2 and v2.5.0 (published on main before the release)

### Roadmap: three more v2.5 issues

`ROADMAP.md` lists #236 (recorder through Home Assistant's helper), #237
(minimum Home Assistant 2026.6.0, tested in CI) and #238 (psutil declared in
the manifest) under "Planned" > v2.5. No behavior change. Files changed:
`ROADMAP.md`, `v2.5.0_CHANGELOG.md`.

### Guidelines aligned with code and CI

`DEVELOPMENT_GUIDELINES.md` describes what code and CI do: type hints are
checked in review, not by CI; blocking file and system calls run through
`hass.async_add_executor_job` instead of async I/O libraries; the German and
Brazilian Portuguese translations must contain every key; a new
compatibility rule names the minimum Home Assistant version from `hacs.json`
and the Python target from `pyproject.toml`; error handling describes
`_safe_calc`, `pillar_fallback_count` and the kept last result (#103);
testing names the CI coverage limits (90 % for the integration, 80 % for
`coordinator.py`). `HAGHS_PHILOSOPHY.md` states that correctness beats
simplicity when in doubt. No behavior change. Files changed:
`DEVELOPMENT_GUIDELINES.md`, `HAGHS_PHILOSOPHY.md`, `v2.5.0_CHANGELOG.md`.

### PR template matches CONTRIBUTING and CI

The checklist names all three translation files, both Ruff commands, the
coverage limits and the docs update, and says that `Fixes #` closes the
issue with the release. No behavior change. Files changed:
`.github/pull_request_template.md`, `v2.5.0_CHANGELOG.md`.

### README names the active changelog

The README's changelog line names `v2.5.0_CHANGELOG.md` as the active
changelog, followed by `v2.4.0_CHANGELOG.md` and `v2.3_CHANGELOG.md`. No
behavior change. Files changed: `README.md`, `v2.5.0_CHANGELOG.md`.

### CONTRIBUTING and changelog aligned with the repo and CI

The documentation-only entries since v2.4.2 move from `v2.4.0_CHANGELOG.md`
to this file; new changelog files are named `vX.Y.Z_CHANGELOG.md`, and
CONTRIBUTING points to the newest one. CONTRIBUTING now states what CI and
tests check: `ruff check .` and `ruff format --check .`, 90 % coverage for
the integration and 80 % for `coordinator.py` (both commands under "Run
locally"), Python 3.14, the German and Brazilian Portuguese translation
rules, type hints checked in review, and SonarCloud as informational. No
behavior change. Files changed: `CONTRIBUTING.md`, `docs/changelog.md`,
`v2.4.0_CHANGELOG.md`, `v2.5.0_CHANGELOG.md`.

### Release badge color

The release badge at the top of the README uses the same color as the
website badge (`10B981` instead of `green`). No behavior change. Files
changed: `README.md`, `v2.4.0_CHANGELOG.md`.

### Roadmap: v2.5 issues

`ROADMAP.md` lists the v2.5 issues #217 (repair sync), #218 (Backup Health
from the built-in backup integration) and #219 (child devices) under
"Planned". No behavior change. Files changed: `ROADMAP.md`,
`v2.4.0_CHANGELOG.md`.

### Roadmap shows what is decided

`ROADMAP.md` lists under "Planned" what is committed for the next versions
(v2.5: #214; v3.0: #139, #140, #141) and links to the milestones, which show
the live state between releases. The repairs severity idea moves to "Not
scheduled yet". `CLAUDE.md`, `RELEASING.md` and `CONTRIBUTING.md` describe
how the roadmap is kept current and how documentation changes reach `main`.
No behavior change. Files changed: `ROADMAP.md`, `CLAUDE.md`,
`RELEASING.md`, `CONTRIBUTING.md`, `v2.4.0_CHANGELOG.md`.

### Unused issue-labeling command removed

`.claude/commands/label-issue.md` called a labeling script that was removed
together with the issue triage workflow, so the command no longer worked and
nothing referenced it. It is deleted. No behavior change. Files changed:
`.claude/commands/label-issue.md` (deleted), `v2.4.0_CHANGELOG.md`.

### FAQ: finding and removing empty devices

New FAQ entry "How do I find and remove empty devices?": a template that lists
`empty_devices` with links from `empty_device_ids`, the Pro card, deleting
through the device page (only where the integration supports it) or in the
integration, and the `haghs_ignore` label to keep a device. No behavior change.
Files changed: `docs/faq.md`, `v2.4.0_CHANGELOG.md`.

### Website link in the README

A "Website - hapulse.dev" badge follows the Buy Me a Coffee badge, and the
Abstract ends with "More at hapulse.dev", both linking to https://hapulse.dev.
No behavior change. Files changed: `README.md`, `v2.4.0_CHANGELOG.md`.

### Installs badge explained in the FAQ

Problem: the "Tracked Installs" badge showed only Home Assistant's opt-in
analytics without saying so. Fix: the badge reads "Installs (opt-in
analytics)" and links to the new FAQ entry "How many people use HAGHS?",
which names the source and Home Assistant's own estimate of how many
installations are not counted. Every FAQ question is now a heading, so each
answer has its own link; one question loses its em dash. No behavior change.
Files changed: `README.md`, `docs/faq.md`, `v2.4.0_CHANGELOG.md`.

### Backup source named

Problem: the docs did not say where the backup deduction comes from. Fix:
`docs/scoring.md` and the README scoring table name
`binary_sensor.backups_stale` of the Google Drive Backup add-on; without it
there was no backup check (superseded in this release by Backup Health from
Home Assistant's built-in backups, #218, above). No behavior change. Files changed: `README.md`,
`docs/scoring.md`, `v2.4.0_CHANGELOG.md`.

### Local Claude Code settings ignored

`.claude/settings.local.json` is added to `.gitignore`, so local tool
settings are never committed. No behavior change. Files changed:
`.gitignore`, `v2.4.0_CHANGELOG.md`.

## v2.4.2 (documentation and test tooling only, 2026-11-10)

### CONTRIBUTING without em dashes

The nine em dashes in `CONTRIBUTING.md` are replaced by a colon, a semicolon
or a full stop, as #136 did for the user-facing texts. Wording otherwise
unchanged. Files changed: `CONTRIBUTING.md`, `v2.4.0_CHANGELOG.md`.

### README badge "Marketplace | HACS – Default"

The "HACS Default" badge at the top of the README names both ways now
("Marketplace | HACS – Default") and links to the installation steps in the
README instead of the HACS project. Files changed: `README.md`,
`v2.4.0_CHANGELOG.md`.

### Use the Core-maintained Home Assistant test harness (#192, #200)

Replace `pytest-homeassistant-custom-component` with `pytest-homeassistant`
to follow the test fixtures maintained with Home Assistant Core. Update
`requirements_test.txt`, the pytest settings in `pyproject.toml`, and helper
imports under `tests/`. The shared fixture in `tests/conftest.py` provides an
existing temporary config directory for file-based checks. This changes
development dependencies only; integration
behavior and the supported Python version remain unchanged.
Contributed by @balloob (#192), merged via #200. The tests now run against Home Assistant
2026.11.0, which `pytest-homeassistant` pins.

**Files changed:** `requirements_test.txt`, `pyproject.toml`,
`tests/conftest.py`, the helper imports in 30 files under `tests/`,
`v2.4.0_CHANGELOG.md`.

## v2.4.1 (documentation only, 2026-11-10)

### Shorter README, word budget

**Problem:** Since Home Assistant 2026.11 the Marketplace shows the README of
the installed or latest released version on the repository page. With 4 095
words, the scoring details, the attribute table and 17 FAQ entries made it
hard to read there.

**Change:** The README keeps a short version of each section (about 1 700
words): Pillar 1 as a summary, Pillar 2 as a table, the five most asked
questions and one short sentence per attribute. The full text moved word for
word to the new pages `docs/scoring.md` (both pillars) and `docs/faq.md` (all
questions); `docs/attributes.md` and `docs/configuration.md` already carried
the rest. New rule in `CONTRIBUTING.md`, checked by
`tests/test_docs_layout.py`: at most 2 000 words, no paragraph, list item or
table cell over 80 words, README attribute rows with name and type of the full
row and one sentence of at most 20 words. No integration code or behavior
change.

**Files changed:**
- `README.md`, `docs/scoring.md` (new), `docs/faq.md` (new)
- `CONTRIBUTING.md`, `tests/test_docs_layout.py`, `tests/data/readme_sections.json`
- `v2.4.0_CHANGELOG.md`

## v2.4.0 - 2026-11-10

All changes on the `dev` branch after the v2.3.0 release. The fixes
previously collected in the v2.3.1 changelog are included here; v2.3.1 was
never released separately.

### Behavior changes

- **The 7-day update grace survives Home Assistant restarts:** Previously the
  time HAGHS first saw a pending update lived only in memory, so the 7 days
  started again after every restart, and an installation restarted at least
  weekly never got the update penalty or `rec_updates_pending`. Now the first
  sighting of each pending update is kept in `.storage/haghs.update_first_seen`
  together with the offered version (`latest_version`): the 7 days count across
  restarts and reloads, and a newer offered version starts its own 7 days.
  Entries of installed, ignored or vanished updates are removed in the next
  cycle; an update entity that is not ready yet after a restart (registered
  but without a state, unavailable or unknown) keeps its stored time; it is written only when an
  entry changes. On the first start after updating HAGHS there is no stored
  time yet, so "now" is the first sighting for every pending update: no
  immediate penalty, the first 7 days count from the update. Invalid stored
  entries are skipped (one DEBUG line). Score effect: unchanged for
  installations that restart less often than weekly; installations restarted
  more often get 5 points per update pending for at least 7 days (capped at
  35 together with the core lag) and the recommendation, as documented.
  Files changed: `custom_components/haghs/const.py`,
  `custom_components/haghs/coordinator.py`, `README.md`, `docs/attributes.md`,
  `docs/changelog.md`, `tests/test_update_grace_restart.py` and
  `tests/test_update_grace_restart_pins.py` with `tests/data/update_grace_dev.json`
  (new).
- **Config-Audit purge bonus only for a short recorder retention:** Previously
  the +5 for "purge days configured" was given whenever the recorder reported a
  retention, and Home Assistant always does (`purge_keep_days` defaults to 10),
  so every installation earned it and the purge half of `rec_config_audit`
  could never appear. Now the +5 is given when the recorder keeps at most 10
  days (Home Assistant's default); a longer retention earns no purge bonus and
  the Config-Audit line says "recorder keeps more than 10 days". The filter +5
  is unchanged: it needs a user-set include/exclude, Home Assistant sets no
  filter without one (checked with a real recorder). Score effect, examples
  with one update pending past the grace period and the hardware pillar at 100:
  - default installation (10 days, no filter): bonus 5, application 100,
    global 100, unchanged;
  - long retention (30 days, no filter): bonus 5 → 0, application 100 → 95,
    global 100 → 97;
  - own filter (10 days and an exclude): bonus 10, unchanged; with 30 days the
    bonus drops 10 → 5, which this example still absorbs (application 100).
  The bonus only offsets penalties, so a system without penalties stays at 100
  either way. `recorder_keep_days` is the effective retention, never null while
  the recorder runs. The recommendation text changed in all three languages;
  both dashboard cards show the purge tip also above 10 days.
  Files changed: `custom_components/haghs/const.py`,
  `custom_components/haghs/coordinator.py`, `custom_components/haghs/strings.json`,
  `custom_components/haghs/translations/en.json`, `de.json`, `pt-BR.json`,
  `docs/cards/lite.yaml`, `docs/cards/pro.yaml`, `README.md`, `docs/attributes.md`,
  `docs/changelog.md`, `tests/test_config_audit_keep_days.py` and
  `tests/test_config_audit_keep_days_cards.py` (new), the
  recommendation text in `tests/test_zombie_since.py` and in the pins
  `tests/data/cpu_ram_source_dev.json`, `tests/data/zombie_reasons_dev_0.json`,
  `tests/data/zombie_reasons_dev_105.json`,
  `tests/data/recorder_attribute_size_dev.json`.
- **Entity lists no longer in recorder history:** on large instances the score
  sensor's recorded attributes could exceed Home Assistant's 16 KB recorder
  limit (measured: 100 zombies, dead devices and unregistered entities with
  80-character ids give 26 KB). Above the limit Home Assistant stores no
  attributes at all for that state and logs a warning, so the history of the
  pillars, counts and flags was lost too. `zombie_entities`,
  `unregistered_entities`, `dead_devices`, `repairs` and `pending_updates` are
  now excluded from recorder history, like `stale_candidates`. Their current
  values, names and shapes are unchanged, so cards and automations keep
  working. The counts, breakdowns, pillars and `rec_*` flags stay in the
  history. A test keeps every list or dict attribute either excluded or on a
  short, reasoned list of small ones.
  Files changed: `custom_components/haghs/sensor.py`,
  `tests/test_recorder_attribute_size.py`,
  `tests/data/recorder_attribute_size_dev.json`, `README.md` and
  `v2.4.0_CHANGELOG.md`.

- **Area ignore labels (discussion #96):** configured ignore labels now also
  exclude entities in their effective Home Assistant area from zombie,
  dead-device, update and stale checks. An entity's own area takes precedence
  over its inherited device area. Direct entity/device labels and entity-ID
  patterns remain independent exclusion rules. Area and label changes apply
  on the next regular evaluation, with no new option or migration. Area labels
  do not opt entities into stale monitoring or exclude integration entries
  from Integration Health. Existing selected labels on areas now take effect
  and can change scores by excluding those entities.
  Files changed: `custom_components/haghs/coordinator.py`,
  `tests/test_ignore_paths.py`, `tests/test_zombies.py`,
  `tests/test_dead_devices.py`, `tests/test_updates.py`,
  `tests/test_stale_entities.py`, `README.md` and `v2.4.0_CHANGELOG.md`.

- **Opt-in stale reporting (discussion #79):** passive candidates use only
  `state.last_reported` for sensor and binary_sensor entities, with a default
  threshold of 24 hours configurable from 1 to 8760 whole hours. Scores are
  unchanged without watch labels. Direct entity watch labels opt in entities
  in any domain; device and area labels do not opt in. Each overdue watched
  entity costs 5 application points, capped at 10 before the configuration
  bonus, with a 99 application-score ceiling while any watch finding remains.
  Ignore rules, disabled entities, own-platform entities and unknown or
  unavailable states are excluded. Both sorted entity-ID lists are capped
  at 100 and excluded from recorder history; counts remain complete and
  recorded. New recommendation and flag explain the raw penalty. Old reports
  are not proof of device failure; restarts can reset report timestamps, and
  historical downtime is not reconstructed. Threshold, opt-in and persistence
  checks use unit tests, not artificially aged live entities. This describes
  development behavior, not a stable release.
  Files changed: `custom_components/haghs/const.py`,
  `custom_components/haghs/config_flow.py`,
  `custom_components/haghs/coordinator.py`, `custom_components/haghs/sensor.py`,
  `custom_components/haghs/strings.json`,
  `custom_components/haghs/translations/en.json`, `tests/test_stale_entities.py`,
  `tests/test_options_flow.py`, `tests/test_application_components.py`,
  `tests/test_coordinator_resilience.py`, `tests/test_pillar_fallback_visibility.py`,
  `tests/test_recommendations_i18n.py`, `tests/test_score_explainability.py`,
  `README.md`, `ROADMAP.md` and `v2.4.0_CHANGELOG.md`.

- **Calculation failures are visible (#135):** failed or timed-out main pillars
  now expose `pillar_fallback_count`, `pillar_fallbacks` (hardware, then
  application) and `rec_pillar_fallback`, with a translated warning instead of
  an all-clear. Neutral fallback data is not treated as a measured missing
  Config-Audit bonus; recommendations for the successful pillar remain intact.
  An outer update failure retains the numeric result in a new dictionary and
  sets `update_cycle_failed` and `rec_update_failed`. The first failed update
  keeps the existing neutral numbers, but warns instead of reporting health.
  Successful refreshes clear the indicators. Cancellation still propagates.
  Score formulas, weights, rounding, penalties, caps and numeric fallback values
  are unchanged. Both unchanged dashboard examples display the new warnings.
  Files changed: `custom_components/haghs/coordinator.py`,
  `custom_components/haghs/sensor.py`, `custom_components/haghs/const.py`,
  `custom_components/haghs/strings.json`,
  `custom_components/haghs/translations/en.json`,
  `tests/test_pillar_fallback_visibility.py`,
  `tests/test_coordinator_resilience.py`, `tests/test_recommendations_i18n.py`,
  `tests/test_pillar_fallback_cards.py`, `README.md`, `v2.4.0_CHANGELOG.md`.

- **Dead-device false positives removed (#143):** a device is now reported only
  when all monitored entities in `ZOMBIE_DOMAINS` are `unavailable` beyond their
  respective grace periods. `unknown` does not count as an outage. Domains
  outside `ZOMBIE_DOMAINS` are excluded in both detection passes, and devices
  without monitored entities are not flagged. Previously, all entity domains
  were considered and `unknown` counted as an outage, causing false device
  warnings for idle entities. Existing ignore rules and grace periods remain
  unchanged. This device warning stays informational: entity-level zombie
  detection and scoring are unchanged. The recommendation and README now
  describe monitored entities explicitly.
  Files changed: `custom_components/haghs/coordinator.py`,
  `custom_components/haghs/const.py`, `custom_components/haghs/strings.json`,
  `custom_components/haghs/translations/en.json`, `tests/test_dead_devices.py`,
  `README.md` and `v2.4.0_CHANGELOG.md`.
- **No PSI and no CPU/RAM sensors: not measured instead of 0 % (#123):** without
  PSI, a CPU or RAM field without a selected sensor is now left out of the
  hardware pillar, which averages only the measured components (CPU, RAM, I/O
  when present, Disk). v2.3.0 counted the missing value as 0 % load, so it
  never lowered the hardware score. Example: SSD with 8 % free (disk 80), no
  I/O, both fields empty: v2.3.0 (100 + 100 + 80) / 3 = 93, now 80. With PSI
  or with both sensors selected nothing changes. The entry always sets up
  (the earlier betas blocked the setup with a CRITICAL repair, which an update
  from v2.3.0 would have turned into "Action required"). New attribute
  `cpu_ram_source` (`psi`, `sensors`, `partial`, `none`), flag
  `rec_cpu_ram_unmeasured` and a recommendation line; the `fallback_missing`
  repair is now a non-blocking WARNING whose form suggests System Monitor's
  processor and memory sensors when HAGHS finds exactly those entities. HAGHS
  never writes them into the options by itself. Without PSI the setup and
  options forms also suggest those System Monitor sensors when HAGHS finds them;
  nothing is saved unless the user submits. CPU and RAM are optional in the
  setup and options flow, also without PSI.
  The repair form asks only for what is missing: both sensor fields are
  optional and an empty field keeps its current setting; the form text says so
  in all three languages (`repairs.py`, `strings.json`, `translations/*.json`,
  `tests/test_repair_optional_sensors.py`).
  Files changed: `custom_components/haghs/__init__.py`,
  `custom_components/haghs/coordinator.py`, `custom_components/haghs/const.py`,
  `custom_components/haghs/config_flow.py`, `custom_components/haghs/repairs.py`,
  `custom_components/haghs/sensor.py`, `custom_components/haghs/strings.json`,
  `custom_components/haghs/translations/*.json`, `tests/test_cpu_ram_source_*.py`,
  `tests/data/cpu_ram_source_dev.json`, `tests/test_setup_fallback.py`,
  `tests/test_zombie_reasons.py`, `tests/test_zombie_since.py`,
  `tests/test_recorder_attribute_size.py`, `README.md` and `v2.4.0_CHANGELOG.md`.
- **Repairs now affect the application score (#97):** every open repair costs
  5 points, capped at 10, and the application score is hard-capped at 99 while
  any repair is open. Repairs raised by HAGHS itself are excluded.
- **Unregistered entities are informational only (#98):** entities without an
  entity-registry entry no longer count as zombies, no longer lower the score
  and are reported separately (`unregistered_count`, `unregistered_entities`).
  Application Scores can increase after upgrading; details in the Bug Fixes
  section.
- **Zombie grace default unchanged:** the default was already 5 minutes in
  v2.3.0. This release does not shorten it or change existing custom values.
  This corrects the earlier release-note claim of a change from 15 minutes;
  detection timing and scores are unchanged by this documentation correction.

### Features

#### Device ids for the dashboard card links

The dashboard cards can only link a dead or empty device to its own device page
when they know the device id; `dead_devices` and `empty_devices` carry display
names, which can repeat, and a template cannot map a name back to its device.
Two new attributes, `dead_device_ids` and `empty_device_ids`, carry the id of
the device at the same position as its name, capped together with the names
(100); the counts stay complete. Both are excluded from recorder history like
the name lists. When a device check fails, its id list stays empty together
with its names. Names, their order, the score and every existing attribute are
unchanged.

**Files changed:**
- `custom_components/haghs/coordinator.py` - device checks return the ids next to the names, result keys
- `custom_components/haghs/sensor.py` - new attributes, excluded from the recorder
- `tests/test_device_ids_for_cards.py` - ids at the name's position, duplicate names, cap, update result and sensor, recorder, neutral result and fallback
- `tests/test_informational_isolation.py` - a failed device check also empties its id list
- `tests/test_zombie_since.py`, `tests/test_zombie_reasons.py`, `tests/test_recorder_attribute_size.py` - the new keys next to the pinned dev results, compared exactly
- `README.md` - two attribute rows
- `v2.4.0_CHANGELOG.md` - this entry

#### Conditional ignore labels for a vacation mode

Ignore labels could only be switched from an automation with the label actions
of the Spook custom integration, and a beta tester asked for a way to switch a
whole label like Watchman does. Two new options, empty by default, add
**conditional ignore labels** and a helper (`input_boolean`, `switch` or
`binary_sensor`). While the helper is `on`, these labels act as ignore labels
for zombies, dead and empty devices, updates and stale checks, including device
and area labels. `off`, `unavailable`, `unknown` or a deleted or renamed helper
leaves them out, without an error or a warning. HAGHS refreshes right after the
helper changes, without a reload. The configuration stays in the options
dialog (set both fields or neither), and the new attribute
`conditional_ignore_active` shows whether the labels apply. Not configured:
score and every existing attribute are unchanged.

**Files changed:**
- `custom_components/haghs/const.py` - option keys, helper domains
- `custom_components/haghs/config_flow.py` - two optional fields, validation
- `custom_components/haghs/coordinator.py` - effective labels per cycle, helper listener, attribute
- `custom_components/haghs/__init__.py` - listener removed on unload
- `custom_components/haghs/sensor.py` - new attribute
- `custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json` - field names, descriptions, error
- `tests/test_conditional_ignore.py` - options validation and domains, every helper state, base labels, device and area labels, deleted and renamed helper without warning, refresh on change, unload and reload without a second listener
- `tests/test_zombie_since.py`, `tests/test_zombie_reasons.py`, `tests/test_recorder_attribute_size.py` - the new key next to the pinned dev results, compared exactly
- `README.md` - options, Core-only example next to the Spook example, attribute row, FAQ
- `v2.4.0_CHANGELOG.md` - this entry

#### Empty devices are reported (#93)

Devices without any entity are typical leftovers after removing or re-pairing a
device ("registry cruft", #93). HAGHS now reports them, using Home Assistant
facts only: no entity in the entity registry (disabled entities included), the
device is not disabled and not a service entry, no other device is connected
through it (`via_device_id`, so hubs and bridges are skipped), and its config
entry is loaded. Ignore labels on the device or its area mute it, and nothing is
reported before the zombie grace period has passed after a restart. New
attributes `empty_device_count` and `empty_devices` (names, sorted, capped at
100, excluded from recorder history), flag `rec_empty_devices` and the
recommendation `🗂️ Devices: {count} device(s) without any entity.` (also in
pt-BR and German). Both dashboard cards show the count, the Pro card lists the
names. Informational only: score, penalties and every existing attribute are
unchanged. Duplicate detection by `_2` / `_3` suffixes (the first idea in #93)
is not part of this: it would be a rule based on names. The device registry is
read without the access patterns Home Assistant deprecated (`devices` as a
mapping, removed in 2027.9; `DeviceEntry.config_entries`, removed in 2027.10),
so no deprecation warning appears in the log; a test forbids them in the code,
except one marked fallback for Home Assistant versions without
`config_entry_id`.

**Files changed:**
- `custom_components/haghs/const.py` - `EMPTY_DEVICE_LIST_CAP`, `REC_EMPTY_DEVICES`, flag key
- `custom_components/haghs/coordinator.py` - `_calc_empty_devices()`, config entries across HA versions, result keys, recommendation, flag
- `custom_components/haghs/sensor.py` - new attributes, `empty_devices` excluded from the recorder
- `custom_components/haghs/strings.json`, `custom_components/haghs/translations/*.json` - recommendation text
- `tests/test_empty_devices.py` - every rule, hubs, services, disabled devices, entry states, deferral, ignore labels, cap, score unchanged
- `tests/test_device_registry_iteration.py`, `tests/test_deprecated_registry_access.py` - no deprecation record, both registry shapes, forbidden access patterns
- `tests/test_zombie_since.py`, `tests/test_zombie_reasons.py`, `tests/test_recorder_attribute_size.py` - the new keys next to the pinned dev results, compared exactly
- `README.md` - Application pillar bullet, attribute and flag rows, both dashboard cards
- `v2.4.0_CHANGELOG.md` - this entry

#### German translation

`translations/de.json` translates the config flow, the options, the repair
flow and every recommendation text into German, with the same keys and
placeholders as English. Other languages keep English as the fallback. No code
or score change.

**Files changed:**
- `custom_components/haghs/translations/de.json` - new
- `tests/test_de_translations.py` - complete schema and placeholders, every recommendation translated, resolved German text, emoji prefixes the cards rely on
- `README.md` - translation note, changelog highlight
- `v2.4.0_CHANGELOG.md` - this entry

#### Unhealthy integration entries are listed (#134)

`integration_unhealthy_count` said how many config entries are stuck in
`SETUP_ERROR`, `SETUP_RETRY` or `FAILED_UNLOAD`, but not which ones. The new
attribute `integration_unhealthy_entries` lists exactly the counted entries as
`domain: title` (the domain alone cannot tell two entries of the same
integration apart; an entry without a title is listed by its domain), sorted
and capped at 50, while the count stays complete. Entries excluded in the
options are neither counted nor listed. The list is excluded from recorder
history. The Pro card "Repairs & Integrations" lists the entries, each linking
to its integration page. Informational only: score, penalty, count, flag,
recommendation text and every existing attribute are unchanged (pinned by the
existing tests).

**Files changed:**
- `custom_components/haghs/const.py` - `INTEGRATION_UNHEALTHY_LIST_CAP`
- `custom_components/haghs/coordinator.py` - one filter for count and list, sorted capped labels
- `custom_components/haghs/sensor.py` - new attribute, excluded from the recorder
- `tests/test_integration_unhealthy_entries.py` - listed states, same integration twice, empty title, ignored entry, cap, consistency with count and score
- `tests/test_zombie_since.py`, `tests/test_zombie_reasons.py`, `tests/test_recorder_attribute_size.py` - the new key next to the pinned dev results, compared exactly
- `README.md` - attribute table row, Pro card list
- `v2.4.0_CHANGELOG.md` - this entry

#### Why each zombie is reported (#154)

Two new sensor attributes give every zombie one reason, taken only from facts
Home Assistant itself keeps, first match in a fixed order:
`config_entry_missing` (the entity's config entry no longer exists),
`integration_not_loaded` (the entry exists but is not loaded), `not_provided`
(HA only restored the stored state because no running integration provides
the entity) and `unavailable` (the integration runs and reports the entity as
unavailable/unknown). `zombie_count_per_reason` holds the full counts in that
order; `zombie_reasons` names the reason per entry of `zombie_entities` (same
100 entries) and is excluded from recorder history. Only
`config_entry_missing` is a strong hint of an orphaned entity; the other
reasons are no reason to delete. Informational only: score, penalties, flags,
recommendations and every existing attribute are unchanged (pinned by a test).

**Files changed:**
- `custom_components/haghs/const.py` - `ZOMBIE_REASONS` in ranking order
- `custom_components/haghs/coordinator.py` - reason per zombie, counts and capped map
- `custom_components/haghs/sensor.py` - new attributes, `zombie_reasons` excluded from the recorder
- `tests/test_zombie_reasons.py` - every reason, ranking, cap, empty cases, unchanged score and attributes
- `tests/test_zombie_reasons_recorder.py` - no recorder size warning with more than 100 zombies
- `tests/data/zombie_reasons_dev_*.json` - pinned dev results
- `tests/test_zombies.py`, `tests/test_zombie_since.py` - tuple unpacking and the keys added after #154-c
- `README.md` - attribute table rows, FAQ sentence
- `v2.4.0_CHANGELOG.md` - this entry

#### Since when each zombie is unavailable (#154)

New sensor attribute `zombie_since`: for every entity in `zombie_entities`
(same 100 entries, same order) the time since which it is `unavailable` or
`unknown`. It uses the same baseline as the grace period, so after an HA
restart the time is counted from the restart. The attribute is excluded from
recorder history and is informational only: score, penalties, flags, options
and every existing attribute are unchanged (pinned by a test).

**Files changed:**
- `custom_components/haghs/coordinator.py` - shared grace baseline, `zombie_since` per listed zombie
- `custom_components/haghs/sensor.py` - new attribute, excluded from the recorder
- `tests/test_zombie_since.py` - values, order, cap, empty cases, unchanged score and attributes
- `tests/test_zombies.py` - tuple unpacking for the additional element
- `README.md` - attribute table row
- `v2.4.0_CHANGELOG.md` - this entry

#### Zombies grouped by integration (#154)

New sensor attribute `zombie_count_per_integration`: the number of zombie
entities per integration, keyed by the integration that registered each
entity (for example `{"matter": 12, "mqtt": 40}`). Like
`zombie_count_per_domain` it always carries the full counts, also when
`zombie_entities` is capped at 100, and its values add up to `zombie_count`.
Informational only: scores, penalties, recommendations, options and existing
attributes are unchanged. The neutral fallback result reports `{}`.

**Files changed:**
- `custom_components/haghs/coordinator.py` - count per registry platform in
  `_calc_zombies`, new field and result key (also in the neutral result)
- `custom_components/haghs/sensor.py` - new state attribute
- `tests/test_zombies_per_integration.py`, `tests/test_zombies.py` - new tests,
  adjusted tuple unpacking
- `README.md` - attribute table row

#### Brazilian Portuguese translation completeness

Complete the existing pt-BR translation with the current calculation warnings,
pillar names, stale-reporting options and recommendation, validation error,
and integration-entry exclusion option. These texts previously used the
English fallback. Schema, value-type and format-placeholder regression tests
keep pt-BR aligned with the English reference. Runtime logic, option defaults,
scores and sensor attributes are unchanged. The original contribution in #138
remains credited below; these additions are a separate follow-up.

Files changed: `custom_components/haghs/translations/pt-BR.json`,
`tests/test_pt_br_translations.py` and `v2.4.0_CHANGELOG.md`.

#### Brazilian Portuguese translation (#138)

Brazilian Portuguese support was contributed by **Ciro Mota (@ciro-mota)** in
#138, making the integration available to Brazilian Portuguese users. This
entry documents that original contribution; its branch and translation file
are not changed or copied by this follow-up. Missing keys continue to use the
existing English fallback. Translation file in #138:
`custom_components/haghs/translations/pt-BR.json`. This documentation follow-up
changes only `v2.4.0_CHANGELOG.md` for that contribution; the #135 calculation
visibility fix is separate work, not attributed to Ciro.

* **Exclude individual integration entries from Integration Health.** The new options multi-select excludes only the selected entry IDs from the unhealthy count, penalty, recommendation and flag. The selection is empty by default, can be cleared permanently and does not affect zombie detection or Repairs.

  Entries are identified by title, domain and full entry ID, including failed
  entries without devices or entities. Other entries from the same integration
  remain included. The existing error states, five-point penalty per entry and
  fifteen-point cap remain unchanged. Empty selections override older values
  and persist after restart; removed IDs are ignored. Entity/device ignore
  labels, zombie/device detection, update checks and Repairs remain separate.

  Files changed: `custom_components/haghs/const.py`,
  `custom_components/haghs/config_flow.py`, `custom_components/haghs/coordinator.py`,
  `custom_components/haghs/strings.json`, `custom_components/haghs/translations/en.json`,
  `tests/test_options_flow.py`, `tests/test_application_components.py`,
  `tests/test_score_explainability.py`, `README.md` and `v2.4.0_CHANGELOG.md`.

#### Dead devices are flagged (#120)

**Change:** A device whose monitored entities in `ZOMBIE_DOMAINS` are **all**
`unavailable` beyond their respective grace windows is reported. `unknown` does
not count as an outage: `dead_device_count`, `dead_devices` (device names,
capped at 100) and the `rec_dead_devices` flag. New recommendation template:
`🔌 Devices: {count} device(s) with all monitored entities unavailable past the grace period.`

**No score change:** the marker is informational. The entity-level zombie points
stay authoritative, so the same entities are not penalised twice.

**Exclusions:** `ignore_labels` and `ignore_patterns` mute devices exactly like for
zombies (device label, entity labels, entity-id patterns). Devices without entities
are not part of this feature (that is the "empty devices" idea from #93, out of
scope).

**Files changed:**
- `custom_components/haghs/const.py` - `REC_DEAD_DEVICES`, `REC_TEMPLATES` entry,
  `DEAD_DEVICE_LIST_CAP`, `rec_dead_devices` flag key
- `custom_components/haghs/coordinator.py` - `_past_grace()` (shared grace helper),
  `_calc_dead_devices()`, new result attributes and flag
- `custom_components/haghs/sensor.py` - `dead_device_count`, `dead_devices`
  attributes
- `custom_components/haghs/strings.json` and
  `custom_components/haghs/translations/en.json` - `rec_dead_devices` (1:1)
- `tests/test_dead_devices.py` (new) - detection, grace, exclusions, no double
  counting, cap, startup deferral
- `README.md` - Dead Devices bullet and attribute table

#### Recommendation texts are translatable (#114)

**Change:** The 18 recommendation templates (`REC_*` in `const.py`) are resolved at
runtime for the configured HA language via Home Assistant's translation system
(category `common` in `strings.json` / `translations/en.json`). English is the
fallback, then the `const.py` default, so a missing key can never produce an empty
recommendation.

**No behavior change:** for English users the rendered strings stay byte-identical
(guarded by a test that mirrors `translations/en.json` against `const.py`). No score
change.

**Deviation from the issue:** the issue proposed a custom translation category.
hassfest rejects custom top-level categories (`extra keys not allowed`), so the
templates live in the schema-valid `common` category.

**Files changed:**
- `custom_components/haghs/const.py` - `REC_TEMPLATES` mapping, comment updates
- `custom_components/haghs/coordinator.py` - `_async_load_rec_translations()`,
  `_rec()`, the recommendations builder, both result paths
- `custom_components/haghs/strings.json` and
  `custom_components/haghs/translations/en.json` - `common` category (1:1)
- `tests/test_recommendations_i18n.py` (new) - mirror test, fallback chain,
  override, error path, update cycle
- `README.md` - the recommendation texts are translatable

#### Repairs now affect the application score (#97)

**Change:** Open repair issues from HA's issue registry cost **5 points each**,
capped at **10 points**. While any repair is open, the application score is
**hard-capped at 99**, so the Config-Audit bonus can never mask a broken
integration. Counted are only issues that are active, not dismissed via HA's
native "Ignore" action and owned by another integration; repairs raised by
HAGHS itself are excluded (they describe the integration's own prerequisites).

**Score change:** this affects existing installations. An instance with open
repair issues scores lower than before, by design. The new attributes are
`repair_count` and `repairs` (`domain/issue_id` list), the new flag is
`rec_repairs`.

**Opt-out:** HA's native "Ignore" action on a repair (Settings > Repairs)
removes it from the count. No new HAGHS option is needed.

**Known overlap:** a broken backend often raises a repair issue *and* leaves
its config entry unhealthy, so one root cause can cost up to 25 points
together (15 for integration health, 10 for repairs). The caps keep that
double signal bounded.

**Files changed:**
- `custom_components/haghs/const.py` - `REPAIR_PENALTY_PER_ISSUE`,
  `REPAIR_PENALTY_CAP`, `REPAIR_LIST_CAP`, `REC_REPAIRS`, new flag key
- `custom_components/haghs/coordinator.py` - `_calc_repairs()`, the new
  `_ApplicationResult` fields, the new formula term, the extended hard cap,
  the recommendation branch and the flag
- `custom_components/haghs/sensor.py` - two new state attributes
- `tests/test_repairs_pillar.py` (new) - counting, caps, dismissal, own
  domain, score effect and the failure path
- `tests/test_score_explainability.py` - the invariant now covers repairs too
- `README.md` - pillar list, attribute table, flag table

### Bug Fixes

#### Empty devices: parents of child devices and composite devices are never reported

**Problem:** Since Home Assistant 2026.9 an integration can register child devices
(`async_get_or_create_child`). They live in a separate collection of the device
registry and point to their parent with `parent_device_id`, not `via_device_id`.
HAGHS recognised parents only through `via_device_id`, so a parent whose entities
sit on its child devices had no entity of its own and was listed in
`empty_devices`: a false report. Devices merged into or split from a composite
device (HA 2026.10+) have an entity layout in flux right after the split.

**Change:** A device is never reported as empty when another device points to it
via `via_device_id` (now also from child devices), when it has child devices, or
when it is a composite or split-composite device (`composite_device_id`,
`has_composite_identifiers`, `is_composite_device`). The attributes are read with
neutral defaults, so Home Assistant versions without child devices (e.g. 2024.10)
behave exactly as before. Child devices themselves are still not checked; full
child-device support follows separately. One report fewer rather than a wrong
one. Informational only, no score change.

**Files changed:**
- `custom_components/haghs/coordinator.py` (`_calc_empty_devices`, new helpers
  `_parent_device_ids`, `_is_composite`)
- `tests/test_empty_devices_child_parents.py` (new)
- `README.md`, `script/docs_attributes.py` with `docs/attributes.md` (generated),
  `docs/changelog.md`

#### Release asset is uploaded once per release (#188)

The release workflow ran twice for every published release (`published` and `created`), so two runs uploaded `haghs.zip` at the same time and one could fail with "Not Found" (v2.4.0b4). It now runs on `published` only, one run per tag at a time. No change to the integration.

**Files changed:**
- `.github/workflows/release.yaml` - trigger `published` only, one run per tag (`concurrency`)
- `v2.4.0_CHANGELOG.md` - this entry

#### Informational checks can no longer take the score down

Dead devices, empty devices and zombie reasons carry no points, but an error in
one of them made the whole application pillar fall back to its neutral value,
so the score jumped to 100 and the real deductions disappeared. Now each of
these checks runs on its own: on an error only its own attributes stay empty
(`dead_device_count`/`dead_devices`, `empty_device_count`/`empty_devices`,
`zombie_reasons`/`zombie_count_per_reason`), and pillars, score, zombie
count, penalties and every other attribute are calculated as usual. The error
is logged once as a WARNING with its traceback; while it keeps failing, later
cycles log at debug level, and after a successful cycle a new error warns
again.

Since the German translation (#163), installations whose Home Assistant
language is German show the recommendation texts in German. Automations that
compare a recommendation with an exact English string need the German text on
such installations.

**Files changed:**
- `custom_components/haghs/coordinator.py` - isolated informational checks, warn once per failure streak
- `tests/test_informational_isolation.py` - failing `async_get_entry`, failing dead-device check, failing zombie reason: score and every other value unchanged, warnings counted
- `v2.4.0_CHANGELOG.md` - this entry

#### Integration Health names config entries, not integrations

The Integration Health count is the number of config entries in `SETUP_ERROR`,
`SETUP_RETRY` or `FAILED_UNLOAD`, so one integration with two failing entries
counts 2, while the integrations page shows one integration. A beta tester saw 4
reported against 3 integrations. The recommendation now says
`🧩 Integrations: {count} integration entry(ies) failed to set up.` instead of
`... {count} integration(s) failed to set up.`, the pt-BR text names
"entrada(s) de integração", and both dashboard cards and the
`rec_integration_health` attribute row say "integration entry/entries". Count,
penalty, flag and score are unchanged.

**Files changed:**
- `custom_components/haghs/const.py`, `custom_components/haghs/strings.json`,
  `custom_components/haghs/translations/en.json`,
  `custom_components/haghs/translations/pt-BR.json` - recommendation text
- `tests/test_integration_entries_wording.py` - English recommendation and both translations
- `tests/test_zombie_reasons.py` - the pinned dev result with exactly this line reworded
- `README.md` - Lite and Pro card status lines, `rec_integration_health` row
- `v2.4.0_CHANGELOG.md` - this entry

#### User-facing punctuation aligned (#136)

**Change:** Replaced the em dash in the power warning with a colon and in
 the setup description with a comma. The English translation mirrors
`strings.json`, and the power warning fallback uses the same wording.

**No behavior change:** punctuation only, no scoring or configuration changes.

**Files changed:**
- `custom_components/haghs/strings.json` and
  `custom_components/haghs/translations/en.json`: power warning and setup text
- `custom_components/haghs/const.py`: matching power warning fallback
- `tests/test_recommendations_i18n.py`: exact wording, mirror and punctuation
  regression assertions

#### Options and recommendation texts corrected

**Problem:** Three user-facing texts had drifted from the code: the zombie
grace option description still named 15 minutes as the default (actual
default: 5), the ignore-pattern description did not mention that pattern
matches are also excluded from the unregistered listing, and the core-lag
recommendation said ">3 months" while the check triggers at 3 months or more.

**Fix:** `strings.json` and `translations/en.json` now match the code (both
files mirrored 1:1), and the `rec_core_lag` template uses the same threshold
wording in the translations and in the `const.py` fallback. The unused
`ATTR_NONE` constant was removed.

**No behavior change:** text-only, no score effect.

**Files changed:**
- `custom_components/haghs/strings.json` and
  `custom_components/haghs/translations/en.json` - wording fixes (1:1)
- `custom_components/haghs/const.py` - `REC_CORE_LAG` wording, unused
  `ATTR_NONE` removed

#### Every missing score point is now explained (#92)

**Problem:** Two point sources were invisible: the Config-Audit bonus (+10 for
recorder purge days / entity filter) and the Integration Health penalty (5 pts
per unhealthy integration). A score well below 100 could therefore have no
explanation in the `recommendations` attribute at all, and no `rec_*` flag
pointed at the missing points.

**Fix:** Both sources now produce a recommendation line and a `rec_*` flag, and
two new attributes expose the raw numbers: `integration_unhealthy_count`
(number of config entries in SETUP_ERROR / SETUP_RETRY / FAILED_UNLOAD) and
`config_audit_bonus` (earned bonus points, 0-10). The new flags are
`rec_integration_health` and `rec_config_audit`, the latter meaning "bonus
points are missing", not "your configuration is bad". A new test
(`tests/test_score_explainability.py`) turns this into an invariant: no missing
point without a text and a flag.

**No score change:** the formula is untouched, every instance keeps the same
score values for a given state. Only the explanation grows.

**Files changed:**
- `custom_components/haghs/const.py` - `REC_INTEGRATION_HEALTH`,
  `REC_CONFIG_AUDIT`, `CONFIG_AUDIT_MAX_BONUS`, two new flag keys
- `custom_components/haghs/coordinator.py` - `_count_unhealthy_integrations()`,
  the new `_ApplicationResult` field, two recommendation branches, two flags,
  two result keys in both `_build_result` and `_neutral_result`
- `custom_components/haghs/sensor.py` - two new state attributes
- `tests/test_score_explainability.py` (new) - the invariant test
- `tests/test_recommendations.py`, `tests/test_recommendation_branches.py` -
  the all-clear cases now assume the fully earned bonus
- `README.md` - attribute table, flag table and pillar notes

#### Coordinator can no longer be killed by an unguarded sub-component (#103)

**Problem:** `_build_recommendations` and `_build_rec_flags` ran outside the
`_safe_calc` safety net. An exception in either of them propagated out of
`_async_update_data`, which can interrupt the Home Assistant Core
`DataUpdateCoordinator` refresh cycle. The sensor then silently stops
updating until a manual integration reload (reported: interval not
applied, updates stalled for hours with no log entries).

**Fix:** `_async_update_data` is now a total safety-net wrapper. Any
exception is logged with a full traceback; the last valid result is
returned so the sensor never loses its value, with a neutral fallback for
the very first update. The previous logic moved to
`_async_update_data_inner`, and the result-dict assembly was extracted
into `_build_result`. The `_neutral_result` fallback builds its dict
inline and never calls the potentially failing sub-components.

**Files changed:**
- `custom_components/haghs/coordinator.py` - total safety net around the
  update cycle, `_build_result` / `_neutral_result` helpers
- `tests/test_coordinator_resilience.py` - three regression tests (red
  before the fix): no-raise on recommendations/rec-flags failure, last
  result kept on failure

#### Label service names in the docs and UI text corrected (#99)

**Problem:** The README automation example, the `ignore_labels` field
descriptions in `strings.json` / `translations/en.json` and the `_is_ignored`
docstring in `coordinator.py` referenced the services `label.assign` and
`label.remove`. Those names do not exist in Home Assistant, so users could not
build a working automation from the documented example (reported on HA
2026.7.4).

**Fix:** All references now use the actual service names,
`homeassistant.add_label_to_entity` and
`homeassistant.remove_label_from_entity`. Texts and a docstring only; no
behavior change.

**Files changed:**
- `README.md` - service names in the automation example (comment and call) and
  in the v2.3.0 highlight entry
- `custom_components/haghs/strings.json` + `translations/en.json` -
  `ignore_labels` data description (setup and options)
- `custom_components/haghs/coordinator.py` - `_is_ignored` docstring
- `ROADMAP.md` - multi-label ignore entry in the v2.3 completed list

**Follow-up correction:** The texts above described
`homeassistant.add_label_to_entity` and `homeassistant.remove_label_from_entity`
as native Home Assistant services. Home Assistant has no label service actions;
these services are provided by the Spook custom integration. Without Spook the
call still fails with "service does not exist", as in the original report. The
README example also nested `target: entity_id` inside `data`, which Spook's
schema rejects. All places now name Spook as the provider, the example passes
`label_id` and `entity_id` directly in `data` (using `action:`), and the README
mentions Spook's device variants. Without Spook, labels are toggled in the UI.
Texts and a docstring only; no behavior change.

**Files changed (follow-up):**
- `README.md` - dynamic exclusions section (wording, example, device variant) and
  the v2.3.0 highlight entry
- `custom_components/haghs/strings.json` + `translations/en.json` +
  `translations/pt-BR.json` - `ignore_labels` data description (setup and options)
- `custom_components/haghs/coordinator.py` - `_is_ignored` docstring
- `ROADMAP.md` - multi-label ignore entry

#### Entities without an entity-registry entry no longer count as zombies (#98)

**Problem:** HAGHS classified entities that exist in the state machine but
have no entity-registry entry (YAML-defined templates, Utility Meter,
Riemann Sum integrators, ...) as zombie entities and let them reduce the
Application Score. Those entities are fully operational; a missing registry
entry is a characteristic of how they were created, not an operational
problem. They were also indistinguishable from real zombies in the
`zombie_entities` attribute (surfaced with a `[unregistered]` prefix) and
could not be ignored via labels, because labels require a registry entry.

**Fix:** Unregistered entities are now classified separately and are
informational only. They no longer contribute to `zombie_count`, the ratio
penalty or the hard-cap at 99; the detection itself (grace periods, ignore
labels/patterns, domain filter) is unchanged.

**Behavior change (visible):**
- New state attributes: `unregistered_count`, `unregistered_entities`
  (capped at 100) and `unregistered_count_per_domain`. They never affect
  the score.
- `zombie_count`, `zombie_entities` and `zombie_count_per_domain` no longer
  include unregistered entities, and the `[unregistered]` prefix marker is
  gone (constant `ATTR_UNREGISTERED_PREFIX` removed).
- Application Scores can **increase** on instances where such entities were
  previously counted as zombies. The once-per-entity log message now states
  explicitly that unregistered entities do not affect the score.

**Files changed:**
- `custom_components/haghs/coordinator.py` - `_calc_zombies` returns
  zombies and unregistered entities separately; new `_ApplicationResult`
  fields and result-dict keys
- `custom_components/haghs/const.py` - `ATTR_UNREGISTERED_PREFIX` removed,
  `UNREGISTERED_LIST_CAP` added
- `custom_components/haghs/sensor.py` - three new `unregistered_*` state
  attributes
- `README.md` - zombie pillar description, sensor attribute table and the
  zombie dashboard card example
- `tests/test_zombies.py` - helpers now create registered zombies; the
  unregistered classification is covered by new/rewritten tests
- `tests/test_application.py` - new test proving unregistered entities
  cannot cap the application score

### Documentation

#### Corrections from the stable documentation audit

**Problem:** The documentation audit before v2.4.0 checked 139 statements in
the README and docs/ against the code. Seven were imprecise or wrong in edge
cases: after a failed update cycle the `rec_*` flags keep their last values
while `recommendations` shows only the failure warning; `zombie_since` counts
from the first HAGHS start in the current Home Assistant run, not from the
restart; the classic metric line on the cards claimed 3 components although
I/O pressure counts whenever the kernel provides it; the cards' failure line
said "previous results" also before the first result; the example RAM sensor
name was outdated; the entity ID note on the cards page named a device slug the
sensor does not have.

**Change:** The texts now match the code. Both cards: "Classic sensors (CPU +
RAM + Disk); I/O pressure counts when the kernel provides it" and "The last update cycle
failed; previous results or neutral initial values are shown." (the wording of
`rec_update_failed`). The sensor help text names System Monitor's "Memory
usage" (English and German). The README PSI FAQ adds I/O pressure to the
components without PSI. Card version stays v1.4. No score, attribute or
recommendation change.

**Files changed:**
- `README.md`, `docs/attributes.md`, `docs/cards.md`, `docs/configuration.md`
  (generated options block), `script/docs_attributes.py`
- `docs/cards/lite.yaml`, `docs/cards/pro.yaml`
- `custom_components/haghs/strings.json`, `translations/en.json`, `translations/de.json`
- `tests/test_cards_psi_components.py` (renamed test, exact new line),
  `tests/test_pillar_fallback_cards.py` (exact new sentence)
- `v2.4.0_CHANGELOG.md`

#### Installation through the Home Assistant Marketplace

**Problem:** Since Home Assistant 2026.11, HACS is built in as the
Marketplace (Settings > Marketplace), and a separate HACS installation is no
longer possible on that version. The installation steps and the beta opt-in
described only HACS.

**Change:** The README and `docs/configuration.md` describe both ways: the
Marketplace on 2026.11 and later (install without a restart, the setup opens
right away) and HACS up to 2026.10. A new subsection "Updates and beta
versions" in `docs/configuration.md` explains updates (restart needed) and the
pre-release opt-in for both ways. `RELEASING.md` asks beta announcements to
explain both ways, `CONTRIBUTING.md` and `tests/README.md` name the
Marketplace. The repository passes the Marketplace's validation rules as is
(`hacs.json` in the root, files under `custom_components/haghs/`, domain and
manifest version, brand images in `custom_components/haghs/brand/`). No
integration code or behavior change.

**Files changed:**
- `README.md`, `docs/configuration.md`
- `RELEASING.md`, `CONTRIBUTING.md`, `tests/README.md`
- `v2.4.0_CHANGELOG.md`

#### Attribute, recommendation and options tables generated from the code

**Problem:** The attribute table in `docs/attributes.md` and the option list
in `docs/configuration.md` were written by hand. After #176 five places still
described earlier behavior, and caps, defaults and ranges could drift from the
code without any test failing. A hand-written test count in `ROADMAP.md` and
`docs/changelog.md` went out of date with every pull request.

**Change:** New `script/gen_docs.py` writes three marked blocks from the code:
the full attribute table (published keys from the sensor, the recorder note
from `_unrecorded_attributes`, caps and defaults from `const.py`, wording in
`script/docs_attributes.py`), a new "Recommendation texts" table with every
`rec_*` flag and its English text from `strings.json`, and the options table
(label, default, range and description from the options form and
`strings.json`; it replaces the hand-written option list).
`python script/gen_docs.py --check` and `tests/test_docs_generated.py` fail when
a block is out of date, an attribute has no row, a row names an attribute the
sensor no longer publishes, or a documented type does not match a real update.
The test counts are removed from `ROADMAP.md` and `docs/changelog.md`, and a
test keeps new ones out of the README, `ROADMAP.md` and `docs/`.
`CONTRIBUTING.md` describes the rule. The attribute table now lists the
attributes in the order the sensor publishes them (`rec_stale` moves to the
other `rec_*` flags). No integration code or behavior change.

**Files changed:**
- `script/gen_docs.py`, `script/docs_attributes.py` (new)
- `tests/test_docs_generated.py` (new)
- `docs/attributes.md`, `docs/configuration.md`, `docs/changelog.md`,
  `ROADMAP.md`, `README.md`, `CONTRIBUTING.md`

#### Documentation check for v2.4.0b4

After #176 four places still described the earlier beta behavior of #123
(setup stops until both sensors are configured). The README FAQ "Why did my
score change after upgrading to v2.4?", the release summary in
`docs/changelog.md`, `ROADMAP.md` and the manual smoke-test guide now say that
a missing CPU or RAM value is left out of the hardware score and that HAGHS
keeps running with a non-blocking repair. The test count is 663 and the
shorter README (#179) is listed. No behavior change.

A full audit of README and docs/ against the code (543 statements, checked one by
one) found 79 that were wrong, tied to an old version or not provable; 74 are
corrected, the four recorder-bonus statements wait for their code fix and the
tagline is out of scope. Among them: the 7-day update grace starts again after every Home
Assistant restart; without a database sensor a leftover `home-assistant_v2.db` is
still measured; without PSI the hardware score averages 1 to 3 components; the
Config-Audit bonus can offset a small penalty; unregistered entities are only
reported when unavailable or unknown past the grace period; a malformed ignore
pattern matches literally. The database penalty (10/30 points) and the 10-second
pillar time limit are documented. The version-specific upgrade FAQs moved to the
release summaries as upgrade notes; the README keeps one version-neutral FAQ.
External facts link to their source (System Monitor, SQL, Spook, kernel PSI docs);
claims without evidence were removed.

**Files changed:**
- `README.md` - FAQ, pillar texts and attribute rows after the audit
- `docs/changelog.md` - #123 behavior change, test count, #179, upgrade notes, v2.4.0 unreleased
- `ROADMAP.md` - #123 wording, test count, #179
- `tests/README.md` - repair flow step
- `docs/configuration.md`, `docs/attributes.md`, `docs/cards.md` - audit corrections
- `docs/cards/pro.yaml` - the recorder line names the retention ("Recorder keeps N days of history")
- `tests/test_cards_recorder_line.py` - the recorder line with and without a recorder
- `v2.4.0_CHANGELOG.md` - this entry

A second audit on the release candidate (124 statements changed since v2.4.0b3)
found eight more: the test count, the Lite card linking only the device
overview, three cells of the Lite vs. Pro table, "replace it in two places"
for the entity id, an unsourced "(usually HAOS and Supervised)" and the Pro
card's recorder line, which could never say "no purge configured" because Home
Assistant always sets a retention. All are corrected.

#### Shorter README, details under docs/

The README had grown to 973 lines, and HACS shows all of it. It now keeps the
overview, the score model, a short version of setup, labels, attributes and
cards, and the FAQ (325 lines). The details moved unchanged to `docs/`: every
option, the external database setup, ignore labels, automations, pattern-based
ignore and stale reporting (`docs/configuration.md`), the full attribute table
(`docs/attributes.md`), the card instructions and the Lite vs. Pro table
(`docs/cards.md`), both card configurations (`docs/cards/lite.yaml`,
`docs/cards/pro.yaml`) and the release summaries (`docs/changelog.md`). Every
shortened section says so under its heading and links the full page at the top
and the bottom; every page links back to the README. All links are full GitHub
URLs, because HACS shows the README outside GitHub. A test keeps the README at
400 lines or fewer and checks the notices and every repository link;
CONTRIBUTING.md has the rule for future changes.

**Files changed:**
- `README.md` - shortened; table of contents with a "Detailed documentation" block
- `docs/configuration.md`, `docs/attributes.md`, `docs/cards.md`, `docs/changelog.md` - new pages with the moved sections
- `docs/cards/lite.yaml`, `docs/cards/pro.yaml` - the card configurations, unchanged
- `CONTRIBUTING.md` - new section "Documentation" with the README rule
- `tests/README.md` - points to the configuration page for the automation examples
- `tests/test_docs_layout.py`, `tests/data/readme_sections.json` - README budget, notices, back links, every repository link
- `tests/test_cards_v14_rendering.py`, `tests/test_pillar_fallback_cards.py` - read the cards from `docs/cards/`
- `tests/test_cpu_ram_source_cards.py`, `tests/test_cpu_ram_source_cards_line.py` - docstrings

#### Dashboard cards v1.4

Beta testers could see why a zombie is reported only in the attributes.
Both README cards now show what HAGHS reports and link everything a user can
act on to the matching Home Assistant page. **Pro**: each zombie shows its
reason and how long it has been unavailable, the group shows the counts by
reason and by integration and the hint that a zombie is an availability
signal, not a deletion list (only *config entry missing* is a strong hint of an
orphaned entity); dead and empty devices link to their own device page (through
`dead_device_ids` / `empty_device_ids`), unregistered entities to their
more-info dialog; a new *Stale Reporting* card lists watched overdue entities
and passive candidates with a link each; the score breakdown shows status lines
when a pillar used its fallback, the update cycle failed or the conditional
ignore labels are active; a stale backup links to the backups page. **Lite**:
zombies by reason, the same calculation status lines and the backup link. The
recorder tips link to the recorder documentation, because Home Assistant has no
settings page for the recorder. The status lines read the attributes, so they
work in every Home Assistant language. On older HAGHS versions the cards
render without the new parts and never show an all-clear for a check that
version does not run; the Stale Reporting card then says that it needs
v2.4.0. The Lite vs. Pro table is updated.

The cards were clicked through on Home Assistant 2024.10.4, 2026.9.3, 2026.10.4 and
2026.11.0b0. On 2024.10 an entity link opens the Entities page but not the more-info
dialog; the README says so next to the cards. All other links behave the same.

Every list on both cards is a real list with one entry per line: zombies (on
the Pro card in two lines, name and device, then entity id, state, reason and
"for"), unregistered entities, dead and empty devices, watched and passive stale
entities, repairs, unhealthy entries, pending updates and the recorder tips.
Inside the expandable groups the entries used to run together in one paragraph.
Files: `docs/cards/lite.yaml`, `docs/cards/pro.yaml`,
`tests/test_cards_readable_lists.py` (new).

With PSI the metric-source line says "PSI active (CPU + RAM + Disk, I/O when the
kernel provides it)" without a component count: `psi_available` covers CPU and
memory only, so the cards cannot tell whether I/O PSI is there (it said "4
components" also without I/O). Files: `docs/cards/lite.yaml`, `docs/cards/pro.yaml`,
`docs/cards.md`, `tests/test_cards_psi_components.py` (new), the constant in
`tests/test_cpu_ram_source_cards_line.py`.

Both cards also read `cpu_ram_source` (#123): without PSI and without a selected
CPU or RAM sensor they show "CPU/RAM not measured" (or "partly measured") below
the pillar scores, and the metric source names it instead of "Classic sensors".

**Files changed:**
- `README.md` - both card configurations, image alt texts, Lite vs. Pro table
- `docs/images/dashboard-lite.png`, `docs/images/dashboard-pro.png` - new screenshots
- `tests/test_cards_v14_rendering.py` - reason and "for" per zombie, hint, device links, stale lists, status lines, backup link, older attribute sets, every link in a known Home Assistant route
- `tests/test_pillar_fallback_cards.py` - reads the v1.4 cards; the new status lines appear for every failure scenario
- `tests/test_cpu_ram_source_cards_line.py` - the CPU/RAM status line and metric source on both cards for every `cpu_ram_source` value and a missing attribute
- `v2.4.0_CHANGELOG.md` - this entry

#### ROADMAP and README updated for v2.4.0b3

`ROADMAP.md` lists the dashboard cards v1.4 and the device ids for their
links (#172) and the current test count (550). The README changelog section
names the device ids and the current test count.

**Files changed:**
- `ROADMAP.md`
- `README.md` - changelog section
- `v2.4.0_CHANGELOG.md` - this entry

#### ROADMAP updated for v2.4.0b2

`ROADMAP.md` lists everything completed in v2.4 (features, fixes,
infrastructure, current test count) and no longer shows stale reporting as a
planned item; it ships in v2.4.

**Files changed:**
- `ROADMAP.md`
- `v2.4.0_CHANGELOG.md` - this entry

#### Facts corrected before v2.4.0b2

A documentation check against the code before the second beta corrected:
the FAQ no longer claims the zombie grace default changed from 15 to 5
minutes; the Integration Health penalty is per config entry; update penalties
start after 7 days; the options list names both stale options; the
`recommendations` and `rec_core_lag` rows; the Lite vs. Pro table lists empty
devices; the README changelog section names empty devices, conditional ignore
labels, the German translation (#163) and the recent fixes; the smoke-test
guide names Spook for the label actions and the current coverage; CONTRIBUTING
describes the CI triggers exactly.

**Files changed:**
- `README.md`, `tests/README.md`, `CONTRIBUTING.md`
- `v2.4.0_CHANGELOG.md` - this entry

#### README changelog section matches dev

The README's v2.4.0 changelog section now lists the changes since v2.4.0b1
(#134, #154, recorder exclusion, stale monitoring, area ignore labels,
calculation failures, Brazilian Portuguese, punctuation, dashboard cards) and
corrects three statements: dead devices count only monitored entities that are
`unavailable` (`unknown` does not count, #143); the zombie grace default was
already 5 minutes in v2.3.0 and was not shortened from 15; the test count is
current.

**Files changed:**
- `README.md` - v2.4.0 changelog section
- `v2.4.0_CHANGELOG.md` - this entry

#### Zombies are an availability signal, not a deletion list (#154)

A zombie only means that an entity has been `unavailable` or `unknown` for
longer than the grace period; it does not prove that the entity is orphaned,
unused or safe to delete. The zombie recommendation now ends with "Check
before deleting: unavailable is not the same as unused." (English and
Brazilian Portuguese), and the README says the same in the zombie section, the
attribute table (the list is capped at 100, `zombie_count` carries the full
total) and a new FAQ entry. Automations should keep using the `rec_zombie`
flag rather than the recommendation text.

**Files changed:**
- `custom_components/haghs/const.py`, `strings.json`, `translations/en.json`,
  `translations/pt-BR.json` - recommendation text
- `tests/test_recommendations_i18n.py` - the new wording in every language file
- `README.md` - zombie section, attribute table, FAQ
- `v2.4.0_CHANGELOG.md` - this entry

No score, attribute, flag or option change.

#### CLAUDE.md reduced to repository facts

`CLAUDE.md` now only lists facts and workflow rules that apply to every
developer and coding agent: where code and tests live, what CI checks, the
local-only runtime, translation files, the branch and PR model, and which
documents the owner maintains. Assistant-specific instructions and the rule
to ask before modifying any Python file were removed.

**Files changed:**
- `CLAUDE.md` - shortened to repository facts
- `v2.4.0_CHANGELOG.md` - this entry

Documentation only; no code or behavior change.

#### Pro card: link each zombie entity to its more-info page

The Zombie Entities block in the Pro dashboard example now wraps each entity
name in an HTML link inside the domain `<details>` list. The target is built
in the Jinja variable `_info` from the existing `/config/entities` path
(`_ent`) plus `more-info-entity-id`. Entity IDs stay in `<code>`.

**Files changed:**
- `README.md` - Pro card zombie details block

Documentation only; no code or behavior change.

#### Manual smoke-test guide added to the test suite docs (#85)

`tests/README.md` now documents a manual smoke test for live instances:
prerequisites plus a step-by-step checklist (setup, score consistency,
update cycle, zombie detection, ignore labels, repair flow, reload, logs)
with the expected result for each step. This closes the last remaining
acceptance criterion of #85.

**Files changed:**
- `tests/README.md` - new "Manual smoke test" section with checklist and
  verification log

Documentation only; no code or behavior change.

### Tests

#### Per-pillar coverage for the hardware and application pillars (#107)

**Problem:** `coordinator.py` was at 69 % and several scoring paths had no
test at all: the disk tiers, the classic CPU/RAM fallback with its clamps,
the integration-health cap, both database size paths, the recorder bonus, the
core-update lag and every `rec_*` flag branch. A future threshold edit could
then change scores without a single test failing.

**Change:** The suite grows from 103 to 211 tests and `coordinator.py`
reaches 100 % statement and branch coverage; the package total moves from
66 % to 87 %. No production code changed.

**Files changed:**
- `tests/factories.py` (new) - shared factories `make_coordinator`,
  `patch_psi` and `patch_disk` for the pillar tests
- `tests/test_hardware_tiers.py` (new) - tier boundaries of all five penalty
  helpers, PSI file parsing, `_get_float`
- `tests/test_hardware_disk.py` (new) - sd-card / emmc and SSD threshold
  cases
- `tests/test_hardware_assembly.py` (new) - PSI vs classic fallback, three vs
  four component average, sensor value clamps
- `tests/test_application_components.py` (new) - integration health, database
  sizes (external sensor and local sqlite), recorder bonus, core lag
- `tests/test_recommendation_branches.py` (new) - every recommendation text
  and `rec_*` flag branch
- `tests/test_ignore_paths.py` (new) - label, device and disabled-entity
  ignore paths plus the safety-net fallbacks
- `tests/README.md` - layout and coverage sections updated

## v2.3.0 - 2026-05-25 and earlier

All changes up to v2.3.0.

### New Features

#### Power Supply Status Detection (#21)

Auto-detect under-voltage conditions on Raspberry Pi devices. When `binary_sensor.rpi_power_status` reports a problem, a flat 20-point penalty is applied to the hardware score. No user configuration required — the check is skipped automatically on non-RPi hardware.

**Files changed:**
- `custom_components/haghs/coordinator.py` — Added power supply check in `_async_calc_hardware()`, extended `_HardwareResult` with `p_power`, added recommendation in `_build_recommendations()` *(originally landed in `__init__.py`; relocated by the PR #49 refactor in the same release)*
- `custom_components/haghs/const.py` — Added `REC_POWER_UNSTABLE` recommendation template

#### Config flow refactor + RepairsFlow for missing fallback sensors (#49)

Builds on the `LabelSelector` change (#30) and reshapes setup so that CPU and
RAM sensors are only required when Linux PSI data is unavailable. When PSI is
available the user no longer has to pick percentage sensors at all; HAGHS uses
the host's stall-time data directly.

**What changed:**
- `coordinator.py` — extracted `HaghsDataUpdateCoordinator` from `__init__.py`
  into its own module. No scoring logic changes.
- `config_flow.py` — `_schema_with_psi()` builds the schema with optional
  CPU/RAM when PSI is available, required otherwise. Schema definitions
  (`FALLBACK_SENSORS_SCHEMA`, `_BASE_SCHEMA`, `_EXTRA_OPTIONS_SCHEMA`)
  deduplicated between setup and options flow. Switched to
  `add_suggested_values_to_schema()` and `UnitOfTime.SECONDS`.
- `repairs.py` (new) — `MissingFallbackSensorRepairFlow` lets users supply
  CPU/RAM sensors through the Repairs UI if PSI becomes unavailable post-setup
  (e.g. after a Docker host change), without uninstalling/reinstalling.
- `__init__.py` — gates setup on PSI-or-fallbacks. If both are missing,
  raises `ConfigEntryError(translation_key="fallback_missing")` and creates a
  fixable repair issue. Adds `async_migrate_entry` to migrate legacy text
  ignore-label values to label IDs.
- `const.py` — added `VersionInformation` (frozen dataclass for ordered
  version comparison) and `IssueIds` (StrEnum of issue identifiers).
- `strings.json` / `translations/en.json` — added `fallback_missing` issue
  and exception, plus the repair-flow `confirm` step.

**Bumps:** `VERSION = 3`, `MINOR_VERSION = 2`.

**Migration:** `_migrate_ignore_label_value` rewrites legacy text labels to
label IDs and is idempotent — already-migrated entries are detected via
`label_registry.async_get_label(label_value)` and skipped, so future
`_CONFIG_VERSION` bumps cannot re-run the conversion and create duplicate
labels.

**Co-authored-by:** [@gustavakerstrom](https://github.com/gustavakerstrom)

#### Pattern-based ignore for entities without unique IDs (#64)

**Problem:** Integrations such as `monitor_docker` and the legacy `torque`
sensor create entities without a unique ID. Those entities exist only in
the state machine, have no entity-registry entry, and therefore cannot
carry a label. Users had no way to exclude them from zombie detection or
pending-update penalties.

**Fix:** A new optional `ignore_patterns` field accepts a list of glob
patterns matched against `entity_id` (e.g. `sensor.docker_*`). Patterns
are compiled once during coordinator init via `fnmatch.translate`;
invalid patterns are skipped with a `WARNING` so a single typo does not
disable the rest. The matching is centralised in a new `_is_ignored()`
helper that consolidates the three exclusion sources in a documented
order: pattern match → label on entity → label on device.

**Behaviour change:** `_calc_updates()` previously honoured only the
ignore label on the entity itself. It now also respects device-level
labels and the new patterns via the shared `_is_ignored()` helper, so
the exclusion behaviour is consistent across the zombie and update
pillars.

**Migration:** `_CONFIG_VERSION` bumped to (3, 3). The migration is a
no-op for v3.2 entries beyond the version stamp; `async_migrate_entry`
now early-returns when the entry is already at the current version, so
re-running it is safe.

**Files changed:**
- `custom_components/haghs/const.py` — `CONF_IGNORE_PATTERNS`,
  `_CONFIG_VERSION` (moved from `config_flow.py`, bumped to 3.3)
- `custom_components/haghs/config_flow.py` — `TextSelector(multiple=True)`
  in the schema; imports `_CONFIG_VERSION` from `const`
- `custom_components/haghs/coordinator.py` — `_compile_patterns()`,
  `_is_ignored()`, ignore patterns wired into `_calc_zombies` and
  `_calc_updates`
- `custom_components/haghs/__init__.py` — `async_migrate_entry` bumps to
  `_CONFIG_VERSION` and early-returns at current version
- `custom_components/haghs/strings.json` + `translations/en.json` —
  field label and description for `ignore_patterns`
- `tests/test_zombies.py` — `_compile_patterns` unit tests plus
  pattern-match cases for `_calc_zombies` (including combined label +
  pattern)
- `tests/test_migration.py` — updated to assert against the dynamic
  `_CONFIG_VERSION` and a new "already at current version" no-op case

#### Boolean recommendation flags as state attributes

**Problem:** Dashboard cards and external integrations had to parse the
`recommendations` string to react to individual advisor states. That made
templates brittle and version-sensitive every time the wording changed
(see the PSI-aware recommendation text section below).

**Fix:** The sensor now exposes ten boolean attributes alongside the
existing `recommendations` string. Each flag mirrors one trigger
condition of `_build_recommendations`:

```
rec_cpu_load
rec_ram_pressure
rec_io_pressure
rec_disk_low
rec_db_over_limit
rec_power_unstable
rec_backup_stale
rec_updates_pending
rec_zombie
rec_core_lag
```

Cards can check `state_attr(sensor.system_ha_global_health_score,
'rec_zombie')` directly. The key set is exported as `REC_FLAG_KEYS` in
`const.py` so tests and external consumers have a single source of
truth; the sensor forwards them via a comprehension. No existing
attribute was renamed or removed — the change is purely additive.

**Files changed:**
- `custom_components/haghs/const.py` — `REC_FLAG_KEYS` tuple
- `custom_components/haghs/coordinator.py` — `_is_disk_low_sd`,
  `_is_disk_low_ssd` helpers (extracted from `_build_recommendations`),
  new `_build_rec_flags` method, flags merged into `_async_update_data`
  return dict
- `custom_components/haghs/sensor.py` — forwards every `REC_FLAG_KEYS`
  entry into `extra_state_attributes`
- `tests/test_recommendations.py` — all flags False on empty result,
  key set matches `REC_FLAG_KEYS`, hardware and application penalties
  flip the right flags, SD-card / SSD / plenty-of-space cases for the
  combined `rec_disk_low`

#### PSI-aware recommendation text for CPU and RAM

**Problem:** Two community reports flagged that `"CPU load is impacting
score (6.5%)"` was being read as 6.5 % CPU utilization, when in fact the
value is the PSI stall-time percentage. Users who saw 38 % in System
Monitor and 6.5 % in the HAGHS Advisor concluded the integration was
reacting to the wrong value. The same ambiguity exists for the RAM
recommendation.

**Fix:** `REC_CPU_LOAD` and `REC_RAM_PRESSURE` have been split into two
variants each:
- `REC_CPU_LOAD_PSI` — "PSI CPU stall time is impacting score (X%)"
- `REC_CPU_LOAD_CLASSIC` — "CPU utilization is impacting score (X%)"
- `REC_RAM_PRESSURE_PSI` / `REC_RAM_PRESSURE_CLASSIC` analogously.

The hardware pillar now tracks `cpu_used_psi` and `ram_used_psi` on
`_HardwareResult` per metric, so the variant is chosen on a per-metric
basis (CPU could be PSI while RAM is classic in mixed setups). The IO
recommendation is unchanged because IO has no classic fallback in HAGHS.

**User-facing text drift:** Existing recommendation text changes. The
attribute name `recommendations` is unchanged, no scoring change, no
config-flow change. Dashboards parsing the text literally should update
to the new wording or — better — switch to the new boolean recommendation
flag attributes introduced in this release.

**Files changed:**
- `custom_components/haghs/const.py` — four new templates, old
  `REC_CPU_LOAD` / `REC_RAM_PRESSURE` removed
- `custom_components/haghs/coordinator.py` — `_HardwareResult` gains
  `cpu_used_psi` and `ram_used_psi`, set from `psi.cpu is not None` and
  `psi.memory is not None`; `_build_recommendations` picks the right
  variant
- `tests/test_recommendations.py` — new, with PSI vs classic for CPU
  and RAM, IO smoke test, mixed PSI/classic in the same run, and empty
  advice for an all-clear result

#### Configurable zombie + battery grace periods

**Problem:** The grace windows that decide *when* an `unavailable` /
`unknown` entity becomes a zombie were hardcoded — 15 minutes for the
general case, 60 minutes for `device_class: battery`. Users with a fast
home network and short outages want a tighter window; users with
sleeping tablets, seasonal devices, or quirky integrations want a more
lenient one. Either way, there was no way to tune it without forking the
code.

**Fix:** Both windows are now user-configurable in the Options Flow,
not the initial setup (they are runtime knobs, not setup prerequisites).
Two new `NumberSelector` fields:

- **Zombie grace period** (`zombie_grace_minutes`, default **15**,
  range **1–240**) — the general window for all zombie-domain entities.
- **Battery-class grace period** (`battery_grace_minutes`, default
  **60**, range **1–240**) — the separate window used only when an
  entity carries `device_class: battery` (Zigbee / Homematic radios
  routinely take longer to re-poll those devices).

Both knobs are independent (Option C from the design discussion):
setting `battery_grace_minutes` lower than `zombie_grace_minutes`
effectively turns the battery extension off, which is supported on
purpose.

**Backward compatibility:** No `_CONFIG_VERSION` bump. The new fields
are optional with documented defaults that match the previous
hardcoded values, so existing config entries behave identically until
the user opens the Options Flow and changes them.

**Files changed:**
- `custom_components/haghs/const.py` — `CONF_ZOMBIE_GRACE_MINUTES`,
  `CONF_BATTERY_GRACE_MINUTES`, `DEFAULT_ZOMBIE_GRACE_MINUTES = 15`,
  `DEFAULT_BATTERY_GRACE_MINUTES = 60`; removed the old
  `ZOMBIE_GRACE_SECONDS` / `BATTERY_GRACE_SECONDS` constants
- `custom_components/haghs/config_flow.py` — two `NumberSelector`
  entries in `_EXTRA_OPTIONS_SCHEMA` with `UnitOfTime.MINUTES`
- `custom_components/haghs/coordinator.py` — reads the values once at
  init into `self._zombie_grace_seconds` and `self._battery_grace_seconds`
  (minutes * 60), uses them in `_calc_zombies` instead of the constants
- `custom_components/haghs/strings.json` + `translations/en.json` —
  field labels and detailed descriptions that explain the trade-off
  and call out the battery defaults explicitly
- `README.md` — *Options Flow (Runtime Settings)* section lists the
  new fields with their defaults and ranges
- `tests/test_zombies.py` — five new tests covering: shorter custom
  zombie grace catches a zombie earlier; longer custom zombie grace
  hides one; custom battery grace applies only to `device_class:
  battery`; default constants match the documented values; battery
  grace can be set below zombie grace without raising.

#### ZOMBIE_DOMAINS expanded to 22 device domains + per-domain breakdown

**Problem (community report):** A user noticed that after upgrading
Zigbee2MQTT (2.9.2 → 2.10.1) several Hue lights went `unknown`, but
HAGHS never flagged them. Root cause: `ZOMBIE_DOMAINS` was a short
nine-domain whitelist (`sensor`, `binary_sensor`, `switch`, `light`,
`fan`, `climate`, `media_player`, `vacuum`, `camera`). Entities in
`cover`, `lock`, `select`, `number`, `valve`, … were silently skipped.

**Fix:** `ZOMBIE_DOMAINS` now covers 22 device-class domains, sorted
alphabetically with a comment documenting the selection rule:

`alarm_control_panel`, `binary_sensor`, `camera`, `climate`, `cover`,
`device_tracker`, `fan`, `humidifier`, `lawn_mower`, `light`, `lock`,
`media_player`, `number`, `remote`, `select`, `sensor`, `siren`,
`switch`, `text`, `vacuum`, `valve`, `water_heater`.

**Deliberately excluded:** `button` and `event`. Both default to
`unknown` (a button that has never been pressed reports `unknown`),
so including them would false-positive every freshly installed
button. Helpers (`input_*`, `counter`, `timer`), logic entities
(`automation`, `script`, `scene`), HA-internal domains (`person`,
`zone`, `group`, `sun`) and cloud-heavy domains (`weather`,
`calendar`) are excluded for the same kind of reason — their
`unavailable` / `unknown` is not a hardware-health signal.

**New attribute `zombie_count_per_domain`:** A small `dict[str, int]`
that always reflects the **full** zombie count grouped by domain,
even when the `zombie_entities` list itself is truncated. Dashboards
can render a per-domain breakdown to identify which integration is
producing the outage (e.g. `{"sensor": 12, "light": 8, "cover": 4}`).

**Listing cap raised:** `zombie_entities` cap raised from 20 to 100
entries via the new `ZOMBIE_LIST_CAP` constant. The HA state machine
caps each attribute payload at 16 KB; 100 entity ids with the
`[unregistered] ` prefix accounted for stay well below that. The
`zombie_count` and the new per-domain dict always carry the full
totals, the cap only applies to the listing.

**Score drift:** Users with entities in the newly covered domains
that have been `unavailable` / `unknown` past the grace window now
see their score reflect that. Documented per the
backward-compatibility rule in `HAGHS_PHILOSOPHY.md`. Adding an
ignore label, an ignore pattern, or disabling the entity restores
the previous score immediately.

**Files changed:**
- `custom_components/haghs/const.py` — `ZOMBIE_LIST_CAP = 100`
- `custom_components/haghs/coordinator.py` — `ZOMBIE_DOMAINS` rewritten
  to 22 entries with a selection-rule comment; `_calc_zombies` now
  also returns a `zombie_per_domain` dict and uses the new constant
  for capping; `_ApplicationResult` carries the new field; data dict
  in `_async_update_data` exposes `zombie_count_per_domain`
- `custom_components/haghs/sensor.py` — forwards
  `zombie_count_per_domain` into `extra_state_attributes`
- `tests/test_zombies.py` — existing tuple unpacks updated to the
  new 4-tuple; four new tests covering newly included domains,
  `button.unknown` regression guard, list-cap behaviour with
  truthful count, and per-domain accuracy with mixed grace status

#### Multiple ignore labels + dynamic toggling via HA-native services

**Problem (community feedback):** HAGHS' ignore mechanism accepted only
*one* label. Users with multiple exclusion contexts — e.g. a permanent
`haghs_ignore` set plus a temporary `urlaub` (vacation) set — had to
constantly re-tag entities back and forth. Watchman exposes a list and
a dedicated service, which the reporter pointed at as the desired UX.

**Fix:** The single `CONF_IGNORE_LABEL` field is replaced with the
plural `CONF_IGNORE_LABELS` and rendered as a multi-select
`LabelSelector(multiple=True)` in both Setup and Options flow. The
shared `_is_ignored()` helper now matches entity/device labels against
any configured label, so a single match excludes.

**Dynamic toggling without a HAGHS-specific service:** Instead of
adding a `haghs.set_ignore_labels` action, HAGHS relies on Home
Assistant's existing `homeassistant.add_label_to_entity` and `homeassistant.remove_label_from_entity` service actions. List
the toggle labels (e.g. `vacation`) in the HAGHS *Ignore labels*
field, then assign/remove the label from entities or devices from any
automation. HAGHS picks up the change on its next refresh, no reload
required. README documents the full pattern with a vacation example.

**Migration:** `_CONFIG_VERSION` bumped to (3, 4). A new
`_migrate_label_to_labels()` migration step runs for entries at
`<= (3, 3)` and converts the legacy single value into the new list,
removing the deprecated key. The step is idempotent and order-aware
relative to the existing label-name → label-id rewrite from (3, 2):
entries coming from 2.x are first slugified, then promoted to the
list. `CONF_IGNORE_LABEL` remains defined in `const.py` for the
migration code only.

**Files changed:**
- `custom_components/haghs/const.py` — `CONF_IGNORE_LABELS` added,
  `CONF_IGNORE_LABEL` marked deprecated, `_CONFIG_VERSION` to (3, 4)
- `custom_components/haghs/config_flow.py` — schema uses
  `LabelSelector(multiple=True)` keyed by `CONF_IGNORE_LABELS`
- `custom_components/haghs/coordinator.py` — `self.ignore_labels:
  list[str]` and multi-match in `_is_ignored()`
- `custom_components/haghs/__init__.py` — `async_migrate_entry` runs
  the new (3, 3) → (3, 4) step; `_migrate_label_to_labels()` helper
- `custom_components/haghs/strings.json` + `translations/en.json` —
  plural field label and descriptions that point at
  `homeassistant.add_label_to_entity` /
  `homeassistant.remove_label_from_entity` for dynamic use
- `README.md` — Label Configuration section rewritten with a working
  automation example
- `tests/test_migration.py` — new 3.3 → 3.4 migration test, existing
  integration tests adjusted to assert on `CONF_IGNORE_LABELS`, four
  new unit tests for `_migrate_label_to_labels`
- `tests/test_zombies.py` — `test_label_and_pattern_combined`
  switched to the plural key; two new tests for multi-label matching
  and the empty-list no-op case

#### 7-day update grace period (#26)

**Problem:** `update_count` deducted 5 points per pending update entity as
soon as the entity went `on`. Users who normally install updates within
a few days saw their score drop and recover repeatedly, which is noise
rather than a real health signal.

**Fix:** `_calc_updates()` now records a first-seen timestamp per pending
update entity in `hass.data[DOMAIN][DATA_UPDATE_FIRST_SEEN]` and only
counts an entity toward the penalty after it has been pending for at
least `UPDATE_GRACE_DAYS = 7`. Entities still appear in `pending_updates`
immediately so users see what is queued; the `p_core_lag` penalty for
HA Core lagging ≥ 3 minor versions is unchanged. Installed updates are
pruned from the tracking dict on the next refresh.

**Persistence note:** The tracking dict lives in `hass.data` (in-memory).
On HA restart all timestamps reset, which intentionally re-grants the
grace period — preferable to writing yet another small storage file.

**Files changed:**
- `custom_components/haghs/const.py` — `DATA_UPDATE_FIRST_SEEN`,
  `UPDATE_GRACE_DAYS`
- `custom_components/haghs/coordinator.py` — `_update_first_seen` dict
  on the coordinator, age check + pruning in `_calc_updates()`
- `tests/test_updates.py` — new file covering fresh / mid-grace / past-
  grace updates, mixed-age set, pruning, reload persistence, ignore
  pattern integration, and backup-pillar sanity

### Bug Fixes

#### Registry-race guard now actually defers during HA startup

**Problem (discovered via the v2.3 test bootstrap):** The registry-race
guard in `HaghsDataUpdateCoordinator.__init__` used `hass.is_running`
to decide whether the entity registry was loaded. Home Assistant Core
defines `is_running` as `state in (CoreState.starting, CoreState.running)`,
so during the `starting` phase the guard saw `True`, skipped registering
the `EVENT_HOMEASSISTANT_STARTED` listener, and `_calc_zombies` ran the
full detection path before the entity registry (with ignore labels) was
loaded from storage. The defer-during-startup behaviour described in
the docstring and intended in #13 therefore never engaged within the
narrow startup window where it matters.

**Fix:** Replace `hass.is_running` with `hass.state == CoreState.running`.
The guard now correctly evaluates to `False` while HA is `starting`,
the listener is registered, detection is deferred, and `_async_registries_ready`
fires on `EVENT_HOMEASSISTANT_STARTED` to enable detection cleanly.

Surfaced by `tests/test_zombies.py::test_zombies_skipped_during_startup`
and `test_zombies_detected_after_started_event`, both of which assert
`coordinator._registries_ready is False` during `CoreState.starting`.

#### Optional fields no longer revert after HA restart

**Problem (community feedback):** A user reported that clearing the
`db_sensor` field in the Options dialog "worked" only until the next
Home Assistant restart, after which the originally (mis-)configured
sensor reappeared. Investigation showed the same latent bug for every
clearable optional field: `db_sensor`, `cpu_sensor`, `ram_sensor`,
`ignore_labels`, and `ignore_patterns`.

**Root cause:** `vol.Optional(KEY)` schema entries without a `default`
produce a `user_input` dict that simply omits the key when the user
leaves the field empty. The options handler passed `user_input` straight
through to `async_create_entry`, so the omitted key never reached
`entry.options`. The coordinator merges runtime config as
`{**entry.data, **entry.options}` (`coordinator.py:218`), which means
the original value from `entry.data` came back to life on the next
boot — exactly what the user had tried to clear.

**Fix:** A new `_normalize_optional()` helper in `config_flow.py`
walks a tuple of nullable-optional keys before
`async_create_entry` and forces every missing or falsy value to an
explicit `None` (scalars) or `[]` (label / pattern lists). The
normalization runs in both the initial config flow and the options
flow, so the data format is consistent end-to-end.

**Migration / user action:** No schema migration needed — the fix is
forward-compatible. Users who are stuck on a wrong value just need to
open the integration's *Configure* page once, leave the field empty,
and click *Submit*. That writes an explicit `None` / `[]` into
`entry.options`, which then correctly overrides `entry.data` on every
restart.

**Files changed:**
- `custom_components/haghs/config_flow.py` — new
  `_NULLABLE_OPTIONAL_KEYS` tuple, `_normalize_optional()` helper,
  applied in `async_step_user` and `async_step_init`
- `tests/test_options_flow.py` — new file: five regression tests
  covering db, ignore labels, ignore patterns, CPU/RAM fallbacks
  under PSI, and a positive case verifying that non-empty
  submissions are not normalized away

#### Registry-disabled entities are silently ignored

**Problem (community feedback):** Disabling an entity in
*Settings > Devices & Services > Entity > Disable entity* is the clearest
"I don't want this entity active" signal Home Assistant provides, but
HAGHS still flagged the entity as a zombie (or counted a disabled update
toward the penalty) as long as the state machine kept the last
`unavailable` / `unknown` value around. Users had to additionally apply
the `haghs_ignore` label, which the reporter rightly called cumbersome.

**Fix:** The shared `_is_ignored()` helper now early-returns `True` when
`entity_entry.disabled_by` is not `None`, regardless of the source
(`USER`, `INTEGRATION`, `CONFIG_ENTRY`, `DEVICE`, `HASS`). Because the
helper is the single chokepoint for both `_calc_zombies` and
`_calc_updates`, disabled entities now drop out of both pillars at once.

`hidden_by` is intentionally **not** treated as ignore — hidden entities
are still functional and a user may want HAGHS to keep watching them. To
exclude a hidden entity, disable it instead or apply the ignore label.

**Score drift:** Users with disabled entities that previously appeared
in `zombie_entities` or `pending_updates` will see their score rise.
Per the backward-compatibility rule in `HAGHS_PHILOSOPHY.md`, documented
here; no scoring formula change.

**Files changed:**
- `custom_components/haghs/coordinator.py` — `_is_ignored()` gets a new
  cheapest-first `disabled_by` check ahead of patterns + labels
- `tests/test_zombies.py` — disabled entity not counted as zombie;
  regression test that `hidden_by=USER` is still tracked
- `tests/test_updates.py` — disabled update entity excluded from
  `update_count`, `pending_updates` and the first-seen tracker

#### Extended zombie grace for battery-class entities (#62)

**Problem:** Zigbee/Homematic battery devices routinely take longer than
15 minutes to re-poll after the coordinator restarts, so the standard
zombie grace window flagged perfectly-healthy battery sensors as zombies
every time the radio came back.

**Fix:** `_calc_zombies()` now picks the grace window based on
`state.attributes.device_class`: 60 minutes for `battery`, the existing
15 minutes for everything else. Reading the device class from the state
attributes works for both registered and unregistered entities, so the
fix covers unregistered ghost zombies (#61) too.

**Files changed:**
- `custom_components/haghs/const.py` — `ZOMBIE_GRACE_SECONDS = 900`,
  `BATTERY_GRACE_SECONDS = 3600`
- `custom_components/haghs/coordinator.py` — per-entity grace selection
  in `_calc_zombies()`
- `tests/test_zombies.py` — battery 30 min skipped, battery 61 min
  counted, non-battery 30 min still counted (regression for the
  standard window)

#### Hard cap: app score never reaches 100 while zombies exist (#61)

**Problem:** The recorder config bonus (+10) could fully negate a small
ratio-based zombie penalty on large instances, returning `app_score = 100`
even when zombies were actively reported in the `zombie_entities`
attribute. This violates the transparency rule in `HAGHS_PHILOSOPHY.md`:
a perfect score must reflect zero detected issues. Example from #61:
3 zombies / 300 entities -> `p_zombie = 7`, with bonus `100 - 7 + 10`
clamps to 100.

**Fix:** After the existing `min(100, ...)` clamp in
`_async_calc_application()`, an additional `if zombie_count > 0:
app_final = min(99, app_final)` enforces the cap. Lower scores are
untouched; only the boundary case where the calculation lands at 100 is
pulled back to 99 when zombies are present.

**Score drift:** Users with both detected zombies and a config bonus
that previously pushed them to 100 will now see 99. Adding an ignore
label (or pattern, #64) for entities they intentionally keep brings
them back to 100. Documented per the backward-compatibility rule.

**Files changed:**
- `custom_components/haghs/coordinator.py` — `_async_calc_application()`
  hard-cap line after the existing clamp
- `tests/test_application.py` — new file with three cases: cap triggers
  when a single zombie meets a full bonus, score 100 still possible
  without zombies, cap does not inflate naturally low scores

#### Surface unregistered "ghost" zombies in the attribute (#61)

**Problem:** Entities that exist in HA's state machine but have no entry in
the entity registry were correctly counted as zombies but were invisible
through the HA UI, so users could not identify or resolve them. The
`zombie_entities` attribute gave no hint that these entities were
unregistered.

**Fix:** Such entities are now prepended with `[unregistered] ` in the
`zombie_entities` attribute, and a `WARNING` log entry is emitted once per
entity id per coordinator instance so the entity id is searchable in
*Settings > System > Logs*. Scoring is unchanged: ghost zombies count the
same as registered zombies for `zombie_count` and `p_zombie`.

**Files changed:**
- `custom_components/haghs/const.py` — `ATTR_UNREGISTERED_PREFIX`
- `custom_components/haghs/coordinator.py` — `_logged_ghost_entities`,
  ghost branch in `_calc_zombies`
- `tests/test_zombies.py` — registered vs unregistered formatting,
  log-once-per-id, distinct ghosts each warned

#### Defer zombie detection until HA finishes startup (#62)

**Problem:** A user reported that battery sensors reappeared in the
`zombie_entities` attribute after a full system restart even though the
`haghs_ignore` label was correctly assigned. Likely cause: HAGHS evaluated
zombies on its first refresh while the entity registry was still being
restored from storage, so `entity_entry.labels` was empty for the affected
entities and the ignore-label check found no match.

**Fix:** The coordinator now exposes a `_registries_ready` flag that is
`True` if `hass.is_running` at construction time. When the flag is `False`
the coordinator subscribes to `EVENT_HOMEASSISTANT_STARTED` once and flips
the flag from a `@callback`. `_calc_zombies()` returns an empty result
while the flag is `False` and logs at debug level. This complements the
restart-grace fix above: restart-grace handles the recorder-restored
`last_changed`, the registry-race guard handles the labels.

**Files changed:**
- `custom_components/haghs/coordinator.py` — `_registries_ready` flag,
  `_async_registries_ready` listener, early-return in `_calc_zombies`
- `tests/test_zombies.py` — startup-skip, post-`EVENT_HOMEASSISTANT_STARTED`
  resumption, and immediate-readiness when HA is already running

#### Zombie grace period after HA restart (#27)

**Problem:** After a HA restart, states are restored from the recorder along
with their historical `last_changed` timestamps. An entity that was
`unavailable` for 2 hours before shutdown ends up with `last_changed = "2 h
ago"` immediately on boot, so the existing 15-minute grace period was bypassed
and the entity counted as a zombie right after every restart.

**Fix:** `_calc_zombies()` now uses `max(state.last_changed, boot_time)` as
the baseline for the grace check. The boot-time anchor is captured the first
time the coordinator initialises in a HA process and stored in `hass.data`,
so it survives integration reloads. Within ~15 minutes of boot, restored
zombies are ignored; afterwards the regular ratio penalty applies again.

**Files changed:**
- `custom_components/haghs/const.py` — `DATA_BOOT_TIME` key
- `custom_components/haghs/coordinator.py` — boot-time capture in `__init__`,
  `effective_seen` baseline in `_calc_zombies()`
- `tests/test_zombies.py` — new restart-grace cases plus a regression test
  that the boot baseline is shared across coordinator reloads

#### Zombie penalty denominator now counts only ZOMBIE_DOMAINS (#9)

**Problem:** `p_zombie` was computed as `zombie_count / total_states`, where
`total_states` came from `hass.states.async_all()` and therefore included
domains that can never be zombies (`automation`, `script`, `person`, `zone`,
`input_boolean`, …). Instances with many automations and few sensor entities
were artificially under-penalised compared to pure-sensor setups for the same
number of zombies.

**Fix:** The denominator is now restricted to entities in `ZOMBIE_DOMAINS`,
counted in the same loop as zombie detection so there is no extra pass over
the state machine.

**Score drift:** Users with mostly sensor entities see roughly the same score.
Users with large numbers of automations or scripts may see a higher zombie
penalty that more accurately reflects the share of unhealthy sensor-class
entities. Score 100 remains only achievable with zero zombies thanks to the
hard cap from #61 (separate entry above).

**Files changed:**
- `custom_components/haghs/coordinator.py` — `_calc_zombies()`
- `tests/test_zombies.py` — new, covering the new denominator semantics and
  confirming the grace period is unaffected

#### Ignore Label: TextSelector replaced with LabelSelector (#30)

**Problem:** Custom ignore labels with special characters (e.g. `X:Warning:Ignore`) or different casing failed silently. The `TextSelector` stored the user-typed label *name*, but Home Assistant's entity/device registry uses slugified *label IDs* internally. A label named `X:Warning:Ignore` gets the ID `x_warning_ignore`, causing the comparison to always fail.

**Fix:** Replaced `TextSelector` with `LabelSelector` in both ConfigFlow and OptionsFlow. The `LabelSelector` stores the correct label ID directly, making the existing comparison logic work for any label — including those with special characters, colons, or mixed casing.

**Files changed:**
- `custom_components/haghs/config_flow.py` — TextSelector → LabelSelector, VERSION 2 → 3
- `custom_components/haghs/strings.json` — Updated ignore_label description
- `custom_components/haghs/translations/en.json` — Updated ignore_label description

**Migration:** Existing users with custom ignore labels need to re-select their label once in HAGHS options after updating. Users with the default `haghs_ignore` are not affected.

### Repository / Workflow

#### Contributor guidelines and PR template

Added a top-level `CONTRIBUTING.md` and `.github/pull_request_template.md` to
codify the branching, language, changelog, async-first, I18n, typing and
review rules derived from `HAGHS_PHILOSOPHY.md` and
`DEVELOPMENT_GUIDELINES.md`. Contributors now get a single entry point and an
automatic PR checklist. No integration behavior changed.

**Files changed:**
- `CONTRIBUTING.md` — new
- `.github/pull_request_template.md` — new

### Documentation

#### External database: SQL sensor walkthrough (#63)

Rewrote the *External Database* section with a complete, no-YAML setup guide
for monitoring MariaDB or PostgreSQL via the SQL integration. Includes
connection string template, the exact size query, column mapping, and the
required Advanced Options (Unit of Measurement `MB`, Device Class `Data size`,
State Class `Measurement`).

**Files changed:**
- `README.md` — *External Database* section

#### Setup paths corrected to "Devices & Services" (#66)

Aligned all setup-path references with the current Home Assistant menu
structure (`Settings > Devices & Services > …`). Replaces the legacy
`Settings > Integrations > …` wording in the installation, options-flow,
external-database and FAQ sections.

**Files changed:**
- `README.md` — installation, System Monitor prerequisite, External Database,
  FAQ sections

#### UI Integration: clarified card YAML usage (#65)

Issue #65 was closed as *wontfix* — the YAML samples in the README are
card-level configuration and must be added via *Add Card → Manual* on a
dashboard, not pasted into the raw dashboard editor (which expects a full
`views:` structure).

#### Lite card: render recommendations again (follow-up to #65)

The HAGHS Lite card had an empty truthy branch in the recommendations
block, so the card always fell through to the all-clear message even
when the `recommendations` attribute carried active warnings. The Pro
card already prints the value via `{{ rec }}` in the same shape; the
Lite card now matches that.

**Files changed:** `README.md` — HAGHS Lite YAML block.

#### Config-audit tips in both cards (#67)

A new "💡 Tips to improve your score" block appears in both the Lite
and Pro cards when `recorder_keep_days` is unset or
`recorder_filter_active` is false, listing which Config Audit bonus
points are not yet earned (+5 pts each). Users below 100 points with
no active advisor warnings now have an actionable explanation. No
integration code change — both attributes were already exposed.

**Files changed:** `README.md` — HAGHS Lite + HAGHS Pro YAML.

#### Documentation for v2.3 features

Added README coverage for the new v2.3 surface area:
- Label Configuration section gained a *Pattern-Based Ignore* subsection
  documenting `ignore_patterns` (#64) with glob examples and the
  invalid-pattern WARNING behaviour.
- Sensor Attributes table gained the ten `rec_*` boolean flags so
  dashboard authors can find them in one place.
- `psi_available` description in the Sensor Attributes table rewritten
  to match `_PsiData.available` semantics: True only when both CPU and
  memory PSI are present. Clarifies that I/O PSI is read independently
  and that Disk is always `psutil`-based, never PSI.

**Files changed:** `README.md` — Label Configuration + Sensor Attributes
sections.

#### `sensor.py` imports `HaghsDataUpdateCoordinator` from `.coordinator`

Replaces `from . import HaghsDataUpdateCoordinator` with a direct import
from the `coordinator` module. Removes the implicit re-export path
through `__init__.py` and matches the recommendation R1 from the PR #49
review thread. No runtime behaviour change.

**Files changed:** `custom_components/haghs/sensor.py`.

### Tests

#### Pilot pillar suite: power supply (#54 phase 3)

First per-pillar test file landed: `tests/test_hardware_power.py` is
the golden-input/output template that future pillar suites should
follow. Coverage:

- `p_power == 0` when the `binary_sensor.rpi_power_status` entity does
  not exist (non-RPi hardware path).
- `p_power == 20` when the entity reports `on` (under-voltage).
- `p_power == 0` for the `off`, `unavailable` and `unknown` states.
- `hardware_score <= 80` whenever `p_power == 20`, asserting the
  penalty is wired into the hardware-pillar averaging.
- `REC_POWER_UNSTABLE` appears in the advice list when power is
  flagged, and the `rec_power_unstable` boolean attribute mirrors
  that state.

Closes the third phase of #54. Phase 1 (infrastructure) and phase 2
(migration tests) landed in earlier commits.

