// node --test: the History page's model (history-model.js) from the history fixtures that Python writes from real
// coordinator runs (tests/fixtures/panel/history/), checked against their schema first.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import {
  LIST, RANGES, errorKey, historyState, moveRows, needsRead, readKey,
} from "../../custom_components/haghs/panel/frontend/history-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { validate } from "./schema.mjs";

const dir = new URL("../fixtures/panel/history/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, dir)));
const schema = JSON.parse(readFileSync(new URL("../fixtures/panel/schema/history/history.schema.json", import.meta.url)));
const restart = read("history-restart.json");
const exclusion = read("history-exclusion.json");

test("the history fixtures match their schema", () => {
  assert.deepEqual(readdirSync(dir).sort(), ["history-exclusion.json", "history-restart.json"]);
  for (const payload of [restart, exclusion]) assert.deepEqual(validate(schema, payload), []);
  assert.deepEqual(validate(schema, { ...restart, moves: [{ ...restart.moves[0], kind: "jump" }] }).length, 1);
  assert.equal(LIST, "haghs/history/list");
  assert.deepEqual(RANGES.map((range) => range.days), [7, 30, 365]);
});

test("moves newest first: a restart is no entry, a plain move names its source", () => {
  const rows = moveRows(restart, EN, "en", "UTC");
  assert.deepEqual(rows.map((row) => [row.when, row.kind, row.title, row.detail, row.shares, row.delta, row.dir]), [
    // b5: the fixture (a real run) names the update that came; b6: the details do not repeat the line (no words), the
    // number at its end says what it cost: one cause needs no sum.
    ["Dec 8, 09:12", "move", "Update counts now: update.mosquitto 2.0.20", "", [], "−3",
      "down"],
  ]);
  // Without names (a move recorded before b5) the source as before.
  const old = { ...restart, moves: restart.moves.map((move) => ({
    ...move, reasons: move.reasons.map(({ added, added_count, ...reason }) => reason),
  })) };
  // b5 (every line says what happened): one more counted update, by the counts (b6: without "1 more").
  assert.equal(moveRows(old, EN, "en", "UTC")[0].title, "Update counted");
});

test("a rise by excluding is marked and says the devices are still offline", () => {
  const [row] = moveRows(exclusion, EN, "en", "UTC");
  assert.equal(row.kind, "exclusion");
  // v2.6: the fixture (a real run) carries the device they belong to; ignored, so nothing came back.
  assert.equal(row.title, "More points by excluding · Smart Plug: 3 values no longer count");
  // b6: the details give the note only (the names are on the line); the points in the calculation.
  assert.equal(row.detail, "The problem itself is still there.");
  assert.deepEqual(row.shares, []);
  const old = { ...exclusion, moves: exclusion.moves.map((move) => ({
    ...move, reasons: move.reasons.map(({ removed, removed_count, removed_devices, removed_devices_count, ...reason }) => reason),
  })) };
  assert.equal(moveRows(old, EN, "en", "UTC")[0].title, "More points by excluding · 3 entries are no longer missing");
  assert.equal(row.delta, "+4");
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
  assert.equal(rows[0].title, "New repair"); // the cap is a reason, not the title (b5: what happened, by the counts)
  // b6: the details would only repeat the line (no words); one cause, so no sum.
  assert.equal(rows[0].detail, "");
  assert.deepEqual(rows[0].shares, []);
  assert.equal(rows[1].title, "Settings changed");
  assert.deepEqual(moveRows(null, EN), []);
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

test("an entry reload reads again at the same rev, not before it is over (review round 1, 4a)", () => {
  for (const [status, error] of [["reloading", null], ["loading", null], ["error", { code: "not_loaded" }]]) {
    const state = {};
    const slot = historyState(state, "e1");
    Object.assign(slot, { payload: restart, rev: 3 });
    state.days = 7;
    const week = historyState(state, "e1");
    Object.assign(week, { payload: restart, rev: 3 });
    state.days = 30;
    assert.equal(historyState(state, "e1", status, error), slot, status);
    assert.equal(needsRead(slot, 3, status, error), false, status); // still reloading: wait
    assert.equal(historyState(state, "e1", "ok"), slot);
    // The new coordinator counts from 1 again: rev 3 is a new result.
    assert.equal(needsRead(slot, 3, "ok"), true, status);
    assert.equal(needsRead(week, 3, "ok"), true, status); // every range, not only the one shown
    slot.restarted = false; // what the page's read sets
    assert.equal(needsRead(slot, 3, "ok"), false, status);
  }
  const state = {};
  const slot = historyState(state, "e1");
  Object.assign(slot, { payload: restart, rev: 3 });
  historyState(state, "e1", "error", { code: "busy" }); // another error is no reload
  assert.equal(needsRead(slot, 3, "ok"), false);
});

test("a failed read shows its own text, an unknown code the general one (review round 1, 4e)", () => {
  assert.equal(errorKey({ code: "not_loaded" }), "panel_error_not_loaded");
  assert.equal(errorKey({ code: "unauthorized" }), "panel_error_unauthorized");
  assert.equal(errorKey({ code: "unknown_command" }), "panel_error_error");
  assert.equal(errorKey(null), "panel_error_error");
  assert.ok(errorKey({ code: "unknown_command" }) in EN);
  for (const page of ["history", "zombies", "excluded", "details"]) {
    const source = readFileSync(
      new URL(`../../custom_components/haghs/panel/frontend/pages/${page}.js`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /panel_error_\$\{/, page);
  }
});

test("a reload while another page was open: the same rev with a new time reads again (review round 2, item 3)", () => {
  const before = { rev: 3, computed_at: "2026-12-10T10:00:00+00:00" };
  const after = { rev: 3, computed_at: "2026-12-10T10:05:00+00:00" }; // the new coordinator's third result
  assert.equal(readKey(before), "3@2026-12-10T10:00:00+00:00");
  assert.equal(readKey(null), undefined);
  assert.equal(readKey({ rev: null }), undefined);
  const state = {};
  const slot = historyState(state, "e1");
  Object.assign(slot, { payload: restart, rev: readKey(before) });
  // The History page was not drawn during the reload, so nothing marked the slot; it comes back with "ok".
  assert.equal(historyState(state, "e1", "ok"), slot);
  assert.equal(needsRead(slot, readKey(before), "ok"), false);
  assert.equal(needsRead(slot, readKey(after), "ok"), true);
  // The page source reads with the key, not with the bare rev.
  const source = readFileSync(
    new URL("../../custom_components/haghs/panel/frontend/pages/history.js", import.meta.url), "utf8");
  assert.match(source, /const rev = readKey\(ctx\.snapshot\);/);
});

test("another entry starts on 30 days (review round 2, 6c)", () => {
  const state = {};
  historyState(state, "e1");
  state.days = 365;
  assert.equal(historyState(state, "e1"), state.data[365]);
  assert.equal(state.days, 365);
  historyState(state, "e2");
  assert.equal(state.days, 30);
  assert.deepEqual(Object.keys(state.data), ["30"]);
});
