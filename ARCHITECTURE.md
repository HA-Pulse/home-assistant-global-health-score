# How HAGHS is built

For everybody who wants to change HAGHS. Users need none of this: what the score means is in [docs/scoring.md](docs/scoring.md).

## One cycle

HAGHS looks at Home Assistant once per interval. Every step has one place:

| Step | Where | What it does |
|---|---|---|
| 1. Read | `system.py` | A `System` is Home Assistant at one moment: states, registries and repairs, read once and given to every check |
| 2. Measure | `Check.async_measure` | What takes time: processor load, disk, database size. All checks at once, each pillar with a time limit |
| 3. Look | `checks/<name>/` | Each check says what it found (`look`) and what that costs and shows (`report`) |
| 4. Calculate | `scoring.py` | The one place for prices, caps, bonus and rounding, also for rules across checks |
| 5. Publish | `cycle.py`, `sensor.py` | The `Cycle` holds every report of the moment; the sensor's attributes come from it |

`coordinator.py` runs these steps and nothing else. If a pillar fails or hangs, its checks answer with `nothing` and the rest of the result stands.

The parts several checks share:

- `missing.py`: when an entity counts as missing, and the grace periods.
- `exclusions.py` and `pauses.py`: what the user does not want counted, for good or for a while.
- `memory.py`: what outlasts a restart. Checks read it; what they want remembered is in their report. `kept_file.py` is one value in a file of its own, `exclusion_days.py` one that counts how long each exclusion was not needed, `update_watch.py` one that compares before and after an update, `database_size.py` the last size a database sensor reported.
- `breaking_changes.py` with `breaking_changes.json`: the changes of Home Assistant that can break something, checked by hand and shipped with HAGHS. `tests/test_update_check.py` guards its form.
- `options.py` and `options_schema.py`: how an option is written, and the forms built from all of them.
- `recommendations.py` and `own_repairs.py`: the sentences and repairs, from what the checks advise.

## The checks

A check is a folder in `checks/` and a line in the list `checks/__init__.py`. It declares its sources of points, options, attributes, flags, tiles and texts, so everything else can ask the list instead of knowing names. `checks/base.py` explains every field.

Four rules keep checks independent. `tests/test_structure.py` enforces them:

- A check imports only `checks/base.py` and the shared parts. It knows neither the coordinator nor another check.
- A check only reads. What it wants written, remembered or raised as a repair is in its report.
- What a later check needs from an earlier one is in `Report.tells` and reaches it as `Context.told`. Example: the recorder check asks whether the database is within its limit.
- A rule that involves two checks' points belongs in `scoring.py`. Example: an integration that failed and its missing entities are one problem with one price.

## The panel

- `panel/snapshot.py` turns the last cycle into the data the panel draws. `panel/causes.py` groups what belongs together, `panel/history*.py` records moves, `panel/export*.py` writes the report.
- `panel/actions*.py` run what the user clicks. Each action checks the live state again, asks for a confirmation and writes the action log.
- `panel/frontend/` is plain JavaScript without a build step. Files ending in `-model.js` decide what to say and have no DOM, so `node --test` covers them.
- `panel/frontend/feel.js` and `feel-*.js` hold every movement of the panel. The shell calls them before and after each drawing, so a page draws only its final state and gets the movements without code of its own: rows of a list with a `data-key` (or a control with a focus key) fold and tick, a page with `data-step` moves step by step. A row that offers a push to a side says so with `swipeable` (`feel-swipe.js`; the line that explains it is `feel-hint.js`). The times and rules are in `feel-model.js`.
- `panel/frontend/sources.js` is generated from the checks (`python script/gen_docs.py`), so the pages know a new source without a change.

## Add a check

`tests/checks/probe/` is a complete small check that lives only in the tests. `tests/test_probe_check.py` proves that these steps are enough for the score, the sensor, the recommendations, the options, Today, Why, the history and the export.

1. Copy the folder to `checks/<name>/` and write the finding: a small frozen dataclass whose defaults mean "nothing found".
2. Fill in `look` (what is there), `report` (what it costs and shows) and `nothing` (what it says while its pillar failed). Something slow goes into `async_measure`.
3. Add its line to `CHECKS`. The position is the order in `score_deductions`, the attributes and the pages.
4. Add the words to `strings.json` and every file in `translations/`: the recommendations (the same keys as `texts`), the options, and the panel's words as in `tests/checks/probe/texts.json`. The English panel words also go into `panel/frontend/texts.js`.
5. Describe each new attribute in `script/docs_attributes.py` and the points in `docs/scoring.md`, then run `python script/gen_docs.py`.
6. Write its tests with plain values, as in `tests/checks/test_without_home_assistant.py`: no running Home Assistant, a few milliseconds.

Something new that is not certain starts as a hint without points: leave out `terms`. Points can follow once it has proven itself.

If the check needs something of its own in the panel, such as a list or a button, that is a page or an action in `panel/`, not part of the check.

## Limits

- No file above 600 lines, `coordinator.py` not above 500 (`tests/test_structure.py`). Split by what belongs together.
- No function above a complexity of 10 (Ruff, `pyproject.toml`).
- Every check of a cycle sees the same moment. Nothing calls the network.
