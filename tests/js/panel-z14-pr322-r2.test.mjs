// node --test: Z-20261214-14 (b5), the second review round of PR #322. The list toolbar stays below the phone's fixed
// bottom bar unless its menu is open; the Excluded filter list closes and drops its document listener when another
// page is drawn (the shell's `leavePage`); the search fields keep the owner design's placeholder while screen readers
// hear all the search covers; the database tile says it opens a new tab. Modules that may lack an export are imported
// as a whole, so each test stands alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import * as excludedPage from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderOverview } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { LINKS } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { byClass, byFocus, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));
const STRINGS = read("../../custom_components/haghs/strings.json").common;
const sample = read("../fixtures/panel/snapshot-sample.json");

function rule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `no rule ${selector}`);
  return match[1];
}

const zIndex = (body) => Number(/z-index: (\d+);/.exec(body)?.[1]);

function expectKeys(keys) {
  for (const [key, [english, german]] of Object.entries(keys)) {
    assert.equal(EN[key], english, key);
    assert.equal(STRINGS[key], english, `strings.json ${key}`);
    assert.equal(LANGUAGES.de[key], german, `de ${key}`);
    assert.notEqual(german, english, `de ${key} differs from English`);
    for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language][key], english, `${language} ${key}`);
  }
}

function listeningDocument(doc) {
  const listeners = [];
  return Object.assign(doc, {
    listeners,
    addEventListener: (type, listener, capture) => listeners.push({ type, listener, capture }),
    removeEventListener: (type, listener) => {
      const index = listeners.findIndex((item) => item.type === type && item.listener === listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  });
}

const label = (entityId) => ({
  kind: "label", via: "entity", entity_id: entityId, entity_ids: [entityId], name: entityId.split(".")[1],
  label_id: "ignore", label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: false,
  set_by: "home_assistant", undo: { kind: "remove_label", label_id: "ignore" }, device_name: "Plug", integration: "zha",
});
const excluded = (items) => ({
  actions_enabled: { unignore: true }, exclusions: { counts: { label: items.length }, items, truncated: false },
});

// --- B: the toolbar below the bottom bar unless a menu is open ---------------------------------------------------

test("the list toolbar stays below the phone's bottom bar; only with its View menu or filter list open it rises", async () => {
  const bar = zIndex(rule(STYLES, ".bottom"));
  const toolbar = rule(DISPLAY_STYLES, ".filters.list-toolbar");
  assert.match(toolbar, /position: relative; z-index: 1;/);
  assert.ok(zIndex(toolbar) < bar, `toolbar ${zIndex(toolbar)} below the bottom bar ${bar}`);
  const open = rule(DISPLAY_STYLES, ".filters.list-toolbar.view-open, .filters.list-toolbar.filter-open");
  assert.equal(zIndex(open), 3);
  assert.ok(zIndex(open) > bar);
  // The classes come and go with the menus: Excluded's filter list ...
  await withDom(async () => {
    const state = {};
    const page = excludedPage.render(pageCtx(excluded([label("sensor.a")]), state));
    const [bar0] = byClass(page, "list-toolbar");
    assert.equal(bar0.classList.contains("filter-open"), false);
    const toggle = byFocus(page, "filter-toggle");
    await toggle.click();
    assert.equal(bar0.classList.contains("filter-open"), true);
    await toggle.click();
    assert.equal(bar0.classList.contains("filter-open"), false);
    // ... drawn open, the toolbar is raised from the start.
    state.filterOpen = true;
    const again = excludedPage.render(pageCtx(excluded([label("sensor.a")]), state));
    assert.equal(byClass(again, "list-toolbar")[0].classList.contains("filter-open"), true);
    excludedPage.leave?.(state);
  });
  // ... and the Zombies page's View menu.
  const viewState = { entryId: "e1", query: "", open: {}, shown: {}, viewOpen: true };
  const zombies = await withDom(() => renderZombies(pageCtx(snapshotOf("snapshot-sample"), viewState)));
  assert.equal(byClass(zombies, "list-toolbar")[0].classList.contains("view-open"), true);
});

// --- C: leaving the Excluded page closes the filter list and drops its listener ---------------------------------

// Just enough of a browser to load the shell module (its element class is defined but not used here).
globalThis.HTMLElement ??= class {};
globalThis.customElements ??= { get: () => undefined, define: () => {} };

test("leaving Excluded with the filter list open: closed on return, no listener left on the document", async () => {
  const shell = await import(new URL("haghs-panel.js?leave-test", FRONTEND));
  assert.equal(typeof shell.leavePage, "function");
  const state = {};
  await withDom(async (doc) => {
    listeningDocument(doc);
    const ctx = pageCtx(excluded([label("sensor.a"), label("sensor.b")]), state);
    const page = excludedPage.render(ctx);
    await byFocus(page, "filter-toggle").click();
    assert.equal(state.filterOpen, true);
    assert.equal(doc.listeners.length, 1);
    // Another page is drawn: the shell calls the page's leave with its state.
    shell.leavePage({ excluded: excludedPage }, "excluded", state);
    assert.equal(state.filterOpen, false);
    assert.equal(doc.listeners.length, 0, "no listener left on the document");
    // Back on Excluded: the list is closed and nothing listens.
    const back = excludedPage.render(ctx);
    assert.equal(byClass(back, "filter-list")[0].hidden, true);
    assert.equal(byFocus(back, "filter-toggle").getAttribute("aria-expanded"), "false");
    assert.equal(doc.listeners.length, 0);
  });
  // Pages without leave, and no page drawn yet, are left alone.
  shell.leavePage({ zombies: {} }, "zombies", {});
  shell.leavePage({}, null, null);
  // The shell calls it when another page is drawn and when the panel leaves the document.
  const source = readFileSync(new URL("haghs-panel.js", FRONTEND), "utf8");
  assert.match(source,
    /if \(this\._drawnPage !== null && this\._drawnPage !== page\) \{\s+leavePage\(MODULES, this\._drawnPage, this\._pageState\(this\._drawnPage\)\);\s+\}\s+this\._render\(/);
  assert.match(source, /disconnectedCallback\(\) \{\s+leavePage\(MODULES, this\._drawnPage,/);
});

// --- D: the search fields' spoken names ---------------------------------------------------------------------------

test("search fields: the owner design's placeholder, the full set for screen readers, in every language", async () => {
  expectKeys({
    // Round 3: Zombies' search matches the integration too (z14-pr322-r3).
    panel_search_label: ["Search name, device, entity ID or integration", "Name, Gerät, Entitäts-ID oder Integration suchen"],
    panel_excluded_search_label: ["Search name, device, entity ID or integration", "Name, Gerät, Entitäts-ID oder Integration suchen"],
  });
  assert.equal(EN.panel_search, "Search name or device");
  assert.equal(EN.panel_excluded_search, "Search name or device");
  const pages = await withDom(() => [
    renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})),
    excludedPage.render(pageCtx(excluded([label("sensor.a")]), {})),
  ]);
  const fields = pages.map((page) => byClass(page, "search")[0]);
  assert.deepEqual(fields.map((field) => [field.placeholder, field.getAttribute("aria-label")]), [
    [EN.panel_search, EN.panel_search_label],
    [EN.panel_excluded_search, EN.panel_excluded_search_label],
  ]);
});

// --- E: the database tile says it opens a new tab -----------------------------------------------------------------

test("the database tile, a link to the scoring docs in a new tab, ends with a hidden '(opens in a new tab)'", () => {
  expectKeys({ panel_opens_new_tab: ["(opens in a new tab)", "(öffnet in einem neuen Tab)"] });
  const attributes = {
    hardware_score: 97, application_score: 70, score_deductions: [], pillar_fallback_count: 0, pillar_fallbacks: [],
    db_size_mb: 412.34, recorder_keep_days: 10, recorder_filter_active: true, config_audit_bonus: 5,
  };
  const page = withDocument(() => renderOverview(overviewContext({ state: "81", attributes, snapshot: structuredClone(sample) })));
  const [database] = page.find((node) => node.dataset?.check === "database");
  assert.deepEqual([database.tag, database.href, database.target, database.rel], ["a", LINKS.database, "_blank", "noopener"]);
  const last = database.children.at(-1);
  assert.deepEqual([last.tag, last.className, last.textContent], ["span", "sr-only", " (opens in a new tab)"]);
  assert.match(DISPLAY_STYLES, /\n\.sr-only \{ position: absolute; width: 1px; height: 1px;/);
});
