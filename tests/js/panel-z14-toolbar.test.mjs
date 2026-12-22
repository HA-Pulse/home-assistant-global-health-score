// node --test: Z-20261214-14 point 4 (b5), one toolbar pattern on every list with a search or a filter. Search,
// filters, View and Select stand in their own tinted, framed area (.filters.list-toolbar) above the list card, not
// inside it: Zombies, Excluded and History (its range). Updates, repairs and devices have no search and no filter,
// so no toolbar; their rows keep two lines at most and one main action. Escape in the toolbar leaves the selection
// mode as it does in the list.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { bulkReady } from "./panel-q4b-fixtures.mjs";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const shown = (page) => page.children.filter((node) => node.tagName !== "STYLE");

function excludedSnapshot() {
  const value = read("../fixtures/panel/exclusions-all-kinds.json");
  value.actions_enabled = { ...value.actions_enabled, bulk: true, unignore: true, enable: true };
  return value;
}

test("Zombies: the open View panel marks the toolbar (it rises above the card), not the card", async () => {
  await bulkReady();
  const page = await withDom(() => renderZombies(pageCtx(snapshotOf("snapshot-sample"), { entryId: "e1", viewOpen: true })));
  const [, toolbar, card] = shown(page); // b5 (owner design): after the page head
  assert.ok(toolbar.classList.contains("view-open"));
  assert.equal(card.classList.contains("view-open"), false);
});

test("Escape in the toolbar leaves the selection mode on Zombies and Excluded, as in the list", async () => {
  await bulkReady();
  for (const [render, snapshot] of [[renderZombies, snapshotOf("snapshot-sample")], [renderExcluded, excludedSnapshot()]]) {
    const state = {};
    const ctx = pageCtx(snapshot, state);
    await withDom(() => render(ctx));
    state.selection.on = true;
    const page = await withDom(() => render(ctx));
    const [, toolbar, list] = shown(page); // b5 (owner design): after the page head; Excluded's lists in .xlist
    assert.ok(list.classList.contains("selecting"));
    await toolbar.dispatch("keydown", { key: "Escape" });
    assert.equal(state.selection.on, false);
  }
});

test("one pattern: every Updates row has the ⋯ menu with 'Copy entity ID', with Install… or without", async () => {
  await loadP7();
  await withDom(async () => {
    const snapshot = q4cSnapshot({ updates: [update("update.a"), update("update.b", { installable: false })] });
    const rows = byClass(renderUpdates(listCtx(snapshot)), "lrow");
    assert.equal(rows.length, 2);
    for (const [row, entityId] of [[rows[0], "update.a"], [rows[1], "update.b"]]) {
      const [menu] = byClass(row, "row-menu");
      assert.ok(menu, entityId);
      const ids = byClass(menu, "eid-item");
      assert.equal(ids.length, 1);
      assert.equal(byClass(ids[0], "eid")[0].textContent, entityId);
      assert.equal(byClass(ids[0], "eid-label")[0].textContent, EN.panel_action_copy_id);
    }
  });
});
