// node --test: b6 updates in the 7-day grace period (#26) become visible. The snapshot sends `counts_from` on every
// update it does not count yet; the overview says how many wait and from when the first counts (a note without
// points that opens the updates page), and the updates page lists them after the counted ones with "counts from
// {date}". The counted update row of the overview and its count stay as they are. Since the owner decision
// B-20261216-104400 (question 2) every installable row of the updates page has Install…, counted or waiting.
import assert from "node:assert/strict";
import { test } from "node:test";

import { updatesModel, waitingUpdates } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byFocus, byTag, withDom } from "./panel-q8-fixtures.mjs";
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
test("updates page: Install… on every installable row, counted or waiting, also a single one", async () => {
  await loadP7();
  await withDom(async () => {
    // One counted and one waiting update (before b6: no Install… at all, the overview's single Install instead).
    let page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b"), waiting("update.a")] })));
    assert.deepEqual(installKeys(page), ["install-update.b", "install-update.a"]);
    for (const key of ["update.b", "update.a"]) {
      assert.equal(openPlace(page, key), "row", key); // a tap on the text opens the update in Home Assistant
      assert.ok(byFocus(page, `more-${key}`), key);
      assert.ok(byFocus(page, `copy-${key}`), key);
    }
    // A single waiting update, and a single counted one.
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [waiting("update.a")] })));
    assert.deepEqual(installKeys(page), ["install-update.a"]);
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b")] })));
    assert.deepEqual(installKeys(page), ["install-update.b"]);
    // A waiting row Home Assistant cannot install opens in Home Assistant with a tap, like the others.
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b"), waiting("update.a", DEC_23, { installable: false })] })));
    assert.deepEqual(installKeys(page), ["install-update.b"]);
    assert.equal(openPlace(page, "update.a"), "row");
    // More than one counted update: as before, every installable row, the waiting one too.
    page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.b"), update("update.c"), waiting("update.a")] })));
    assert.deepEqual(installKeys(page), ["install-update.b", "install-update.c", "install-update.a"]);
  });
  await loadP7(null);
});
