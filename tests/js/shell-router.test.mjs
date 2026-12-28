// node --test: the panel shell's router (P2): pages, hidden pages, links that keep the entry and the section, the
// gear link of Home Assistant, tab counts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  KEPT_PARAMS, PAGES, availablePages, entryParam, keptQuery, oneStep, pageForPath, pageHref, resolveRoute, tabCounts,
  tabs, unlistedEntry,
} from "../../custom_components/haghs/panel/frontend/router.js";
import * as router from "../../custom_components/haghs/panel/frontend/router.js";

const ALL = PAGES.map((page) => page.id);
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));

// v2.6 (owner decision 2026-12-22): three of them tabs, in tab order.
test("the routes of the panel, three of them tabs", () => {
  assert.deepEqual(PAGES.map((page) => page.id), [
    "overview", "history", "all", "cause", "tour", "why", "details", "zombies", "updates", "repairs", "devices", "excluded",
    "settings", "export",
  ]);
  for (const page of PAGES) assert.equal(page.path, page.id === "overview" ? "" : page.id);
  assert.deepEqual(PAGES.filter((page) => page.tab).map((page) => page.id), ["overview", "history", "all"]);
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
  assert.deepEqual(tabCounts(all), { zombies: all.zombies.total, updates: 1, repairs: 2, devices: 0, excluded: total });
});

test("tabs lists the available tab pages in order and marks the current one or the one above the current page", () => {
  assert.deepEqual(tabs(ALL, "zombies"), [
    { id: "overview", label: "panel_tab_overview", icon: "pulse", on: false },
    { id: "history", label: "panel_tab_history", icon: "history", on: false },
    { id: "all", label: "panel_tab_all", icon: "list", on: true },
  ]);
  assert.deepEqual(tabs(["overview", "export"], "overview").map((tab) => tab.id), ["overview"]);
});

test("Back without a page to go back to leads to the tab above; never from a page to itself", () => {
  const back = (state, current) => router.backTarget(state, "/haghs", "?entry=e1", ALL, current);
  assert.deepEqual(back(null, "zombies"), { href: "/haghs/all?entry=e1", pop: false });
  assert.deepEqual(back(null, "cause"), { href: "/haghs?entry=e1", pop: false });
  const origin = router.backState("why", "?entry=e1");
  assert.deepEqual(back(origin, "cause"), { href: "/haghs/why?entry=e1", pop: true });
  assert.deepEqual(back(origin, "why"), { href: "/haghs?entry=e1", pop: false });
  assert.deepEqual(router.backTarget(null, "/haghs", "?entry=e1", ["overview", "zombies"], "zombies"),
    { href: "/haghs?entry=e1", pop: false });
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
  const shell = ["haghs-panel.js", "shell-bars.js"]
    .map((name) => readFileSync(new URL(`../../custom_components/haghs/panel/frontend/${name}`, import.meta.url), "utf8")).join("\n");
  assert.match(shell, /const options = entryOptions\(entries, entry\);\n\s*if \(options\.length > 1\) \{\n\s*right\.append\(this\._entrySelect\(options\)\);/);
});

// A window whose history steps back later, like a browser's: `arrive` is the moment the step has happened.
function slowWindow() {
  const listeners = new Set();
  const timers = [];
  return {
    steps: 0,
    get history() {
      return { back: () => { this.steps += 1; } };
    },
    addEventListener: (type, listener) => type === "popstate" && listeners.add(listener),
    removeEventListener: (type, listener) => type === "popstate" && listeners.delete(listener),
    setTimeout: (run) => timers.push({ run, on: true }),
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].on = false; },
    arrive: () => [...listeners].forEach((listener) => listener()),
    expire: () => timers.filter((timer) => timer.on).forEach((timer) => { timer.on = false; timer.run(); }),
    listeners,
  };
}

test("a step back holds until it has happened and a double tap is over, then Back counts again", () => {
  const target = slowWindow();
  const step = oneStep(target);
  assert.equal(step.busy(), false);
  step.back();
  assert.equal(target.steps, 1);
  assert.equal(step.busy(), true);
  target.arrive();
  assert.equal(target.listeners.size, 0);
  assert.equal(step.busy(), true, "the second tap of a double tap comes after the step");
  target.expire();
  assert.equal(step.busy(), false);
  step.replaced();
  assert.equal(step.busy(), true, "the same where the page before took the place without a step");
  target.expire();
  assert.equal(step.busy(), false);
  assert.equal(target.steps, 1);
});

test("a step back that never arrives holds for a while only and leaves no listener", () => {
  const target = slowWindow();
  const step = oneStep(target);
  step.back();
  target.expire();
  assert.equal(step.busy(), false);
  assert.equal(target.listeners.size, 0);
});
