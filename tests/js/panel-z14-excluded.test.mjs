// node --test: Z-20261214-14 point 2 (b5), the Excluded page, in the owner design of 2026-12-14. Per row name and
// device; where it was set once as the heading of its rows, outside their card (one card per reason); Undo and
// Enable as an icon button (44 px hit area, aria-label with the entity ID; Undo an arrow back, Enable an eye); the
// entity ID is the row's tooltip and in its ⋯ menu ("Copy entity ID", code review of 9c779a3); "counts as a zombie
// otherwise" as a chip on a line of its own, only where a row would count.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";

import { originGroups, excludedView } from "../../custom_components/haghs/panel/frontend/displays.js";
import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { entityIdItem } from "../../custom_components/haghs/panel/frontend/dom.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { rowMenu } from "../../custom_components/haghs/panel/frontend/view-menu.js";
import { settle } from "./actions-support.mjs";
import { byClass, pageCtx, withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));
const STRINGS = read("../../custom_components/haghs/strings.json").common;

async function loadHooks() {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
}

const label = (entityId, fields = {}) => ({
  kind: "label", via: "entity", entity_id: entityId, entity_ids: [entityId], name: entityId.split(".")[1],
  label_id: "ignore", label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: true,
  set_by: "home_assistant", undo: { kind: "remove_label", label_id: "ignore" }, device_name: "Plug",
  integration: "zha", ...fields,
});

function snapshot(items) {
  const counts = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return { actions_enabled: { unignore: true, enable: true }, exclusions: { counts, items, truncated: false } };
}

test("originGroups: one group per reason, in the order its first row comes, rows in their order", () => {
  const rows = [{ origin: "a", n: 1 }, { origin: "b", n: 2 }, { origin: "a", n: 3 }];
  assert.deepEqual(originGroups(rows), [
    { origin: "a", rows: [rows[0], rows[2]] },
    { origin: "b", rows: [rows[1]] },
  ]);
  assert.deepEqual(originGroups([]), []);
});

test("excludedView: each section has its reason groups; a row's entity ID for ⋯, a count or kind as its detail", () => {
  const all = read("../fixtures/panel/exclusions-all-kinds.json");
  const view = excludedView(all, EN, {}, () => "/haghs/settings");
  for (const section of view.sections) {
    assert.deepEqual(section.groups.flatMap((group) => group.rows), section.rows, section.id);
    for (const group of section.groups) assert.ok(group.rows.every((row) => row.origin === group.origin));
  }
  const rows = view.sections.flatMap((section) => section.rows);
  // The selection's display order (Shift+click ranges) is the order under the headings.
  assert.deepEqual(view.matching, rows.map((row) => row.row));
  const labels = view.sections.find((section) => section.id === "label");
  assert.deepEqual(labels.groups.map((group) => group.rows.length), [1, 2, 1]);
  assert.notDeepEqual(labels.rows.map((row) => row.row), all.exclusions.items.filter((item) => item.kind === "label"),
    "rows of the same reason move points once this group is solved");
  const byKind = (kind) => rows.find((row) => row.row.kind === kind);
  assert.deepEqual([byKind("disabled_entity").entityId, byKind("disabled_entity").detail],
    [byKind("disabled_entity").row.entity_id, null]);
  assert.deepEqual([byKind("disabled_device").entityId, byKind("disabled_device").detail], [null, "2 entries"]);
  assert.deepEqual([byKind("ignored_integration_entry").entityId, byKind("ignored_integration_entry").detail],
    [null, EN.panel_excluded_integration_entry]);
});

test("⋯ with Copy entity ID on the Excluded rows, the entity ID also the row's tooltip; link rows too", async () => {
  await loadHooks();
  const items = [
    label("sensor.freezer", { name: "Freezer" }),
    label("sensor.attic", { name: "Attic", via: "area", undo: { kind: "link", path: "/config/areas/area/attic" } }),
  ];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    // Code review of 9c779a3: every row of one entity has ⋯ with "Copy entity ID" (a tooltip alone is out of reach on
    // touch), after its Undo or link.
    assert.equal(byClass(page, "row-menu").length, 2);
    assert.equal(byClass(page, "dots").length, 2);
    assert.equal(byClass(page, "eid-item").length, 2);
    const rows = byClass(page, "xrow");
    assert.deepEqual(rows.map((row) => row.title), ["sensor.freezer", "sensor.attic"]);
    assert.deepEqual(rows.map((row) => byClass(row, "acts")[0].children.length), [2, 2]);
  });
  resetRowHooks();
});

test("Copy entity ID: the export page's copy; copied, the menu closes with the focus on ⋯; not copied, it says so", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const setNavigator = (value) => Object.defineProperty(globalThis, "navigator", { value, configurable: true });
  try {
    await withDom(async (doc) => {
      const item = entityIdItem("Copy entity ID", "sensor.b", { focusKey: "copy-label-sensor.b-ignore", failed: "Nope" });
      assert.equal(item.tagName, "BUTTON");
      assert.equal(item.type, "button");
      assert.equal(item.dataset.focusKey, "copy-label-sensor.b-ignore");
      assert.equal(entityIdItem("Copy entity ID", "sensor.c").dataset.focusKey, "copy-sensor.c");
      // Copied: the menu that set closeMenu closes.
      const writeText = mock.fn(async () => {});
      setNavigator({ clipboard: { writeText } });
      item.closeMenu = mock.fn();
      await item.click();
      await settle();
      assert.deepEqual(writeText.mock.calls.map((call) => call.arguments), [["sensor.b"]]);
      assert.equal(item.closeMenu.mock.callCount(), 1);
      assert.equal(byClass(item, "eid-label")[0].textContent, "Copy entity ID");
      // Not copied (no Clipboard API, no copy command here): the menu stays, the entry says so, the ID stays shown.
      setNavigator({});
      item.closeMenu = mock.fn();
      assert.equal(typeof doc.execCommand, "undefined");
      await item.click();
      await settle();
      assert.equal(item.closeMenu.mock.callCount(), 0);
      assert.equal(byClass(item, "eid-label")[0].textContent, "Nope");
      assert.ok(item.classList.contains("failed"));
      assert.equal(byClass(item, "eid")[0].textContent, "sensor.b");
      // A copy that works after a failed one: the entry reads as before and the menu closes.
      setNavigator({ clipboard: { writeText } });
      await item.click();
      await settle();
      assert.equal(byClass(item, "eid-label")[0].textContent, "Copy entity ID");
      assert.equal(item.classList.contains("failed"), false);
      assert.equal(item.closeMenu.mock.callCount(), 1);
    });
  } finally {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    else delete globalThis.navigator;
  }
  // The rowMenu closes such an entry only through closeMenu, with the focus back on ⋯.
  await withDom(async () => {
    const ctx = { t: (key) => EN[key] ?? key };
    const item = entityIdItem("Copy entity ID", "sensor.d");
    const [wrap] = rowMenu(ctx, [item], "more-sensor.d");
    const dots = byClass(wrap, "dots")[0];
    dots.focus = mock.fn();
    await dots.click();
    const list = byClass(wrap, "row-menu-list")[0];
    assert.equal(list.hidden, false);
    assert.equal(typeof item.closeMenu, "function");
    item.closeMenu();
    assert.equal(list.hidden, true);
    assert.equal(dots.focus.mock.callCount(), 1);
    // A copy clicked, the menu closed and opened again before it came back: its late close leaves the new one open.
    await dots.click();
    await item.dispatch("click");
    const late = item.closeMenu;
    await dots.click(); // closed
    await dots.click(); // open again
    late();
    assert.equal(list.hidden, false);
    assert.equal(dots.focus.mock.callCount(), 1);
    await item.dispatch("click");
    item.closeMenu();
    assert.equal(list.hidden, true);
    assert.equal(dots.focus.mock.callCount(), 2);
  });
  assert.match(DISPLAY_STYLES, /\.row-menu-list \.eid-item\.failed \.eid-label \{ color: var\(--hg-warn-fg\); \}/);
  assert.equal(EN.panel_copy_failed, "Copying did not work here");
  assert.equal(LANGUAGES.de.panel_copy_failed, "Kopieren hat hier nicht geklappt");
  for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language].panel_copy_failed, EN.panel_copy_failed);
  assert.equal(STRINGS.panel_copy_failed, EN.panel_copy_failed);
});

test("one entity with the same label on itself and on its device: two rows, two undo focus keys, both with its ID", async () => {
  await loadHooks();
  const items = [label("sensor.x"), label("sensor.x", { via: "device", undo: { kind: "link", path: "/config/devices/device/d1" } })];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    const rows = byClass(page, "xrow");
    const keys = rows.map((row) => byClass(row, "acts")[0].children[0].dataset.focusKey);
    assert.deepEqual(keys, ["unignore-sensor.x", "undo-label-sensor.x"]);
    assert.deepEqual(rows.map((row) => row.title), ["sensor.x", "sensor.x"]);
  });
  resetRowHooks();
});
