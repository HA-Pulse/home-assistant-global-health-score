// node --test: Q5 correction round 1 (/code-review on 62890aa): the year view formats each date once (cached
// formatters, each move's day computed once), a history whose first day lies after today draws no daily chart instead
// of failing, a day point counts no restarts as moves, and a click moves the chart's tab stop, which a redraw keeps.
import assert from "node:assert/strict";
import { test } from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

const CHART = new URL("../../custom_components/haghs/panel/frontend/history-chart.js", import.meta.url);
const PAGE = new URL("../../custom_components/haghs/panel/frontend/pages/history.js", import.meta.url);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-10T12:00:00+00:00");
const iso = (t) => new Date(t).toISOString();
const point = (t, global) => ({ t: iso(t), global, hardware: 100, application: global });
const move = (t, from, to, kind = "move") => ({
  t: iso(t), kind, from, to,
  reasons: kind === "restart" ? [] : [{ source: "zombies", before: 0, after: to - from, count_before: null, count_after: 1 }],
});

// A year with `count` moves spread over it.
function year(count, now) {
  const points = [point(now - 400 * DAY, 90)];
  const moves = [];
  let score = 90;
  for (let index = 0; index < count; index += 1) {
    const t = now - 364 * DAY + Math.floor((index * 364 * DAY) / count);
    const to = score === 90 ? 85 : 90;
    moves.push(move(t, score, to));
    points.push(point(t, to));
    score = to;
  }
  return { format: "haghs-history/1", days: 365, points, moves, actions: [] };
}

test("a year of 500 moves formats each date a bounded number of times (linear, cached formatters)", async () => {
  const Original = Intl.DateTimeFormat;
  let built = 0;
  let calls = 0;
  class Counting extends Original {
    constructor(...args) {
      super(...args);
      built += 1;
    }

    formatToParts(date) {
      calls += 1;
      return super.formatToParts(date);
    }

    format(date) {
      calls += 1;
      return super.format(date);
    }
  }
  Intl.DateTimeFormat = Counting;
  try {
    // A fresh module instance (its own formatter cache), built while the counting formatter is in place.
    const { chartView } = await import(`${CHART.href}?r1-linear`);
    const history = year(500, NOW);
    const chart = chartView(history, 365, NOW, EN, { width: 700, timeZone: "Europe/Berlin" });
    assert.equal(chart.daily, true);
    assert.ok(chart.points.length > 300);
    const moves = history.moves.length;
    const points = history.points.length;
    const slots = 366;
    // A few calls per move, point and day slot; 62890aa made one per move and day slot (about 183,000).
    assert.ok(calls <= 3 * (moves + points + slots), `calls ${calls}`);
    assert.ok(built <= 12, `formatters built ${built}`);
    const before = calls;
    chartView(history, 365, NOW, EN, { width: 700, timeZone: "Europe/Berlin" });
    assert.ok(calls - before <= 3 * (moves + points + slots));
    assert.ok(built <= 12, `formatters built again: ${built}`);
  } finally {
    Intl.DateTimeFormat = Original;
  }
});

test("a first point after this browser's today: no daily chart instead of an error; the exact views still draw", async () => {
  const { chartView } = await import(CHART.href);
  const ahead = { points: [point(NOW + 2 * DAY, 90)], moves: [], actions: [] };
  for (const days of [30, 365]) {
    assert.deepEqual(chartView(ahead, days, NOW, EN, { width: 700, timeZone: "UTC" }), { empty: true, width: 700, height: 190 });
  }
  const week = chartView(ahead, 7, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.equal(week.empty, false);
  assert.doesNotMatch(week.path, /NaN|Infinity/);
});

test("a day point counts its moves without the restarts, like the summary", async () => {
  const { chartView } = await import(CHART.href);
  const history = {
    points: [point(NOW - 40 * DAY, 90), point(NOW - 3 * DAY, 85)],
    moves: [move(NOW - 3 * DAY, 90, 85), move(NOW - 3 * DAY + HOUR, 85, 85, "restart"), move(NOW - DAY, 85, 85, "restart")],
    actions: [],
  };
  const chart = chartView(history, 30, NOW, EN, { width: 700, timeZone: "UTC" });
  assert.deepEqual(chart.points.map((p) => p.label), [
    "Dec 7: average 87.5 (low 85, high 90), moves: 1",
    "Dec 9: average 85 (low 85, high 85), moves: 0",
  ]);
  assert.match(chart.summary, /moves: 1, restarts: 2\.$/);
});

// --- The page: a tiny DOM -------------------------------------------------------------------------------------------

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
    const node = this;
    this.classList = {
      add: (name) => { node.className = `${node.className} ${name}`.trim(); },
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

  setAttribute(name, value) { this.attributes[name] = String(value); }

  getAttribute(name) { return this.attributes[name] ?? null; }

  set tabIndex(value) { this.attributes.tabindex = String(value); }

  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }

  fire(type, event = {}) {
    for (const listener of this.listeners[type] ?? []) listener({ type, preventDefault() {}, ...event });
  }

  focus() {}

  scrollIntoView() {}

  getRootNode() {
    let node = this;
    while (node.parent) node = node.parent;
    return node;
  }

  querySelectorAll() {
    const found = [];
    const walk = (node) => {
      if ("moveKey" in node.dataset || "dayKey" in node.dataset) found.push(node);
      node.children.forEach(walk);
    };
    walk(this);
    return found;
  }
}

function points(root) {
  const found = [];
  const walk = (node) => {
    if (node.attributes.role === "button") found.push(node);
    node.children.forEach(walk);
  };
  walk(root);
  return found;
}

test("a click moves the tab stop to its point, and a redraw keeps it while the point is drawn", async () => {
  global.document = {
    createElement: (tag) => new Node(tag),
    createElementNS: (_ns, tag) => new Node(tag),
    createTextNode: (text) => Object.assign(new Node("#text"), { _text: text }),
  };
  const page = await import(PAGE.href);
  const now = Date.now();
  const payload = {
    format: "haghs-history/1", days: 7, actions: [],
    points: [point(now - 10 * DAY, 90), point(now - 3 * DAY, 85), point(now - 2 * DAY, 88), point(now - DAY, 86)],
    moves: [move(now - 3 * DAY, 90, 85), move(now - 2 * DAY, 85, 88), move(now - DAY, 88, 86)],
  };
  const state = { entryId: "e1", days: 7, data: { 7: { payload, rev: "1@x", loading: false, error: null } } };
  const ctx = {
    state, entry: { entry_id: "e1" }, status: "ok", error: null, snapshot: { rev: 1, computed_at: "x" },
    hass: { config: { time_zone: "UTC" }, locale: { language: "en" } }, narrow: false, texts: EN,
    t: (key) => EN[key] ?? key, call: () => new Promise(() => {}), redraw: () => {}, refresh: () => {},
  };
  const draw = () => {
    const root = new Node("#root");
    root.append(page.render(ctx));
    return points(root);
  };
  // b4: the week has one point per hour (169); the single tab stop is where the stops below say.
  const stops = (nodes) => nodes.flatMap((node, index) => (node.attributes.tabindex === "0" ? [index] : []));
  const first = draw();
  assert.equal(first.length, 169);
  assert.deepEqual(stops(first), [168]);
  first[0].fire("click");
  assert.deepEqual(stops(first), [0]);
  // The redraw (a new result, a new range read) keeps the tab stop on the clicked point.
  const again = draw();
  assert.deepEqual(stops(again), [0]);
  again[168].fire("keydown", { key: "ArrowLeft" });
  assert.deepEqual(stops(draw()), [167]);
  // A point that is no longer drawn: the newest one is the tab stop again.
  payload.moves = payload.moves.slice(2);
  payload.points = [payload.points[0], payload.points[3]];
  state.point = "gone";
  assert.deepEqual(stops(draw()), [168]);
});
