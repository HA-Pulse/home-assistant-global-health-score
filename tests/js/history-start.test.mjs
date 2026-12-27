// node --test: what the History page says about its own start. It used to end with "The history starts with HAGHS v2.6."
// on every installation, also one that began with a later version. Now only the chart names the start (from the first
// point), and before the first point one sentence says that the history is still to come.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { readDays } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { recentNodes, render } from "../../custom_components/haghs/panel/frontend/pages/history.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { listCtx, q4cSnapshot } from "./panel-q4c-fixtures.mjs";
import { byClass, byTag, withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(`../../custom_components/haghs/${path}`, import.meta.url)));
const HOUR = 3_600_000;
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
const point = (hours, global) => ({ t: ago(hours), global, hardware: 90, application: 80 });
const move = (hours) => ({
  t: ago(hours), kind: "move", from: 90, to: 85,
  reasons: [{ source: "updates", before: 0, after: -5, count_before: 0, count_after: 1, added: ["Core"], added_count: 1 }],
});

async function page(days, payload) {
  let drawn;
  await withDom(() => {
    const ctx = listCtx(q4cSnapshot());
    ctx.entry = { entry_id: "e1" };
    ctx.status = "ok";
    ctx.error = null;
    ctx.state = {
      entryId: "e1", days,
      data: { [readDays(days)]: { payload: { moves: [], actions: [], ...payload }, rev: undefined, loading: true, error: null } },
    };
    const node = render(ctx);
    drawn = {
      text: node.textContent, notes: byClass(node, "note").map((n) => n.textContent),
      empty: byClass(node, "empty-list").map((n) => n.textContent), charts: byTag(node, "svg").length,
    };
  });
  return drawn;
}

test("before the first point: one sentence that the history is still to come, no chart, no claim about a version", async () => {
  for (const days of [1, 7, 30, 365]) {
    const drawn = await page(days, { points: [] });
    assert.deepEqual([drawn.empty, drawn.notes, drawn.charts], [[EN.panel_history_none], [], 0], `${days} days`);
  }
});

test("with the first point: the chart names the start, the list speaks of the chosen range only", async () => {
  for (const days of [1, 7, 30, 365]) {
    const drawn = await page(days, { points: [point(2, 90)] });
    assert.deepEqual([drawn.empty, drawn.notes, drawn.charts], [[EN.panel_history_empty], [], 1], `${days} days`);
    assert.match(drawn.text, /History since /, `${days} days`);
  }
});

test("a quiet day in a longer history is not called a history without changes", async () => {
  const payload = { points: [point(100, 90), point(50, 85), point(2, 85)], moves: [move(50)] };
  const day = await page(1, payload);
  assert.deepEqual([day.empty, day.notes], [[EN.panel_history_empty], []]);
  assert.doesNotMatch(day.text, /History since /);
  const week = await page(7, payload);
  assert.deepEqual([week.empty, week.notes], [[], []]);
});

test("a stored history that could not be read: the page says so and announces no start", async () => {
  const drawn = await page(30, { points: [], read_only: true });
  assert.deepEqual([drawn.empty, drawn.charts], [[EN.panel_history_unreadable], 0]);
});

test("Today says nothing about yesterday before the history reaches back to it", async () => {
  const since = async (points) => {
    let texts;
    await withDom(() => {
      const ctx = listCtx(q4cSnapshot());
      ctx.entry = { entry_id: "e1" };
      ctx.status = "ok";
      ctx.error = null;
      ctx.state = { recent: { entryId: "e1", days: 7, data: { 7: { payload: { points, moves: [], actions: [] }, loading: true } } } };
      texts = recentNodes(ctx).map((node) => node.textContent);
    });
    return texts;
  };
  assert.deepEqual(await since([]), []);
  assert.deepEqual(await since([point(0, 90)]), []); // the first day
  assert.deepEqual(await since([point(-24, 90)]), []); // the browser clock behind the server around midnight
  assert.deepEqual(await since([point(30, 90)]), [EN.panel_today_since_none]);
});

test("no language says that the history starts with a version; German has its own words", () => {
  const files = { texts: EN, strings: read("strings.json").common };
  for (const name of ["en", "de", "ja", "pt-BR"]) files[name] = read(`translations/${name}.json`).common;
  for (const [name, texts] of Object.entries(files)) {
    assert.equal(texts.panel_history_limit, undefined, name);
    for (const key of ["panel_history_none", "panel_history_empty", "panel_history_unreadable"]) {
      assert.ok(texts[key], `${name}: ${key}`);
      assert.doesNotMatch(texts[key], /v?\d+\.\d+/, `${name}: ${key}`);
    }
  }
  assert.equal(files.de.panel_history_none, "Noch kein Verlauf. Er beginnt meist etwa eine Stunde nach dem Start von HAGHS.");
  assert.equal(files.de.panel_history_empty, "In diesem Zeitraum wurde keine Änderung aufgezeichnet.");
});
