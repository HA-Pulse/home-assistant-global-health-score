// node --test: the tabs. v2.6 (owner decision 2026-12-22): Today, History and All, the same on every device, as the row
// under the toolbar on a wide screen and as the bottom bar on a phone; every other page belongs to one of them, marks
// it and has a Back link. The list pages' titles, their empty texts and the overview's own Install are as in b6.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { listCounts } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { PAGES, pageForPath, pageOf, tabCounts, tabs } from "../../custom_components/haghs/panel/frontend/router.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";
import { bulkReady } from "./panel-q4b-fixtures.mjs";
import { DEVICES, REPAIRS, listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byTag, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";
import { loadPanel } from "./panel-shell-fixtures.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const COMPONENT = new URL("../../custom_components/haghs/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, COMPONENT), "utf8")).common;
const STRINGS = read("strings.json");
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((code) => [code, read(`translations/${code}.json`)]));
const SHIPPED = readFileSync(new URL("texts.js", FRONTEND), "utf8");

const ALL = PAGES.map((page) => page.id);
const ORDER = ["overview", "history", "all"];
const NONE = { total: 0, truncated: false, items: [] };
const WAITING = "2026-12-23T12:00:00+00:00";
const waiting = (entityId) => update(entityId, { counted: false, counts_from: WAITING });

// The sample snapshot with nothing on the three list pages (no updates, repairs or devices).
function quiet(overrides = {}) {
  return q4cSnapshot({ repairs: NONE, devices: { dead: NONE, empty: NONE }, updates: [], ...overrides });
}

function rule(css, selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `rule ${selector}`);
  return css.slice(start, css.indexOf("}", start) + 1);
}

// --- Counts ---------------------------------------------------------------------------------------------------------

test("list counts: updates = counted + waiting, repairs = repairs.total, devices = dead + empty", () => {
  assert.deepEqual(listCounts(null), { updates: null, repairs: null, devices: null });
  assert.deepEqual(listCounts(quiet()), { updates: 0, repairs: 0, devices: 0 });
  const snapshot = q4cSnapshot({ updates: [update("update.a"), update("update.b"), waiting("update.c"), waiting("update.d")] });
  assert.deepEqual(listCounts(snapshot), { updates: 4, repairs: REPAIRS.total, devices: DEVICES.dead.total + DEVICES.empty.total });
  assert.equal(listCounts(quiet({ updates: [waiting("update.c")] })).updates, 1, "only waiting updates count too");
});

test("list counts: a device check that did not run adds nothing; a capped list counts its full total", () => {
  const devices = structuredClone(DEVICES);
  devices.dead.total = 130;
  devices.dead.truncated = true;
  const snapshot = q4cSnapshot({ devices });
  assert.equal(listCounts(snapshot).devices, 131);
  snapshot.coverage.find((tile) => tile.check === "dead_devices").status = "failed";
  assert.equal(listCounts(snapshot).devices, 1, "only the empty devices, whose check ran");
  snapshot.coverage.find((tile) => tile.check === "empty_devices").status = "failed";
  assert.equal(listCounts(snapshot).devices, 0, "not checked = 0");
});

// --- Tabs -----------------------------------------------------------------------------------------------------------

test("three tabs, always the same; every other page belongs to one of them and marks it", () => {
  for (const current of ALL) {
    const list = tabs(ALL, current);
    assert.deepEqual(list.map((tab) => tab.id), ORDER);
    const { parent } = pageOf(current);
    assert.deepEqual(list.filter((tab) => tab.on).map((tab) => tab.id), [parent ?? current]);
  }
  for (const page of PAGES) assert.ok(page.tab ? !page.parent : ORDER.includes(page.parent), page.id);
  for (const id of ["updates", "repairs", "devices"]) assert.equal(pageForPath(`/${id}`, ALL), id);
  // A page the shell does not offer gets no tab.
  assert.deepEqual(tabs(ALL.filter((id) => id !== "history"), "overview").map((tab) => tab.id), ["overview", "all"]);
});

test("the numbers of the lists, for the tiles of All", () => {
  assert.deepEqual(tabCounts(quiet()), { zombies: 4, updates: 0, repairs: 0, devices: 0, excluded: 0 });
  assert.deepEqual(tabCounts(q4cSnapshot({ updates: [update("update.a"), waiting("update.c")] })),
    { zombies: 4, updates: 2, repairs: 3, devices: 3, excluded: 0 });
});

// --- Texts ----------------------------------------------------------------------------------------------------------

const TAB_LABELS = {
  overview: ["Today", "Heute"],
  all: ["All", "Alles"],
  zombies: ["Entries without a value", "Einträge ohne Wert"],
  updates: ["Updates", "Updates"],
  repairs: ["Repairs", "Reparaturen"],
  devices: ["Devices to look at", "Auffällige Geräte"],
  excluded: ["Excluded", "Ausgenommen"],
  history: ["History", "Verlauf"],
  settings: ["Settings", "Einstellungen"],
};

// Every text key in the four languages and texts.js: English in strings.json, en, ja and pt-BR, German in de.
function expectKeys(expected) {
  for (const [key, [english, german]] of Object.entries(expected)) {
    assert.equal(EN[key], english, key);
    assert.equal(STRINGS[key], english, key);
    assert.equal(LANGUAGES.de[key], german, `de ${key}`);
    for (const code of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[code][key], english, `${code} ${key}`);
    assert.ok(SHIPPED.includes(`  ${key}: ${JSON.stringify(english)},\n`), key);
  }
}

test("tab names: short, in English and German as the owner named them", () => {
  assert.deepEqual(tabs(ALL, "overview").map((tab) => tab.label), ORDER.map((id) => `panel_tab_${id}`));
  expectKeys(Object.fromEntries(Object.entries(TAB_LABELS).map(([id, label]) => [`panel_tab_${id}`, label])));
});

test("page titles read like their tabs, in every language (Zombies, Updates, Repairs, Devices; Excluded uses its tab)",
  () => {
    const titles = {
      panel_zombies_title: "panel_tab_zombies",
      panel_updates_title: "panel_tab_updates",
      panel_repairs_title: "panel_tab_repairs",
      panel_devices_title: "panel_tab_devices",
    };
    for (const [title, tab] of Object.entries(titles)) {
      for (const texts of [EN, STRINGS, ...Object.values(LANGUAGES)]) assert.equal(texts[title], texts[tab], title);
    }
    expectKeys({
      panel_zombies_title: ["Entries without a value", "Einträge ohne Wert"],
      panel_updates_title: ["Updates", "Updates"],
      panel_repairs_title: ["Repairs", "Reparaturen"],
      panel_devices_title: ["Devices to look at", "Auffällige Geräte"],
    });
  });

test("the drawn page titles equal the tab names", async () => {
  await bulkReady();
  const heads = await withDom(() => [
    [renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})), EN.panel_tab_zombies],
    [renderUpdates(listCtx(q4cSnapshot())), EN.panel_tab_updates],
    [renderRepairs(listCtx(q4cSnapshot())), EN.panel_tab_repairs],
    [renderDevices(listCtx(q4cSnapshot())), EN.panel_tab_devices],
    [renderExcluded(pageCtx(snapshotOf("exclusions-all-kinds"), {})), EN.panel_tab_excluded],
  ]);
  for (const [page, label] of heads) assert.equal(byClass(page, "page-title")[0]?.textContent, label);
});

test("the list pages draw no Back of their own: the shell puts it above every page below a tab", async () => {
  await bulkReady();
  const backs = await withDom(() => [
    renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})),
    renderUpdates(listCtx(q4cSnapshot())),
    renderRepairs(listCtx(q4cSnapshot())),
    renderDevices(listCtx(q4cSnapshot())),
  ].map((page) => byClass(page, "page-back").length));
  assert.deepEqual(backs, [0, 0, 0, 0]);
});

test("empty lists say what was checked and that nothing was found, without an absolute claim", () => {
  expectKeys({
    panel_zombies_empty: ["Every entry has a value.", "Alle Einträge haben einen Wert."],
    panel_updates_empty: ["Everything is up to date.", "Alles ist aktuell."],
    panel_repairs_empty: ["Home Assistant reports no problems.", "Home Assistant meldet keine Probleme."],
    panel_devices_dead_none: ["All devices answer.", "Alle Geräte antworten."],
    panel_devices_empty_none: ["No device is empty.", "Kein Gerät ist leer."],
    panel_excluded_empty: ["Nothing is excluded. Everything counts.", "Nichts ist ausgenommen. Alles zählt."],
  });
  // "Not checked" keeps its own text.
  expectKeys({
    panel_list_not_checked: [
      "Not checked last time. The reason is under All measured values.",
      "Zuletzt nicht geprüft. Den Grund siehst du unter Alle Messwerte.",
    ],
  });
});

test("the empty list pages draw those texts; a check that did not run still says 'not checked'", async () => {
  await loadP7(null);
  await bulkReady();
  await withDom(() => {
    const empty = quiet();
    assert.ok(renderUpdates(listCtx(empty)).textContent.includes(EN.panel_updates_empty));
    assert.ok(renderRepairs(listCtx(empty)).textContent.includes(EN.panel_repairs_empty));
    const devices = renderDevices(listCtx(empty)).textContent;
    assert.ok(devices.includes(EN.panel_devices_dead_none) && devices.includes(EN.panel_devices_empty_none), devices);
    const zombies = snapshotOf("snapshot-sample");
    zombies.zombies = { ...zombies.zombies, total: 0, truncated: false, items: [] };
    assert.ok(renderZombies(pageCtx(zombies, {})).textContent.includes(EN.panel_zombies_empty));
    const excluded = snapshotOf("snapshot-sample");
    excluded.exclusions = { counts: {}, items: [], truncated: false };
    assert.ok(renderExcluded(pageCtx(excluded, {})).textContent.includes(EN.panel_excluded_empty));
    const unchecked = quiet();
    unchecked.coverage.find((tile) => tile.check === "repairs").status = "failed";
    const page = renderRepairs(listCtx(unchecked)).textContent;
    assert.ok(page.includes(EN.panel_list_not_checked) && !page.includes(EN.panel_repairs_empty), page);
  });
});

// --- The bars' styles -----------------------------------------------------------------------------------------------

test("phone: three equal tabs of at least 44 px, clear of the gesture bar; the desktop row keeps 44 px too", () => {
  const bar = rule(STYLES, ".bottom");
  for (const part of [
    /display: flex;/, /height: calc\(64px \+ env\(safe-area-inset-bottom, 0px\)\);/,
    /padding-bottom: env\(safe-area-inset-bottom, 0px\);/, /padding-left: env\(safe-area-inset-left, 0px\);/,
  ]) assert.match(bar, part);
  assert.match(rule(STYLES, ".bottom .bottom-tab"), /flex: 1 1 0;/);
  assert.match(rule(STYLES, ".bottom .bottom-tab"), /min-height: 44px;/);
  assert.match(rule(STYLES, ".tabs .tab"), /min-height: 44px;/);
  assert.match(rule(STYLES, ".tabs .tab"), /min-width: 44px;/, "also a short name (All)");
});

// --- The shell ------------------------------------------------------------------------------------------------------

const ENTRY = Object.freeze({ entry_id: "e1", title: "Home", entity_id: "sensor.home" });

const { Panel } = await loadPanel("b6-tabs");

function fakeWindow(path) {
  const location = { pathname: path, search: `?entry=${ENTRY.entry_id}` };
  const win = { location, panel: null };
  const move = (state, title, href) => {
    const url = new URL(href, "http://ha.local");
    Object.assign(win.location, { pathname: url.pathname, search: url.search });
  };
  win.history = { state: null, pushState: move, replaceState: move };
  win.dispatchEvent = (event) => {
    if (event.type === "location-changed") win.panel.route = { prefix: "/haghs", path: win.location.pathname.slice(6) };
  };
  win.scrollTo = () => {};
  return win;
}

// The real shell on `path`, drawn into the fake document.
async function shell({ narrow, path, snapshot }) {
  globalThis.document.createElementNS = (ns, tag) => globalThis.document.createElement(tag);
  const win = fakeWindow(`/haghs${path}`);
  globalThis.window = win;
  const panel = new Panel();
  win.panel = panel;
  panel._source.close();
  panel._source = {
    state: { status: "ok", snapshot, error: null, offline: false },
    connect: () => {}, close: () => {}, refresh: () => {}, retry: () => {}, call: () => Promise.resolve({}),
  };
  panel.narrow = narrow;
  panel.panel = { config: { entries: [ENTRY] } };
  panel.route = { prefix: "/haghs", path };
  panel.hass = { states: {}, themes: { darkMode: false }, locale: { language: "en" } };
  await settle();
  return panel;
}

const navOf = (panel) => panel._root.children.find((node) => node.tagName === "NAV") ?? null;
const navs = (panel) => panel._root.children.filter((node) => node.tagName === "NAV");
const linkKeys = (nav) => byTag(nav, "a").map((link) => link.dataset.focusKey);
const mainOf = (panel) => panel._root.children.find((node) => node.tagName === "MAIN");
// Zombies 4, Updates 0, Repairs 3, Devices 3, Excluded 0.
const counted = () => q4cSnapshot({ updates: [] });

test("wide screen: one row under the toolbar with the three tabs; a page below a tab has Back and marks its tab", async () => {
  await withDocument(async () => {
    const panel = await shell({ narrow: false, path: "/repairs", snapshot: counted() });
    assert.equal(navs(panel).length, 1, "one bar");
    const nav = navOf(panel);
    assert.equal(nav.className, "tabs");
    assert.equal(panel._root.children.indexOf(nav), panel._root.children.indexOf(mainOf(panel)) - 1, "above the page");
    assert.equal(mainOf(panel).className, "");
    assert.deepEqual(linkKeys(nav), ORDER.map((id) => `tab-${id}`));
    assert.deepEqual(byTag(nav, "a").map((link) => link.textContent), ["Today", "History", "All"]);
    const current = byTag(nav, "a").filter((link) => link.getAttribute("aria-current") === "page");
    assert.deepEqual(current.map((link) => link.dataset.focusKey), ["tab-all"]);
    assert.equal(byTag(nav, "a")[1].href, "/haghs/history?entry=e1");
    const back = byClass(mainOf(panel), "page-back");
    assert.equal(back.length, 1);
    assert.equal(back[0].href, "/haghs/all?entry=e1", "without a page to go back to: the tab above");
    panel._source.close();
  });
});

test("phone: the bottom bar holds the three (icon above label); no second row", async () => {
  await withDocument(async () => {
    const panel = await shell({ narrow: true, path: "/all", snapshot: counted() });
    assert.equal(navs(panel).length, 1, "no row under the toolbar");
    const nav = navOf(panel);
    assert.equal(nav.className, "bottom");
    assert.equal(panel._root.children.at(-1), nav, "after the page");
    assert.equal(mainOf(panel).className, "above-bar");
    assert.equal(byClass(mainOf(panel), "page-back").length, 0, "a tab has no Back");
    for (const link of byTag(nav, "a")) {
      assert.deepEqual(link.children.map((node) => node.className), ["bi", "bl"]);
      assert.equal(byTag(link.children[0], "svg").length, 1);
    }
    assert.deepEqual(byClass(nav, "bl").map((node) => node.textContent), ORDER.map((id) => TAB_LABELS[id][0]));
    panel._source.close();
  });
});

test("the walk-through draws without toolbar and tabs; without a snapshot they stay", async () => {
  await withDocument(async () => {
    const panel = await shell({ narrow: true, path: "/tour", snapshot: counted() });
    assert.equal(navOf(panel), null);
    assert.equal(byClass(panel._root, "toolbar").length, 0);
    assert.equal(mainOf(panel).className, "tour-main");
    panel._source.close();
    const early = await shell({ narrow: true, path: "/tour", snapshot: null });
    assert.notEqual(navOf(early), null, "a way out while it loads");
    early._source.close();
  });
});
