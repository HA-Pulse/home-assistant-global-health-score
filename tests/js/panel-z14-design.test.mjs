// node --test: the owner design of 2026-12-14 for b5 (Z-20261214-14 and -15 drawn out). Every list page opens with
// its head outside any card (a large title, one muted line); no monospace "// …" line on the lists and the overview;
// the toolbar holds a full-width search box with a magnifier, the filter or View pill and the Select pill with a
// checkbox icon; Excluded's filter is a pill that opens the reasons; a zombie row starts with an amber dot and names
// its device, else its integration; Coverage's heading stands above its card. Texts in all four languages.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { ICONS } from "../../custom_components/haghs/panel/frontend/dom.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { bulkReady } from "./panel-q4b-fixtures.mjs";
import { byClass, byFocus, byTag, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;
const iconPath = (node) => byTag(byTag(node, "svg")[0], "path")[0].getAttribute("d");

function excludedSnapshot() {
  const value = read("../fixtures/panel/exclusions-all-kinds.json");
  value.actions_enabled = { ...value.actions_enabled, bulk: true, unignore: true, enable: true };
  return value;
}

test("Zombies' head: 'n of m entities · cost p points' from one point on, the bare count without", async () => {
  const sample = snapshotOf("snapshot-sample");
  const page = await withDom(() => renderZombies(pageCtx(sample, {})));
  const line = (node) => byClass(node, "page-sub")[1].textContent; // below what a zombie entity is
  assert.equal(textOf(page, "page-sub"), EN.panel_zombies_what);
  const sub = line(page);
  assert.ok(sub.endsWith(" · that costs 12 points"), sub); // the same 9 + 3 as on the start page
  sample.causes.items = sample.causes.items.filter((cause) => cause.kind !== "device");
  const bare = await withDom(() => renderZombies(pageCtx(sample, {})));
  assert.ok(!line(bare).includes("·"), line(bare));
});

test("Excluded's filter: a pill 'All reasons ⌄' that opens the reasons with their counts; a choice closes it", async () => {
  await bulkReady();
  const state = {};
  const ctx = pageCtx(excludedSnapshot(), state);
  let page = await withDom(() => renderExcluded(ctx));
  let toggle = byFocus(page, "filter-toggle");
  assert.equal(toggle.textContent, EN.panel_filter_all_reasons);
  assert.equal(iconPath(toggle), ICONS.chevron_down);
  // A group of toggle buttons, no menu: the pill controls it (aria-controls), without aria-haspopup.
  assert.equal(toggle.getAttribute("aria-haspopup"), null);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  const list = byClass(page, "filter-list")[0];
  assert.equal(toggle.getAttribute("aria-controls"), list.id);
  assert.ok(list.id);
  assert.equal(list.hidden, true);
  assert.equal(list.getAttribute("role"), "group");
  await toggle.click();
  assert.equal(list.hidden, false);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(state.filterOpen, true);
  // Escape closes it, the focus goes back to the pill.
  let focused = 0;
  toggle.focus = () => { focused += 1; };
  await byClass(page, "filter-menu")[0].dispatch("keydown", { key: "Escape", stopPropagation: () => {} });
  assert.equal(list.hidden, true);
  assert.equal(focused, 1);
  // A click elsewhere on the page closes it; a click inside does not. Review of #322: the listener sits on the
  // document while the list is open (capture), so it hears clicks outside the page too (z14-pr322).
  const listeners = [];
  const saved = globalThis.document;
  globalThis.document = {
    addEventListener: (type, listener, capture) => listeners.push({ type, listener, capture }),
    removeEventListener: (type, listener) => listeners.splice(listeners.findIndex((item) => item.listener === listener), 1),
  };
  try {
    await toggle.click();
    assert.deepEqual(listeners.map((item) => [item.type, item.capture]), [["click", true]]);
    listeners[0].listener({ composedPath: () => [toggle, byClass(page, "filter-menu")[0], page] });
    assert.equal(list.hidden, false);
    listeners[0].listener({ composedPath: () => [page] });
    assert.equal(list.hidden, true);
    assert.equal(listeners.length, 0, "closed, the listener is gone");
  } finally {
    globalThis.document = saved;
  }
  // A choice sets the filter and closes the list; the pill names it.
  await toggle.click();
  const choice = list.children.find((node) => node.dataset.focusKey !== "filter-all");
  await choice.click();
  assert.equal(state.filterOpen, false);
  assert.equal(ctx.redraw.mock.callCount(), 1);
  page = await withDom(() => renderExcluded(ctx));
  toggle = byFocus(page, "filter-toggle");
  assert.ok(choice.textContent.startsWith(toggle.textContent), `${choice.textContent} / ${toggle.textContent}`);
  assert.equal(byClass(page, "filter-list")[0].hidden, true);
  assert.match(DISPLAY_STYLES, /\.seg\.filter-list\[hidden\], \.row-menu-list\[hidden\] \{ display: none; \}/);
  assert.match(DISPLAY_STYLES, /\n\.seg button \{ min-height: 44px;/);
});

test("Excluded: a link in place of Undo is named with the entity ID; no hit is one sentence", async () => {
  await bulkReady();
  const snapshot = excludedSnapshot();
  const page = await withDom(() => renderExcluded(pageCtx(snapshot, {})));
  const rows = byClass(page, "xrow").filter((row) => row.title);
  const links = rows.flatMap((row) => byClass(row, "acts")[0]?.children.filter((node) => node.tagName === "A")
    .map((link) => [link, row.title]) ?? []);
  assert.ok(links.length > 0);
  for (const [link, entityId] of links) assert.equal(link.getAttribute("aria-label"), `${link.textContent}: ${entityId}`);
  const none = await withDom(() => renderExcluded(pageCtx(snapshot, { entryId: "e1", query: "no such row anywhere" })));
  assert.equal(textOf(none, "empty-list"), EN.panel_no_match);
});
