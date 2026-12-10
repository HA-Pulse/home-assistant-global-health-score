// node --test: the History page's model (history-model.js) from the history fixtures that Python writes from real
// coordinator runs (tests/fixtures/panel/history/), checked against their schema first.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import {
  LIST, RANGES, chartModel, historyState, moveRows, needsRead, reasonText,
} from "../../custom_components/haghs/panel/frontend/history-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { validate } from "./schema.mjs";

const dir = new URL("../fixtures/panel/history/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, dir)));
const schema = JSON.parse(readFileSync(new URL("../fixtures/panel/schema/history/history.schema.json", import.meta.url)));
const restart = read("history-restart.json");
const exclusion = read("history-exclusion.json");
const DAY = 86_400_000;

test("the history fixtures match their schema", () => {
  assert.deepEqual(readdirSync(dir).sort(), ["history-exclusion.json", "history-restart.json"]);
  for (const payload of [restart, exclusion]) assert.deepEqual(validate(schema, payload), []);
  assert.deepEqual(validate(schema, { ...restart, moves: [{ ...restart.moves[0], kind: "jump" }] }).length, 1);
  assert.equal(LIST, "haghs/history/list");
  assert.deepEqual(RANGES.map((range) => range.days), [7, 30, 365]);
});

test("moves newest first: a restart is faded and says it is no move, a plain move names its source", () => {
  const rows = moveRows(restart, EN, "en", "UTC");
  assert.deepEqual(rows.map((row) => [row.when, row.kind, row.title, row.detail, row.delta, row.dir, row.faded]), [
    ["Dec 8, 10:00", "restart", "Home Assistant restarted · score after settling equal", "not counted as a move",
      "86 = 86", "equal", true],
    ["Dec 8, 09:12", "move", "Updates", "Updates 0 → −5 (count 0 → 1)", "89 → 86", "down", false],
  ]);
});

test("a rise by excluding is marked and says the devices are still offline", () => {
  const [row] = moveRows(exclusion, EN, "en", "UTC");
  assert.equal(row.kind, "exclusion");
  assert.equal(row.title, "Rise by excluding");
  assert.equal(row.detail, "Zombies −10 → −3 (count 4 → 1) · not a repair: the devices are still offline");
  assert.equal(row.delta, "94 → 98");
  assert.equal(row.dir, "up");
});

test("a settings move and the formula's own sources", () => {
  const payload = { moves: [
    { t: "2026-12-09T08:00:00+00:00", kind: "setting", from: 90, to: 92, reasons: [] },
    { t: "2026-12-09T09:00:00+00:00", kind: "move", from: 99, to: 97, reasons: [
      { source: "cap_99", before: -1, after: 0, count_before: null, count_after: null },
      { source: "repairs", before: 0, after: -5, count_before: null, count_after: 1 },
    ] },
  ] };
  const rows = moveRows(payload, EN, "en", "UTC");
  assert.equal(rows[0].title, "Repairs"); // the cap is a reason, not the title
  assert.equal(rows[0].detail, "Cap at 99 −1 → 0 · Repairs 0 → −5 (count 0 → 1)");
  assert.equal(rows[1].title, "Settings changed");
  assert.equal(reasonText({ source: "zombies", before: -4, after: -4, count_before: 2, count_after: 2 }, EN),
    "Zombies −4 → −4");
  assert.deepEqual(moveRows(null, EN), []);
});

test("the chart: a step line through the points, markers at moves, a dotted restart, ticks for actions", () => {
  const now = Date.parse("2026-12-10T12:00:00+00:00");
  const chart = chartModel(exclusion, 30, now, EN, { width: 700, height: 170, locale: "en", timeZone: "UTC" });
  assert.equal(chart.empty, false);
  assert.match(chart.path, /^M[\d.]+ [\d.]+ H[\d.]+ V[\d.]+ H680\.0$/);
  assert.ok(chart.area.endsWith("Z"));
  assert.deepEqual(chart.yTicks.map((tick) => tick.v), [90, 100]);
  assert.equal(chart.markers.length, 1);
  assert.equal(chart.markers[0].exclusion, true);
  assert.deepEqual(chart.restarts, []);
  assert.deepEqual(chart.actions.map((action) => action.label), ["Ignore in HAGHS", "Ignore in HAGHS"]);
  assert.deepEqual(chart.xLabels.map((label) => label.text), ["Nov 10", "Nov 25", "today"]);
  const restartChart = chartModel(restart, 7, now, EN, { width: 360, height: 180, timeZone: "UTC" });
  assert.deepEqual(restartChart.restarts.map((line) => line.label), ["restart"]);
  assert.deepEqual(restartChart.markers.map((marker) => marker.kind), ["move"]);
  assert.equal(restartChart.xLabels.length, 2); // narrow: no middle label
  assert.ok(restartChart.markers[0].x < restartChart.restarts[0].x);
});

test("the chart keeps old points on the left edge and drops what lies before the range", () => {
  const now = Date.parse("2026-12-10T12:00:00+00:00");
  const payload = {
    points: [{ t: new Date(now - 40 * DAY).toISOString(), global: 70 }, { t: new Date(now - DAY).toISOString(), global: 80 }],
    moves: [{ t: new Date(now - 40 * DAY).toISOString(), kind: "move", from: 60, to: 70, reasons: [] }],
    actions: [{ id: "a", ts: new Date(now - 40 * DAY).toISOString(), action: "ignore", target: "x", result: "ok" },
      { id: "b", ts: new Date(now - DAY).toISOString(), action: "disable", target: "y", result: "refused" }],
  };
  const chart = chartModel(payload, 7, now, EN);
  assert.ok(chart.path.startsWith("M30.0 "));
  assert.deepEqual(chart.markers, []);
  assert.deepEqual(chart.actions, []); // too old, and a refused action is no marker
  assert.deepEqual(chart.yTicks.map((tick) => tick.v), [60, 70, 80, 90, 100]);
  assert.deepEqual(chartModel({ points: [] }, 7, now, EN), { empty: true, width: 700, height: 170 });
});

test("the page state: one slot per range and entry, a read per newer result", () => {
  const state = {};
  const slot = historyState(state, "e1");
  assert.equal(state.days, 30);
  assert.equal(needsRead(slot, 5), true);
  slot.loading = true;
  assert.equal(needsRead(slot, 5), false);
  Object.assign(slot, { loading: false, payload: restart, rev: 5 });
  assert.equal(needsRead(slot, 5), false);
  assert.equal(needsRead(slot, 6), true);
  assert.equal(needsRead(slot, undefined), false);
  state.days = 7;
  assert.notEqual(historyState(state, "e1"), slot);
  state.days = 30;
  assert.equal(historyState(state, "e1"), slot);
  assert.notEqual(historyState(state, "e2"), slot);
  state.days = 14;
  historyState(state, "e2");
  assert.equal(state.days, 30);
  const failed = { payload: null, error: { code: "error" }, loading: false, rev: 5 };
  assert.equal(needsRead(failed, 5), false); // an error waits for Retry or a newer result
});
