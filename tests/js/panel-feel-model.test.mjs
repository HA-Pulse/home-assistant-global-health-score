// node --test: how the panel feels (v2.7), the rules behind the movements: what a change of the page is, what a finger
// means, which rows came or went, the score on its way, the place on the chart and the list of what was checked.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { provenRows } from "../../custom_components/haghs/panel/frontend/displays.js";
import {
  EDGE, MS, atEdge, changes, countAt, counting, direction, insetOf, lets, nextCount, pull, settle, speedOf, step, tooSlow,
  visible,
} from "../../custom_components/haghs/panel/frontend/feel-model.js";
import { chartView } from "../../custom_components/haghs/panel/frontend/history-chart.js";
import { heights, lineOf } from "../../custom_components/haghs/panel/frontend/history-motion.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { snapshotOf } from "./panel-q8-fixtures.mjs";

test("a movement takes 0.3 s at most; only the points on their way and the counting score take longer", () => {
  const { fly, count, ...rest } = MS;
  for (const [name, ms] of Object.entries(rest)) assert.ok(ms <= 300, name);
  assert.ok(fly <= 600 && count <= 700);
});

test("a page grows out of what was tapped and Back closes it there, over several pages", () => {
  const tap = (key) => ({ key, tab: false });
  const all = step([], { from: "all", to: "zombies", parent: "overview", tap: tap("all-zombies") });
  assert.equal(all.kind, "grow");
  const cause = step(all.trail, { from: "zombies", to: "cause", parent: "all", tap: tap("cause-1") });
  assert.deepEqual([cause.kind, cause.trail.length], ["grow", 2]);
  const back = step(cause.trail, { from: "cause", to: "zombies", parent: "overview", tap: tap("page-back") });
  assert.deepEqual([back.kind, back.origin.key, back.trail.length], ["back", "cause-1", 1]);
  const home = step(back.trail, { from: "zombies", to: "all", parent: "all" }); // the browser's Back: nothing tapped
  assert.deepEqual([home.kind, home.origin.key, home.trail], ["back", "all-zombies", []]);
});

test("a tab forgets the way; the page above is Back without a place; anything else just shows", () => {
  const trail = [{ from: "overview", to: "cause", key: "x" }];
  assert.deepEqual(step(trail, { from: "cause", to: "history", parent: "overview", tap: { key: "tab-history", tab: true } }),
    { kind: "tab", origin: null, trail: [] });
  assert.deepEqual(step([], { from: "zombies", to: "all", parent: "all", tap: { key: "page-back" } }), { kind: "back", origin: null, trail: [] });
  assert.equal(step([], { from: "overview", to: "settings", parent: null }).kind, "plain");
  assert.equal(trail.length, 1); // the given trail stays as it is
  let long = [];
  for (let index = 0; index < 20; index += 1) long = step(long, { from: `p${index}`, to: `p${index + 1}`, tap: { key: "k" } }).trail;
  assert.equal(long.length, 6);
});

test("the clip of a row in a page, also where the page reaches past it", () => {
  assert.equal(insetOf({ left: 10, right: 90, top: 30, bottom: 60 }, { left: 0, right: 100, top: 0, bottom: 200 }, 16),
    "inset(30px 10px 140px 10px round 16px)");
  assert.equal(insetOf({ left: 0, right: 100, top: 0, bottom: 200 }, { left: 20, right: 80, top: 50, bottom: 100 }),
    "inset(-50px -20px -100px -20px round 0px)");
  const area = { left: 0, right: 100, top: 0, bottom: 100 };
  assert.equal(visible({ left: 0, right: 100, top: 90, bottom: 140, width: 100, height: 50 }, area), true);
  assert.equal(visible({ left: 0, right: 100, top: 100, bottom: 140, width: 100, height: 40 }, area), false);
  assert.equal(visible(null, area), false);
});

test("a device that draws fewer than 24 pictures a second gets the light movements, a short look says nothing", () => {
  assert.equal(tooSlow(18, 300), false);
  assert.equal(tooSlow(5, 300), true);
  assert.equal(tooSlow(1, 100), false);
});

test("the edges of the screen stay with the phone's own Back gesture", () => {
  assert.deepEqual([0, EDGE - 1, EDGE, 390 - EDGE, 390 - EDGE + 1].map((x) => atEdge(x, 390)), [true, true, false, false, true]);
});

test("a finger that goes down scrolls, one that goes sideways pushes only where something is there", () => {
  const both = { left: true, right: true };
  assert.equal(direction(5, 4, both), null); // too early to say
  assert.equal(direction(-20, 3, both), "left");
  assert.equal(direction(20, -3, both), "right");
  assert.equal(direction(4, 20, both), "none");
  assert.equal(direction(20, 20, both), "none");
  assert.equal(direction(16, 12, both), null); // slanted: not yet decided
  assert.equal(direction(-20, 3, { right: true }), "none");
  assert.equal(direction(20, 3, { left: true }), "none");
  assert.equal(direction(20, 3, {}), "none");
});

test("a push counts when it went far, or quickly some way", () => {
  assert.equal(lets(-120, 2_000), true);
  assert.equal(lets(60, 80), true);
  assert.equal(lets(60, 400), false);
  assert.equal(lets(30, 10), false);
  assert.equal(pull(-100), -100);
  assert.ok(pull(-300) > -300 && pull(-300) < -150); // gives way less and less
});

test("rows that came and went; a search or another order is another list, not something done", () => {
  assert.deepEqual(changes(["a", "b", "c"], ["a", "c"]), { gone: ["b"], come: [] });
  assert.deepEqual(changes(["a", "c"], ["a", "b", "c"]), { gone: [], come: ["b"] });
  assert.deepEqual(changes(["a"], []), { gone: ["a"], come: [] }); // the last one
  assert.deepEqual(changes([], ["a"]), { gone: [], come: [] }); // the first drawing
  assert.deepEqual(changes(["a", "b"], ["c"]), { gone: [], come: [] });
  assert.deepEqual(changes(["a", "b", "c", "d", "e", "f", "g"], ["a"]), { gone: [], come: [] });
});

test("with a new result the last row that goes is still done, however many rows came with it", () => {
  assert.deepEqual(changes(["cause"], ["paused"], true), { gone: ["cause"], come: ["paused"] });
  assert.deepEqual(changes(["cause"], ["1", "2", "3", "4", "5", "6"], true), { gone: ["cause"], come: [] });
  assert.deepEqual(changes(["a", "b", "c", "d", "e", "f", "g"], ["a"], true), { gone: [], come: [] }); // a bulk action
});

test("the score counts from where it is, ends exactly on the new one and only starts for a change", () => {
  const kept = {};
  assert.equal(nextCount(kept, 84, 1_000), null); // the first drawing
  assert.equal(nextCount(kept, 84, 2_000), null);
  const move = nextCount(kept, 88, 3_000);
  assert.deepEqual(move, { from: 84, to: 88, at: 3_000 });
  assert.equal(countAt(move, 2_900), 84); // waits for the points on their way
  assert.equal(countAt(move, 3_000 + MS.count), 88);
  const half = Math.round(countAt(move, 3_100));
  assert.ok(half > 84 && half < 88);
  assert.deepEqual(nextCount(kept, 70, 3_100), { from: half, to: 70, at: 3_100 });
  assert.equal(nextCount(kept, 70, 9_000), null);
  assert.equal(counting(null, 0), false);
});

// --- The place on the chart ----------------------------------------------------------------------------------------

const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 3_600_000;
const iso = (t) => new Date(t).toISOString();
const history = {
  format: "haghs-history/1", days: 7, actions: [],
  points: [[-100, 90], [-10, 80], [-4, 85]].map(([ago, global]) => ({ t: iso(NOW + ago * HOUR), global, hardware: 100, application: global })),
  moves: [[-10, 90, 80], [-4, 80, 85]].map(([ago, from, to]) => ({
    t: iso(NOW + ago * HOUR), kind: "move", from, to, reasons: [{ source: "zombies", before: 0, after: to - from, count_before: null, count_after: 1 }],
  })),
};
const chartOf = (days) => chartView(history, days, NOW, EN, { timeZone: "UTC", locale: "en-GB" });

test("a place on the 24-hour chart gives the score that held there, its time and the move next to it", () => {
  const chart = chartOf(1);
  const at = (ago) => chart.left + ((chart.right - chart.left) * (24 + ago)) / 24;
  const quiet = chart.readAt(at(-7));
  assert.deepEqual([quiet.value, quiet.point], [80, null]);
  assert.match(quiet.when, /05:00/);
  assert.equal(chart.readAt(at(-20)).value, 90);
  const fell = chart.readAt(at(-10));
  assert.ok(fell.point?.target === "move", "the point at the fall");
  assert.equal(chart.readAt(-500).value, 90); // left of the chart: its start
  assert.equal(chart.readAt(9_999).value, 85);
});

test("in 30 days a day answers as a whole, at its middle, without a clock", () => {
  const chart = chartOf(30);
  const read = chart.readAt(chart.right);
  assert.equal(read.x < chart.right, true);
  assert.doesNotMatch(read.when, /:/);
  assert.equal(chart.readAt(read.x).value, read.value);
});

test("the heights of a line give the same line back, so one range can move into another", () => {
  const chart = chartOf(1);
  const ys = heights(chart);
  assert.equal(ys.length, 121);
  assert.ok(ys.every((y) => y >= chart.top - 0.01 && y <= chart.bottom + 0.01));
  assert.match(lineOf(chart, ys), new RegExp(`^M${chart.left.toFixed(1)} `));
});

// --- A full score --------------------------------------------------------------------------------------------------

test("a full score says what was checked: only checks that ran, only numbers of the snapshot", () => {
  const snapshot = snapshotOf("snapshot-sample");
  const rows = provenRows(snapshot, EN, "en");
  assert.equal(rows[0].id, "zombies");
  assert.match(rows[0].detail, /\d/);
  assert.equal(rows.find((row) => row.id === "updates").label, EN.panel_updates_title);
  const off = structuredClone(snapshot);
  for (const tile of off.coverage) if (["repairs", "cpu", "ram", "io", "disk"].includes(tile.check)) tile.status = "not_measured";
  const left = provenRows(off, EN, "en").map((row) => row.id);
  assert.ok(!left.includes("repairs") && !left.includes("load"));
  const none = structuredClone(snapshot);
  Object.assign(none.coverage.find((tile) => tile.check === "backup"), { status: "measured", detail: "none" });
  assert.ok(!provenRows(none, EN, "en").some((row) => row.id === "backup")); // no backup is nothing to tick off
  const database = none.coverage.find((tile) => tile.check === "database");
  const shows = (detail) => {
    Object.assign(database, { status: "measured", detail });
    return provenRows(none, EN, "en").some((row) => row.id === "database");
  };
  assert.deepEqual([shows("auto"), shows("sensor"), shows("none")], [true, true, false]); // nor is an unknown size
});

test("the rules draw nothing: they work without a page", () => {
  const source = readFileSync(new URL("../../custom_components/haghs/panel/frontend/feel-model.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /document|window|getComputedStyle|import /);
});

test("a row gives way without an edge: each pixel of the finger moves it a little less than the one before", () => {
  for (let x = 1; x < 400; x += 1) {
    const [before, here, next] = [pull(x - 1), pull(x), pull(x + 1)];
    assert.ok(next > here && next - here <= here - before + 0.01 && next - here <= 1.0001, String(x));
  }
});

test("how fast a finger was in the end, not on its whole way; one that rested did not move any more", () => {
  const trace = [{ at: 0, x: 300 }, { at: 400, x: 290 }, { at: 430, x: 260 }, { at: 460, x: 230 }];
  assert.equal(speedOf(trace, 470), -1);
  assert.equal(speedOf(trace, 700), 0);
  assert.equal(speedOf([], 0), 0);
  assert.equal(speedOf([{ at: 5, x: 1 }, { at: 5, x: 9 }], 5), 0);
});

test("a row let go goes on as the finger did, turns around and comes to rest without a jump or a swing", () => {
  for (const [far, speed] of [[-145, 0], [145, 0], [-100, -2], [60, 1.5], [-120, 3], [120, -9], [3, 0], [0, 0]]) {
    const { places, ms } = settle(far, speed);
    const side = Math.sign(far) || 1;
    assert.equal(places[0], far);
    assert.equal(places.at(-1), 0);
    assert.ok(ms <= 620, `${far} ${ms}`);
    assert.ok(places.every((place) => place * side >= 0), `${far}: never over its place to the other side`);
    const steps = places.slice(1).map((place, index) => place - places[index]);
    const fastest = Math.max(Math.abs(far) * (speed * side < 0 ? 0.31 : 0.15), Math.min(1.2, Math.abs(speed)) * 17, 1);
    assert.ok(steps.every((step) => Math.abs(step) <= fastest), `${far} ${speed}: ${Math.max(...steps.map(Math.abs))}`);
    const turns = steps.filter((step, index) => index && Math.sign(step) * Math.sign(steps[index - 1]) < 0).length;
    assert.ok(turns <= 1, `${far} ${speed}`);
  }
  const flick = settle(-100, -2).places;
  assert.ok(Math.min(...flick) < -100 && Math.min(...flick) > -140); // on with the finger, then back
});
