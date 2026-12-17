// node --test: b6 tabs (owner decision B-20261216-104400). All eight pages are tabs, always there, in the same order
// on every device: Overview, Zombies, Updates, Repairs, Devices, Excluded, History, Settings. A wide screen has them as
// the row under the toolbar, a phone as the bottom bar, which scrolls sideways (fixed widths, the tab at the edge cut
// off, the current tab brought into view, 44 px hit areas, clear of the gesture bar); no second row. A number only
// above 0. Tab names are short and equal to the page titles; an empty list says what was checked and that nothing was
// found. The overview's own Install stays as it was.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { listCounts } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderOverview } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { PAGES, pageForPath, tabBadge, tabCounts, tabs } from "../../custom_components/haghs/panel/frontend/router.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";
import { bulkReady } from "./panel-q4b-fixtures.mjs";
import { DEVICES, REPAIRS, listCtx, loadP7, q4cSnapshot, update, withPageDom } from "./panel-q4c-fixtures.mjs";
import { byClass, byTag, pageCtx, snapshotOf, t, withDom } from "./panel-q8-fixtures.mjs";
import { loadPanel } from "./panel-shell-fixtures.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const COMPONENT = new URL("../../custom_components/haghs/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, COMPONENT), "utf8")).common;
const STRINGS = read("strings.json");
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((code) => [code, read(`translations/${code}.json`)]));
const SHIPPED = readFileSync(new URL("texts.js", FRONTEND), "utf8");

const ALL = PAGES.map((page) => page.id);
const ORDER = ["overview", "zombies", "updates", "repairs", "devices", "excluded", "history", "settings"];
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

test("eight tabs, always, in the owner's order, whatever the lists hold (also before the snapshot is read)", () => {
  assert.deepEqual(PAGES.filter((page) => page.tab).map((page) => page.id), ORDER);
  for (const snapshot of [null, quiet(), q4cSnapshot({ updates: [update("update.a"), waiting("update.c")] })]) {
    for (const current of ["overview", "updates", "settings"]) {
      const list = tabs(ALL, current, snapshot);
      assert.deepEqual(list.map((tab) => tab.id), ORDER);
      assert.deepEqual(list.filter((tab) => tab.on).map((tab) => tab.id), [current]);
    }
  }
  // Export stays off the bar; the list pages keep their own URL.
  assert.equal(PAGES.find((page) => page.id === "export").tab, false);
  for (const id of ["updates", "repairs", "devices"]) assert.equal(pageForPath(`/${id}`, ALL), id);
  // A page the shell does not offer gets no tab.
  assert.deepEqual(tabs(ALL.filter((id) => id !== "repairs"), "overview", null).map((tab) => tab.id),
    ORDER.filter((id) => id !== "repairs"));
});

test("counts: Zombies, Updates, Repairs, Devices and Excluded carry theirs; a number shows only above 0", () => {
  const snapshot = q4cSnapshot({ updates: [update("update.a"), waiting("update.c")] });
  const list = tabs(ALL, "updates", snapshot);
  assert.deepEqual(list.map((tab) => tab.count), [null, 4, 2, 3, 3, 0, null, null]);
  assert.deepEqual(list.map(tabBadge), [null, "4", "2", "3", "3", null, null, null]);
  assert.deepEqual(tabs(ALL, "overview", quiet()).map(tabBadge), [null, "4", null, null, null, null, null, null]);
  assert.deepEqual(tabs(ALL, "overview", null).map(tabBadge), Array(8).fill(null));
  for (const count of [0, -1, null, undefined, "3"]) assert.equal(tabBadge({ count }), null, String(count));
  assert.equal(tabBadge({ count: 1 }), "1");
  assert.equal(tabBadge(null), null);
  assert.deepEqual(tabCounts(quiet()), { zombies: 4, updates: 0, repairs: 0, devices: 0, excluded: 0 });
});

// --- Texts ----------------------------------------------------------------------------------------------------------

const TAB_LABELS = {
  overview: ["Overview", "Übersicht"],
  zombies: ["Zombies", "Zombies"],
  updates: ["Updates", "Updates"],
  repairs: ["Repairs", "Reparaturen"],
  devices: ["Devices", "Geräte"],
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
  const labels = tabs(ALL, "overview", null).map((tab) => tab.label);
  assert.deepEqual(labels, ORDER.map((id) => `panel_tab_${id}`));
  expectKeys(Object.fromEntries(ORDER.map((id) => [`panel_tab_${id}`, TAB_LABELS[id]])));
  // The phone row of the need tabs is gone, and its name with it.
  for (const texts of [EN, STRINGS, ...Object.values(LANGUAGES)]) assert.equal("panel_tabs_need" in texts, false);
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
      panel_zombies_title: ["Zombies", "Zombies"],
      panel_updates_title: ["Updates", "Updates"],
      panel_repairs_title: ["Repairs", "Reparaturen"],
      panel_devices_title: ["Devices", "Geräte"],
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

test("Updates and Repairs are tabs like Zombies: no Back button; Devices keeps its one", async () => {
  await bulkReady();
  const backs = await withDom(() => [
    renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})),
    renderUpdates(listCtx(q4cSnapshot())),
    renderRepairs(listCtx(q4cSnapshot())),
    renderDevices(listCtx(q4cSnapshot())),
  ].map((page) => byClass(page, "page-back").length));
  assert.deepEqual(backs, [0, 0, 0, 1]);
});

test("empty lists say what was checked and that nothing was found, without an absolute claim", () => {
  expectKeys({
    panel_zombies_empty: ["No zombies found.", "Keine Zombies gefunden."],
    panel_updates_empty: ["No pending updates found.", "Keine ausstehenden Updates gefunden."],
    panel_repairs_empty: ["No open repairs found.", "Keine offenen Reparaturen gefunden."],
    panel_devices_dead_none: ["No dead devices found.", "Keine toten Geräte gefunden."],
    panel_devices_empty_none: ["No devices without entities found.", "Keine Geräte ohne Entitäten gefunden."],
    panel_excluded_empty: ["No exclusions found.", "Keine Ausnahmen gefunden."],
  });
  // "Not checked" keeps its own text.
  expectKeys({
    panel_list_not_checked: [
      "Not checked in the last calculation, see Coverage on the overview.",
      "In der letzten Berechnung nicht geprüft, siehe Abdeckung in der Übersicht.",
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

// --- The phone bar's styles -----------------------------------------------------------------------------------------

test("phone: the bottom bar scrolls sideways, each tab a fixed width so the one at the edge is cut off", () => {
  const bar = rule(STYLES, ".bottom");
  for (const part of [
    /display: flex;/, /overflow-x: auto;/, /overflow-y: hidden;/, /scrollbar-width: none;/,
    /height: calc\(64px \+ env\(safe-area-inset-bottom, 0px\)\);/, /padding-bottom: env\(safe-area-inset-bottom, 0px\);/,
    /padding-left: env\(safe-area-inset-left, 0px\);/, /padding-right: env\(safe-area-inset-right, 0px\);/,
  ]) assert.match(bar, part);
  assert.doesNotMatch(bar, /grid-auto-columns/, "no equal columns that squeeze eight tabs into the width");
  assert.match(STYLES, /\n\.bottom::-webkit-scrollbar \{ display: none; \}/);
  const tab = rule(STYLES, ".bottom .bottom-tab");
  // 4.5 tabs per bar width: on any phone half a tab shows at the edge; never narrower than 64 px.
  assert.match(tab, /flex: 1 0 calc\(100% \/ 4\.5\);/);
  assert.match(tab, /min-width: 64px;/);
  assert.match(tab, /min-height: 44px;/);
  assert.doesNotMatch(tab, /min-width: 0;/);
  for (const width of [320, 360, 390, 430]) {
    const each = Math.max(64, width / 4.5);
    assert.ok(each >= 44, `${width}: hit area`);
    assert.ok(width % each > 0 && ORDER.length * each > width, `${width}: a tab is cut off at the edge`);
  }
  // The number on a phone sits on the tab's icon.
  assert.match(rule(STYLES, ".bottom .bi"), /position: relative;/);
  assert.match(rule(STYLES, ".bottom .bi .n"), /position: absolute;/);
  // The desktop row keeps 44 px too.
  assert.match(rule(STYLES, ".tabs .tab"), /min-height: 44px;/);
});

test("desktop: a row wider than the panel scrolls with a thin visible scrollbar, so a mouse reaches every tab", () => {
  const row = rule(STYLES, ".tabs");
  assert.match(row, /overflow-x: auto;/);
  assert.match(row, /scrollbar-width: thin;/);
  assert.doesNotMatch(row, /scrollbar-width: none;/);
  assert.match(rule(STYLES, ".tabs::-webkit-scrollbar"), /height: 6px;/);
  assert.doesNotMatch(rule(STYLES, ".tabs::-webkit-scrollbar"), /display: none;/);
  assert.match(rule(STYLES, ".tabs::-webkit-scrollbar-thumb"), /background: var\(--hg-line\);/);
  // Only the phone bar hides its scrollbar (the thumb scrolls it).
  assert.doesNotMatch(STYLES, /\.tabs::-webkit-scrollbar,/);
  assert.match(rule(STYLES, ".bottom"), /scrollbar-width: none;/);
  // The comment no longer promises that eight tabs share a wider narrow bar.
  assert.doesNotMatch(STYLES, /narrow screen they share the bar/);
});

// --- The shell ------------------------------------------------------------------------------------------------------

const ENTRY = Object.freeze({ entry_id: "e1", title: "Home", entity_id: "sensor.home" });

const {
  Panel,
  module: { revealTab },
} = await loadPanel("b6-tabs");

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
const click = (link) => link.dispatch("click", { button: 0, preventDefault: () => {} });
// Zombies 4, Updates 0, Repairs 3, Devices 3, Excluded 0.
const counted = () => q4cSnapshot({ updates: [] });

test("wide screen: one row under the toolbar with the eight tabs; numbers and spoken counts only above 0", async () => {
  await withDocument(async () => {
    const panel = await shell({ narrow: false, path: "/repairs", snapshot: counted() });
    assert.equal(navs(panel).length, 1, "one bar");
    const nav = navOf(panel);
    assert.equal(nav.className, "tabs");
    assert.equal(panel._root.children.indexOf(nav), panel._root.children.indexOf(mainOf(panel)) - 1, "above the page");
    assert.equal(mainOf(panel).className, "");
    assert.deepEqual(linkKeys(nav), ORDER.map((id) => `tab-${id}`));
    assert.deepEqual(byTag(nav, "a").map((link) => link.textContent), [
      "Overview", "Zombies4", "Updates", "Repairs3", "Devices3", "Excluded", "History", "Settings",
    ]);
    assert.deepEqual(byClass(nav, "n").map((node) => node.textContent), ["4", "3", "3"]);
    assert.deepEqual(byTag(nav, "a").map((link) => link.getAttribute("aria-label")), [
      null, t("panel_tab_count", { label: "Zombies", count: 4 }), null,
      t("panel_tab_count", { label: "Repairs", count: 3 }), t("panel_tab_count", { label: "Devices", count: 3 }),
      null, null, null,
    ]);
    const current = byTag(nav, "a").filter((link) => link.getAttribute("aria-current") === "page");
    assert.deepEqual(current.map((link) => link.dataset.focusKey), ["tab-repairs"]);
    assert.equal(byTag(nav, "a")[2].href, "/haghs/updates?entry=e1");
    panel._source.close();
  });
});

test("phone: the bottom bar holds all eight (icon above label, number on the icon only above 0); no second row",
  async () => {
    await withDocument(async () => {
      const panel = await shell({ narrow: true, path: "/updates", snapshot: counted() });
      assert.equal(navs(panel).length, 1, "no row under the toolbar");
      const nav = navOf(panel);
      assert.equal(nav.className, "bottom");
      assert.equal(panel._root.children.at(-1), nav, "after the page");
      assert.equal(mainOf(panel).className, "above-bar");
      assert.deepEqual(linkKeys(nav), ORDER.map((id) => `bottom-tab-${id}`));
      for (const link of byTag(nav, "a")) {
        assert.deepEqual(link.children.map((node) => node.className), ["bi", "bl"]);
        assert.equal(byTag(link.children[0], "svg").length, 1);
      }
      assert.deepEqual(byClass(nav, "bl").map((node) => node.textContent), ORDER.map((id) => TAB_LABELS[id][0]));
      assert.deepEqual(byClass(nav, "bi").map((node) => byClass(node, "n").map((badge) => badge.textContent)),
        [[], ["4"], [], ["3"], ["3"], [], [], []]);
      assert.deepEqual(byTag(nav, "a").filter((link) => link.getAttribute("aria-label")).map((link) => link.dataset.focusKey),
        ["bottom-tab-zombies", "bottom-tab-repairs", "bottom-tab-devices"]);
      assert.equal(byTag(nav, "a")[2].getAttribute("aria-current"), "page");
      // Nothing to count yet: the same eight, no numbers.
      const early = await shell({ narrow: true, path: "/updates", snapshot: null });
      assert.deepEqual(linkKeys(navOf(early)), linkKeys(nav));
      assert.equal(byClass(navOf(early), "n").length, 0);
      panel._source.close();
    });
  });

// --- Bringing the current tab into view ---------------------------------------------------------------------------

// A bar `width` px wide with its tabs `each` px wide side by side, scrolled by `scrollLeft`.
function fakeBar({ width = 390, each = 390 / 4.5, count = 8, on = 0, scrollLeft = 0 } = {}) {
  const nav = { scrollLeft, children: [] };
  nav.getBoundingClientRect = () => ({ left: 0, right: width, width, top: 780, bottom: 844 });
  for (let index = 0; index < count; index += 1) {
    nav.children.push({
      classList: { contains: (name) => name === "on" && index === on },
      getBoundingClientRect: () => ({ left: index * each - nav.scrollLeft, right: (index + 1) * each - nav.scrollLeft, width: each }),
    });
  }
  return nav;
}
const inside = (nav, index) => {
  const box = nav.children[index].getBoundingClientRect();
  const bar = nav.getBoundingClientRect();
  return box.left >= bar.left && box.right <= bar.right;
};

test("revealTab: a current tab outside the bar (or cut off) is centred; a visible one stays; no layout, no move", () => {
  for (const on of [4, 5, 7]) {
    const nav = fakeBar({ on });
    assert.equal(inside(nav, on), false, `${on} starts outside`);
    assert.equal(revealTab(nav), true);
    assert.ok(inside(nav, on), `${on} in view`);
    const box = nav.children[on].getBoundingClientRect();
    assert.ok(Math.abs((box.left + box.right) / 2 - 195) < 1e-9, `${on} centred`);
  }
  // Scrolled to the end, Overview comes back to the left.
  const back = fakeBar({ on: 0, scrollLeft: 303 });
  revealTab(back);
  assert.ok(inside(back, 0));
  // Fully visible: nothing moves.
  const seen = fakeBar({ on: 2, scrollLeft: 10 });
  assert.equal(revealTab(seen), true);
  assert.equal(seen.scrollLeft, 10);
  // Without layout (not shown yet): false, nothing moves, the shell tries again on its next drawing.
  const hidden = fakeBar({ on: 6, width: 0 });
  assert.equal(revealTab(hidden), false);
  assert.equal(hidden.scrollLeft, 0);
  assert.equal(revealTab({ children: [] }), true, "no current tab in the bar (Export)");
  // It moves the bar sideways only: no scrollIntoView, which could also scroll the page.
  const shell = readFileSync(new URL("haghs-panel.js", FRONTEND), "utf8");
  assert.doesNotMatch(shell, /\.scrollIntoView\(/);
});

// The fake document's nodes get a layout: the bottom bar 390 px wide, its tabs 390 / 4.5 px each, side by side.
function phoneLayout(doc) {
  const proto = Object.getPrototypeOf(doc.createElement("div"));
  const each = 390 / 4.5;
  proto.scrollLeft = 0;
  proto.getBoundingClientRect = function getBoundingClientRect() {
    if (this.className === "bottom") return { left: 0, right: 390, width: 390, top: 780, bottom: 844 };
    if (this.parent?.className === "bottom") {
      const left = this.parent.children.indexOf(this) * each - this.parent.scrollLeft;
      return { left, right: left + each, width: each };
    }
    return { left: 0, right: 0, width: 0, top: 0, bottom: 0 };
  };
  return () => {
    delete proto.scrollLeft;
    delete proto.getBoundingClientRect;
  };
}
const shownTab = (panel, id) => {
  const nav = navOf(panel);
  const box = byTag(nav, "a").find((link) => link.dataset.focusKey === `bottom-tab-${id}`).getBoundingClientRect();
  return box.left >= 0 && box.right <= 390;
};

test("phone: the current tab comes into view on the first drawing and on another page; a redraw keeps the user's place",
  async () => {
    await withDocument(async (doc) => {
      const undo = phoneLayout(doc);
      try {
        const panel = await shell({ narrow: true, path: "/excluded", snapshot: counted() });
        assert.ok(shownTab(panel, "excluded"), "the sixth tab, off screen at first, is in view");
        assert.ok(navOf(panel).scrollLeft > 0);
        // The user scrolls the bar back to the start; a redraw of the same page keeps that place.
        navOf(panel).scrollLeft = 0;
        panel._update(true);
        assert.equal(navOf(panel).scrollLeft, 0);
        assert.equal(shownTab(panel, "excluded"), false);
        // Another page brings its tab into view (Devices, the fifth, is cut off at the edge).
        assert.equal(shownTab(panel, "devices"), false);
        await click(byTag(navOf(panel), "a").find((link) => link.dataset.focusKey === "bottom-tab-devices"));
        assert.ok(shownTab(panel, "devices"));
        panel._source.close();
      } finally {
        undo();
      }
    });
  });

test("phone: back on the page after Home Assistant took the panel out of the document, the current tab is in view again",
  async () => {
    await withDocument(async (doc) => {
      const undo = phoneLayout(doc);
      try {
        const panel = await shell({ narrow: true, path: "/excluded", snapshot: counted() });
        assert.ok(shownTab(panel, "excluded"));
        // Home Assistant takes the panel out (for example while the app is hidden) and puts the same element back;
        // the bar out of the document lost its scroll position, as in a browser.
        panel.disconnectedCallback();
        navOf(panel).scrollLeft = 0;
        panel.connectedCallback();
        await settle();
        assert.ok(shownTab(panel, "excluded"), "the sixth tab is brought into view again");
        panel._source.close();
      } finally {
        undo();
      }
    });
  });

test("phone: a redraw that leaves the bar as it was keeps the same bar, so a swipe goes on; changed numbers keep the place",
  async () => {
    await withDocument(async (doc) => {
      const undo = phoneLayout(doc);
      try {
        const panel = await shell({ narrow: true, path: "/excluded", snapshot: counted() });
        const bar = navOf(panel);
        bar.scrollLeft = 40; // the user is swiping
        panel._update(true); // for example an install's progress on the page
        assert.equal(navOf(panel), bar, "the same bar node: the swipe and its momentum are not cut off");
        assert.equal(navOf(panel).scrollLeft, 40);
        // A number on a tab moved (an update is pending now): the bar is drawn anew where it was.
        panel._source.state = { ...panel._source.state, snapshot: q4cSnapshot({ updates: [update("update.a")] }) };
        panel._update(true);
        assert.notEqual(navOf(panel), bar, "a bar that shows something else is drawn anew");
        assert.equal(navOf(panel).scrollLeft, 40, "at the same place");
        assert.equal(navs(panel).length, 1);
        panel._source.close();
      } finally {
        undo();
      }
    });
  });

// The shell on a phone, on Excluded, while its bar has no layout yet (every box has size 0, as before the panel is
// shown), with a stand-in ResizeObserver: each instance keeps its callback and the nodes it watches. `layOut()` gives
// the boxes their size again; the real ResizeObserver and the layout come back afterwards.
async function withUnlaidPhoneBar(body) {
  await withDocument(async (doc) => {
    const undo = phoneLayout(doc);
    const proto = Object.getPrototypeOf(doc.createElement("div"));
    const laidOut = proto.getBoundingClientRect;
    proto.getBoundingClientRect = () => ({ left: 0, right: 0, width: 0, top: 0, bottom: 0 });
    const observers = [];
    const saved = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.watched = [];
        observers.push(this);
      }

      observe(node) {
        this.watched.push(node);
      }

      disconnect() {
        this.watched = [];
      }
    };
    const layOut = () => {
      proto.getBoundingClientRect = laidOut;
    };
    try {
      const panel = await shell({ narrow: true, path: "/excluded", snapshot: counted() });
      await body({ panel, observers, layOut });
    } finally {
      layOut();
      globalThis.ResizeObserver = saved;
      undo();
    }
  });
}

test("phone: a bar drawn before it has a layout brings its current tab into view once it gets one, without a redraw",
  async () => {
    await withUnlaidPhoneBar(async ({ panel, observers, layOut }) => {
      const nav = navOf(panel);
      assert.equal(nav.scrollLeft, 0, "no layout, nothing moved");
      const watching = observers.filter((observer) => observer.watched.includes(nav));
      assert.equal(watching.length, 1, "the bar is watched");
      // The panel is shown: the bar gets its size and the observer reports it.
      layOut();
      watching[0].callback([]);
      assert.ok(shownTab(panel, "excluded"), "Excluded, the sixth tab, is in view");
      assert.deepEqual(watching[0].watched, [], "the watch ended");
      // A redraw of the same page now keeps the place.
      const place = navOf(panel).scrollLeft;
      panel._update(true);
      assert.equal(navOf(panel).scrollLeft, place);
      panel._source.close();
    });
  });

test("phone: redraws of a bar without a layout keep one watch at a time, and leaving the page ends it",
  async () => {
    await withUnlaidPhoneBar(async ({ panel, observers }) => {
      const watching = () => observers.filter((observer) => observer.watched.length > 0);
      assert.equal(watching().length, 1, "the bar is watched");
      for (let round = 0; round < 3; round += 1) panel._update(true); // redraws while still without a layout
      assert.ok(observers.length >= 2, "the redraws watched their new bar");
      assert.equal(watching().length, 1, "only the bar drawn last is watched");
      assert.deepEqual(watching()[0].watched, [navOf(panel)]);
      panel.disconnectedCallback();
      assert.equal(watching().length, 0, "leaving the page ends the watch");
    });
  });

// --- Unchanged ------------------------------------------------------------------------------------------------------

function gainRow(source, fix) {
  return { source, pillar: "application", points: -5, count: 2, gain: 3, fix, volatile: false, blocked_by: null, blockers: [] };
}

function overviewWith(updates) {
  const snapshot = q4cSnapshot({ updates });
  snapshot.complete = true;
  snapshot.gains = { rows: [gainRow("updates", "/config/updates")], together: null, held: [] };
  const ctx = listCtx(snapshot);
  ctx.stateObj = {
    entity_id: "sensor.system_ha_global_health_score", state: "95", last_updated: "x",
    attributes: {
      hardware_score: 100, application_score: 95,
      score_deductions: [{ source: "updates", pillar: "application", points: -5, count: 2 }], pillar_fallback_count: 0,
    },
  };
  return renderOverview(ctx);
}

test("the overview's own Install stays as it was: only with exactly one counted update", async () => {
  await loadP7();
  await withPageDom(async () => {
    const installs = (updates) => byTag(overviewWith(updates), "button")
      .filter((button) => button.textContent === EN.panel_action_install).length;
    assert.equal(installs([update("update.a")]), 1);
    assert.equal(installs([update("update.a"), waiting("update.c")]), 1, "a waiting update does not change it");
    assert.equal(installs([update("update.a"), update("update.b")]), 0);
    assert.equal(installs([waiting("update.c")]), 0);
  });
  await loadP7(null);
});
