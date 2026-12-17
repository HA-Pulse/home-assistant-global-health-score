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
import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderOverview } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { bulkReady, zombie } from "./panel-q4b-fixtures.mjs";
import { listCtx, q4cSnapshot } from "./panel-q4c-fixtures.mjs";
import { byClass, byFocus, byTag, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));
const STRINGS = read("../../custom_components/haghs/strings.json").common;
const shown = (page) => page.children.filter((node) => node.tagName !== "STYLE");
const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;
const iconPath = (node) => byTag(byTag(node, "svg")[0], "path")[0].getAttribute("d");

function excludedSnapshot() {
  const value = read("../fixtures/panel/exclusions-all-kinds.json");
  value.actions_enabled = { ...value.actions_enabled, bulk: true, unignore: true, enable: true };
  return value;
}

function zombieSnapshot(items) {
  const value = snapshotOf("snapshot-sample", { bulk: false });
  value.zombies = { total: items.length, denominator: 100, items, groups: { device: [], area: [], integration: [] } };
  return value;
}

// The text of every node without children (the words the page shows).
function leaves(node, found = []) {
  if (node.tagName === "STYLE") return found;
  if (!node.children?.length) {
    if (node.textContent) found.push(node.textContent);
    return found;
  }
  for (const child of node.children) leaves(child, found);
  return found;
}

test("texts: the design's words in all four languages (German from the mockup, English elsewhere)", () => {
  const keys = {
    panel_filter_all_reasons: ["All reasons", "Alle Gründe"],
    panel_excluded_sub: ["Not counted in the score · grouped by reason", "Zählt nicht im Score · gruppiert nach Grund"],
    // b6 (Z-20261216-03): the points are named as the global score's (b5: "cost {points} points", "kosten … Punkte").
    panel_zombies_cost: ["cost {points} points of the global score", "kosten {points} Punkte im Gesamtscore"],
    panel_zombies_cost_one: ["cost {points} point of the global score", "kosten {points} Punkt im Gesamtscore"],
    panel_coverage_heading: ["What HAGHS measures", "Was HAGHS misst"],
    panel_tips_title: ["Tips without points", "Tipps ohne Punkte"],
    panel_search: ["Search name or device", "Name oder Gerät suchen"],
    panel_excluded_search: ["Search name or device", "Name oder Gerät suchen"],
  };
  for (const [key, [english, german]] of Object.entries(keys)) {
    assert.equal(EN[key], english, key);
    assert.equal(STRINGS[key], english, key);
    assert.equal(LANGUAGES.de[key], german, key);
    for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language][key], english, `${language} ${key}`);
  }
  // The mockup's explanatory sentences are notes, not panel text (owner, 2026-12-14).
  assert.equal("panel_zombies_footnote" in EN, false);
  assert.equal("panel_zombies_footnote" in STRINGS, false);
});

test("every list page: its head outside any card, a large title and one muted line; no card head", async () => {
  await bulkReady();
  const pages = await withDom(() => [
    [renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})), EN.panel_zombies_title],
    [renderExcluded(pageCtx(excludedSnapshot(), {})), EN.panel_tab_excluded], // titled as its tab
    [renderRepairs(listCtx(q4cSnapshot())), EN.panel_repairs_title],
    [renderUpdates(listCtx(q4cSnapshot())), EN.panel_updates_title],
    [renderDevices(listCtx(q4cSnapshot())), EN.panel_devices_title],
  ]);
  for (const [page, title] of pages) {
    const heads = byClass(page, "page-head");
    assert.equal(heads.length, 1, title);
    const [head] = heads;
    assert.ok(shown(page).includes(head), `${title}: a child of the page, not of a card`);
    assert.equal(head.tagName, "HEADER");
    assert.deepEqual(head.children.map((node) => [node.tagName, node.className]).slice(0, 1), [["H1", "page-title"]]);
    assert.equal(textOf(head, "page-title"), title);
    assert.equal(byClass(page, "card-head").length, 0, `${title}: no card head`);
    // No monospace "// …" line on the page.
    assert.equal(byClass(page, "cap").length, 0, title);
    assert.ok(!leaves(page).some((text) => text.trim().startsWith("//")), `${title}: ${leaves(page).join(" | ")}`);
  }
  const sub = (index) => textOf(pages[index][0], "page-sub");
  // Excluded: the total of the snapshot's counts first (code review of 9c779a3, point 4).
  assert.equal(sub(1), `11 entries · ${EN.panel_excluded_sub}`);
  assert.equal(sub(2), `3 · ${EN.panel_cap_repairs.replace(/^\/\/\s*/, "")}`);
  // Devices: one heading per list above its card, small and uppercase (CSS), its explanation beside it.
  const devices = pages[4][0];
  assert.deepEqual(byClass(devices, "list-heading").map((node) => node.children[0].tagName), ["H2", "H2"]);
  assert.match(DISPLAY_STYLES, /\n\.page-title \{ margin: 0; font-size: 26px; font-weight: 600;/);
  assert.match(DISPLAY_STYLES, /\n\.page-sub \{ margin: 0; font-size: 14px; color: var\(--hg-fg-2\);/);
  assert.match(DISPLAY_STYLES,
    /\n\.xgroup, \.section-heading, \.list-heading h2 \{ margin: 0; font-size: 12px; font-weight: 600; letter-spacing: \.08em;\s+text-transform: uppercase; color: var\(--hg-fg-2\);/);
});

test("Zombies' head: 'n of m entities · cost p points' from one point on, the bare count without", async () => {
  const sample = snapshotOf("snapshot-sample");
  const deduction = sample.gains.rows.find((row) => row.source === "zombies");
  const page = await withDom(() => renderZombies(pageCtx(sample, {})));
  const sub = textOf(page, "page-sub");
  assert.ok(sub.endsWith(` · cost ${deduction.gain} point${deduction.gain === 1 ? "" : "s"} of the global score`), sub);
  sample.gains.rows = sample.gains.rows.filter((row) => row.source !== "zombies");
  const bare = await withDom(() => renderZombies(pageCtx(sample, {})));
  assert.ok(!textOf(bare, "page-sub").includes("·"), textOf(bare, "page-sub"));
});

test("the toolbar: a search box with the magnifier, the filter or View pill, Select with a checkbox icon on the right",
  async () => {
    await bulkReady();
    // Review of #322 (round 2): the placeholder stays the owner design's; screen readers hear all the search covers.
    for (const [render, spoken] of [
      [() => renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})), "Search name, device, entity ID or integration"],
      [() => renderExcluded(pageCtx(excludedSnapshot(), {})), "Search name, device, entity ID or integration"],
    ]) {
      const page = await withDom(render);
      const [toolbar] = byClass(page, "list-toolbar");
      const [box] = byClass(toolbar, "search-box");
      assert.equal(box.tagName, "LABEL", "a click on the magnifier focuses the field");
      assert.equal(iconPath(box), ICONS.magnify);
      const input = byClass(box, "search")[0];
      assert.equal(input.placeholder, "Search name or device");
      assert.equal(input.getAttribute("aria-label"), spoken);
      const select = byFocus(toolbar, "bulk-select");
      assert.ok(select.classList.contains("select-toggle"));
      assert.equal(iconPath(select), ICONS.checkbox);
      assert.equal(select.textContent, EN.panel_bulk_select);
      assert.equal(toolbar.children.at(-1), select, "Select comes last (right)");
    }
    assert.match(DISPLAY_STYLES, /\n\.list-toolbar \.search-box \{ flex: 1 1 100%;/);
    assert.match(DISPLAY_STYLES, /\n\.list-toolbar \.select-toggle \{ margin-left: auto; flex: none; \}/);
    // The filter or View pill shares Select's row on a phone: it shrinks, its text cut with an ellipsis.
    assert.match(DISPLAY_STYLES, /\n\.list-toolbar \.view-menu, \.list-toolbar \.filter-menu \{ flex: 1 1 0; min-width: 0; \}/);
    assert.match(DISPLAY_STYLES, /\n\.list-toolbar \.btn \{ display: inline-flex; align-items: center; gap: 8px; min-height: 44px;/);
    assert.match(DISPLAY_STYLES, /\n\.list-toolbar \.search-box:focus-within \{ outline: 2px solid var\(--hg-accent-line\);/);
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
  assert.match(DISPLAY_STYLES, /\n\.seg\.filter-list\[hidden\] \{ display: none !important; \}/);
  assert.match(DISPLAY_STYLES, /\.list-toolbar \.seg\.filter-list button \{\s+min-height: 44px;/);
});

test("a zombie row: an amber dot before it (the checkbox while selecting); its device, else its integration", async () => {
  const items = [
    zombie("sensor.a", "Alpha", null, { device_id: "d1", device_name: "Hall plug" }),
    zombie("sensor.b", "Bravo", null, { integration: "mobile_app" }),
    zombie("sensor.c", "Charlie", null, { integration: null }),
  ];
  const page = await withDom(() => renderZombies(pageCtx(zombieSnapshot(items), { mode: "none" })));
  const rows = byClass(page, "zrow");
  for (const row of rows) {
    const [dot] = row.children;
    assert.equal(dot.className, "zdot");
    assert.equal(dot.getAttribute("aria-hidden"), "true");
  }
  const first = (row) => byClass(row, "meta")[0].textContent.split(" · ")[0];
  assert.deepEqual(rows.map(first), ["Hall plug", "mobile_app", EN.panel_group_no_device]);
  // Grouped by integration the heading names it: "No device" there, as before.
  const grouped = await withDom(() => renderZombies(pageCtx(zombieSnapshot(items), { mode: "integration" })));
  assert.ok(byClass(grouped, "zrow").every((row) => !byClass(row, "meta")[0].textContent.includes("mobile_app")));
  // The search finds a zombie by its device's name too.
  const state = { entryId: "e1", mode: "none", query: "hall" }; // the entry of pageCtx keeps the query
  const found = await withDom(() => renderZombies(pageCtx(zombieSnapshot(items), state)));
  assert.deepEqual(byClass(found, "zrow").map((row) => textOf(row, "name")), ["Alpha"]);
  assert.match(DISPLAY_STYLES, /\n\.zdot \{ width: 10px; height: 10px; border-radius: 50%; background: var\(--hg-warn\);/);
  assert.match(DISPLAY_STYLES, /\n\.zrow \{ display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  // No footnote under the list (the mockup's sentence is a note on the mockup).
  assert.equal(byClass(page, "footnote").length, 0);
  // Selecting: the row's checkbox takes the dot's place.
  await bulkReady();
  const bulk = snapshotOf("snapshot-sample");
  bulk.zombies.items = items;
  bulk.zombies.total = items.length;
  const selecting = { entryId: "e1", mode: "none" };
  const ctx = pageCtx(bulk, selecting);
  await withDom(() => renderZombies(ctx));
  selecting.selection.on = true;
  const picked = await withDom(() => renderZombies(ctx));
  const selRows = byClass(picked, "zrow");
  assert.ok(selRows.length > 0);
  assert.equal(byClass(picked, "zdot").length, 0);
  for (const row of selRows) assert.notEqual(row.children[0].className, "zdot");
});

test("the overview: no '// …' line, Coverage's heading outside its card, the database tile first with a chevron", () => {
  const sample = read("../fixtures/panel/snapshot-sample.json");
  const ctx = overviewContext({ state: "81", attributes: {}, snapshot: sample });
  const page = withDocument(() => renderOverview(ctx));
  const words = [];
  const walk = (node) => {
    if (node.tag === "style") return;
    if (!node.children?.length && node.textContent) words.push(node.textContent);
    for (const child of node.children ?? []) walk(child);
  };
  walk(page);
  assert.ok(!words.some((text) => text.trim().startsWith("//")), words.filter((text) => text.includes("//")).join(" | "));
  assert.equal(page.find((node) => node.className === "cap" || node.className === "tag").length, 0);
  const blocks = page.children.filter((node) => node.tag !== "style");
  const heading = blocks.find((node) => node.className === "section-heading");
  assert.equal(heading.tag, "h2");
  assert.equal(heading.textContent, EN.panel_coverage_heading);
  assert.equal(blocks[blocks.indexOf(heading) + 1].className, "card cov-card");
  const tiles = page.find((node) => String(node.className).startsWith("tile-c"));
  assert.equal(tiles[0].dataset.check, "database");
  // Each tile: dot, name and one muted line.
  for (const tile of tiles) {
    assert.deepEqual(tile.children.slice(0, 3).map((node) => node.tag), ["span", "span", "em"], tile.dataset.check);
  }
  assert.match(DISPLAY_STYLES, /\n\.xgroup, \.section-heading, \.list-heading \{ margin: 8px 6px -8px; \}/);
});

test("Excluded: a link in place of Undo is named with the entity ID; no hit is a message in a card", async () => {
  await bulkReady();
  const snapshot = excludedSnapshot();
  const page = await withDom(() => renderExcluded(pageCtx(snapshot, {})));
  const rows = byClass(page, "xrow").filter((row) => row.title);
  const links = rows.flatMap((row) => byClass(row, "acts")[0]?.children.filter((node) => node.tagName === "A")
    .map((link) => [link, row.title]) ?? []);
  assert.ok(links.length > 0);
  for (const [link, entityId] of links) assert.equal(link.getAttribute("aria-label"), `${link.textContent}: ${entityId}`);
  const none = await withDom(() => renderExcluded(pageCtx(snapshot, { entryId: "e1", query: "no such row anywhere" })));
  const [message] = byClass(none, "clear");
  assert.equal(message.parent.className, "card");
});

test("selecting on Excluded: the dock stands above the phone's bottom bar (b6); the bar is framed", async () => {
  const { BULK_PAGE_STYLES } = await import("../../custom_components/haghs/panel/frontend/row-actions-bulk.js");
  assert.match(BULK_PAGE_STYLES, /:host\(\.narrow\) \.bulk-dock \{ bottom: calc\(64px \+ env\(safe-area-inset-bottom, 0px\)\);/);
  assert.match(BULK_PAGE_STYLES, /\n\.card\.selecting, \.xlist\.selecting \{ overflow: visible; \}/);
  assert.match(BULK_PAGE_STYLES, /\n\.xlist > \.bulk-bar \{ border: 1px solid var\(--hg-line\); border-radius: 12px; \}/);
});
