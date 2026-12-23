// node --test: Z-20261214-14 (b5), the second review round of PR #322. The list toolbar stays below the phone's fixed
// bottom bar unless its menu is open; the Excluded filter list closes and drops its document listener when another
// page is drawn (the shell's `leavePage`); the search fields keep the owner design's placeholder while screen readers
// hear all the search covers; the database tile says it opens a new tab. Modules that may lack an export are imported
// as a whole, so each test stands alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as excludedPage from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { byClass, byFocus, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));
const STRINGS = read("../../custom_components/haghs/strings.json").common;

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

test("leaving Excluded with the filter list open: closed on return, no listener left on the document", async () => {
  globalThis.HTMLElement ??= class {};
  globalThis.customElements ??= { get: () => undefined, define: () => {} };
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
    /if \(this\._drawnPage !== null && this\._drawnPage !== page\) \{\s+leavePage\(MODULES, this\._drawnPage, this\._pageState\(this\._drawnPage\)\);\s+forgetFailure\(entry\?\.entry_id\);\s+\}\s+this\._render\(/);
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
