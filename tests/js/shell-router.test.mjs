// node --test: the panel shell's router (P2): pages, hidden pages, links that keep the entry and the section, the
// gear link of Home Assistant, tab counts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  KEPT_PARAMS, PAGES, availablePages, entryParam, keptQuery, pageForPath, pageHref, resolveRoute, tabCounts, tabs,
  unlistedEntry,
} from "../../custom_components/haghs/panel/frontend/router.js";
import * as router from "../../custom_components/haghs/panel/frontend/router.js";

const ALL = PAGES.map((page) => page.id);
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));

// b6 (owner decision B-20261216-104400): eight of them tabs, in tab order; Export stays off the tab bar.
test("the routes of SPEC item 10, eight of them tabs", () => {
  assert.deepEqual(PAGES.map((page) => `/haghs${page.path ? `/${page.path}` : ""}`), [
    "/haghs", "/haghs/zombies", "/haghs/updates", "/haghs/repairs", "/haghs/devices", "/haghs/excluded",
    "/haghs/history", "/haghs/settings", "/haghs/export",
  ]);
  assert.deepEqual(PAGES.filter((page) => page.tab).map((page) => page.id), [
    "overview", "zombies", "updates", "repairs", "devices", "excluded", "history", "settings",
  ]);
  assert.deepEqual(KEPT_PARAMS, ["entry", "section"]);
});

test("a page whose module is not available stays hidden; the overview always shows", () => {
  assert.deepEqual(availablePages({}), ["overview"]);
  assert.deepEqual(availablePages({ zombies: { available: true }, history: { available: false } }), [
    "overview", "zombies",
  ]);
  assert.deepEqual(availablePages({ overview: { available: false } }), ["overview"]);
});

test("pageForPath reads the first path segment and refuses hidden or unknown pages", () => {
  assert.equal(pageForPath("", ALL), "overview");
  assert.equal(pageForPath("/", ALL), "overview");
  assert.equal(pageForPath(undefined, ALL), "overview");
  assert.equal(pageForPath("/zombies", ALL), "zombies");
  assert.equal(pageForPath("/settings/extra", ALL), "settings");
  assert.equal(pageForPath("/zombies", ["overview"]), null);
  assert.equal(pageForPath("/nope", ALL), null);
});

test("entryParam: entry wins over config_entry, either alone works", () => {
  assert.equal(entryParam("?entry=a"), "a");
  assert.equal(entryParam("?config_entry=b"), "b");
  assert.equal(entryParam("?config_entry=b&entry=a"), "a");
  assert.equal(entryParam("?entry=&config_entry=b"), "b");
  assert.equal(entryParam(""), null);
  assert.equal(entryParam(undefined), null);
});

test("links keep the entry (written as ?entry=) and the section, nothing else", () => {
  assert.equal(keptQuery("?entry=a&section=backup&x=1"), "?entry=a&section=backup");
  assert.equal(keptQuery("?section=backup&config_entry=b"), "?entry=b&section=backup");
  assert.equal(keptQuery("?x=1"), "");
  assert.equal(pageHref("/haghs", "zombies", "?entry=a&section=ignore"), "/haghs/zombies?entry=a&section=ignore");
  assert.equal(pageHref("/haghs/", "overview", "?config_entry=a"), "/haghs?entry=a");
  assert.equal(pageHref(undefined, "export", ""), "/haghs/export");
  assert.equal(pageHref("/haghs", "nope", ""), "/haghs");
});

test("HA's gear link (bare ?config_entry=) opens Settings when the settings page is available", () => {
  assert.deepEqual(resolveRoute("/haghs", "", "?config_entry=e1", ALL), {
    page: "settings", replace: "/haghs/settings?entry=e1", notLoaded: false
  });
  assert.deepEqual(resolveRoute("/haghs", "/", "?config_entry=e1", ALL), {
    page: "settings", replace: "/haghs/settings?entry=e1", notLoaded: false
  });
});

test("HA's gear link opens the overview while the settings page is not shipped", () => {
  assert.deepEqual(resolveRoute("/haghs", "", "?config_entry=e1", ["overview", "zombies"]), {
    page: "overview", replace: "/haghs?entry=e1", notLoaded: false
  });
});

test("?entry= stays on its route, also the bare overview", () => {
  assert.deepEqual(resolveRoute("/haghs", "", "?entry=e1", ALL), { page: "overview", replace: null, notLoaded: false });
  assert.deepEqual(resolveRoute("/haghs", "/history", "?entry=e1", ALL), { page: "history", replace: null, notLoaded: false });
  assert.deepEqual(resolveRoute("/haghs", "/settings", "?entry=e1&section=backup", ALL), {
    page: "settings", replace: null, notLoaded: false
  });
});

test("config_entry next to other params, or on a page path, is no gear link", () => {
  // Both entry params: the panel's own link, stays on the overview (entry wins).
  assert.deepEqual(resolveRoute("/haghs", "", "?config_entry=e1&entry=e2", ALL), { page: "overview", replace: null, notLoaded: false });
  assert.equal(entryParam("?config_entry=e1&entry=e2"), "e2");
  assert.deepEqual(resolveRoute("/haghs", "", "?config_entry=e1&section=backup", ALL), {
    page: "overview", replace: null, notLoaded: false
  });
  assert.deepEqual(resolveRoute("/haghs", "/zombies", "?config_entry=e1", ALL), { page: "zombies", replace: null, notLoaded: false });
});

test("hidden and unknown pages show the overview under its own URL, keeping the entry", () => {
  assert.deepEqual(resolveRoute("/haghs", "/zombies", "?entry=e1", ["overview"]), {
    page: "overview", replace: "/haghs?entry=e1", notLoaded: false
  });
  assert.deepEqual(resolveRoute("/haghs", "/nope", "", ALL), { page: "overview", replace: "/haghs", notLoaded: false });
  assert.deepEqual(resolveRoute("/haghs", "", "", ALL), { page: "overview", replace: null, notLoaded: false });
});

// b6: the three list pages' counts join (list-pages.js, listCounts; covered in panel-b6-tabs.test.mjs).
test("tab counts come from the snapshot: zombies total and every exclusion kind", () => {
  assert.deepEqual(tabCounts(null), { zombies: null, updates: null, repairs: null, devices: null, excluded: null });
  assert.deepEqual(tabCounts(fixture("snapshot-sample")), { zombies: 4, updates: 1, repairs: 1, devices: 2, excluded: 0 });
  const all = fixture("exclusions-all-kinds");
  const total = Object.values(all.exclusions.counts).reduce((sum, n) => sum + n, 0);
  assert.ok(total > 0);
  assert.deepEqual(tabCounts(all), { zombies: all.zombies.total, updates: 1, repairs: 0, devices: 0, excluded: total });
});

test("tabs lists the available tab pages in order, marks the current one and carries the counts", () => {
  const snapshot = fixture("snapshot-sample");
  assert.deepEqual(tabs(ALL, "zombies", snapshot), [
    { id: "overview", label: "panel_tab_overview", icon: "home", count: null, on: false },
    { id: "zombies", label: "panel_tab_zombies", icon: "zombie", count: 4, on: true },
    { id: "updates", label: "panel_tab_updates", icon: "refresh", count: 1, on: false },
    { id: "repairs", label: "panel_tab_repairs", icon: "wrench", count: 1, on: false },
    { id: "devices", label: "panel_tab_devices", icon: "alert", count: 2, on: false },
    { id: "excluded", label: "panel_tab_excluded", icon: "eye_off", count: 0, on: false },
    { id: "history", label: "panel_tab_history", icon: "history", count: null, on: false },
    { id: "settings", label: "panel_tab_settings", icon: "cog", count: null, on: false },
  ]);
  assert.deepEqual(tabs(["overview", "export"], "overview", null).map((tab) => tab.id), ["overview"]);
});

test("unlistedEntry: a named entry that is not loaded", () => {
  assert.equal(unlistedEntry("?entry=gone", ["e1"]), "gone");
  assert.equal(unlistedEntry("?config_entry=gone", ["e1"]), "gone");
  assert.equal(unlistedEntry("?entry=e1", ["e1"]), null);
  assert.equal(unlistedEntry("", ["e1"]), null);
  assert.equal(unlistedEntry("?entry=e1", []), "e1");
});

test("an entry that is not loaded opens its Settings when the settings page is available", () => {
  const unlisted = { unlisted: true };
  assert.deepEqual(resolveRoute("/haghs", "/zombies", "?entry=gone", ALL, unlisted), {
    page: "settings", replace: "/haghs/settings?entry=gone", notLoaded: false,
  });
  assert.deepEqual(resolveRoute("/haghs", "", "?config_entry=gone", ALL, unlisted), {
    page: "settings", replace: "/haghs/settings?entry=gone", notLoaded: false,
  });
  assert.deepEqual(resolveRoute("/haghs", "/settings", "?entry=gone&section=backup", ALL, unlisted), {
    page: "settings", replace: null, notLoaded: false,
  });
});

test("without the settings page an entry that is not loaded shows the not-loaded state, never another entry", () => {
  const unlisted = { unlisted: true };
  const some = ["overview", "zombies"];
  assert.deepEqual(resolveRoute("/haghs", "", "?entry=gone", some, unlisted), {
    page: "overview", replace: null, notLoaded: true,
  });
  assert.deepEqual(resolveRoute("/haghs", "/zombies", "?entry=gone", some, unlisted), {
    page: "zombies", replace: null, notLoaded: true,
  });
  assert.deepEqual(resolveRoute("/haghs", "", "?config_entry=gone", some, unlisted), {
    page: "overview", replace: "/haghs?entry=gone", notLoaded: true,
  });
  assert.deepEqual(resolveRoute("/haghs", "/history", "?entry=gone", some, unlisted), {
    page: "overview", replace: "/haghs?entry=gone", notLoaded: true,
  });
});

test("the entry selector selects the drawn entry; a listed one keeps its place", () => {
  const home = { entry_id: "home", title: "Home" };
  const cabin = { entry_id: "cabin", title: "" };
  assert.deepEqual(router.entryOptions([home, cabin], cabin), [
    { value: "home", label: "Home", selected: false },
    { value: "cabin", label: "cabin", selected: true },
  ]);
});

test("while an entry is held through its reload, the selector shows it as the selected choice", () => {
  const home = { entry_id: "home", title: "Home" };
  const cabin = { entry_id: "cabin", title: "Cabin" };
  const held = { entry_id: "garage", title: "Garage" }; // left the list for its reload, still drawn
  const options = router.entryOptions([home, cabin], held);
  assert.deepEqual(options[0], { value: "garage", label: "Garage", selected: true });
  assert.deepEqual(options.filter((option) => option.selected).map((option) => option.value), ["garage"]);
  assert.equal(options.length, 3);
  const shell = readFileSync(new URL("../../custom_components/haghs/panel/frontend/haghs-panel.js", import.meta.url), "utf8");
  assert.match(shell, /const options = entryOptions\(entries, entry\);\n\s*if \(options\.length > 1\) \{\n\s*right\.append\(this\._entrySelect\(options\)\);/);
});
