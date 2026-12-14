// node --test: Z-20261214-14 point 4 (b5), one toolbar pattern on every list with a search or a filter. Search,
// filters, View and Select stand in their own tinted, framed area (.filters.list-toolbar) above the list card, not
// inside it: Zombies, Excluded and History (its range). Updates, repairs and devices have no search and no filter,
// so no toolbar; their rows keep two lines at most and one main action. Escape in the toolbar leaves the selection
// mode as it does in the list.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { listToolbar } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderHistory } from "../../custom_components/haghs/panel/frontend/pages/history.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { settle } from "./actions-support.mjs";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { bulkReady, group, zombie } from "./panel-q4b-fixtures.mjs";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byFocus, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const shown = (page) => page.children.filter((node) => node.tagName !== "STYLE");
const classes = (page) => shown(page).map((node) => node.className);

function excludedSnapshot() {
  const value = read("../fixtures/panel/exclusions-all-kinds.json");
  value.actions_enabled = { ...value.actions_enabled, bulk: true, unignore: true, enable: true };
  return value;
}

test("listToolbar: one framed area for a list's search, filters and buttons; empty slots left out", async () => {
  await withDom(() => {
    const a = document.createElement("input");
    const bar = listToolbar(a, null, undefined);
    assert.equal(bar.className, "filters list-toolbar");
    assert.deepEqual(bar.children, [a]);
  });
});

test("Zombies: search, View and Select in the toolbar, before and outside the list card", async () => {
  await bulkReady();
  const page = await withDom(() => renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})));
  // b5 (owner design): the page head first, outside the card; the search in its box with the magnifier.
  assert.deepEqual(classes(page), ["page-head", "filters list-toolbar zombie-filters", "card"]);
  const [, toolbar, card] = shown(page);
  assert.equal(byClass(toolbar, "search").length, 1);
  assert.equal(byClass(toolbar, "search-box").length, 1);
  assert.equal(byClass(toolbar, "view-toggle").length, 1);
  assert.ok(byFocus(toolbar, "bulk-select"), "Select stands in the toolbar");
  assert.equal(byClass(card, "search").length + byClass(card, "view-toggle").length, 0);
  assert.equal(byFocus(card, "bulk-select"), null);
});

test("Zombies: the open View panel marks the toolbar (it rises above the card), not the card", async () => {
  await bulkReady();
  const page = await withDom(() => renderZombies(pageCtx(snapshotOf("snapshot-sample"), { entryId: "e1", viewOpen: true })));
  const [, toolbar, card] = shown(page); // b5 (owner design): after the page head
  assert.ok(toolbar.classList.contains("view-open"));
  assert.equal(card.classList.contains("view-open"), false);
});

test("Excluded: filter, search and Select in the toolbar, before and outside the list cards", async () => {
  await bulkReady();
  const page = await withDom(() => renderExcluded(pageCtx(excludedSnapshot(), {})));
  // b5 (owner design): the page head, the toolbar, then the lists (a heading and a card per reason).
  assert.deepEqual(classes(page), ["page-head", "filters list-toolbar", "xlist"]);
  const [, toolbar, list] = shown(page);
  assert.equal(byClass(toolbar, "seg").length, 1);
  assert.equal(byClass(toolbar, "search").length, 1);
  assert.ok(byFocus(toolbar, "bulk-select"));
  assert.equal(byClass(list, "seg").length + byClass(list, "search").length, 0);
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

test("History: the range stands in the toolbar above the card; the card head keeps its title and caption", async () => {
  const ctx = pageCtx(null, {});
  ctx.call = mock.fn(async () => read("../fixtures/panel/history/history-exclusion.json"));
  ctx.status = "ok";
  await withDom(() => renderHistory(ctx));
  await settle();
  const page = await withDom(() => renderHistory(ctx));
  assert.deepEqual(classes(page).slice(0, 2), ["filters list-toolbar range-bar", "card"]);
  const [toolbar, card] = shown(page);
  assert.equal(byClass(toolbar, "seg").length, 1);
  assert.equal(byClass(card, "seg").length, 0);
  const head = byClass(card, "card-head")[0];
  assert.deepEqual(head.children.map((node) => node.className), ["t", "cap"]);
  // On a phone the four ranges keep their one row (the filters' two-column grid is for Excluded and Zombies).
  assert.match(DISPLAY_STYLES,
    /:host\(\.narrow\) \.filters\.range-bar \.seg \{ display: inline-flex; width: auto; border-radius: 999px; \}/);
  assert.ok(DISPLAY_STYLES.indexOf(".filters.range-bar .seg") > DISPLAY_STYLES.indexOf(":host(.narrow) .filters .seg {"),
    "the range rule comes after the grid rule it overrides");
});

test("Updates, repairs and devices: no toolbar (nothing to search or filter); rows of two lines, one main action", async () => {
  const snapshot = snapshotOf("snapshot-sample");
  for (const render of [renderUpdates, renderRepairs, renderDevices]) {
    const page = await withDom(() => render(pageCtx(snapshot, {})));
    assert.equal(byClass(page, "list-toolbar").length, 0);
    const rows = byClass(page, "lrow");
    assert.ok(rows.length > 0);
    for (const row of rows) {
      const txt = byClass(row, "txt")[0];
      assert.ok(txt.children.length <= 2, `${row.textContent}: two lines at most`);
      assert.equal(byClass(txt, "eid").length, 0, "no entity ID line");
      const acts = byClass(row, "acts")[0];
      const main = acts.children.filter((node) => !node.classList.contains("row-menu"));
      assert.ok(main.length <= 1, `${row.textContent}: one main action`);
    }
  }
});

test("the toolbar's style: tinted and framed, raised above the card; its fields and the card below on the card colour", () => {
  const rule = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = DISPLAY_STYLES.match(new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`));
    assert.ok(match, `no rule ${selector}`);
    return match[1];
  };
  const toolbar = rule(".filters.list-toolbar");
  assert.match(toolbar, /background: var\(--hg-toolbar-bg\)/);
  assert.match(toolbar, /border: 1px solid var\(--hg-toolbar-line\)/);
  // Review of #322 (round 2): below the phone's fixed bottom bar (z-index 2) unless a menu is open (z14-pr322-r2).
  assert.match(toolbar, /position: relative; z-index: 1;/);
  assert.match(toolbar, /border-radius: var\(--ha-card-border-radius, 16px\)/);
  assert.match(DISPLAY_STYLES, /\.list-toolbar \.search, \.list-toolbar \.btn, \.list-toolbar \.seg \{[^}]*background: var\(--hg-card\)/);
  const card = rule(".list-toolbar + .card");
  assert.match(card, /background: var\(--hg-card\)/);
  assert.match(card, /border: 1px solid var\(--hg-line\)/);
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

test("a zombie's 'can be deleted' is an inline label after a ' · ', not a chip on a line of its own", async () => {
  await withDom(async () => {
    const value = snapshotOf("snapshot-sample", { bulk: false });
    const items = [zombie("sensor.z1", "Alpha", null, { device_name: "Hall", removable: true }), zombie("sensor.z2", "Bravo", null)];
    value.zombies = { total: 2, denominator: 100, items, groups: { integration: [group("zha", 2)], device: [], area: [] } };
    const [row] = byClass(renderZombies(pageCtx(value, { mode: "integration" })), "zrow");
    const meta = byClass(row, "meta")[0];
    assert.equal(meta.textContent, `Hall · ${EN.panel_reason_unavailable} · ${EN.panel_chip_removable}`);
    assert.equal(byClass(meta, "chip").length, 0);
    assert.equal(byClass(meta, "hint")[0].className, "hint");
  });
});
