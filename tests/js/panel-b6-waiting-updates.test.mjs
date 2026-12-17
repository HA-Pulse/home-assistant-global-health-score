// node --test: b6 updates in the 7-day grace period (#26) become visible. The snapshot sends `counts_from` on every
// update it does not count yet; the overview says how many wait and from when the first counts (a note without
// points that opens the updates page), and the updates page lists them after the counted ones with "counts from
// {date}". The counted update row of the overview and its count stay as they are. Since the owner decision
// B-20261216-104400 (question 2) every installable row of the updates page has Install…, counted or waiting.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { updatesModel, waitingUpdates } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render as renderOverview } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byFocus, byTag, t, withDom } from "./panel-q8-fixtures.mjs";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const COMPONENT = new URL("../../custom_components/haghs/", import.meta.url);
const sample = JSON.parse(readFileSync(new URL("../fixtures/panel/snapshot-sample.json", import.meta.url), "utf8"));
const DEC_23 = "2026-12-23T12:00:00+00:00";
const DEC_20 = "2026-12-20T08:30:00+00:00";

const waiting = (entityId, countsFrom = DEC_23, fields = {}) =>
  update(entityId, { counted: false, counts_from: countsFrom, ...fields });

// --- The model ------------------------------------------------------------------------------------------------------

test("updates model: the counted rows first, then the waiting ones (first to count first); the total counts both", () => {
  const snapshot = q4cSnapshot({ updates: [waiting("update.a"), update("update.b"), waiting("update.c", DEC_20)] });
  const model = updatesModel(snapshot, {});
  assert.deepEqual(model.rows.map((row) => [row.key, row.countsFrom]), [
    ["update.b", null], ["update.c", DEC_20], ["update.a", DEC_23],
  ]);
  assert.equal(model.total, 3);
  assert.equal(model.empty, null);
  assert.equal(model.waiting, 2);
  // b6 (owner decision B-20261216-104400, question 2): no page-wide Install rule any more; the page asks per row.
  assert.equal("install" in model, false);
  assert.deepEqual(waitingUpdates(snapshot).map((item) => item.entity_id), ["update.c", "update.a"]);
});

test("updates model: a page with only waiting updates is not empty", () => {
  const model = updatesModel(q4cSnapshot({ updates: [waiting("update.a")] }), {});
  assert.equal(model.empty, null);
  assert.equal(model.total, 1);
  assert.equal(updatesModel(q4cSnapshot({ updates: [] }), {}).empty, "none");
});

// --- The updates page -----------------------------------------------------------------------------------------------

const rowsOf = (page) => byClass(page, "lrow");

test("updates page: waiting rows after the counted ones with 'counts from {date}'; the title count includes them", async () => {
  await loadP7(null);
  await withDom(async () => {
    const snapshot = q4cSnapshot({ updates: [waiting("update.a"), update("update.b")] });
    const page = renderUpdates(listCtx(snapshot));
    assert.deepEqual(rowsOf(page).map((row) => row.dataset.key), ["update.b", "update.a"]);
    const note = t("panel_note_updates_waiting_row", { date: "Dec 23" });
    assert.equal(note, "counts from Dec 23");
    assert.ok(!rowsOf(page)[0].textContent.includes("counts from"), "a counted row has no date");
    assert.ok(rowsOf(page)[1].textContent.startsWith(`a1.0 → 1.1 · ${note}`), rowsOf(page)[1].textContent);
    // The head: the total with both, and how many of them wait.
    const sub = byClass(page, "page-sub")[0].textContent;
    assert.equal(sub, `2 · ${t("panel_cap_updates_waiting", { count: 1 })}`);
    assert.ok(!page.textContent.includes(EN.panel_updates_empty));
  });
});

test("updates page: only waiting rows is a list, not the empty text; the head keeps its old line without them", async () => {
  await loadP7(null);
  await withDom(async () => {
    const page = renderUpdates(listCtx(q4cSnapshot({ updates: [waiting("update.a"), waiting("update.c", DEC_20)] })));
    assert.equal(rowsOf(page).length, 2);
    assert.ok(!page.textContent.includes(EN.panel_updates_empty));
    // The one that counts first comes first.
    assert.deepEqual(rowsOf(page).map((row) => row.dataset.key), ["update.c", "update.a"]);
    assert.ok(rowsOf(page)[0].textContent.includes(t("panel_note_updates_waiting_row", { date: "Dec 20" })));
    const counted = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.a")] })));
    assert.equal(byClass(counted, "page-sub")[0].textContent, `1 · ${EN.panel_cap_updates.replace(/^\/\/\s*/, "")}`);
  });
});

// Where a row's "Open in Home Assistant" sits: "menu" in its ⋯ menu, "row" as its main action.
function openPlace(page, key) {
  const row = rowsOf(page).find((node) => node.dataset.key === key);
  const inMenu = byClass(row, "row-menu").some((menu) => byTag(menu, "a").some((link) => link.dataset.focusKey === `open-${key}`));
  if (inMenu) return "menu";
  return byTag(row, "a").some((link) => link.dataset.focusKey === `open-${key}`) ? "row" : null;
}
const installKeys = (page) => byTag(page, "button").filter((button) => button.dataset.focusKey?.startsWith("install-"))
  .map((button) => button.dataset.focusKey);

// b6 (owner decision B-20261216-104400, question 2): every installable row, counted or waiting, gets Install… as its
// main action with "Open in Home Assistant" in its ⋯ menu, also with one counted update or a single row.
test("updates page: Install… on every installable row, counted or waiting, also a single one; Open in HA in ⋯", async () => {
  await loadP7();
  await withDom(async () => {
    // One counted and one waiting update (before b6: no Install… at all, the overview's single Install instead).
    let page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b"), waiting("update.a")] })));
    assert.deepEqual(installKeys(page), ["install-update.b", "install-update.a"]);
    for (const key of ["update.b", "update.a"]) {
      assert.equal(openPlace(page, key), "menu", key);
      assert.ok(byFocus(page, `more-${key}`), key);
      assert.ok(byFocus(page, `copy-${key}`), key);
    }
    // A single waiting update, and a single counted one.
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [waiting("update.a")] })));
    assert.deepEqual(installKeys(page), ["install-update.a"]);
    assert.equal(openPlace(page, "update.a"), "menu");
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b")] })));
    assert.deepEqual(installKeys(page), ["install-update.b"]);
    // A waiting row Home Assistant cannot install keeps Open in Home Assistant as its main action.
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b"), waiting("update.a", DEC_23, { installable: false })] })));
    assert.deepEqual(installKeys(page), ["install-update.b"]);
    assert.equal(openPlace(page, "update.a"), "row");
    // More than one counted update: as before, every installable row, the waiting one too.
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b"), update("update.c"), waiting("update.a")] })));
    assert.deepEqual(installKeys(page), ["install-update.b", "install-update.c", "install-update.a"]);
  });
  await loadP7(null);
});

// --- The overview ---------------------------------------------------------------------------------------------------

function overview(updates, timeZone = "UTC") {
  const snapshot = structuredClone(sample);
  snapshot.updates = updates;
  const ctx = overviewContext({
    state: "81",
    attributes: {
      hardware_score: 97, application_score: 70, score_deductions: [], pillar_fallback_count: 0, pillar_fallbacks: [],
    },
    snapshot,
  });
  ctx.hass.config = { time_zone: timeZone };
  ctx.search = "?entry=entry";
  return withDocument(() => renderOverview(ctx));
}

const noteOf = (page) => page.find((node) => node.dataset?.source === "updates_waiting");
const updatesRowOf = (page) => page.find((node) => node.dataset?.source === "updates" && node.className?.startsWith("row"));

test("overview: '1 update is waiting, counts from {date}', a note without points that opens the updates page", () => {
  const counted = sample.updates[0];
  const page = overview([counted, waiting("update.a")]);
  const [note] = noteOf(page);
  assert.ok(note, "the note is there");
  assert.equal(note.className, "row note");
  assert.equal(note.href, "/haghs/updates?entry=entry");
  const text = t("panel_note_updates_waiting_one", { date: "Dec 23" });
  assert.equal(text, "1 update is waiting, counts from Dec 23");
  assert.ok(note.textContent.startsWith(text), note.textContent);
  assert.ok(note.textContent.includes(EN.panel_sub_note));
  assert.equal(note.find((node) => node.className?.startsWith("chip")).length, 0, "no points");
});

test("overview: '{count} updates are waiting, the first counts from {date}' with the earliest date", () => {
  const page = overview([waiting("update.a"), waiting("update.b", DEC_20), waiting("update.c")]);
  const [note] = noteOf(page);
  const text = t("panel_note_updates_waiting_other", { count: 3, date: "Dec 20" });
  assert.equal(text, "3 updates are waiting, the first counts from Dec 20");
  assert.ok(note.textContent.startsWith(text), note.textContent);
  // The date in Home Assistant's time zone, like the panel's other dates.
  const [late] = noteOf(overview([waiting("update.a", "2026-12-20T23:30:00+00:00")], "Pacific/Auckland"));
  assert.ok(late.textContent.startsWith(t("panel_note_updates_waiting_one", { date: "Dec 21" })), late.textContent);
});

test("overview: no note without waiting updates; the counted update row and its count stay as they are", () => {
  const counted = sample.updates[0];
  const before = overview([counted]);
  assert.deepEqual(noteOf(before), []);
  const after = overview([counted, waiting("update.a"), waiting("update.b")]);
  assert.equal(noteOf(after).length, 1);
  const rows = [before, after].map((page) => updatesRowOf(page).map((row) => row.textContent));
  assert.ok(rows[0].length > 0, "the sample has a counted update row");
  assert.deepEqual(rows[1], rows[0]);
});

test("texts: the waiting note in every language, mirrored like the other panel texts", () => {
  const read = (name) => JSON.parse(readFileSync(new URL(name, COMPONENT), "utf8")).common;
  const strings = read("strings.json");
  const languages = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((code) => [code, read(`translations/${code}.json`)]));
  const shipped = readFileSync(new URL("panel/frontend/texts.js", COMPONENT), "utf8");
  const expected = {
    panel_note_updates_waiting_one: ["1 update is waiting, counts from {date}", "1 Update wartet, zählt ab {date}"],
    panel_note_updates_waiting_other: [
      "{count} updates are waiting, the first counts from {date}", "{count} Updates warten, das erste zählt ab {date}",
    ],
    panel_note_updates_waiting_row: ["counts from {date}", "zählt ab {date}"],
    panel_cap_updates_waiting: ["pending, {count} of them waiting to count", "ausstehend, davon {count} in der Wartezeit"],
  };
  for (const [key, [english, german]] of Object.entries(expected)) {
    assert.equal(EN[key], english, key);
    assert.equal(strings[key], english, key);
    assert.equal(languages.en[key], english, key);
    assert.equal(languages.de[key], german, key);
    for (const code of ["ja", "pt-BR"]) assert.equal(languages[code][key], english, `${code} ${key}`);
    assert.ok(shipped.includes(`  ${key}: ${JSON.stringify(english)},\n`), key);
  }
});
