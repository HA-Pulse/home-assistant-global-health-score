// node --test: b6 need tabs. Updates, Repairs and Devices get a tab with their count while there is something on
// them (hidden at 0, the URL keeps working without it), after Zombies on a wide screen; on a phone the bottom bar keeps
// its five items and the need tabs sit in a compact row of the same tab links under the toolbar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { needCounts } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import {
  PAGES, needTabs, pageForPath, tabBar, tabs,
} from "../../custom_components/haghs/panel/frontend/router.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { DEVICES, REPAIRS, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byTag, t, withDom } from "./panel-q8-fixtures.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const COMPONENT = new URL("../../custom_components/haghs/", import.meta.url);
const ALL = PAGES.map((page) => page.id);
const NONE = { total: 0, truncated: false, items: [] };
const WAITING = "2026-12-23T12:00:00+00:00";

// The sample snapshot with nothing on the three list pages (no updates, repairs or devices).
function quiet(overrides = {}) {
  return q4cSnapshot({ repairs: NONE, devices: { dead: NONE, empty: NONE }, updates: [], ...overrides });
}

const waiting = (entityId, countsFrom = WAITING) => update(entityId, { counted: false, counts_from: countsFrom });

// --- Counts ---------------------------------------------------------------------------------------------------------

test("need counts: updates = counted + waiting, repairs = repairs.total, devices = dead + empty", () => {
  assert.deepEqual(needCounts(null), { updates: null, repairs: null, devices: null });
  assert.deepEqual(needCounts(quiet()), { updates: 0, repairs: 0, devices: 0 });
  const snapshot = q4cSnapshot({
    updates: [update("update.a"), update("update.b"), waiting("update.c"), waiting("update.d")],
  });
  assert.deepEqual(needCounts(snapshot), { updates: 4, repairs: REPAIRS.total, devices: DEVICES.dead.total + DEVICES.empty.total });
  // Only waiting updates count too.
  assert.equal(needCounts(quiet({ updates: [waiting("update.c")] })).updates, 1);
});

test("need counts: a device check that did not run adds nothing; a capped list counts its full total", () => {
  const devices = structuredClone(DEVICES);
  devices.dead.total = 130;
  devices.dead.truncated = true;
  const snapshot = q4cSnapshot({ devices });
  assert.equal(needCounts(snapshot).devices, 131);
  snapshot.coverage.find((tile) => tile.check === "dead_devices").status = "failed";
  assert.equal(needCounts(snapshot).devices, 1, "only the empty devices, whose check ran");
  snapshot.coverage.find((tile) => tile.check === "empty_devices").status = "failed";
  assert.equal(needCounts(snapshot).devices, 0, "not checked = 0");
});

// --- Tabs -----------------------------------------------------------------------------------------------------------

test("need tabs: hidden at 0, shown with their count, each on its own", () => {
  assert.deepEqual(needTabs(ALL, "overview", null), []);
  assert.deepEqual(needTabs(ALL, "overview", quiet()), []);
  const only = {
    updates: quiet({ updates: [waiting("update.c")] }),
    repairs: quiet({ repairs: REPAIRS }),
    devices: quiet({ devices: { dead: NONE, empty: DEVICES.empty } }),
  };
  assert.deepEqual(needTabs(ALL, "overview", only.updates), [
    { id: "updates", label: "panel_tab_updates", icon: "refresh", count: 1, on: false },
  ]);
  assert.deepEqual(needTabs(ALL, "repairs", only.repairs), [
    { id: "repairs", label: "panel_tab_repairs", icon: "wrench", count: 3, on: true },
  ]);
  assert.deepEqual(needTabs(ALL, "overview", only.devices), [
    { id: "devices", label: "panel_tab_devices", icon: "alert", count: 1, on: false },
  ]);
  // A page the shell does not offer gets no tab.
  assert.deepEqual(needTabs(ALL.filter((id) => id !== "repairs"), "overview", only.repairs), []);
});

test("tab bar order: Overview, Zombies, Updates, Repairs, Devices, Excluded, History, Settings", () => {
  const snapshot = q4cSnapshot({ updates: [update("update.a"), waiting("update.c")] });
  const bar = tabBar(ALL, "updates", snapshot);
  assert.deepEqual(bar.map((tab) => tab.id),
    ["overview", "zombies", "updates", "repairs", "devices", "excluded", "history", "settings"]);
  assert.deepEqual(bar.map((tab) => tab.count), [null, 4, 2, 3, 3, 0, null, null]);
  assert.deepEqual(bar.filter((tab) => tab.on).map((tab) => tab.id), ["updates"]);
  // Nothing on the list pages: the tab bar is the five fixed tabs, as before.
  assert.deepEqual(tabBar(ALL, "zombies", quiet()), tabs(ALL, "zombies", quiet()));
  assert.deepEqual(tabBar(ALL, "zombies", null), tabs(ALL, "zombies", null));
  // The URL keeps working without the tab.
  for (const id of ["updates", "repairs", "devices"]) assert.equal(pageForPath(`/${id}`, ALL), id);
});

test("tab labels: short names in every language, mirrored like the other panel texts", () => {
  const read = (name) => JSON.parse(readFileSync(new URL(name, COMPONENT), "utf8")).common;
  const strings = read("strings.json");
  const languages = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((code) => [code, read(`translations/${code}.json`)]));
  const shipped = readFileSync(new URL("texts.js", FRONTEND), "utf8");
  const expected = {
    panel_tab_updates: ["Updates", "Aktualisierungen"],
    panel_tab_repairs: ["Repairs", "Reparaturen"],
    panel_tab_devices: ["Devices", "Geräte"],
    panel_tabs_need: ["Lists with open items", "Listen mit offenen Punkten"],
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

// --- The shell ------------------------------------------------------------------------------------------------------

// The shell with just enough of a browser to construct it and draw its navigation (the module defines its element
// once, so the class is kept).
let Panel = null;

async function shellPanel() {
  Panel ??= await shellClass();
  return new Panel();
}

async function shellClass() {
  let defined = null;
  globalThis.HTMLElement ??= class {
    attachShadow() {
      return {};
    }
  };
  globalThis.customElements ??= { get: () => undefined, define: () => {} };
  const define = globalThis.customElements.define;
  globalThis.customElements.define = (_name, cls) => {
    defined = cls;
  };
  try {
    await import(new URL("haghs-panel.js?need-tabs", FRONTEND));
  } finally {
    globalThis.customElements.define = define;
  }
  return defined;
}

async function navs(snapshot, { narrow, page = "overview" }) {
  const panel = await shellPanel();
  const saved = globalThis.window;
  globalThis.window = { location: { search: "?entry=e1" } };
  try {
    panel._narrow = narrow;
    return await withDom(() => panel._navs({ available: ALL, page, source: { snapshot } }));
  } finally {
    globalThis.window = saved;
    panel._source.close();
  }
}

const linkIds = (nav) => byTag(nav, "a").map((link) => link.dataset.focusKey);

test("wide screen: one tab row with the need tabs after Zombies, their counts and spoken names", async () => {
  const snapshot = q4cSnapshot({ updates: [update("update.a"), waiting("update.c")] });
  const { top, bottom } = await navs(snapshot, { narrow: false, page: "repairs" });
  assert.equal(bottom, null);
  assert.equal(top.length, 1);
  const [nav] = top;
  assert.equal(nav.className, "tabs");
  assert.deepEqual(linkIds(nav), [
    "tab-overview", "tab-zombies", "tab-updates", "tab-repairs", "tab-devices", "tab-excluded", "tab-history", "tab-settings",
  ]);
  const repairs = byTag(nav, "a")[3];
  assert.equal(repairs.getAttribute("aria-current"), "page");
  assert.equal(repairs.getAttribute("aria-label"), t("panel_tab_count", { label: EN.panel_tab_repairs, count: 3 }));
  assert.equal(repairs.href, "/haghs/repairs?entry=e1");
  assert.deepEqual(byClass(nav, "n").map((node) => node.textContent), ["4", "2", "3", "3", "0"]);
  // Nothing on the list pages: the five tabs as before.
  const plain = await navs(quiet(), { narrow: false });
  assert.deepEqual(linkIds(plain.top[0]), ["tab-overview", "tab-zombies", "tab-excluded", "tab-history", "tab-settings"]);
});

test("phone: the bottom bar keeps its five items; the need tabs form a row under the toolbar only while one shows", async () => {
  const snapshot = quiet({ updates: [waiting("update.c")], repairs: REPAIRS });
  const { top, bottom } = await navs(snapshot, { narrow: true, page: "updates" });
  assert.deepEqual(linkIds(bottom), [
    "bottom-tab-overview", "bottom-tab-zombies", "bottom-tab-excluded", "bottom-tab-history", "bottom-tab-settings",
  ]);
  assert.equal(bottom.className, "bottom");
  assert.equal(top.length, 1);
  const [row] = top;
  assert.equal(row.tagName, "NAV");
  assert.equal(row.className, "tabs need");
  assert.equal(row.getAttribute("aria-label"), EN.panel_tabs_need);
  assert.deepEqual(linkIds(row), ["tab-updates", "tab-repairs"]);
  const [updates, repairs] = byTag(row, "a");
  assert.equal(updates.getAttribute("aria-current"), "page");
  assert.equal(repairs.getAttribute("aria-current"), null);
  assert.equal(updates.getAttribute("aria-label"), t("panel_tab_count", { label: EN.panel_tab_updates, count: 1 }));
  assert.deepEqual(byClass(row, "n").map((node) => node.textContent), ["1", "3"]);
  // Nothing on the list pages: no row, the same bottom bar.
  const plain = await navs(quiet(), { narrow: true });
  assert.deepEqual(plain.top, []);
  assert.deepEqual(linkIds(plain.bottom), linkIds(bottom));
});

test("phone row: the tabs look, scrolls sideways, 44 px touch targets", () => {
  const start = STYLES.indexOf("\n.tabs.need .tab {");
  assert.notEqual(start, -1, "rule .tabs.need .tab");
  const rule = STYLES.slice(start, STYLES.indexOf("}", start) + 1);
  assert.match(rule, /min-height: 44px;/);
  assert.match(STYLES, /\n\.tabs \{\n\s+display: flex; gap: 2px; padding: 0 16px; overflow-x: auto;/);
});
