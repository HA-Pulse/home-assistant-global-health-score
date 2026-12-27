// node --test: b4 (U3) History page. 24 h draws the points as recorded; 7 d one value per hour, 30 d and 1 y one value
// per day in Home Assistant's time zone (time-weighted mean, one decimal; lowest and highest in the labels and the
// summary); no fill, no band; a score axis on the values shown (padded, rounded outwards to 5, at least 10 high,
// 100 only when reached); and at least three plain moves of the same sources within 15 minutes of each other as one
// "fluctuating" entry, which the chart's points jump to.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { chartView, viewPayload, yAxis } from "../../custom_components/haghs/panel/frontend/history-chart.js";
import { entryKeys, moveKey, moveRows } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, fakeDocument } from "./actions-support.mjs";
import { pageCtx } from "./panel-q8-fixtures.mjs";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const NOW = Date.parse("2026-12-10T12:00:00+00:00");
const iso = (t) => new Date(t).toISOString();
const point = (t, global) => ({ t: iso(t), global, hardware: 100, application: global });
const reason = (source, before, after) => ({ source, before, after, count_before: null, count_after: null });
const move = (t, from, to, { kind = "move", sources = ["integrations"] } = {}) => ({
  t: iso(t), kind, from, to, reasons: kind === "restart" ? [] : sources.map((source) => reason(source, 0, to - from)),
});
const history = (points, moves = [], actions = []) => ({ format: "haghs-history/1", days: 365, points, moves, actions });
const bucketAt = (chart, start) => chart.buckets.find((bucket) => bucket.start === start);

// --- Buckets ----------------------------------------------------------------------------------------------------------

test("7 days: one value per clock hour, the time-weighted mean with one decimal, its lowest and highest", () => {
  const nine = NOW - 3 * HOUR; // 09:00
  const seven = NOW - 5 * HOUR; // 07:00
  const data = history(
    [point(NOW - 10 * DAY, 90), point(seven + 40 * MINUTE, 80), point(NOW - 4 * HOUR, 90),
      point(nine + 15 * MINUTE, 80), point(nine + 45 * MINUTE, 90)],
    [move(seven + 40 * MINUTE, 90, 80), move(NOW - 4 * HOUR, 80, 90), move(nine + 15 * MINUTE, 90, 80),
      move(nine + 45 * MINUTE, 80, 90)],
  );
  const chart = chartView(data, 7, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.equal(chart.hourly, true);
  assert.equal(chart.daily, false);
  // 168 hours from the view's start; the clock is exactly on the hour, so the hour that starts now has no time yet.
  assert.equal(chart.buckets.length, 168);
  assert.ok(chart.buckets.every((bucket, index) => bucket.start === NOW - 7 * DAY + index * HOUR));
  // 07:00: 90 for 40 minutes, then 80 for 20: 86.666… → 86.7.
  assert.deepEqual(
    (({ value, low, high }) => ({ value, low, high }))(bucketAt(chart, seven)),
    { value: 86.7, low: 80, high: 90 },
  );
  // 08:00: 80 all hour (held from 07:40), then 90 from 08:00 on: the move at the bucket's start belongs to it.
  assert.deepEqual(
    (({ value, low, high }) => ({ value, low, high }))(bucketAt(chart, NOW - 4 * HOUR)),
    { value: 90, low: 90, high: 90 },
  );
  // 09:00: 90 for 15 minutes, 80 for 30, 90 for 15: 85.
  assert.deepEqual((({ value, low, high }) => ({ value, low, high }))(bucketAt(chart, nine)), { value: 85, low: 80, high: 90 });
  // The summary gives the true lowest and highest.
  assert.match(chart.summary, /\(lowest 80, highest 90\)/);
});

test("7 days: one point per hour on its value, with the hour's lowest and highest; it jumps to the hour's first move", () => {
  const nine = NOW - 3 * HOUR;
  const moves = [move(nine + 15 * MINUTE, 90, 80), move(nine + 45 * MINUTE, 80, 90, { sources: ["zombies"] }),
    move(NOW - HOUR, 90, 90, { kind: "restart" })];
  const data = history([point(NOW - 10 * DAY, 90), point(nine + 15 * MINUTE, 80), point(nine + 45 * MINUTE, 90)], moves);
  const chart = chartView(data, 7, NOW, EN, { width: 700, timeZone: "UTC" });
  // Every hour of the range from the first point on, oldest first, one per bucket.
  assert.equal(chart.points.length, chart.buckets.length);
  assert.equal(chart.points.length, 168);
  assert.deepEqual(chart.points.map((p) => p.key), chart.buckets.map((bucket) => `hour:${bucket.start}`));
  const at9 = chart.points.find((p) => p.key === `hour:${nine}`);
  assert.equal(at9.label, "Dec 10, 09:00: average 85 (low 80, high 90), changes: 2");
  assert.deepEqual([at9.target, at9.entry, at9.day], ["move", moveKey(moves[0]), "2026-12-10"]);
  // On the line: in the middle of its hour, at its value (the same height as the hour of 85 drawn by the path).
  assert.ok(Math.abs(at9.x - (30 + ((nine + 30 * MINUTE - (NOW - 7 * DAY)) / (7 * DAY)) * 650)) < 1e-9);
  const quiet = chart.points.find((p) => p.key === `hour:${nine - HOUR}`);
  assert.equal(quiet.label, "Dec 10, 08:00: average 90 (low 90, high 90), changes: 0");
  assert.deepEqual([quiet.target, quiet.entry, quiet.day], ["day", undefined, "2026-12-10"]);
  assert.ok(at9.y > quiet.y); // 85 lies below 90
  // An hour with only a restart has no entry of its own: it jumps to its day.
  const eleven = chart.points.find((p) => p.key === `hour:${NOW - HOUR}`);
  assert.deepEqual([eleven.target, eleven.entry, eleven.label], ["day", undefined,
    "Dec 10, 11:00: average 90 (low 90, high 90), changes: 0"]);
  // An hour whose first move is part of a fluctuation jumps to the fluctuation.
  const flapping = [move(nine + 50 * MINUTE, 90, 85), move(nine + 55 * MINUTE, 85, 90), move(nine + 65 * MINUTE, 90, 85)];
  const flap = chartView(history([point(NOW - 10 * DAY, 90), ...flapping.map((m) => point(Date.parse(m.t), m.to))], flapping),
    7, NOW, EN, { timeZone: "UTC" });
  const group = `fluct:${moveKey(flapping[0])}`;
  assert.deepEqual(flap.points.filter((p) => p.target === "move").map((p) => p.entry), [group, group]);
});

test("30 days and a year: the day in Home Assistant's time zone, a 25-hour and a 23-hour day weighted by their length", () => {
  // Autumn: Berlin's Oct 25, 2026 runs from Oct 24 22:00 UTC to Oct 25 23:00 UTC (25 hours). 80 until 12:00 CET
  // (11:00 UTC: 13 hours), then 90 (12 hours): (80 × 13 + 90 × 12) / 25 = 84.8.
  const autumnNow = Date.parse("2026-10-28T12:00:00Z");
  const autumn = history([point(Date.parse("2026-09-01T00:00:00Z"), 80), point(Date.parse("2026-10-25T11:00:00Z"), 90)],
    [move(Date.parse("2026-10-25T11:00:00Z"), 80, 90, { sources: ["zombies"] })]);
  const berlin = chartView(autumn, 30, autumnNow, EN, { timeZone: "Europe/Berlin" });
  const day = berlin.buckets.find((bucket) => bucket.key === "2026-10-25");
  assert.equal(day.to - day.from, 25 * HOUR);
  assert.deepEqual([day.value, day.low, day.high], [84.8, 80, 90]);
  assert.equal(berlin.points.at(-1).label, "Oct 25: average 84.8 (low 80, high 90), changes: 1");
  // The same history in UTC: 11 hours 80, 13 hours 90 → 85.4.
  const utc = chartView(autumn, 30, autumnNow, EN, { timeZone: "UTC" }).buckets.find((bucket) => bucket.key === "2026-10-25");
  assert.deepEqual([utc.to - utc.from, utc.value], [24 * HOUR, 85.4]);
  // Spring: Berlin's Mar 29, 2026 has 23 hours (Mar 28 23:00 UTC to Mar 29 22:00 UTC). 70 until 12:00 CEST (10:00 UTC:
  // 11 hours), then 76 (12 hours): (70 × 11 + 76 × 12) / 23 = 73.13 → 73.1.
  const springNow = Date.parse("2026-04-01T12:00:00Z");
  const spring = history([point(Date.parse("2025-01-01T00:00:00Z"), 70), point(Date.parse("2026-03-29T10:00:00Z"), 76)],
    [move(Date.parse("2026-03-29T10:00:00Z"), 70, 76, { sources: ["zombies"] })]);
  const year = chartView(spring, 365, springNow, EN, { timeZone: "Europe/Berlin" });
  const short = year.buckets.find((bucket) => bucket.key === "2026-03-29");
  assert.equal(short.to - short.from, 23 * HOUR);
  assert.deepEqual([short.value, short.low, short.high], [73.1, 70, 76]);
  // Every day of the year view follows the day before without a gap.
  for (const [index, bucket] of year.buckets.entries()) {
    if (index > 0) assert.equal(bucket.from, year.buckets[index - 1].to, bucket.key);
  }
});

test("a bucket without a move carries the score held from before; buckets before the first point are left out", () => {
  // One point long before the views: every bucket holds it, one run without a step.
  const quiet = history([point(NOW - 40 * DAY, 88)]);
  const week = chartView(quiet, 7, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.ok(week.buckets.every((bucket) => bucket.value === 88 && bucket.low === 88 && bucket.high === 88));
  assert.match(week.path, /^M30\.0 [\d.]+ H680\.0$/);
  const month = chartView(quiet, 30, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.equal(month.buckets.length, 31);
  assert.ok(month.buckets.every((bucket) => bucket.value === 88));
  assert.match(month.path, /^M30\.0 [\d.]+ H680\.0$/);
  // A history two days old: the days before it have no bucket, the first starts at the point.
  const young = history([point(NOW - 2 * DAY, 91)]);
  const days = chartView(young, 30, NOW, EN, { timeZone: "UTC" });
  assert.deepEqual(days.buckets.map((bucket) => bucket.key), ["2026-12-08", "2026-12-09", "2026-12-10"]);
  assert.equal(days.buckets[0].from, NOW - 2 * DAY);
  const hours = chartView(young, 7, NOW, EN, { timeZone: "UTC" });
  assert.equal(hours.buckets.length, 48);
  assert.equal(hours.buckets[0].from, NOW - 2 * DAY);
});

test("24 hours: the points as recorded, a step line, no buckets", () => {
  const data = history([point(NOW - 3 * DAY, 90), point(NOW - 5 * HOUR - 20 * MINUTE, 84)], [move(NOW - 5 * HOUR - 20 * MINUTE, 90, 84)]);
  const chart = chartView(data, 1, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.equal(chart.buckets, null);
  assert.equal(chart.hourly, false);
  assert.match(chart.path, /^M30\.0 [\d.]+ H[\d.]+ V[\d.]+ H680\.0$/);
});

// --- No fill, no band -------------------------------------------------------------------------------------------------

test("no area fill and no band in any view: the geometry has none and the styles drop them", () => {
  const data = history([point(NOW - 40 * DAY, 90), point(NOW - 3 * DAY, 80), point(NOW - 2 * HOUR, 88)],
    [move(NOW - 3 * DAY, 90, 80), move(NOW - 2 * HOUR, 80, 88)]);
  for (const days of [1, 7, 30, 365]) {
    const chart = chartView(data, days, NOW, EN, { timeZone: "UTC" });
    assert.equal("area" in chart, false, String(days));
    assert.equal("band" in chart, false, String(days));
    assert.doesNotMatch(chart.path, /Z/, String(days)); // an open line, never a closed shape
  }
  const styles = readFileSync(new URL("../../custom_components/haghs/panel/frontend/displays-styles.js", import.meta.url), "utf8");
  assert.doesNotMatch(styles, /\.chart \.area|\.chart \.band/);
  assert.match(styles, /\.chart \.line \{ display: inline; fill: none;/);
});

// --- The score axis ---------------------------------------------------------------------------------------------------

test("the score axis: padded by 2, rounded outwards to 5, at least 10 high, within 0-100, 100 only when reached", () => {
  const axis = (values) => (({ low, high, ticks }) => ({ low, high, ticks }))(yAxis(values));
  assert.deepEqual(axis([92, 96]), { low: 85, high: 100, ticks: [85, 90, 95, 100] });
  assert.deepEqual(axis([40, 80]), { low: 35, high: 85, ticks: [40, 50, 60, 70, 80] });
  assert.deepEqual(axis([88]), { low: 85, high: 95, ticks: [85, 90, 95] });
  assert.deepEqual(axis([87.5]), { low: 85, high: 95, ticks: [85, 90, 95] }); // grown upwards to 10 points
  assert.deepEqual(axis([80, 90]), { low: 75, high: 95, ticks: [75, 80, 85, 90, 95] }); // 100 is not reached
  assert.deepEqual(axis([95, 100]), { low: 90, high: 100, ticks: [90, 95, 100] });
  assert.deepEqual(axis([100]), { low: 90, high: 100, ticks: [90, 95, 100] }); // clamped at 100, grown downwards
  assert.deepEqual(axis([0]), { low: 0, high: 10, ticks: [0, 5, 10] }); // clamped at 0, grown upwards
  assert.deepEqual(axis([3, 97]), { low: 0, high: 100, ticks: [0, 20, 40, 60, 80, 100] });
  for (let lowest = 0; lowest <= 100; lowest += 1) {
    for (const highest of [lowest, Math.min(100, lowest + 7), Math.min(100, lowest + 30)]) {
      const found = yAxis([lowest, highest]);
      assert.ok(found.low >= 0 && found.high <= 100, `${lowest}-${highest}`);
      assert.ok(found.high - found.low >= 10, `${lowest}-${highest}`);
      assert.ok(found.low <= lowest && found.high >= highest, `${lowest}-${highest}`);
      assert.equal(found.low % 5 + found.high % 5, 0, `${lowest}-${highest}`);
      assert.equal(found.ticks.includes(100), found.high === 100, `${lowest}-${highest}`);
      assert.ok(found.ticks.length >= 3, `${lowest}-${highest}`);
    }
  }
});

test("the chart's axis follows the values it draws: hourly means, not the raw points", () => {
  // 24 h with points from 92 to 96: the axis 85-100.
  const day = chartView(history([point(NOW - 3 * DAY, 92), point(NOW - 2 * HOUR, 96)], [move(NOW - 2 * HOUR, 92, 96)]), 1, NOW, EN,
    { timeZone: "UTC" });
  assert.deepEqual(day.yTicks.map((tick) => tick.v), [85, 90, 95, 100]);
  assert.equal(day.yTicks.at(-1).y, day.top);
  // 7 d: a dip to 60 for five minutes inside an hour of 90 is an hourly mean of 87.5: the axis stays 85-95.
  const dip = history([point(NOW - 10 * DAY, 90), point(NOW - 3 * HOUR, 60), point(NOW - 3 * HOUR + 5 * MINUTE, 90)],
    [move(NOW - 3 * HOUR, 90, 60, { sources: ["zombies"] }), move(NOW - 3 * HOUR + 5 * MINUTE, 60, 90, { sources: ["zombies"] })]);
  const week = chartView(dip, 7, NOW, EN, { timeZone: "UTC" });
  assert.equal(bucketAt(week, NOW - 3 * HOUR).value, 87.5);
  assert.deepEqual(week.yTicks.map((tick) => tick.v), [85, 90, 95]);
  assert.match(week.summary, /\(lowest 60, highest 90\)/); // the summary keeps the hour's lowest
});

// --- Fluctuations in the moves list -----------------------------------------------------------------------------------

const at = (hhmm) => Date.parse(`2026-12-10T${hhmm}:00Z`);

test("three plain moves of the same sources within 15 minutes are one entry; two stay apart", () => {
  const two = moveRows({ moves: [move(at("00:29"), 88, 85), move(at("00:35"), 85, 88)] }, EN, "en", "UTC");
  assert.deepEqual(two.map((row) => row.title), ["Integrations", "Integrations"]);
  const flapping = [move(at("00:29"), 88, 85), move(at("00:35"), 85, 88), move(at("00:44"), 88, 85)];
  const [row, ...rest] = moveRows({ moves: flapping }, EN, "en", "UTC");
  assert.deepEqual(rest, []);
  // b5: one format, "Up and down: {name}, {count} times in {duration}"; the times moved to the details.
  assert.equal(row.title, "Up and down: Integrations, 3 times in 15 min");
  assert.equal(row.delta, "−3");
  assert.equal(row.dir, "down");
  assert.equal(row.kind, "move");
  assert.equal(row.detail, "between 00:29 and 00:44");
  assert.equal(row.count, 3);
  assert.equal(row.t, flapping[0].t); // listed at its first move
  assert.equal(row.key, `fluct:${moveKey(flapping[0])}`);
  assert.deepEqual(row.keys, flapping.map(moveKey).reverse());
  // 24 flips in 15 minutes: one entry, from the first move's score to the last one's.
  const many = Array.from({ length: 24 }, (_, index) => move(at("00:29") + index * 39_000, index % 2 ? 85 : 88, index % 2 ? 88 : 85));
  const [long] = moveRows({ moves: many }, EN, "en", "UTC");
  assert.equal(long.title, "Up and down: Integrations, 24 times in 15 min"); // b5: 00:29 to 00:43:57
  assert.equal(long.detail, "between 00:29 and 00:43");
  assert.equal(long.delta, "");
  assert.equal(long.dir, "equal");
});

test("a gap over 15 minutes, other sources and other kinds split a fluctuation", () => {
  // Exactly 15 minutes joins, 16 splits: 00:00, 00:15, 00:30 join; 00:46 and 01:00 stay apart.
  const gap = [move(at("00:00"), 90, 88), move(at("00:15"), 88, 90), move(at("00:30"), 90, 88), move(at("00:46"), 88, 90),
    move(at("01:00"), 90, 88)];
  assert.deepEqual(moveRows({ moves: gap }, EN, "en", "UTC").map((row) => [row.title, row.delta]), [
    ["Integrations", "−2"],
    ["Integrations", "+2"],
    ["Up and down: Integrations, 3 times in 30 min", "−2"], // b5: one format
  ]);
  // Other sources in between: no three in a row.
  const mixed = [move(at("00:00"), 90, 88), move(at("00:05"), 88, 90), move(at("00:10"), 90, 85, { sources: ["zombies"] }),
    move(at("00:12"), 85, 87)];
  assert.equal(moveRows({ moves: mixed }, EN, "en", "UTC").length, 4);
  // The same sources in another combination are other sources.
  const pair = [move(at("00:00"), 90, 88), move(at("00:05"), 88, 90, { sources: ["integrations", "cpu"] }), move(at("00:10"), 90, 88)];
  assert.equal(moveRows({ moves: pair }, EN, "en", "UTC").length, 3);
  // A cap of the formula does not change the sources (as in the title).
  const capped = [move(at("00:00"), 90, 88), move(at("00:05"), 88, 90, { sources: ["integrations", "cap_99"] }), move(at("00:10"), 90, 88)];
  assert.equal(moveRows({ moves: capped }, EN, "en", "UTC").length, 1);
  // Another kind (an exclusion, a setting, a restart) breaks the run, and is never part of one.
  for (const kind of ["exclusion", "setting", "restart"]) {
    const broken = [move(at("00:00"), 90, 88), move(at("00:05"), 88, 90), move(at("00:08"), 90, 90, { kind }),
      move(at("00:10"), 90, 88), move(at("00:12"), 88, 90)];
    const entries = kind === "restart" ? 0 : 1; // a restart splits a run, but is no entry itself
    assert.equal(moveRows({ moves: broken }, EN, "en", "UTC").length, 4 + entries, kind);
    const same = [move(at("00:00"), 90, 92, { kind }), move(at("00:05"), 92, 94, { kind }), move(at("00:10"), 94, 96, { kind })];
    assert.equal(moveRows({ moves: same }, EN, "en", "UTC").length, 3 * entries, kind);
  }
  // A move without reasons names no source: never a fluctuation.
  const untitled = [0, 5, 10].map((minutes) => ({ ...move(at("00:00") + minutes * MINUTE, 90, 89), reasons: [] }));
  assert.equal(moveRows({ moves: untitled }, EN, "en", "UTC").length, 3);
});

test("the fluctuation words in every language file, and the old band legend gone", () => {
  // b5: one format for every fluctuation, the times under the details.
  assert.equal(EN.panel_move_fluctuating, "Up and down: {name}, {count} times in {duration}");
  assert.equal(EN.panel_move_fluctuating_times, "between {first} and {last}");
  assert.equal(EN.panel_history_point_day, "{date}: average {value} (low {low}, high {high}), changes: {moves}");
  assert.equal("panel_legend_band" in EN, false);
  for (const name of ["en", "de"]) {
    const texts = JSON.parse(readFileSync(new URL(`../../custom_components/haghs/translations/${name}.json`, import.meta.url)));
    const panel = texts.common ?? texts;
    const found = JSON.stringify(panel);
    assert.match(found, /"panel_move_fluctuating":"[^"]*\{name\}[^"]*\{count\}[^"]*\{duration\}[^"]*"/, name);
    assert.match(found, /"panel_move_fluctuating_times":"[^"]*\{first\}[^"]*\{last\}"/, name);
    assert.doesNotMatch(found, /panel_legend_band/, name);
  }
});

// --- The page: a point inside a fluctuation jumps to its entry --------------------------------------------------------

// The action tests' tiny DOM, plus what the History page and these tests use: a focus count, events with
// preventDefault, the root and the data-attribute lookup of the jump.
const BaseNode = fakeDocument().createElement("div").constructor;

class Node extends BaseNode {
  constructor(tag) {
    super(tag);
    this.focused = 0;
  }

  fire(type, event = {}) {
    for (const listener of this.listeners[type] ?? []) listener({ type, preventDefault() {}, ...event });
  }

  focus() { this.focused += 1; }

  scrollIntoView() {}

  getRootNode() {
    let node = this;
    while (node.parent) node = node.parent;
    return node;
  }

  querySelectorAll(selector) {
    const key = /^\[data-([a-z-]+)\]$/.exec(selector)[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    return all(this, (node) => key in node.dataset);
  }
}

// The History page drawn from an answer already read for its view (the shell's page context of the Q8 tests).
async function renderPage(days, payload) {
  const make = (tag) => new Node(tag);
  global.document = {
    createElement: make, createElementNS: (_ns, tag) => make(tag), createTextNode: (text) => Object.assign(make("#text"), { _text: text }),
  };
  const page = await import("../../custom_components/haghs/panel/frontend/pages/history.js");
  const slot = { payload, rev: "1@x", loading: false, error: null };
  const ctx = Object.assign(pageCtx({ rev: 1, computed_at: "x" }, { entryId: "e1", days, data: { [days === 1 ? 7 : days]: slot } }),
    { status: "ok", error: null, narrow: false });
  const root = make("#root");
  root.append(page.render(ctx));
  return root;
}

// The page reads Date.now(): fixed at NOW while it draws.
async function atNow(run) {
  const real = Date.now;
  Date.now = () => NOW;
  try {
    return await run();
  } finally {
    Date.now = real;
  }
}

function fixedPayload() {
  const flapping = [move(at("09:29"), 88, 85), move(at("09:35"), 85, 88), move(at("09:44"), 88, 85)];
  const later = move(at("11:00"), 85, 90, { sources: ["zombies"] });
  return {
    payload: {
      format: "haghs-history/1", days: 7, actions: [],
      points: [point(NOW - 3 * DAY, 88), ...[...flapping, later].map((m) => point(Date.parse(m.t), m.to))],
      moves: [...flapping, later],
    },
    flapping,
    later,
  };
}

test("a click on a point inside a fluctuation jumps to the fluctuation entry; another point to its own", async () => {
  const { payload, flapping, later } = fixedPayload();
  const chart = chartView(payload, 1, NOW, EN, { timeZone: "UTC" });
  const group = `fluct:${moveKey(flapping[0])}`;
  assert.deepEqual(chart.points.map((p) => p.entry), [group, group, group, moveKey(later)]);
  assert.deepEqual(chart.points.map((p) => p.key), [...flapping, later].map(moveKey)); // keys stay per move
  assert.deepEqual([...entryKeys(viewPayload(payload, 1, NOW).moves).values()], [group, group, group]);
  const root = await atNow(() => renderPage(1, payload));
  const items = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey);
  assert.deepEqual(items.map((item) => item.dataset.moveKey), [moveKey(later), group]);
  // b5: one format; the times behind Details.
  assert.match(items[1].textContent, /Up and down: Integrations, 3 times in 15 min09:29 · Score 85Detailsbetween 09:29 and 09:44−3$/);
  const points = all(root, (node) => node.attributes.role === "button");
  assert.equal(points.length, 4);
  points[1].fire("click");
  assert.equal(items[1].focused, 1);
  assert.ok(items[1].classList.contains("hl"));
  points[3].fire("keydown", { key: "Enter" });
  assert.equal(items[0].focused, 1);
});

test("7 days: an hourly point jumps to its hour's first move (the fluctuation), an hour without a move to its day", async () => {
  const { payload, later } = fixedPayload();
  const root = await atNow(() => renderPage(7, payload));
  const items = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey);
  const [today] = all(root, (node) => node.tagName === "H2" && node.dataset.dayKey === "2026-12-10");
  const points = all(root, (node) => node.attributes.role === "button");
  assert.equal(points.length, 72); // every hour from the first point (three days ago) up to now
  const hour = (hhmm) => points.find((node) => node.dataset.focusKey === `pt-hour:${at(hhmm)}`);
  assert.match(hour("09:00").attributes["aria-label"], /^Dec 10, 09:00: average [\d.]+ \(low 85, high 88\), changes: 3$/);
  hour("09:00").fire("click");
  assert.equal(items[1].focused, 1); // the fluctuation entry
  hour("11:00").fire("keydown", { key: "Enter" });
  assert.equal(items[0].dataset.moveKey, moveKey(later));
  assert.equal(items[0].focused, 1);
  hour("10:00").fire("click"); // no move in that hour: the day header
  assert.equal(today.focused, 1);
  assert.ok(today.classList.contains("hl"));
});

test("7 days: a quiet hour on a day without moves jumps to the nearest entry, the next newer one, else the next older", async () => {
  // Moves only on Dec 10 (from 09:29): an hour of Dec 8 has no day header and jumps to the fluctuation (the next newer
  // entry, listed at 09:29); a quiet hour of Dec 10 keeps its day header.
  const { payload, flapping } = fixedPayload();
  const chart = chartView(payload, 7, NOW, EN, { timeZone: "UTC" });
  const quietDec8 = chart.points.find((p) => p.key === `hour:${Date.parse("2026-12-08T05:00:00Z")}`);
  assert.deepEqual([quietDec8.target, quietDec8.entry, quietDec8.inert], ["near", `fluct:${moveKey(flapping[0])}`, false]);
  assert.deepEqual([chart.points.find((p) => p.key === `hour:${at("10:00")}`).target], ["day"]);
  const root = await atNow(() => renderPage(7, payload));
  const items = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey);
  const node = all(root, (item) => item.dataset.focusKey === `pt-hour:${Date.parse("2026-12-08T05:00:00Z")}`)[0];
  assert.equal(node.attributes.role, "button");
  node.fire("click");
  assert.equal(items[1].focused, 1); // the fluctuation entry
  assert.ok(items[1].classList.contains("hl"));
  // Only an older entry: the hours of the days after it jump back to it; its own day keeps its header.
  const early = move(NOW - 3 * DAY + HOUR, 88, 85, { sources: ["zombies"] });
  const older = chartView(history([point(NOW - 3 * DAY, 88), point(NOW - 3 * DAY + HOUR, 85)], [early]), 7, NOW, EN, { timeZone: "UTC" });
  const after = older.points.find((p) => p.key === `hour:${at("09:00")}`);
  assert.deepEqual([after.target, after.entry], ["near", moveKey(early)]);
  const sameDay = older.points.find((p) => p.key === `hour:${NOW - 3 * DAY + 5 * HOUR}`);
  assert.deepEqual([sameDay.target, sameDay.day], ["day", "2026-12-07"]);
});

test("7 days without any move listed: the hourly points are drawn but not focusable and not clickable", async () => {
  const quiet = history([point(NOW - 2 * DAY, 90)]);
  const chart = chartView(quiet, 7, NOW, EN, { timeZone: "UTC" });
  assert.equal(chart.points.length, 48);
  assert.ok(chart.points.every((p) => p.inert === true && p.target === null && p.entry === undefined));
  const root = await atNow(() => renderPage(7, quiet));
  assert.deepEqual(all(root, (node) => node.attributes.role === "button"), []);
  const drawn = all(root, (node) => node.tagName === "G" && node.getAttribute("class") === "pt inert");
  assert.equal(drawn.length, 48);
  assert.ok(drawn.every((node) => node.getAttribute("tabindex") === null && Object.keys(node.listeners).length === 0));
  assert.match(drawn[0].textContent, /^Dec 8, 12:00: average 90 \(low 90, high 90\), changes: 0$/);
});

test("the fluctuation's times with an unknown time zone or locale: never empty, the zone named in one warning", async () => {
  const original = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    // A fresh module instance: its own formatter cache and its own record of zones already reported.
    const fresh = await import(`${new URL("../../custom_components/haghs/panel/frontend/history-model.js", import.meta.url).href}?b4-zone`);
    const flapping = [move(at("00:29"), 88, 85), move(at("00:35"), 85, 88), move(at("00:44"), 88, 85)];
    for (let round = 0; round < 2; round += 1) {
      const [row] = fresh.moveRows({ moves: flapping }, EN, "en", "Mars/Olympus_Mons");
      // b5: the times moved from the title to the details.
      assert.match(row.detail, /^between \d\d:\d\d and \d\d:\d\d$/);
    }
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0], /Mars\/Olympus_Mons/);
    // An unknown locale: English times (in the browser's zone, as the chart's fallback), never empty.
    const [row] = fresh.moveRows({ moves: flapping }, EN, "not a locale!", "UTC");
    assert.match(row.detail, /^between \d\d:29 and \d\d:44$/);
  } finally {
    console.warn = original;
  }
});

// What a tap reaches per point, as the page draws it: {left, right, height}.
function areas(root) {
  return all(root, (node) => node.tagName === "RECT" && node.getAttribute("class") === "hit").map((node) => {
    const [x, width, height] = ["x", "width", "height"].map((name) => Number(node.getAttribute(name)));
    return { left: x, right: x + width, height };
  });
}

test("the click areas have the height of the chart and never overlap (168 hourly points about 4 units apart)", async () => {
  const { payload } = fixedPayload();
  for (const days of [1, 7, 30]) {
    const chart = chartView(payload, days, NOW, EN, { timeZone: "UTC" });
    const hits = areas(await atNow(() => renderPage(days, payload)));
    assert.equal(hits.length, chart.points.length, String(days));
    for (const [index, hit] of hits.entries()) {
      assert.equal(hit.height, chart.bottom - chart.top);
      if (index) assert.ok(hit.left >= hits[index - 1].right - 1e-9, `${days}: ${hits[index - 1].right} / ${hit.left}`);
    }
  }
});

test("the mouse still reads the marks for restarts and actions, which lie below the click areas", async () => {
  const { payload } = fixedPayload();
  payload.moves.push(move(at("11:05"), 90, 90, { kind: "restart" }));
  for (const days of [1, 7, 30]) {
    const chart = chartView(payload, days, NOW, EN, { timeZone: "UTC" });
    const root = await atNow(() => renderPage(days, payload));
    const titles = all(root, (node) => /^pt/.test(node.getAttribute?.("class") ?? ""))
      .map((node) => all(node, (child) => child.tagName === "TITLE")[0].textContent).join("\n");
    const covered = [...chart.restarts, ...chart.actions].filter((mark) =>
      chart.points.some(({ x, hit }) => mark.x >= x - hit.left && mark.x <= x + hit.right));
    assert.equal(chart.restarts.length, 1);
    assert.equal(covered.length, 1, String(days));
    for (const mark of covered) assert.ok(titles.includes(mark.label), `${days}: ${mark.label}`);
  }
});

test("an action is named under the whole width of its triangle, two in one triangle both", async () => {
  const week = history([point(NOW - 10 * DAY, 90)]);
  week.actions = [0, 1].map((n) => (
    { id: `a${n}`, ts: iso(NOW - 3 * DAY + n * HOUR), action: ["ignore", "disable"][n], result: "ok" }));
  const chart = chartView(week, 7, NOW, EN, { timeZone: "UTC" });
  assert.equal(chart.actions.length, 2);
  const root = await atNow(() => renderPage(7, week));
  const named = all(root, (node) => /^pt/.test(node.getAttribute?.("class") ?? ""))
    .map((node) => all(node, (child) => child.tagName === "TITLE")[0].textContent)
    .filter((title) => chart.actions.every((mark) => title.includes(mark.label)));
  assert.ok(named.length >= 2, String(named.length));
});

test("a finger between two points finds the nearer one: no gap between the areas of a full week", () => {
  const week = chartView(history([point(NOW - 10 * DAY, 90)]), 7, NOW, EN, { timeZone: "UTC" });
  assert.equal(week.points.length, 168);
  for (let index = 1; index < week.points.length; index += 1) {
    const [a, b] = [week.points[index - 1], week.points[index]];
    assert.ok(Math.abs(a.x + a.hit.right - (b.x - b.hit.left)) < 1e-9, String(index));
  }
  assert.deepEqual([week.points[0].hit.left, week.points.at(-1).hit.right], [22, 22]);
});

test("24 hours: a point apart from a dense run has 22 units on each side, the run's points get half their gap", async () => {
  const run = [0, 1, 2, 3].map((minute) => move(NOW - 2 * HOUR + minute * MINUTE, minute % 2 ? 85 : 88, minute % 2 ? 88 : 85));
  const alone = move(NOW - 20 * HOUR, 90, 88, { sources: ["zombies"] });
  const moves = [alone, ...run];
  const payload = history([point(NOW - 3 * DAY, 90), ...moves.map((m) => point(Date.parse(m.t), m.to))], moves);
  const chart = chartView(payload, 1, NOW, EN, { timeZone: "UTC" });
  const [first, ...dense] = chart.points;
  assert.equal(first.key, moveKey(alone));
  assert.deepEqual(first.hit, { left: 22, right: 22 });
  const step = dense[1].x - dense[0].x;
  assert.ok(step > 0 && step < 1, String(step));
  // The first of the run can be reached from its free side.
  assert.equal(dense[0].hit.left, 22);
  assert.ok(Math.abs(dense[0].hit.right - step / 2) < 1e-9, String(dense[0].hit.right));
  assert.ok(Math.abs(dense[1].hit.left - step / 2) < 1e-9, String(dense[1].hit.left));
});

test("30 days in a zone whose daylight saving change skips midnight: the day starts at its first instant", () => {
  // America/Santiago: Sep 5, 2026 23:59 (-04:00) is followed by Sep 6 01:00 (-03:00), at 04:00 UTC. A 60 from 23:30
  // local on Sep 5 (03:30 UTC) and the 90 from 23:50 (03:50 UTC) belong to Sep 5; Sep 6 starts with the 90 and has
  // 23 hours: 90 for 10 hours, 80 from 14:00 UTC for 13 hours → (900 + 1040) / 23 = 84.35 → 84.3.
  const data = history([point(Date.parse("2026-08-01T00:00:00Z"), 70), point(Date.parse("2026-09-06T03:30:00Z"), 60),
    point(Date.parse("2026-09-06T03:50:00Z"), 90), point(Date.parse("2026-09-06T14:00:00Z"), 80)]);
  const chart = chartView(data, 30, Date.parse("2026-09-20T12:00:00Z"), EN, { timeZone: "America/Santiago" });
  const index = chart.buckets.findIndex((bucket) => bucket.key === "2026-09-06");
  const [before, day] = [chart.buckets[index - 1], chart.buckets[index]];
  assert.equal(day.from, Date.parse("2026-09-06T04:00:00Z"));
  assert.equal(before.to, day.from);
  assert.equal(day.to - day.from, 23 * HOUR);
  assert.deepEqual([day.value, day.low, day.high], [84.3, 80, 90]);
  assert.deepEqual([before.low, before.high], [60, 90]);
});

test("7 days with the clock exactly on the hour: no empty hour at now; a history that has just started keeps its point", () => {
  // NOW is 12:00 sharp: 168 full hours, the last one ending at now, and a move at now in that last hour.
  const atNowMove = move(NOW, 88, 90, { sources: ["zombies"] });
  const data = history([point(NOW - 10 * DAY, 88), point(NOW, 90)], [atNowMove]);
  const chart = chartView(data, 7, NOW, EN, { timeZone: "UTC" });
  assert.equal(chart.buckets.length, 168);
  assert.ok(chart.buckets.every((bucket) => bucket.to > bucket.from));
  assert.equal(chart.buckets.at(-1).to, NOW);
  assert.equal(chart.points.length, 168);
  assert.deepEqual([chart.points.at(-1).key, chart.points.at(-1).target], [`hour:${NOW - HOUR}`, "move"]);
  // A history whose only point is at now: one bucket from now to now, as before.
  const started = chartView(history([point(NOW, 91)]), 7, NOW, EN, { timeZone: "UTC" });
  assert.deepEqual(started.buckets.map((bucket) => [bucket.from, bucket.to, bucket.value]), [[NOW, NOW, 91]]);
  assert.equal(started.points.length, 1);
});

test("7 days in a zone with a 30-minute daylight saving shift: a move after the change counts in its hour", () => {
  // Lord Howe Island: on Oct 4, 2026 at 02:00 (+10:30) the clocks go to 02:30 (+11:00), at 15:30 UTC on Oct 3.
  const now = Date.parse("2026-10-04T00:00:00Z");
  // 03:10 local, in the clock hour that starts at 16:00 UTC: 10 minutes 90, 50 minutes 80 → 81.7.
  const after = Date.parse("2026-10-03T16:10:00Z");
  const data = history([point(Date.parse("2026-09-01T00:00:00Z"), 90), point(after, 80)], [move(after, 90, 80, { sources: ["zombies"] })]);
  const chart = chartView(data, 7, now, EN, { timeZone: "Australia/Lord_Howe" });
  const counted = chart.points.filter((p) => p.target === "move");
  assert.equal(counted.length, 1);
  assert.equal(counted[0].key, `hour:${Date.parse("2026-10-03T16:00:00Z")}`);
  assert.match(counted[0].label, /^Oct 4, 03:00: average 81\.7 \(low 80, high 90\), changes: 1$/);
  // The hours follow each other without a gap or an overlap across the change.
  for (const [index, bucket] of chart.buckets.entries()) {
    if (index > 0) assert.equal(bucket.start, chart.buckets[index - 1].end);
  }
});

test("30 days: a day whose moves belong to a fluctuation listed the day before jumps to that entry", async () => {
  const flapping = [move(Date.parse("2026-12-08T23:50:00Z"), 90, 85), move(Date.parse("2026-12-08T23:55:00Z"), 85, 90),
    move(Date.parse("2026-12-09T00:05:00Z"), 90, 85)];
  const data = history([point(NOW - 40 * DAY, 90), ...flapping.map((m) => point(Date.parse(m.t), m.to))], flapping);
  const group = `fluct:${moveKey(flapping[0])}`;
  for (const days of [30, 365]) {
    const chart = chartView(data, days, NOW, EN, { timeZone: "UTC" });
    assert.deepEqual(chart.points.map((p) => [p.day, p.target, p.entry]), [
      ["2026-12-08", "day", undefined], ["2026-12-09", "move", group],
    ], String(days));
  }
  const root = await atNow(() => renderPage(30, data));
  const [entry] = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey === group);
  const dec9 = all(root, (node) => node.dataset.focusKey === "pt-day:2026-12-09")[0];
  dec9.fire("click");
  assert.equal(entry.focused, 1);
  assert.ok(entry.classList.contains("hl"));
});

test("the page draws one line without fill or band, the 100 line only when the range reaches it", async () => {
  const { payload } = fixedPayload();
  for (const days of [1, 7, 30, 365]) {
    const root = await atNow(() => renderPage(days, payload));
    const paths = all(root, (node) => node.tagName === "PATH").map((node) => node.getAttribute("class"));
    assert.deepEqual(paths, ["line"], String(days));
    assert.equal(all(root, (node) => node.tagName === "LINE" && node.getAttribute("class") === "grid top").length, 0, String(days));
    assert.doesNotMatch(all(root, (node) => node.className === "legend").map((node) => node.textContent).join(""), /daily low/);
  }
  const full = await atNow(() => renderPage(1, history([point(NOW - 3 * DAY, 97), point(NOW - HOUR, 99)], [move(NOW - HOUR, 97, 99)])));
  assert.equal(all(full, (node) => node.tagName === "LINE" && node.getAttribute("class") === "grid top").length, 1);
});
