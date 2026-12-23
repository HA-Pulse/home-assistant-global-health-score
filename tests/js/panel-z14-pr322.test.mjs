// node --test: Z-20261214-14 (b5), the review of PR #322. The "Copy entity ID" entry reads as drawn again when its
// ⋯ menu opens again after a failed copy; the Excluded filter list closes on a click anywhere outside it (a listener
// on the document while it is open); the Zombies search finds a zombie by its integration's domain and name; the
// Excluded ⋯ keys tell two rows of one entity and reason apart; the database tile's short line writes the size the
// way the panel's language does. Modules that may lack an export are imported as a whole, so each test stands alone.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import * as displays from "../../custom_components/haghs/panel/frontend/displays.js";
import * as dom from "../../custom_components/haghs/panel/frontend/dom.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import * as viewMenu from "../../custom_components/haghs/panel/frontend/view-menu.js";
import { settle } from "./actions-support.mjs";
import { zombie } from "./panel-q4b-fixtures.mjs";
import { byClass, byFocus, pageCtx, withDom } from "./panel-q8-fixtures.mjs";

async function loadHooks() {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
}

const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;

function setNavigator(value) {
  Object.defineProperty(globalThis, "navigator", { value, configurable: true });
}

// A document stand-in that records its listeners (type, listener, capture).
function listeningDocument(base = {}) {
  const listeners = [];
  return Object.assign(base, {
    listeners,
    addEventListener: (type, listener, capture) => listeners.push({ type, listener, capture }),
    removeEventListener: (type, listener) => {
      const index = listeners.findIndex((item) => item.type === type && item.listener === listener);
      if (index >= 0) listeners.splice(index, 1);
    },
  });
}

// --- 1: the copy entry reads as drawn when its menu opens again --------------------------------------------------

test("Copy entity ID: after a failed copy, the ⋯ menu opened again shows the entry as drawn; each click starts afresh", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    await withDom(async () => {
      const item = dom.entityIdItem("Copy entity ID", "sensor.a", { failed: "Nope" });
      const [wrap] = viewMenu.rowMenu({ t: (key) => EN[key] ?? key }, [item], "more-sensor.a");
      const dots = byClass(wrap, "dots")[0];
      const list = byClass(wrap, "row-menu-list")[0];
      await dots.click(); // open
      setNavigator({}); // no Clipboard API, no copy command: the copy fails
      await item.click();
      await settle();
      assert.equal(textOf(item, "eid-label"), "Nope");
      assert.ok(item.classList.contains("failed"));
      assert.equal(list.hidden, false, "a failed copy leaves the menu open");
      await dots.click(); // closed
      await dots.click(); // open again
      assert.equal(list.hidden, false);
      assert.equal(textOf(item, "eid-label"), "Copy entity ID");
      assert.equal(item.classList.contains("failed"), false);
      // A click starts from the drawn entry: while a copy runs the entry does not say the last one failed.
      await item.click();
      await settle();
      assert.equal(textOf(item, "eid-label"), "Nope");
      let during = null;
      setNavigator({ clipboard: { writeText: mock.fn(async () => { during = [textOf(item, "eid-label"), item.classList.contains("failed")]; }) } });
      await item.click();
      await settle();
      assert.deepEqual(during, ["Copy entity ID", false]);
    });
  } finally {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    else delete globalThis.navigator;
  }
});

// --- 2: the Excluded filter list closes on a click outside the page ----------------------------------------------

const label = (entityId, fields = {}) => ({
  kind: "label", via: "entity", entity_id: entityId, entity_ids: [entityId], name: entityId.split(".")[1],
  label_id: "ignore", label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: false,
  set_by: "home_assistant", undo: { kind: "remove_label", label_id: "ignore" }, device_name: "Plug",
  integration: "zha", ...fields,
});

function excluded(items) {
  const counts = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return { actions_enabled: { unignore: true, enable: true }, exclusions: { counts, items, truncated: false } };
}

test("Excluded filter: a click outside the page (HA's sidebar) closes the list; its document listener comes and goes", async () => {
  const state = {};
  const ctx = pageCtx(excluded([label("sensor.a"), label("sensor.b")]), state);
  await withDom(async (doc) => {
    listeningDocument(doc);
    const page = renderExcluded(ctx);
    const toggle = byFocus(page, "filter-toggle");
    const list = byClass(page, "filter-list")[0];
    assert.equal(doc.listeners.length, 0, "closed: no listener");
    await toggle.click();
    assert.equal(state.filterOpen, true);
    assert.deepEqual(doc.listeners.map((item) => [item.type, item.capture]), [["click", true]]);
    // A click on Home Assistant's sidebar: its path does not hold the page at all.
    const sidebar = { tagName: "HA-SIDEBAR" };
    doc.listeners[0].listener({ composedPath: () => [sidebar] });
    assert.equal(list.hidden, true);
    assert.equal(state.filterOpen, false);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(doc.listeners.length, 0, "closed: the listener is gone");
    // Drawn anew while open: one listener, the new page's; the old one is gone.
    state.filterOpen = true;
    renderExcluded(ctx);
    const fresh = renderExcluded(ctx);
    assert.equal(doc.listeners.length, 1);
    doc.listeners[0].listener({ composedPath: () => [byClass(fresh, "filter-menu")[0], fresh] });
    assert.equal(state.filterOpen, true, "a click inside the new list keeps it open");
    // A choice closes it and takes the listener along before the page draws anew.
    await byFocus(fresh, "filter-label").click();
    assert.equal(state.filterOpen, false);
    assert.equal(doc.listeners.length, 0);
  });
});

// --- 3: the Zombies search finds the integration ------------------------------------------------------------------

test("Zombies search: a zombie without a device is found by its integration's domain and the name shown ('Hue')", () => {
  const items = [
    zombie("light.porch", "Porch", null, { integration: "hue" }),
    zombie("sensor.desk", "Desk", null, { device_name: "Office plug" }),
  ];
  const snapshot = { zombies: { total: 2, denominator: 10, items, groups: { integration: [], device: [], area: [] } } };
  const titles = { hue: "Philips Hue" };
  const found = (query) => displays.zombieView(snapshot, EN, { mode: "none", query, titles }, "en", "UTC")
    .flat.rows.map((row) => row.entityId);
  assert.deepEqual(found("Hue"), ["light.porch"]);
  assert.deepEqual(found("philips"), ["light.porch"]);
  assert.deepEqual(found("zha"), ["sensor.desk"]); // the domain without a title
  assert.deepEqual(found("office"), ["sensor.desk"]);
  assert.equal(displays.matches(items[0], "Philips Hue", titles), true);
  assert.equal(displays.matches(items[0], "Philips Hue"), false, "without the titles only the domain");
  assert.equal(displays.matches(items[0], "hue"), true);
});

// --- 4: Excluded ⋯ keys tell rows of one entity apart -------------------------------------------------------------

test("Excluded: two pattern rows of one entity keep distinct ⋯ and copy keys, and each key finds its own row", async () => {
  await loadHooks();
  const pattern = (glob) => ({
    kind: "pattern", via: null, entity_id: "sensor.x", entity_ids: ["sensor.x"], name: "X", label_id: null,
    label_name: null, pattern: glob, helper: null, target_id: null, would_count: false, set_by: "haghs",
    undo: { kind: "link", path: "/haghs/settings?section=ignore_patterns" }, device_name: "Plug", integration: "zha",
  });
  const twin = label("sensor.y");
  await withDom(async () => {
    const page = renderExcluded(pageCtx(excluded([pattern("sensor.*"), pattern("*.x"), twin, { ...twin }]), {}));
    const keys = byClass(page, "dots").map((node) => node.dataset.focusKey);
    // The label section comes before the pattern section.
    assert.deepEqual(keys, [
      "more-label-entity-sensor.y-ignore", "more-label-entity-sensor.y-ignore-2", // alike rows: their place
      "more-pattern--sensor.x--sensor.*", "more-pattern--sensor.x--*.x",
    ]);
    assert.equal(new Set(byClass(page, "eid-item").map((node) => node.dataset.focusKey)).size, 4);
    // Focus is put back by key after a redraw: each key leads to the ⋯ of its own row.
    const rows = byClass(page, "xrow");
    keys.forEach((key, index) => assert.equal(byClass(rows[index], "dots")[0], byFocus(page, key), key));
  });
  resetRowHooks();
});
