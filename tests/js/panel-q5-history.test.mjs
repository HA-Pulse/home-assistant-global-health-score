// node --test: Q5 (v2.6.0b3) History page: four views (24 h reads the week), the axis starts at the first point with
// "History since", a step line without a dot per move, markers only for actions and restarts, one aggregate per day
// for 30 d and 1 y, the year in the labels across a year boundary, the 100 line when reached (b4; always, 3-5), a
// title for a move without reasons (3-4), the moves grouped by day (#290), and points that jump to their list entry
// (click, keys).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  chartView, dayGroups, dayOf, viewPayload, yAxis,
} from "../../custom_components/haghs/panel/frontend/history-chart.js";
import {
  VIEWS, historyState, moveKey, moveRows, moveTitle, readDays,
} from "../../custom_components/haghs/panel/frontend/history-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-10T12:00:00+00:00");
const iso = (t) => new Date(t).toISOString();
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/history/${name}`, import.meta.url)));
const exclusion = fixture("history-exclusion.json");
const restart = fixture("history-restart.json");
const move = (t, from, to, kind = "move", reasons = [{ source: "zombies", before: 0, after: to - from, count_before: null, count_after: 1 }]) =>
  ({ t: iso(t), kind, from, to, reasons: kind === "restart" ? [] : reasons });
const point = (t, global) => ({ t: iso(t), global, hardware: 100, application: global });

// A long history: 40 days of points and moves, a restart, actions.
// The fixture moved to the present by whole days, so each entry keeps its time of day (UTC) and the day headers do not
// depend on the hour the tests run; the newest entry is at most a day old.
const SHIFT = Math.floor((Date.now() - NOW) / DAY) * DAY;
const shifted = (time) => time + SHIFT;

function longHistory() {
  const points = [point(NOW - 40 * DAY, 90)];
  const moves = [];
  let score = 90;
  for (const [ago, to] of [[20 * DAY, 84], [3 * DAY + 5 * HOUR, 80], [3 * DAY + 2 * HOUR, 88], [3 * DAY + HOUR, 86],
    [20 * HOUR, 92], [5 * HOUR, 89]]) {
    moves.push(move(NOW - ago, score, to));
    points.push(point(NOW - ago, to));
    score = to;
  }
  moves.push(move(NOW - 2 * DAY, 92, 92, "restart"));
  const actions = [
    { id: "a", ts: iso(NOW - 6 * HOUR), action: "ignore", target: "sensor.x", result: "ok" },
    { id: "b", ts: iso(NOW - 6 * HOUR), action: "disable", target: "sensor.y", result: "refused" },
  ];
  return { format: "haghs-history/1", days: 30, points, moves, actions };
}

test("four views: 24 h reads the week and shares its slot, the others read their own range", () => {
  assert.deepEqual(VIEWS.map((view) => [view.days, view.read, view.label]), [
    [1, 7, "panel_range_24h"], [7, 7, "panel_range_7d"], [30, 30, "panel_range_30d"], [365, 365, "panel_range_1y"],
  ]);
  assert.deepEqual([1, 7, 30, 365, 14].map(readDays), [7, 7, 30, 365, 30]);
  const state = {};
  const month = historyState(state, "e1");
  state.days = 7;
  const week = historyState(state, "e1");
  state.days = 1;
  assert.equal(historyState(state, "e1"), week);
  assert.equal(state.days, 1);
  assert.notEqual(week, month);
  for (const key of VIEWS.map((view) => view.label)) assert.ok(key in EN, key);
});

test("the 24-hour view narrows the week to its last day and labels the clock", () => {
  const history = longHistory();
  const day = viewPayload(history, 1, NOW);
  assert.deepEqual(day.points.map((p) => p.global), [86, 92, 89]); // the score held into the day, then its moves
  assert.deepEqual(day.moves.map((m) => m.to), [92, 89]);
  assert.deepEqual(day.actions.map((a) => a.id), ["a", "b"]);
  const chart = chartView(history, 1, NOW, EN, { timeZone: "UTC" });
  assert.equal(chart.hint, null);
  assert.deepEqual(chart.xLabels.map((label) => label.text), ["Dec 9, 12:00", "Dec 10, 00:00", "now"]);
  assert.equal(chart.points.length, 2);
  assert.match(chart.path, /^M30\.0 [\d.]+ H[\d.]+ V[\d.]+ H[\d.]+ V[\d.]+ H680\.0$/);
});

test("a history shorter than the view starts the axis at its first point with the hint", () => {
  for (const days of [7, 30, 365]) {
    const chart = chartView(exclusion, days, NOW, EN, { timeZone: "UTC" });
    assert.equal(chart.hint, "History since Dec 9", String(days));
    assert.equal(chart.xLabels[0].text, "History since Dec 9");
    assert.ok(chart.path.startsWith("M30.0 "), String(days)); // the first point sits on the left edge
  }
  const day = chartView({ points: [point(NOW - 3 * HOUR, 90)], moves: [], actions: [] }, 1, NOW, EN, { timeZone: "UTC" });
  assert.equal(day.hint, "History since Dec 10, 09:00");
  // Longer than the view: no hint, the axis starts at the view's start.
  const long = chartView(longHistory(), 7, NOW, EN, { timeZone: "UTC" });
  assert.equal(long.hint, null);
  assert.equal(long.xLabels[0].text, "Dec 3");
});

test("7 days: a step line, no dot per move; markers only for actions and restarts; one point per hour (b4)", () => {
  const history = longHistory();
  const chart = chartView(history, 7, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.equal(chart.daily, false);
  assert.equal(chart.markers, undefined);
  assert.equal(chart.path.match(/V/g).length, 5); // five moves in the week
  assert.deepEqual(chart.restarts.map((line) => line.label), ["restart"]);
  assert.deepEqual(chart.actions.map((action) => action.label), ["Ignore in HAGHS"]); // a refused action is none
  // b4: one point per hour (168 hours; the clock is on the hour, so no empty hour starts now); the six hours with a
  // move jump to it.
  assert.equal(chart.points.length, 168);
  const moving = chart.points.filter((p) => p.target === "move");
  assert.deepEqual(moving.map((p) => [p.target, Boolean(p.restart)]), [
    ["move", false], ["move", false], ["move", false], ["move", false], ["move", false], ["move", false],
  ]);
  const keys = new Set(moveRows(viewPayload(history, 7, NOW), EN, "en", "UTC").map((row) => row.key));
  for (const p of moving) assert.ok(keys.has(p.entry), p.entry); // each point has its list entry
  assert.equal(moving[0].label, "Dec 7, 07:00: average 80 (low 80, high 80), moves: 1");
  assert.equal(moving[3].label, "Dec 8, 12:00: average 86 (low 86, high 86), moves: 0");
  assert.equal(chart.summary, "Score from 84 to 89 (lowest 80, highest 92); moves: 5, restarts: 1.");
});

test("30 days and a year: one value per day (time-weighted mean), no band, no fill", () => {
  const history = longHistory();
  const chart = chartView(history, 30, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.equal(chart.daily, true);
  assert.equal(chart.area, undefined);
  assert.equal(chart.band, undefined);
  // Dec 7: 84 held until 07:00, then 80, 88 at 10:00, 86 from 11:00: mean 84.75 → 84.8, low 80, high 88.
  const dec7 = chart.points.find((p) => p.day === "2026-12-07");
  assert.equal(dec7.label, "Dec 7: average 84.8 (low 80, high 88), moves: 3");
  assert.equal(dec7.target, "day");
  // Days with moves only (Nov 20, Dec 7, Dec 8 with the restart, Dec 9 and Dec 10).
  assert.deepEqual(chart.points.map((p) => p.day), ["2026-11-20", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
  // 31 day slots (Nov 10 .. Dec 10), runs of equal days joined: 90, 87, 84, 84.8, 86, 88, 90.8.
  assert.equal(chart.path.match(/H/g).length, 7);
  const year = chartView(history, 365, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.equal(year.daily, true);
  assert.equal(year.hint, "History since Oct 31");
  // The day follows Home Assistant's time zone: 23:30 UTC is the next day in Berlin.
  assert.equal(dayOf(Date.parse("2026-12-09T23:30:00Z"), "Europe/Berlin").key, "2026-12-10");
  assert.equal(dayOf(Date.parse("2026-12-09T23:30:00Z"), "UTC").key, "2026-12-09");
});

test("the year is in the labels when the axis crosses a year boundary", () => {
  const now = Date.parse("2027-01-05T12:00:00+00:00");
  const history = { points: [point(now - 60 * DAY, 90), point(now - 2 * DAY, 85)], moves: [move(now - 2 * DAY, 90, 85)], actions: [] };
  const month = chartView(history, 30, now, EN, { timeZone: "UTC" });
  assert.deepEqual(month.xLabels.map((label) => label.text), ["Dec 6, 2026", "Dec 21, 2026", "today"]);
  assert.match(month.points[0].label, /^Jan 3, 2027: /);
  const week = chartView(history, 7, now, EN, { timeZone: "UTC" });
  assert.deepEqual(week.xLabels.map((label) => label.text), ["Dec 29, 2026", "Jan 2, 2027", "today"]);
  const quiet = chartView(history, 7, Date.parse("2027-01-20T12:00:00+00:00"), EN, { timeZone: "UTC" });
  assert.doesNotMatch(quiet.xLabels.map((label) => label.text).join(" "), /20\d\d/);
});

test("the 100 line is a tick when the range reaches 100, and only then (b4; 3-5 before)", () => {
  assert.deepEqual(yAxis([33]).ticks, [30, 35, 40]);
  assert.deepEqual(yAxis([35]).ticks, [30, 35, 40]);
  assert.deepEqual(yAxis([55]).ticks, [50, 55, 60]);
  assert.deepEqual(yAxis([97]).ticks, [90, 95, 100]);
  assert.deepEqual(yAxis([0]).ticks, [0, 5, 10]);
  for (let lowest = 0; lowest <= 100; lowest += 1) {
    const { ticks, low } = yAxis([lowest, 100]);
    assert.equal(ticks.at(-1), 100, String(lowest));
    assert.ok(low <= lowest, String(lowest));
  }
  const chart = chartView({ points: [point(NOW - 40 * DAY, 35)], moves: [], actions: [] }, 365, NOW, EN, { timeZone: "UTC" });
  assert.equal(chart.yTicks.at(-1).v, 40);
  assert.equal(chart.yTicks.at(-1).y, chart.top);
});

test("a move without reasons has a title and says why (3-4)", () => {
  const plain = { t: "2026-12-09T10:00:00+00:00", kind: "move", from: 89, to: 90, reasons: [] };
  const [row] = moveRows({ moves: [plain] }, EN, "en", "UTC");
  assert.equal(row.title, "Score changed");
  assert.equal(row.detail, "every source shows the same points as before (the change is below their rounding)");
  assert.equal(moveTitle(plain, EN).title, "Score changed");
  assert.equal(row.key, moveKey(plain));
  // The other kinds keep their titles.
  assert.equal(moveTitle({ ...plain, kind: "setting" }, EN).title, "Settings changed");
  // b5: the formula's caps and floor never get a line of their own (they stay in the details).
  assert.equal(moveTitle({ ...plain, reasons: [{ source: "cap_99", before: -1, after: 0 }] }, EN).title, "Score changed");
});

test("the moves grouped by day, newest first, each with its time of day (#290)", () => {
  const rows = moveRows(longHistory(), EN, "en", "UTC");
  const groups = dayGroups(rows, NOW, "en", "UTC");
  assert.deepEqual(groups.map((group) => [group.key, group.label, group.rows.length]), [
    ["2026-12-10", "Thu, Dec 10", 1], ["2026-12-09", "Wed, Dec 9", 1], ["2026-12-08", "Tue, Dec 8", 1],
    ["2026-12-07", "Mon, Dec 7", 3], ["2026-11-20", "Fri, Nov 20", 1],
  ]);
  assert.deepEqual(groups[3].rows.map((row) => row.clock), ["11:00", "10:00", "07:00"]);
  // In Home Assistant's time zone, and with the year for another year.
  const berlin = dayGroups(moveRows({ moves: [move(Date.parse("2024-12-31T23:30:00Z"), 90, 80)] }, EN), NOW, "en", "Europe/Berlin");
  assert.deepEqual(berlin.map((group) => [group.key, group.label, group.rows[0].clock]), [["2025-01-01", "Wed, Jan 1, 2025", "00:30"]]);
});

test("no glow on the chart line, a style for the points and for screen-reader text", () => {
  const styles = readFileSync(new URL("../../custom_components/haghs/panel/frontend/displays-styles.js", import.meta.url), "utf8");
  const line = styles.split("\n").find((row) => row.startsWith(".chart .line"));
  assert.doesNotMatch(line, /glow|filter/);
  assert.match(styles, /\.chart \.pt:focus-visible \.ring/);
  assert.match(styles, /\.sr-only \{/);
});

// --- The page: a tiny DOM, then clicks and keys -----------------------------------------------------------------------

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parent = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = "";
    this._text = "";
    this.focused = 0;
    this.scrolled = 0;
    const node = this;
    this.classList = {
      add: (name) => { node.className = [...node.className.split(" ").filter(Boolean), name].join(" "); },
      remove: (name) => { node.className = node.className.split(" ").filter((item) => item !== name).join(" "); },
      contains: (name) => node.className.split(" ").includes(name),
    };
  }

  get textContent() { return this._text + this.children.map((child) => child.textContent).join(""); }

  set textContent(value) { this.children = []; this._text = String(value); }

  append(...nodes) {
    for (const child of nodes) {
      child.parent = this;
      this.children.push(child);
    }
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === "class") this.className = String(value);
  }

  getAttribute(name) { return name === "class" ? this.className : this.attributes[name] ?? null; }

  set tabIndex(value) { this.attributes.tabindex = String(value); }

  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }

  fire(type, event = {}) {
    const full = { type, preventDefault() { this.prevented = true; }, ...event };
    for (const listener of this.listeners[type] ?? []) listener(full);
    return full;
  }

  focus() { this.focused += 1; global.document.activeElement = this; }

  scrollIntoView() { this.scrolled += 1; }

  getRootNode() {
    let node = this;
    while (node.parent) node = node.parent;
    return node;
  }

  querySelectorAll(selector) {
    const match = /^\[data-([a-z-]+)\]$/.exec(selector);
    const key = match[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const found = [];
    const walk = (node) => {
      if (key in node.dataset) found.push(node);
      node.children.forEach(walk);
    };
    walk(this);
    return found;
  }
}

function all(root, test) {
  const found = [];
  const walk = (node) => {
    if (test(node)) found.push(node);
    node.children.forEach(walk);
  };
  walk(root);
  return found;
}

async function renderPage(days, payload) {
  global.document = {
    createElement: (tag) => new Node(tag),
    createElementNS: (_ns, tag) => new Node(tag),
    createTextNode: (text) => Object.assign(new Node("#text"), { _text: text }),
    activeElement: null,
  };
  const page = await import("../../custom_components/haghs/panel/frontend/pages/history.js");
  const calls = [];
  const slotDays = readDays(days);
  const state = { entryId: "e1", days, data: { [slotDays]: { payload, rev: "1@x", loading: false, error: null } } };
  const ctx = {
    state, entry: { entry_id: "e1" }, status: "ok", error: null, snapshot: { rev: 1, computed_at: "x" },
    hass: { config: { time_zone: "UTC" }, locale: { language: "en" } }, narrow: false, texts: EN,
    t: (key, vars) => Object.entries(vars ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, value), EN[key] ?? key),
    call: (type, params) => { calls.push([type, params]); return new Promise(() => {}); },
    redraw: () => {}, refresh: () => {},
  };
  const root = new Node("#root");
  root.append(page.render(ctx));
  return { root, calls, ctx, state };
}

test("the page: views, a described chart, day headers, and a click on a point jumps to its entry", async () => {
  const history = longHistory();
  history.moves = history.moves.map((m) => ({ ...m, t: iso(shifted(Date.parse(m.t))) }));
  history.points = history.points.map((p) => ({ ...p, t: iso(shifted(Date.parse(p.t))) }));
  history.actions = history.actions.map((a) => ({ ...a, ts: iso(shifted(Date.parse(a.ts))) }));
  const { root } = await renderPage(7, history);
  const buttons = all(root, (node) => node.dataset.focusKey?.startsWith("range-"));
  assert.deepEqual(buttons.map((node) => [node.dataset.focusKey, node.attributes["aria-pressed"]]), [
    ["range-1", "false"], ["range-7", "true"], ["range-30", "false"], ["range-365", "false"],
  ]);
  const [svg] = all(root, (node) => node.tagName === "SVG");
  assert.equal(svg.attributes.role, "group");
  const [summary] = all(root, (node) => node.className === "sr-only");
  assert.equal(svg.attributes["aria-describedby"], summary.id);
  assert.match(summary.textContent, /^Score from \d+ to \d+ \(lowest \d+, highest \d+\); moves: 5, restarts: 1\.$/);
  assert.equal(all(root, (node) => node.tagName === "CIRCLE" && /\bmk\b/.test(node.className)).length, 0);
  const heads = all(root, (node) => node.tagName === "H3");
  assert.ok(heads.length >= 4);
  assert.ok(heads.every((head) => head.className === "day-head" && head.dataset.dayKey));
  // b4: one point per hour of the week; an hour with a move jumps to its first move.
  const points = all(root, (node) => node.attributes.role === "button");
  assert.equal(points.length, 169);
  // One tab stop: the newest point.
  assert.deepEqual(points.map((node) => node.attributes.tabindex), [...Array(168).fill("-1"), "0"]);
  const moving = points.filter((node) => /moves: [1-9]/.test(node.attributes["aria-label"]));
  assert.equal(moving.length, 5);
  const byTo = (to) => moveKey(history.moves.find((m) => m.to === to && m.kind === "move"));
  moving[0].fire("click");
  const [entry] = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey === byTo(80));
  assert.equal(entry.focused, 1);
  assert.equal(entry.scrolled, 1);
  assert.ok(entry.classList.contains("hl"));
  // The arrow keys walk the points, Enter jumps.
  const event = points[168].fire("keydown", { key: "ArrowLeft" });
  assert.equal(event.prevented, true);
  assert.deepEqual(points.map((node) => node.attributes.tabindex), [...Array(167).fill("-1"), "0", "-1"]);
  assert.equal(points[167].focused, 1);
  moving[4].fire("keydown", { key: "Enter" });
  const [newest] = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey === byTo(89));
  assert.equal(newest.focused, 1);
  points[167].fire("keydown", { key: "Home" });
  assert.equal(points[0].focused, 1);
});

test("the page: the year view jumps to the day header; the 24-hour view reads the week", async () => {
  const history = longHistory();
  history.moves = history.moves.map((m) => ({ ...m, t: iso(shifted(Date.parse(m.t))) }));
  history.points = history.points.map((p) => ({ ...p, t: iso(shifted(Date.parse(p.t))) }));
  const { root } = await renderPage(365, history);
  const points = all(root, (node) => node.attributes.role === "button");
  const last = points.at(-1);
  last.fire("click");
  const [head] = all(root, (node) => node.tagName === "H3" && node.focused === 1);
  assert.equal(`pt-day:${head.dataset.dayKey}`, last.dataset.focusKey);
  const fresh = await renderPage(1, null);
  fresh.state.data = {};
  const again = (await import("../../custom_components/haghs/panel/frontend/pages/history.js"));
  const calls = [];
  again.render({ ...fresh.ctx, state: { entryId: "e1", days: 1, data: {} }, call: (type, params) => { calls.push([type, params]); return new Promise(() => {}); } });
  assert.deepEqual(calls, [["haghs/history/list", { days: 7 }]]);
});
