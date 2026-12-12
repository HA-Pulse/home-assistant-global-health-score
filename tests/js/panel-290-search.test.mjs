// node --test: #290 (b), the search on the Excluded page. The matching (list-filter.js) over name, entity IDs, device
// and integration; excludedView searching every row of the snapshot (900+ rows, a hit beyond the first page), with
// the filter chips, their unchanged counts and the paging of the hits; the page's field redrawing only the list.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mock } from "node:test";

import { PAGE_SIZE, excludedView } from "../../custom_components/haghs/panel/frontend/displays.js";
import {
  filterRows, integrationNames, normalizeQuery, rowMatches, searchTexts,
} from "../../custom_components/haghs/panel/frontend/list-filter.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const allKinds = JSON.parse(readFileSync(new URL("../fixtures/panel/exclusions-all-kinds.json", import.meta.url)));
const settings = () => "/haghs/settings";

function row(index, fields = {}, prefix = "lbl") {
  const entityId = `sensor.${prefix}_${String(index).padStart(4, "0")}`;
  return {
    kind: "label", via: "entity", entity_id: entityId, entity_ids: [entityId], name: `Node ${index}`,
    label_id: "ignore", label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: false,
    set_by: "home_assistant", undo: { kind: "remove_label", label_id: "ignore" }, device_name: null,
    integration: "zha", ...fields,
  };
}

// 921 rows like the report: 850 labels, 50 patterns, 21 disabled entities; one label row far beyond the first page.
function bigSnapshot() {
  const items = [];
  for (let i = 0; i < 850; i += 1) items.push(row(i));
  items[870 - 50] = row(820, { name: "Basement freezer", device_name: "Freezer plug", integration: "tplink" });
  for (let i = 0; i < 50; i += 1) {
    items.push(row(1000 + i, { kind: "pattern", via: null, pattern: "sensor.pat_*", undo: { kind: "options", key: "ignore_patterns" },
      name: i === 7 ? "Garage freezer power" : `Pattern node ${i}`, integration: "shelly" }, "pat"));
  }
  for (let i = 0; i < 21; i += 1) {
    items.push(row(2000 + i, { kind: "disabled_entity", via: null, label_id: null, label_name: null,
      undo: { kind: "enable_entity" }, name: `Disabled ${i}`, device_name: i === 3 ? "Freezer hub" : null }, "dis"));
  }
  return { exclusions: { counts: { label: 850, pattern: 50, disabled_entity: 21 }, items, truncated: false } };
}

const names = (view) => view.sections.flatMap((section) => section.rows.map((item) => item.name));

// --- Matching ---------------------------------------------------------------------------------------------------

test("a row matches its name, any entity ID, its device and its integration, without case or outer spaces", () => {
  const item = {
    name: "Kitchen Plug", entity_id: null, entity_ids: ["switch.kitchen_plug", "sensor.kitchen_plug_power"],
    device_name: "Smart Plug 3", integration: "tplink",
  };
  const title = (domain) => (domain === "tplink" ? "TP-Link Smart Home" : null);
  for (const query of ["kitchen", "  KITCHEN plug ", "sensor.kitchen_plug_pow", "smart plug 3", "TPLINK", "tp-link smart"]) {
    assert.equal(rowMatches(item, query, title), true, query);
  }
  assert.equal(rowMatches(item, "tp-link", undefined), false); // the name of the integration only where HA has it
  assert.equal(rowMatches(item, "garage", title), false);
  assert.equal(rowMatches(item, "   ", title), true);
  assert.equal(normalizeQuery("  Ab C "), "ab c");
  assert.deepEqual(searchTexts({ name: "A", entity_id: "a.b", entity_ids: ["a.b"], device_name: null, integration: null }),
    ["A", "a.b", "a.b"]);
  const rows = [item, { name: "Garage", entity_ids: [] }];
  assert.equal(filterRows(rows, ""), rows);
  assert.deepEqual(filterRows(rows, "gar"), [rows[1]]);
  assert.deepEqual(filterRows(null, "x"), []);
});

test("HA's integration names come from its translations, looked up once per domain", () => {
  const localize = mock.fn((key) => (key === "component.zha.title" ? "Zigbee Home Automation" : ""));
  const lookup = integrationNames({ localize });
  assert.equal(lookup("zha"), "Zigbee Home Automation");
  assert.equal(lookup("zha"), "Zigbee Home Automation");
  assert.equal(lookup("hue"), null);
  assert.equal(localize.mock.callCount(), 2);
  assert.equal(integrationNames({})("zha"), null);
  const broken = integrationNames({ localize: mock.fn(() => { throw new Error("no"); }) });
  assert.equal(broken("zha"), null);
});

// --- excludedView ---------------------------------------------------------------------------------------------------

test("921 rows: the search finds a row beyond the first page; the chips keep their counts", () => {
  const snapshot = bigSnapshot();
  const plain = excludedView(snapshot, EN, {}, settings);
  assert.equal(names(plain).length, PAGE_SIZE);
  assert.ok(!names(plain).includes("Basement freezer"));
  const found = excludedView(snapshot, EN, { query: "BASEMENT" }, settings);
  assert.deepEqual(names(found), ["Basement freezer"]);
  assert.equal(found.found, 1);
  assert.equal(found.noMatch, false);
  assert.equal(found.more, 0);
  assert.deepEqual(found.filters.map((item) => [item.id, item.count]), plain.filters.map((item) => [item.id, item.count]));
  assert.deepEqual(found.filters.map((item) => [item.id, item.count]), [
    ["all", 921], ["label", 850], ["pattern", 50], ["disabled", 21],
  ]);
  // Device and integration of the hidden row find it too.
  assert.deepEqual(names(excludedView(snapshot, EN, { query: "freezer plug" }, settings)), ["Basement freezer"]);
  assert.deepEqual(names(excludedView(snapshot, EN, { query: "tplink" }, settings)), ["Basement freezer"]);
  assert.deepEqual(names(excludedView(snapshot, EN, { query: "tp-link" }, settings, (d) => (d === "tplink" ? "TP-Link" : null))),
    ["Basement freezer"]);
});

test("the search and the filter chip combine; each section keeps its order", () => {
  const snapshot = bigSnapshot();
  const all = excludedView(snapshot, EN, { query: "freezer" }, settings);
  assert.deepEqual(all.sections.map((section) => [section.id, section.rows.map((item) => item.name)]), [
    ["label", ["Basement freezer"]],
    ["pattern", ["Garage freezer power"]],
    ["disabled", ["Disabled 3"]],
  ]);
  const patterns = excludedView(snapshot, EN, { query: "freezer", filter: "pattern" }, settings);
  assert.deepEqual(names(patterns), ["Garage freezer power"]);
  assert.equal(patterns.filters.find((item) => item.on).count, 50); // the chip still counts every pattern row
  const disabled = excludedView(snapshot, EN, { query: "basement", filter: "disabled" }, settings);
  assert.deepEqual(disabled.sections, []);
  assert.equal(disabled.noMatch, true);
  assert.equal(disabled.beyond, null);
});

test("the paging counts the hits, not the whole list", () => {
  const snapshot = bigSnapshot();
  const first = excludedView(snapshot, EN, { query: "node" }, settings);
  // 849 label rows named "Node …" plus 49 pattern rows named "Pattern node …".
  assert.equal(first.found, 898);
  assert.equal(names(first).length, PAGE_SIZE);
  assert.equal(first.more, PAGE_SIZE);
  const last = excludedView(snapshot, EN, { query: "pattern node", shown: 100 }, settings);
  assert.equal(names(last).length, 49);
  assert.equal(last.more, 0);
  const second = excludedView(snapshot, EN, { query: "node", filter: "pattern", shown: 100 }, settings);
  assert.equal(names(second).length, 49);
});

test("nothing found: noMatch, no rows; an empty query lists as before", () => {
  const snapshot = bigSnapshot();
  const none = excludedView(snapshot, EN, { query: "no such thing" }, settings);
  assert.deepEqual([none.noMatch, none.sections.length, none.more, none.empty], [true, 0, 0, false]);
  const blank = excludedView(snapshot, EN, { query: "  " }, settings);
  assert.equal(blank.noMatch, false);
  assert.equal(names(blank).length, PAGE_SIZE);
  // A filter whose rows are all beyond the snapshot's limit keeps its own sentence, search or not.
  const capped = { exclusions: { counts: { label: 5, pattern: 3 }, items: [row(1)], truncated: true } };
  const beyond = excludedView(capped, EN, { filter: "pattern", query: "x" }, settings);
  assert.equal(beyond.noMatch, false);
  assert.equal(beyond.beyond, format(EN, "panel_excluded_filter_beyond", { count: 3, shown: 1 }));
});

test("the snapshot's own rows are searchable by device and integration", () => {
  const find = (query) => names(excludedView(allKinds, EN, { query }, settings));
  assert.deepEqual(find("labelled device"), ["sensor.on_labelled_device"]);
  assert.deepEqual(find("other_platform"), ["Old cloud"]);
  assert.deepEqual(find("old hub"), ["Old Hub"]);
  assert.deepEqual(find("sensor.old_hub_two"), ["Old Hub"]);
  assert.deepEqual(find("hassio"), ["update.home_assistant_core_update"]);
});

// --- The page ------------------------------------------------------------------------------------------------------

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.className = "";
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this._text = "";
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  append(...nodes) {
    for (const node of nodes) this.children.push(typeof node === "string" ? Object.assign(new Node("#text"), { _text: node }) : node);
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }

  dispatch(type) {
    for (const listener of this.listeners[type] ?? []) listener({ type });
  }
}

function walk(root, test, found = []) {
  if (test(root)) found.push(root);
  for (const child of root.children) walk(child, test, found);
  return found;
}

function renderPage(snapshot, state = {}) {
  const redraw = mock.fn();
  const ctx = {
    snapshot, state, texts: EN, redraw, entry: { entry_id: "e1" }, hass: { localize: mock.fn(() => "") },
    t: (key, values) => format(EN, key, values), href: (page) => `/haghs/${page}`,
    link: (_icon, href, label) => Object.assign(new Node("a"), { href, _text: label }),
    call: mock.fn(), refresh: mock.fn(),
  };
  return { ctx, redraw };
}

test("the Excluded page: a search field that redraws only the list; the chips and their counts stay", async () => {
  const original = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => Object.assign(new Node("#text"), { _text: String(text) }),
  };
  try {
    const { render } = await import("../../custom_components/haghs/panel/frontend/pages/excluded.js");
    const { ctx, redraw } = renderPage(bigSnapshot());
    const page = render(ctx);
    const [field] = walk(page, (node) => node.tagName === "INPUT");
    assert.equal(field.className, "search");
    assert.equal(field.type, "search");
    assert.equal(field.placeholder, EN.panel_excluded_search);
    assert.equal(field.attributes["aria-label"], EN.panel_excluded_search);
    assert.equal(field.dataset.focusKey, "excluded-search");
    const items = () => walk(page, (node) => node.tagName === "LI");
    const chips = () => walk(page, (node) => node.dataset.focusKey?.startsWith("filter-")).map((node) => node.textContent);
    const before = chips();
    assert.equal(items().length, PAGE_SIZE);

    field.value = "freezer";
    field.dispatch("input");
    assert.equal(ctx.state.query, "freezer");
    assert.deepEqual(items().map((item) => item.textContent.split("sensor.")[0]), [
      "Basement freezer", "Garage freezer power", "Disabled 3",
    ]);
    assert.deepEqual(chips(), before);
    assert.equal(redraw.mock.callCount(), 0); // the field stays: no redraw of the page

    field.value = "nothing like this";
    field.dispatch("input");
    assert.equal(items().length, 0);
    assert.ok(walk(page, (node) => node.className === "clear" && node.textContent === EN.panel_no_match).length === 1);

    // A chip keeps the query; the redraw draws the field with it.
    field.value = "freezer";
    field.dispatch("input");
    walk(page, (node) => node.dataset.focusKey === "filter-pattern")[0].dispatch("click");
    assert.equal(redraw.mock.callCount(), 1);
    assert.deepEqual([ctx.state.filter, ctx.state.query], ["pattern", "freezer"]);
    const again = render(ctx);
    assert.equal(walk(again, (node) => node.tagName === "INPUT")[0].value, "freezer");
    assert.equal(walk(again, (node) => node.tagName === "LI").length, 1);
  } finally {
    globalThis.document = original;
  }
});
