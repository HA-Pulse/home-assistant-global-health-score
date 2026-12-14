// node --test: Q5 correction round 2 (review on 55fa35e): an unknown time zone falls back to the browser's and says
// so once, the "History since" hint stands under the first point when the axis was widened to its shortest span, and
// a narrow y range still gets three ticks.
import assert from "node:assert/strict";
import { test } from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { chartView, yAxis } from "../../custom_components/haghs/panel/frontend/history-chart.js";

const CHART = new URL("../../custom_components/haghs/panel/frontend/history-chart.js", import.meta.url);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const NOW = Date.parse("2026-12-10T12:00:00+00:00");
const iso = (t) => new Date(t).toISOString();
const point = (t, global) => ({ t: iso(t), global, hardware: 100, application: global });
const history = (points, moves = []) => ({ format: "haghs-history/1", days: 365, points, moves, actions: [] });

test("an unknown time zone falls back to the browser's and warns once, naming the zone", async () => {
  const original = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    // A fresh module instance: its own formatter cache and its own record of zones already reported.
    const fresh = await import(`${CHART.href}?r2-zone`);
    const data = history([point(NOW - 20 * DAY, 90), point(NOW - 2 * DAY, 85)], [
      { t: iso(NOW - 2 * DAY), kind: "move", from: 90, to: 85, reasons: [] },
    ]);
    const browser = fresh.chartView(data, 30, NOW, EN, {});
    for (const days of [1, 7, 30, 365]) {
      const unknown = fresh.chartView(data, days, NOW, EN, { timeZone: "Mars/Olympus_Mons" });
      const own = fresh.chartView(data, days, NOW, EN, {});
      assert.deepEqual(unknown.xLabels, own.xLabels, String(days));
      assert.deepEqual(unknown.points.map((p) => p.label), own.points.map((p) => p.label), String(days));
    }
    assert.equal(fresh.dayOf(NOW, "Mars/Olympus_Mons").key, fresh.dayOf(NOW, undefined).key);
    assert.equal(browser.empty, false);
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.match(warnings[0], /Mars\/Olympus_Mons/);
    // A known zone says nothing.
    fresh.chartView(data, 7, NOW, EN, { timeZone: "Europe/Berlin" });
    assert.equal(warnings.length, 1);
  } finally {
    console.warn = original;
  }
});

test("a history younger than an hour: the hint stands under its first point, not at the widened axis start", () => {
  // 15 minutes old: the axis covers the last hour (left 30, right 680), the first point sits three quarters in.
  for (const days of [1, 7]) {
    const chart = chartView(history([point(NOW - 15 * MINUTE, 90)]), days, NOW, EN, { timeZone: "UTC" });
    const hint = chart.xLabels[0];
    assert.equal(hint.text, chart.hint, String(days));
    assert.equal(hint.x, 30 + 0.75 * 650, String(days));
    assert.equal(hint.anchor, "end", String(days)); // in the right half it ends at the point
    assert.ok(chart.path.startsWith("M517.5 "), chart.path);
    assert.deepEqual(chart.xLabels.slice(1).map((label) => [label.x, label.anchor]), [[680, "end"]]);
  }
  // 45 minutes old: a quarter in, the hint starts at the point; the middle label gives way.
  const early = chartView(history([point(NOW - 45 * MINUTE, 90)]), 1, NOW, EN, { timeZone: "UTC" });
  assert.deepEqual(early.xLabels.map((label) => [label.x, label.anchor]), [[30 + 0.25 * 650, "start"], [680, "end"]]);
  // One minute old: the hint ends at the right edge, and "now" leaves it the room.
  const fresh = chartView(history([point(NOW - MINUTE, 90)]), 1, NOW, EN, { timeZone: "UTC" });
  assert.equal(fresh.xLabels.length, 1);
  assert.equal(fresh.xLabels[0].text, fresh.hint);
  assert.equal(fresh.xLabels[0].anchor, "end");
  // Older than an hour: unchanged, the hint at the left edge.
  const older = chartView(history([point(NOW - 3 * HOUR, 90)]), 1, NOW, EN, { timeZone: "UTC" });
  assert.deepEqual(older.xLabels[0], { x: 30, text: "History since Dec 10, 09:00", anchor: "start" });
  assert.equal(older.xLabels.at(-1).text, "now");
});

test("a narrow y range gets at least three ticks, step 5 for a range of 10", () => {
  assert.deepEqual(yAxis([97]).ticks, [90, 95, 100]);
  assert.deepEqual(yAxis([92]).ticks, [85, 90, 95]);
  assert.deepEqual(yAxis([100]).ticks, [90, 95, 100]);
  assert.equal(yAxis([92]).low, 85);
  assert.deepEqual(yAxis([91]).ticks, [85, 90, 95]);
  for (let lowest = 0; lowest <= 100; lowest += 1) {
    const { ticks, low, high } = yAxis([lowest]);
    assert.ok(ticks.length >= 3, `${lowest}: ${ticks}`);
    assert.equal(ticks.at(-1), high);
    assert.equal(ticks.includes(100), high === 100, String(lowest)); // b4: 100 only when the range reaches it
    assert.ok(low <= lowest);
  }
  const chart = chartView(history([point(NOW - 3 * DAY, 96)]), 7, NOW, EN, { timeZone: "UTC" });
  assert.deepEqual(chart.yTicks.map((tick) => tick.v), [90, 95, 100]);
});
