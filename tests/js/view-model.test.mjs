// node --test: the panel's view model (custom_components/haghs/panel/frontend/view-model.js).
// Started by tests/test_panel_js.py so the normal pytest run (CI, pre-push) covers it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import {
  APPLICATION_SOURCES, HARDWARE_SOURCES, LINKS, TILE_ROWS, advisorRows, band, buildModel, format, isExternal,
  formulaLine, isDarkColor, loadTexts, noteRows, pointsLabel, rowKind, selectEntry, statusColor, tileRows, visibleRows,
} from "../../custom_components/haghs/panel/frontend/view-model.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));
const entry = (source, pillar, points, count = null) => ({ source, pillar, points, count });

test("bands follow the card thresholds", () => {
  assert.equal(band(100), "healthy");
  assert.equal(band(90), "healthy");
  assert.equal(band(89), "attention");
  assert.equal(band(75), "attention");
  assert.equal(band(74), "critical");
  assert.equal(band(0), "critical");
  assert.equal(band(Number.NaN), null);
  assert.equal(band("97"), null);
});

test("format fills placeholders and keeps unknown ones", () => {
  assert.equal(format({ a: "{count} x {other}" }, "a", { count: 3 }), "3 x {other}");
  assert.equal(format({}, "missing_key"), "missing_key");
});

test("points labels use a real minus and keep the plus", () => {
  assert.equal(pointsLabel(-5), "−5");
  assert.equal(pointsLabel(-3.3), "−3.3");
  assert.equal(pointsLabel(5), "+5");
});

test("source lists match the integration's constants", () => {
  const constants = readFileSync(new URL("../../custom_components/haghs/const.py", import.meta.url), "utf8");
  const tuple = (name) => JSON.parse(
    constants.match(new RegExp(`${name} = \\(([^)]*)\\)`, "s"))[1].replace(/,\s*$/, "").replace(/^/, "[").concat("]"),
  );
  assert.deepEqual(HARDWARE_SOURCES, tuple("SCORE_DEDUCTION_SOURCES_HARDWARE"));
  assert.deepEqual(APPLICATION_SOURCES, tuple("SCORE_DEDUCTION_SOURCES_APPLICATION"));
});

test("tile rows keep the fixed source order of their pillar", () => {
  const entries = [
    entry("config_bonus", "application", 5), entry("updates", "application", -5, 1),
    entry("ram", "hardware", -5.3), entry("cpu", "hardware", -3.3), entry("repairs", "application", -5, 1),
  ];
  assert.deepEqual(tileRows(entries, "application", EN), [
    { source: "updates", label: "Updates", points: -5, bonus: false },
    { source: "repairs", label: "Repairs", points: -5, bonus: false },
    { source: "config_bonus", label: "Config audit", points: 5, bonus: true },
  ]);
  assert.deepEqual(tileRows(entries, "hardware", EN).map((row) => row.source), ["cpu", "ram"]);
  assert.deepEqual(tileRows([entry("module:x", "application", -1)], "application", EN)[0].label, "panel_source_module:x");
});

test("advisor: largest deduction first, bonus last, ties in pillar and source order", () => {
  const rows = advisorRows([
    entry("config_bonus", "application", 5), entry("repairs", "application", -5, 1),
    entry("zombies", "application", -20, 7), entry("updates", "application", -5, 1), entry("cpu", "hardware", -5),
    entry("cap_99", "application", -1),
  ], EN);
  assert.deepEqual(rows.map((row) => row.source), ["zombies", "cpu", "updates", "repairs", "cap_99", "config_bonus"]);
});

test("advisor row texts, tags, chips, subtitles and links", () => {
  const [zombies, updates, cpu, power, bonus, floor] = advisorRows([
    entry("zombies", "application", -20, 7), entry("updates", "application", -5, 1), entry("cpu", "hardware", -3.3),
    entry("power", "hardware", -20), entry("config_bonus", "application", 5), entry("floor_0", "hardware", 0.5),
  ], EN).sort((a, b) => ["zombies", "updates", "cpu", "power", "config_bonus", "floor_0"].indexOf(a.source)
    - ["zombies", "updates", "cpu", "power", "config_bonus", "floor_0"].indexOf(b.source));
  assert.deepEqual(zombies, {
    source: "zombies", pillar: "application", tag: "// zombies", text: "7 zombie entities",
    subtitle: "Unavailable is not the same as unused · Settings › Entities", points: -20,
    chip: "−20 pts", bonus: false, href: "/config/entities",
  });
  assert.equal(updates.text, "1 update pending");
  assert.equal(updates.href, "/config/updates");
  assert.equal(cpu.subtitle, "Its share of the hardware average");
  assert.equal(cpu.href, null);
  assert.equal(power.subtitle, "Check the power supply");
  assert.equal(bonus.chip, "+5 pts");
  assert.equal(bonus.bonus, true);
  assert.equal(bonus.tag, "// config bonus");
  assert.equal(isExternal(bonus.href), true);
  assert.equal(floor.subtitle, "Adjustment of the formula");
});

test("a counted source without a count uses its plain key", () => {
  const [row] = advisorRows([entry("updates", "application", -5)], EN);
  assert.equal(row.text, "panel_row_updates");
});

test("every link target is inside HA or the HAGHS docs", () => {
  for (const href of Object.values(LINKS)) {
    assert.ok(href.startsWith("/config/") || href.startsWith("https://github.com/HA-Pulse/"), href);
  }
});

test("notes: informational findings without points, device links", () => {
  const notes = noteRows({
    dead_device_count: 1, dead_device_ids: ["abc"], empty_device_count: 2, empty_device_ids: ["a", "b"],
    stale_candidate_count: 0, unregistered_count: 3, rec_cpu_ram_unmeasured: true, rec_backup_unverified: false,
  }, EN);
  assert.deepEqual(notes.map((note) => [note.source, note.text, note.href]), [
    ["dead_devices", "1 device with all its entities unavailable", "/config/devices/device/abc"],
    ["empty_devices", "2 devices without any entity", "/config/devices/dashboard"],
    ["unregistered", "3 entities without a unique ID", "/config/entities"],
    ["cpu_ram_unmeasured", "CPU and/or RAM are not measured", null],
  ]);
  assert.equal(notes[0].subtitle, "Information only · no points");
  assert.deepEqual(noteRows({ rec_backup_unverified: true }, EN).map((note) => note.href), ["/config/backup"]);
  assert.deepEqual(noteRows({}, EN), []);
});

test("visible tile rows: four fit, more collapse into +N", () => {
  const rows = [1, 2, 3, 4, 5, 6].map((n) => ({ source: `s${n}` }));
  assert.equal(TILE_ROWS, 4);
  assert.deepEqual(visibleRows(rows.slice(0, 4), false), { rows: rows.slice(0, 4), more: 0 });
  assert.deepEqual(visibleRows(rows, false), { rows: rows.slice(0, 3), more: 3 });
  assert.deepEqual(visibleRows(rows, true), { rows, more: 0 });
});

test("entry selection: query first, then the first entry with a sensor", () => {
  const entries = [{ entry_id: "a", entity_id: null }, { entry_id: "b", entity_id: "sensor.b" }];
  assert.equal(selectEntry(entries, "?config_entry=a").entry_id, "a");
  assert.equal(selectEntry(entries, "?config_entry=zzz").entry_id, "b");
  assert.equal(selectEntry(entries, "").entry_id, "b");
  assert.equal(selectEntry([{ entry_id: "a", entity_id: null }], "").entry_id, "a");
  assert.equal(selectEntry([], ""), null);
  assert.equal(selectEntry(undefined, undefined), null);
});

test("model: missing and unavailable sensor", () => {
  assert.deepEqual(buildModel(undefined, EN), { status: "missing" });
  assert.deepEqual(buildModel({ entity_id: "sensor.s", state: "unavailable", attributes: {} }, EN),
    { status: "unavailable", entityId: "sensor.s" });
  assert.equal(buildModel({ entity_id: "sensor.s", state: "unknown", attributes: {} }, EN).status, "unavailable");
  assert.equal(buildModel({ entity_id: "sensor.s", state: "abc", attributes: {} }, EN).status, "unavailable");
});

test("model from a real coordinator result: score, tiles, advisor, notes, formula", () => {
  const stateObj = fixture("mixed");
  const model = buildModel(stateObj, EN);
  const attributes = stateObj.attributes;
  assert.equal(model.status, "ok");
  assert.equal(model.score, Number(stateObj.state));
  assert.deepEqual(model.tiles.map((tile) => tile.score), [attributes.hardware_score, attributes.application_score]);
  assert.deepEqual(model.tiles.map((tile) => tile.label), ["Hardware", "Application"]);
  assert.equal(model.advisor.length, attributes.score_deductions.length);
  assert.equal(model.allClear, false);
  assert.equal(model.formula,
    `(${attributes.hardware_score} × 0.4) + (${attributes.application_score} × 0.6) → ${stateObj.state}`);
  assert.deepEqual(model.sensorText, attributes.recommendations.split("\n").map((l) => l.trim()).filter(Boolean));
  assert.equal(model.incomplete, false);
});

test("model: all clear and the friendly line", () => {
  const model = buildModel(fixture("clean"), EN);
  assert.equal(model.allClear, true);
  assert.equal(model.band, "healthy");
  assert.equal(model.statusWord, "Healthy");
  assert.deepEqual(model.tiles.map((tile) => tile.rows), [[], []]);
});

test("model: fallback and failed cycle mark the page incomplete", () => {
  const base = fixture("clean");
  const withFallback = { ...base, attributes: { ...base.attributes, pillar_fallback_count: 1 } };
  const failed = { ...base, attributes: { ...base.attributes, update_cycle_failed: true } };
  assert.equal(buildModel(withFallback, EN).incomplete, true);
  assert.equal(buildModel(failed, EN).incomplete, true);
});

test("model: missing or broken attributes never throw", () => {
  const model = buildModel({ entity_id: "sensor.s", state: "80", attributes: {
    score_deductions: [null, { source: "x" }, entry("zero", "application", 0), entry("updates", "application", -5, 1)],
  } }, EN);
  assert.equal(model.band, "attention");
  assert.deepEqual(model.advisor.map((row) => row.source), ["updates"]);
  assert.deepEqual(model.tiles.map((tile) => tile.score), [null, null]);
  assert.equal(model.formula, null);
  assert.deepEqual(model.sensorText, []);
  assert.equal(buildModel({ entity_id: "sensor.s", state: "50" }, EN).statusWord, "Critical");
});

test("status word: accent text when healthy, primary text in the attention and critical bands", () => {
  assert.equal(statusColor("healthy"), "var(--hg-accent-fg)");
  assert.equal(statusColor("attention"), "var(--primary-text-color)");
  assert.equal(statusColor("critical"), "var(--primary-text-color)");
  assert.equal(statusColor(undefined), "var(--primary-text-color)");
});

test("only the Config-Audit bonus is a bonus; a positive floor adjustment is not", () => {
  const entries = [entry("floor_0", "application", 30), entry("config_bonus", "application", 5),
    entry("backup", "application", -30)];
  const bonusBySource = Object.fromEntries(advisorRows(entries, EN).map((row) => [row.source, row.bonus]));
  assert.deepEqual(bonusBySource, { backup: false, floor_0: false, config_bonus: true });
  assert.deepEqual(tileRows(entries, "application", EN).map((row) => [row.source, row.bonus]),
    [["backup", false], ["config_bonus", true], ["floor_0", false]]);
});

test("texts: English needs no request, a translation fills its keys over English", async () => {
  const calls = [];
  assert.equal(await loadTexts(async (m) => calls.push(m), "en", EN), EN);
  assert.equal(await loadTexts(null, "de", EN), EN);
  assert.deepEqual(calls, []);
  const texts = await loadTexts(async (message) => {
    calls.push(message);
    return { resources: { "component.haghs.common.panel_advisor": "Berater", "component.other.common.x": "y",
      "component.haghs.common.panel_less": 3 } };
  }, "de", EN);
  assert.deepEqual(calls, [{ type: "frontend/get_translations", language: "de", category: "common",
    integration: ["haghs"] }]);
  assert.deepEqual(texts, { ...EN, panel_advisor: "Berater" });
});

test("texts: a failed request shows English and warns in the console", async () => {
  const warnings = [];
  const error = new Error("connection lost");
  const texts = await loadTexts(async () => { throw error; }, "de", EN, (...args) => warnings.push(args));
  assert.equal(texts, EN);
  assert.deepEqual(warnings, [["HAGHS panel: no de texts, showing English", error]]);
});


test("notes: an overdue sensor that is watched counts under stale, not as a note", () => {
  const notes = (attributes) => noteRows(attributes, EN).filter((row) => row.source === "stale_candidates");
  const base = { stale_candidate_count: 3, stale_candidates: ["sensor.a", "sensor.b", "sensor.c"] };
  assert.equal(notes({ ...base, stale_watch_entities: ["sensor.b", "switch.x"] })[0].text,
    "2 sensors have not reported for a while");
  assert.deepEqual(notes({ ...base, stale_watch_entities: ["sensor.a", "sensor.b", "sensor.c"] }), []);
  assert.equal(notes({ stale_candidate_count: 1, stale_watch_entities: "broken" })[0].text,
    "1 sensor has not reported for a while");
});

test("formula: the arrow only when the shown pillar scores give the score", () => {
  assert.equal(formulaLine(100, 95, 97), "(100 × 0.4) + (95 × 0.6) → 97");
  // hardware 87.6 is shown as 87: 87 × 0.4 + 90 × 0.6 = 88.8, the sensor says 89
  assert.equal(formulaLine(87, 90, 89), "(87 × 0.4) + (90 × 0.6) ≈ 89");
  assert.equal(formulaLine(0, 0, 0), "(0 × 0.4) + (0 × 0.6) → 0");
  assert.equal(formulaLine(null, 90, 89), null);
});

test("advisor badges: bonus as tip, points given back as information, deductions in the band colour", () => {
  assert.equal(rowKind({ bonus: true, points: 5 }, "critical"), "tip");
  assert.equal(rowKind({ bonus: false, points: 12 }, "critical"), "info");
  assert.equal(rowKind({ bonus: false, points: -10 }, "critical"), "crit");
  assert.equal(rowKind({ bonus: false, points: -10 }, "attention"), "warn");
  assert.equal(rowKind({ bonus: false, points: -1 }, "healthy"), "warn");
});

test("dark theme colours: HA's dark and light backgrounds, rgb() and nonsense", () => {
  assert.equal(isDarkColor("#111111"), true);
  assert.equal(isDarkColor(" #1c1c1c "), true);
  assert.equal(isDarkColor("#111"), true);
  assert.equal(isDarkColor("rgb(17, 17, 17)"), true);
  assert.equal(isDarkColor("#fafafa"), false);
  assert.equal(isDarkColor("rgba(250, 250, 250, 1)"), false);
  assert.equal(isDarkColor("#808080"), false);
  assert.equal(isDarkColor(""), false);
  assert.equal(isDarkColor(undefined), false);
  assert.equal(isDarkColor("var(--x)"), false);
});
