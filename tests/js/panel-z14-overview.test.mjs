// node --test: Z-20261214-14 point 1 (b5). The advisor card ("Berater") is dissolved once there is a complete
// snapshot: the database facts (size, retention, entity filter, Config-Audit bonus) are one line at Coverage's
// database tile, the notes without points and "Recommendations" follow the best next step, the sensor's ID moves to
// the Settings page; no empty card is left. Without a complete snapshot the advisor still lists the deductions.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { recorderLine, recorderShort } from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import * as settings from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { ICONS } from "../../custom_components/haghs/panel/frontend/dom.js";
import { LINKS } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";
import { context as settingsContext, server, tick } from "./settings-support.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const sample = read("../fixtures/panel/snapshot-sample.json");
const SENSOR = "sensor.system_ha_global_health_score";
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));

const ATTRIBUTES = {
  hardware_score: 97, application_score: 70, score_deductions: [], pillar_fallback_count: 0, pillar_fallbacks: [],
  db_size_mb: 412.34, recorder_keep_days: 10, recorder_filter_active: true, config_audit_bonus: 5,
  conditional_ignore_active: true,
  recommendations: "Maintenance: 1 update pending.\nRepairs: 1 open repair issue detected.",
};
const DB_LINE = "Database 412.3 MB · recorder keeps 10 days · entity filter on · Config-Audit bonus 5/10";
const DB_SHORT = "412.3 MB · 10 days · filter on · audit 5/10";

function overview(snapshot, attributes = ATTRIBUTES, narrow = false) {
  const ctx = overviewContext({ state: "81", attributes, snapshot });
  ctx.narrow = narrow;
  return withDocument(() => render(ctx));
}

const titleOf = (card) => card.find((child) => child.className === "t")[0]?.textContent;
const cards = (page) => page.find((node) => node.tag === "section" || node.className === "card pillars");
const cardTitled = (page, title) => cards(page).find((card) => titleOf(card) === title);
// b5 (owner design): Coverage's card has no head; "What HAGHS measures" stands above it.
const coverageOf = (page) => page.find((node) => node.className === "card cov-card")[0];

test("with a complete snapshot there is no advisor card, on a desktop and on a phone, and no empty card", () => {
  for (const narrow of [false, true]) {
    const page = overview(structuredClone(sample), ATTRIBUTES, narrow);
    const titles = cards(page).map(titleOf);
    assert.ok(!titles.includes(EN.panel_advisor), `${narrow}: ${titles.join(", ")}`);
    assert.ok(!page.textContent.includes(EN.panel_cap_advisor));
    // Every card shows something besides its head.
    for (const card of cards(page)) assert.ok(card.children.length > (titleOf(card) ? 1 : 0), titleOf(card));
  }
});

test("the database facts are one line at Coverage's database tile, which comes first and takes a full row", () => {
  const page = overview(structuredClone(sample));
  const coverage = coverageOf(page);
  const tiles = coverage.find((node) => node.className?.startsWith("tile-c"));
  const database = tiles.find((tile) => tile.dataset.check === "database");
  assert.equal(database.className, "tile-c wide");
  // b5 (owner design): the database tile first, a link (chevron) to the scoring docs in a new tab.
  assert.equal(tiles[0], database, "the wide tile comes first");
  assert.deepEqual([database.tag, database.href, database.target, database.rel], ["a", LINKS.database, "_blank", "noopener"]);
  // Review of #322 (round 2): the chevron, then the hidden " (opens in a new tab)" as the link's last child.
  assert.equal(database.children.at(-2).find((node) => node.tag === "path")[0].attributes.d, ICONS.chevron_right);
  assert.deepEqual([database.children.at(-1).className, database.children.at(-1).textContent],
    ["sr-only", " (opens in a new tab)"]);
  const facts = database.find((node) => node.className === "db-facts");
  assert.equal(facts.length, 1);
  // b5 (owner design): the short form on the tile, one line; the whole sentence is the tile's tooltip.
  assert.equal(facts[0].textContent, DB_SHORT);
  assert.equal(facts[0].textContent, recorderShort(ATTRIBUTES, EN));
  const name = database.find((node) => node.className === "lb")[0].textContent;
  // Review of #322 (round 3): the size's source ("found automatically") stays, before the whole sentence.
  assert.equal(database.title, `${name}: ${EN.panel_coverage_detail_db_auto} · ${recorderLine(ATTRIBUTES, EN)}`);
  // Only once on the page, and the old "// database and recorder" label is gone with the advisor card.
  assert.equal(page.find((node) => node.textContent === DB_SHORT && node.children.length === 0).length, 1);
  assert.equal(page.find((node) => node.textContent === DB_LINE && node.children.length === 0).length, 0);
  assert.ok(!page.textContent.includes(EN.panel_cap_recorder));
  // The other tiles keep their order and their size.
  const others = tiles.filter((tile) => tile !== database).map((tile) => tile.dataset.check);
  assert.deepEqual(others, sample.coverage.map((tile) => tile.check).filter((check) => check !== "database"));
  assert.ok(tiles.filter((tile) => tile !== database).every((tile) => tile.className === "tile-c"));
  assert.match(DISPLAY_STYLES, /\n\.cov \.tile-c\.wide \{ grid-column: 1 \/ -1; \}/);
});

test("a database tile that is not measured keeps its own line; the facts then follow the tiles", () => {
  const failed = structuredClone(sample);
  failed.coverage = failed.coverage.map((tile) => (tile.check === "database" ? { ...tile, status: "failed" } : tile));
  const coverage = coverageOf(overview(failed));
  const [database] = coverage.find((node) => node.dataset?.check === "database");
  assert.equal(database.find((node) => node.tag === "em")[0].className, "");
  assert.notEqual(database.find((node) => node.tag === "em")[0].textContent, DB_LINE);
  assert.deepEqual(coverage.find((node) => node.className === "note db-facts").map((node) => node.textContent), [DB_LINE]);
});

test("without a database tile the line follows the tiles; without the sensor's values there is no line", () => {
  const noTile = structuredClone(sample);
  noTile.coverage = noTile.coverage.filter((tile) => tile.check !== "database");
  const coverage = coverageOf(overview(noTile));
  const notes = coverage.find((node) => node.className === "note db-facts");
  assert.deepEqual(notes.map((node) => node.textContent), [DB_LINE]);
  const bare = { ...ATTRIBUTES };
  for (const key of ["db_size_mb", "recorder_keep_days", "recorder_filter_active", "config_audit_bonus"]) delete bare[key];
  const page = overview(structuredClone(sample), bare);
  assert.equal(page.find((node) => String(node.className).includes("db-facts")).length, 0);
  // b5 (owner design): the database tile stays first and wide, with its source as its line.
  const [database] = page.find((node) => node.className === "tile-c wide");
  assert.equal(database.dataset.check, "database");
  assert.equal(database.find((node) => node.tag === "em")[0].className, "");
});

test("notes without points and 'Recommendations' follow the best next step; no 'no notes' line", () => {
  const page = overview(structuredClone(sample));
  const help = cardTitled(page, EN.panel_help_title);
  // b5 (owner design): "Tips without points" after a divider, no monospace "// …" caption.
  const labels = help.find((node) => node.className === "tips-label").map((node) => node.textContent);
  assert.deepEqual(labels, [EN.panel_tips_title]);
  assert.equal(help.find((node) => node.className === "section-label").length, 0);
  // The conditional-ignore note (it links to Excluded) and no chip on a note.
  const notes = help.find((node) => node.className === "row note");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].href, "/haghs/excluded?entry=entry");
  assert.equal(notes[0].find((node) => node.className === "chip").length, 0);
  // "Recommendations" folded, closed until opened, with the sensor's lines; after the notes.
  const details = help.children.at(-1);
  assert.equal(details.tag, "details");
  assert.equal(details.children[0].textContent, EN.panel_sensor_text);
  assert.deepEqual(details.children.slice(1).map((node) => node.textContent),
    ["Maintenance: 1 update pending.", "Repairs: 1 open repair issue detected."]);
  // Without notes: no label, no "No notes without points right now.".
  const quiet = overview(structuredClone(sample), { ...ATTRIBUTES, conditional_ignore_active: false });
  const quietHelp = cardTitled(quiet, EN.panel_help_title);
  assert.equal(quietHelp.find((node) => node.className === "tips-label").length, 0);
  assert.ok(!quiet.textContent.includes("No notes without points"));
  for (const [language, texts] of Object.entries(LANGUAGES)) {
    assert.equal("panel_no_notes" in texts, false, language);
  }
  assert.equal("panel_no_notes" in EN, false);
});

test("nothing to gain: the best next step says so and still carries the notes and 'Recommendations'", () => {
  const empty = structuredClone(sample);
  empty.gains = { ...empty.gains, rows: [] };
  const help = cardTitled(overview(empty), EN.panel_help_title);
  assert.equal(help.find((node) => node.className === "clear")[0].textContent, EN.panel_help_empty);
  assert.equal(help.find((node) => node.className === "row note").length, 1);
  assert.equal(help.find((node) => node.tag === "summary").at(-1).textContent, EN.panel_sensor_text);
});

test("the overview no longer names the sensor's entity ID; Settings does", async () => {
  for (const snapshot of [structuredClone(sample), { ...structuredClone(sample), complete: false }]) {
    const page = overview(snapshot);
    assert.ok(!page.textContent.includes(SENSOR), String(snapshot.complete));
  }
  const fake = server();
  const ctx = settingsContext(fake, { stateObj: { entity_id: SENSOR, state: "81", attributes: {} } });
  settings.render(ctx);
  await tick();
  const page = settings.render(ctx);
  const line = page.children.at(-1);
  // The settings stand-in keeps each node's own text: the label, then the ID in monospace (class eid). Z-20261220-01:
  // the ID in its parts (text nodes), a <wbr> after every "." and "_" between letters or digits and nowhere else, so it
  // never breaks inside a part.
  const words = (node) => node.all((child) => child.textContent !== "").map((child) => child.textContent);
  const parts = ["sensor.", "system_", "ha_", "global_", "health_", "score"];
  assert.equal(parts.join(""), SENSOR);
  assert.equal(line.className, "settings-sensor");
  assert.deepEqual(words(line), [EN.panel_settings_sensor, ...parts]);
  const eid = line.all((child) => child.className === "eid");
  assert.equal(eid.length, 1);
  const shown = eid[0].all((child) => child.tagName === "#TEXT" || child.tagName === "WBR");
  assert.deepEqual(shown.map((child) => (child.tagName === "WBR" ? "<wbr>" : child.textContent)),
    parts.flatMap((part, index) => (index ? ["<wbr>", part] : [part])));
  assert.equal(EN.panel_settings_sensor, "Score sensor");
  assert.equal(LANGUAGES.de.panel_settings_sensor, "Score-Sensor");
  for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language].panel_settings_sensor, "Score sensor");
  // The entry's own entity ID when the state is not there; nothing without either.
  const byEntry = settings.sensorLine({ ...ctx, stateObj: undefined, entry: { entry_id: "home", entity_id: SENSOR } });
  assert.deepEqual(words(byEntry), [EN.panel_settings_sensor, ...parts]);
  assert.equal(settings.sensorLine({ ...ctx, stateObj: undefined, entry: { entry_id: "home" } }), null);
});

test("without a complete snapshot the advisor card stays: deductions, notes, database line, 'Recommendations'", () => {
  const attributes = {
    ...ATTRIBUTES,
    score_deductions: [{ source: "updates", pillar: "application", points: -5, count: 1 }],
    update_count: 1,
  };
  const page = overview({ ...structuredClone(sample), complete: false }, attributes);
  const advisor = cardTitled(page, EN.panel_advisor);
  assert.ok(advisor, "advisor card");
  assert.ok(advisor.find((node) => node.className === "row").length >= 1);
  assert.ok(advisor.textContent.includes(EN.panel_tips_title)); // b5: the label without "// "
  assert.ok(advisor.textContent.includes(DB_LINE));
  assert.equal(advisor.find((node) => node.tag === "summary").at(-1).textContent, EN.panel_sensor_text);
  assert.equal(advisor.find((node) => node.className === "foot").length, 0, "no sensor foot");
});

test("the database tile's short line: the full line's parts in short, in every language; one line with an ellipsis", () => {
  const full = { db_size_mb: 816, recorder_keep_days: 7, recorder_filter_active: true, config_audit_bonus: 10 };
  assert.equal(recorderShort(full, EN), "816.0 MB · 7 days · filter on · audit 10/10");
  assert.equal(recorderShort(full, { ...EN, ...LANGUAGES.de }), "816.0 MB · 7 Tage · Filter aktiv · Prüfung 10/10");
  // Code review of 9c779a3, point 5: the parts of the full line in the same cases; a size not measured and a missing
  // recorder stay (no filter without a recorder); unknown bonus and filter are left out.
  assert.equal(recorderShort({ db_size_mb: 0, recorder_keep_days: 1, recorder_filter_active: false }, EN),
    "size not measured · 1 day · no filter");
  assert.equal(recorderShort({ db_size_mb: 3.25, recorder_keep_days: null, recorder_filter_active: true }, EN),
    "3.3 MB · recorder not found");
  assert.equal(recorderShort({ db_size_mb: 0, recorder_keep_days: null }, EN), "size not measured · recorder not found");
  assert.equal(recorderShort(null, EN), null);
  const keys = {
    panel_db_days: ["{days} days", "{days} Tage"], panel_db_days_one: ["{days} day", "{days} Tag"],
    panel_db_filter_on: ["filter on", "Filter aktiv"], panel_db_filter_off: ["no filter", "kein Filter"],
    panel_db_audit: ["audit {bonus}/10", "Prüfung {bonus}/10"],
  };
  for (const [key, [english, german]] of Object.entries(keys)) {
    assert.equal(EN[key], english, key);
    assert.equal(LANGUAGES.de[key], german, key);
    for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language][key], english, `${language} ${key}`);
  }
  assert.match(DISPLAY_STYLES, /\n\.cov em\.db-facts \{ white-space: nowrap; overflow: hidden; text-overflow: ellipsis; \}/);
  // Nothing known but a size not measured and "recorder not found": the tile says so in short (code review of
  // 9c779a3, point 5), the whole sentence is its tooltip; no second line after the tiles. (A tile not measured and no
  // tile at all keep the full sentence after the tiles: the two tests above.)
  const bare = { ...ATTRIBUTES, db_size_mb: 0, recorder_keep_days: null };
  delete bare.config_audit_bonus;
  const coverage = coverageOf(overview(structuredClone(sample), bare));
  const [database] = coverage.find((node) => node.dataset?.check === "database");
  assert.deepEqual(coverage.find((node) => node.className === "db-facts").map((node) => node.textContent),
    ["size not measured · recorder not found"]);
  // Round 3: the size's source first, then the whole sentence (exact).
  const label = database.find((node) => node.className === "lb")[0].textContent;
  assert.equal(database.title, `${label}: ${EN.panel_coverage_detail_db_auto} · ${recorderLine(bare, EN)}`);
  assert.equal(coverage.find((node) => node.className === "note db-facts").length, 0);
});
