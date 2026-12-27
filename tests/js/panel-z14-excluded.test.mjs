// node --test: Z-20261214-14 point 2 (b5), the Excluded page, in the owner design of 2026-12-14. Per row name and
// device; where it was set once as the heading of its rows, outside their card (one card per reason); Undo and
// Enable as an icon button (44 px hit area, aria-label with the entity ID; Undo an arrow back, Enable an eye); the
// entity ID is the row's tooltip and in its ⋯ menu ("Copy entity ID", code review of 9c779a3); "counts as a zombie
// otherwise" as a chip on a line of its own, only where a row would count.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";

import { excludedView, originGroups } from "../../custom_components/haghs/panel/frontend/excluded-model.js";
import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { entityIdItem } from "../../custom_components/haghs/panel/frontend/dom.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { rowMenu } from "../../custom_components/haghs/panel/frontend/view-menu.js";
import { settle } from "./actions-support.mjs";
import { byClass, byTag, pageCtx, withDom } from "./panel-q8-fixtures.mjs";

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

const textOf = (node, className) => byClass(node, className)[0]?.textContent;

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
  assert.deepEqual(labels.groups.map((group) => group.rows.length), [4]);
  assert.notDeepEqual(labels.rows.map((row) => row.row), all.exclusions.items.filter((item) => item.kind === "label"),
    "rows of the same reason move points once this group is solved");
  const byKind = (kind) => rows.find((row) => row.row.kind === kind);
  assert.deepEqual([byKind("disabled_entity").entityId, byKind("disabled_entity").detail],
    [byKind("disabled_entity").row.entity_id, null]);
  assert.deepEqual([byKind("disabled_device").entityId, byKind("disabled_device").detail], [null, "2 entries"]);
  assert.deepEqual([byKind("ignored_integration_entry").entityId, byKind("ignored_integration_entry").detail],
    [null, EN.panel_excluded_integration_entry]);
});

test("⋯ with Copy entity ID on the Excluded rows, the entity ID also the row's tooltip; none on a whole area", async () => {
  await loadHooks();
  const items = [
    label("sensor.freezer", { name: "Freezer" }),
    label("sensor.attic", { name: "Attic", via: "area", undo: { kind: "link", path: "/config/areas/area/attic" } }),
  ];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    // Code review of 9c779a3: every row of one entity has ⋯ with "Copy entity ID" (a tooltip alone is out of reach on
    // touch), after its Undo or link.
    assert.equal(byClass(page, "row-menu").length, 1);
    assert.equal(byClass(page, "dots").length, 1);
    assert.equal(byClass(page, "eid-item").length, 1);
    const rows = byClass(page, "xrow");
    assert.deepEqual(rows.map((row) => row.title ?? ""), ["", "sensor.freezer"]);
    assert.deepEqual(rows.map((row) => byClass(row, "acts")[0].children.length), [1, 2]);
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

test("one entity with the same label on itself and on its device: two rows, two undo focus keys", async () => {
  await loadHooks();
  const items = [label("sensor.x"), label("sensor.x", { via: "device", undo: { kind: "link", path: "/config/devices/device/d1" } })];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    const rows = byClass(page, "xrow");
    const keys = rows.map((row) => byClass(row, "acts")[0].children[0].dataset.focusKey);
    assert.deepEqual(keys, ["undo-label-Plug", "unignore-sensor.x"]);
    assert.deepEqual(rows.map((row) => row.title ?? ""), ["", "sensor.x"]);
  });
  resetRowHooks();
});

test("one list per label: whole devices and areas as one row each, four or more entries of a device under one that opens", async () => {
  await loadHooks();
  const link = (path) => ({ kind: "link", path });
  const items = [
    ...["CPU", "Swap", "Fan"].map((name) => label(`sensor.monitor_${name.toLowerCase()}`, {
      name: `System Monitor ${name}`, device_name: "System Monitor", via: "device", target_id: "d1",
      would_count: name === "Fan", undo: link("/config/devices/device/d1"),
    })),
    label("light.attic", { name: "Attic lamp", via: "area", target_id: "attic", would_count: false, undo: link("/config/areas/area/attic") }),
    ...["media_player.tab", "notify.tab"].map((id) => label(id, { name: "Galaxy Tab", device_name: "Galaxy Tab" })),
    ...["Battery", "Brightness"].map((name) => label(`sensor.tab_${name}`, { name: `Galaxy Tab ${name}`, device_name: "Galaxy Tab" })),
    label("sensor.door", { name: "Door", device_name: "Door" }),
  ];
  await withDom(async () => {
    const ctx = pageCtx(snapshot(items), {});
    ctx.hass = { ...ctx.hass, areas: { attic: { name: "Attic" } }, devices: { d1: { name: "Monitor", name_by_user: "My Pi" } } };
    let page = renderExcluded(ctx);
    assert.deepEqual(byTag(page, "h2").map((node) => node.textContent), ["Label “Ignore”"]);
    const said = () => byClass(page, "xrow").map((row) => [textOf(row, "nm"), byClass(row, "meta")[0]?.textContent ?? ""]);
    const wholes = [["Attic", "Whole area, 1 entry"], ["My Pi", "Whole device, 3 entries · 1 counts as missing otherwise"]];
    assert.deepEqual(said().slice(0, 2), wholes);
    // Closed, the entries of the tablet are one row; a tap opens them, without the device's name on every one.
    const fold = byClass(page, "ghead");
    assert.deepEqual(fold.map((node) => [byTag(node, "b")[0].textContent, byClass(node, "sub")[0].textContent]), [["Galaxy Tab", "4 entries · 4 count as missing otherwise"]]);
    assert.equal(fold[0].getAttribute("aria-expanded"), "false");
    assert.equal(said().length, 3);
    fold[0].dispatch("click");
    page = renderExcluded(ctx);
    assert.equal(byClass(page, "ghead")[0].getAttribute("aria-expanded"), "true");
    const names = said().map(([name]) => name);
    assert.ok(names.includes("Battery") && names.includes("Brightness"), names.join());
    assert.ok(!names.includes("Galaxy Tab"), "two entries named like their device say what they are instead");
    // A search shows what it found, also inside a closed device or a whole one.
    ctx.state.open = {};
    ctx.state.query = "swap";
    page = renderExcluded(ctx);
    assert.deepEqual(said(), [["My Pi", "Whole device, 3 entries · 1 counts as missing otherwise"]]);
    ctx.state.query = "bright";
    page = renderExcluded(ctx);
    assert.deepEqual(said().map(([name]) => name), ["Galaxy Tab Brightness"]);
  });
  resetRowHooks();
});

test("what undoing would cost is said in the warning colour: on the row, on a whole device, on a closed device; never on a pause", async () => {
  await loadHooks();
  const said = async (items) => withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    return byClass(page, "otherwise").map((node) => node.textContent);
  });
  const whole = (id, fields) => label(id, { via: "device", target_id: "d1", ...fields });
  const plug = (n, fields) => label(`sensor.p${n}`, { name: `Plug ${n}`, ...fields });
  assert.deepEqual(await said([label("sensor.a")]), ["counts as missing otherwise"]);
  assert.deepEqual(await said([label("update.a")]), ["counts as a pending update otherwise"]);
  assert.deepEqual(await said([label("sensor.a", { would_count: false })]), []);
  assert.deepEqual(await said([whole("sensor.a", {})]), ["counts as missing otherwise"]);
  assert.deepEqual(await said([whole("sensor.a", {}), whole("sensor.b", {}), whole("sensor.c", { would_count: false })]),
    ["2 count as missing otherwise"]);
  assert.deepEqual(await said([whole("update.a", {}), whole("sensor.b", { would_count: false })]),
    ["counts as a pending update otherwise"]);
  assert.deepEqual(await said([label("update.p"), plug(1, { would_count: false }), plug(2, { would_count: false }), plug(3, { would_count: false })]),
    ["counts as a pending update otherwise"]);
  assert.deepEqual(await said([1, 2, 3, 4].map((n) => plug(n, { would_count: false }))), []);
  assert.deepEqual(await said([plug(1), plug(2, { would_count: false }), plug(3, { would_count: false }), plug(4, { would_count: false })]),
    ["1 counts as missing otherwise"]);
  assert.deepEqual(await said([label("sensor.a", { kind: "paused", via: null, entity_id: null, name: "Tablet", entity_ids: ["sensor.a", "sensor.b"],
    undo: { kind: "resume", pause: "device", target: "d1" } })]), []);
  assert.match(DISPLAY_STYLES, /\.otherwise \{ color: var\(--hg-warn-fg\); \}/);
  assert.equal(LANGUAGES.de.panel_chip_would_count, "zählt sonst als fehlend");
  resetRowHooks();
});

test("every ignore label has its own filter by name, also one of your own; a single one is named as well", () => {
  const own = [label("sensor.a"), label("sensor.b"), label("sensor.c", { label_id: "holiday", label_name: "Holiday" })];
  const view = (items, filter) => excludedView(snapshot(items), EN, { filter }, () => null);
  assert.deepEqual(view(own).filters.map((item) => [item.id, item.label, item.count]),
    [["all", "All", 3], ["label:ignore", "Label “Ignore”", 2], ["label:holiday", "Label “Holiday”", 1]]);
  const holiday = view(own, "label:holiday");
  assert.deepEqual(holiday.matching.map((row) => row.entity_id), ["sensor.c"]);
  assert.equal(holiday.filter, "label:holiday");
  assert.deepEqual(view(own.slice(0, 2)).filters.at(-1), { id: "label", label: "Label “Ignore”", count: 2, on: false });
  assert.equal(view(own.slice(0, 2), "label:holiday").filter, "all", "gone with its last entry");
});

test("no longer needed (v2.7): a line leads to the exclusions that can go, one row each, a pattern too", async () => {
  await loadHooks();
  const quiet = { unneeded: true, would_count: false };
  const pattern = (id, glob, fields = {}) => label(id, {
    kind: "pattern", via: null, label_id: null, label_name: null, pattern: glob, undo: { kind: "options", key: "ignore_patterns" }, ...fields,
  });
  const pi = { via: "device", target_id: "pi", device_name: "My Pi", undo: { kind: "link", path: "/config/devices/device/pi" } };
  const items = [
    pattern("sensor.none", "sensor.gone_*", { ...quiet, entity_id: null, entity_ids: [], name: "sensor.gone_*", device_name: null, integration: null }),
    pattern("sensor.old_1", "sensor.old_*", quiet), pattern("sensor.old_2", "sensor.old_*", quiet),
    pattern("sensor.still", "sensor.still*"),
    label("sensor.lamp", { ...quiet, name: "Lamp" }), label("sensor.needed"),
    label("sensor.pi_a", { ...quiet, ...pi }),
    label("sensor.pi_b", { ...quiet, ...pi }),
  ];
  const data = snapshot(items);
  data.exclusions.unneeded = { count: 4, days: 30 };
  await withDom(async () => {
    const ctx = pageCtx(data, {});
    let page = renderExcluded(ctx);
    assert.equal(textOf(page, "tidy"), "You no longer need 4 of these exclusions. Show them");
    byTag(byClass(page, "tidy")[0], "button")[0].dispatch("click");
    page = renderExcluded(ctx);
    assert.match(textOf(page, "tidy"), /^For 30 days nothing here would have counted without its exclusion\./);
    assert.deepEqual(byClass(page, "filter-toggle").map((node) => byTag(node, "span")[0].textContent), ["No longer needed"]);
    const view = excludedView(data, EN, { filter: "unneeded" }, () => "/haghs/settings", () => null, () => "My Pi");
    assert.deepEqual(view.sections.flatMap((part) => part.groups.map((group) => [
      group.origin, group.rows.map((row) => [row.name, row.detail, row.undo.kind]),
    ])), [
      ["Label “Ignore”", [["My Pi", "Whole device, 2 entries", "link"], ["Lamp", null, "button"]]],
      ["Pattern", [["sensor.gone_*", "Pattern, matches nothing any more", "link"], ["sensor.old_*", "Pattern, 2 entries", "link"]]],
    ]);
  });
  const every = excludedView(data, EN, {}, () => null);
  assert.deepEqual(every.filters.slice(0, 2).map((item) => [item.id, item.count]), [["all", 8], ["unneeded", 4]]);
  assert.equal(excludedView(snapshot(items), EN, { filter: "unneeded" }, () => null).filter, "all", "gone with the last one");
  resetRowHooks();
});
