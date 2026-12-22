// node --test: Z-20261214-14 (b5), the third review round of PR #322. The database tile's tooltip keeps where the
// size comes from; an Excluded page drawn empty (the last exclusion undone while the filter list was open) closes the
// list and drops its document listener; the Zombies search label names the integration too; the Excluded reason
// headings are h2 under the page's h1; the filter list group has its own name. Modules that may lack an export are
// imported as a whole, so each test stands alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as excludedPage from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { byClass, byFocus, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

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

const label = (entityId, fields = {}) => ({
  kind: "label", via: "entity", entity_id: entityId, entity_ids: [entityId], name: entityId.split(".")[1],
  label_id: "ignore", label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: false,
  set_by: "home_assistant", undo: { kind: "remove_label", label_id: "ignore" }, device_name: "Plug",
  integration: "zha", ...fields,
});
const excluded = (items) => {
  const counts = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return { actions_enabled: { unignore: true }, exclusions: { counts, items, truncated: false } };
};

// --- 2: an empty Excluded page releases the filter list -----------------------------------------------------------

test("Excluded: the last exclusion undone while the filter list is open closes it and drops its document listener", async () => {
  const state = {};
  await withDom(async (doc) => {
    listeningDocument(doc);
    const page = excludedPage.render(pageCtx(excluded([label("sensor.a")]), state));
    await byFocus(page, "filter-toggle").click();
    assert.equal(state.filterOpen, true);
    assert.equal(doc.listeners.length, 1);
    // The snapshot after the undo: nothing excluded; the page draws its empty state without a toolbar.
    const empty = excludedPage.render(pageCtx(excluded([]), state));
    assert.equal(byClass(empty, "list-toolbar").length, 0);
    assert.ok(empty.textContent.includes(EN.panel_excluded_empty));
    assert.equal(state.filterOpen, false);
    assert.equal(doc.listeners.length, 0, "no listener left on the document");
    // A new exclusion later: the list is drawn closed.
    const again = excludedPage.render(pageCtx(excluded([label("sensor.b")]), state));
    assert.equal(byClass(again, "filter-list")[0].hidden, true);
    assert.equal(doc.listeners.length, 0);
  });
});

// --- 3: the Zombies search label names the integration --------------------------------------------------------------

test("Zombies search: screen readers hear 'Search name, device, entity ID or integration' in every language", async () => {
  expectKeys({
    panel_search_label: ["Search name, device, entity ID or integration", "Name, Gerät, Entitäts-ID oder Integration suchen"],
  });
  assert.equal(EN.panel_search_label, EN.panel_excluded_search_label, "both searches cover the same set");
  const page = await withDom(() => renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})));
  const field = byClass(page, "search")[0];
  assert.deepEqual([field.placeholder, field.getAttribute("aria-label")], [EN.panel_search, EN.panel_search_label]);
});
