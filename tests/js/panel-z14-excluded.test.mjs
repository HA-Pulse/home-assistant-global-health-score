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
import { ICONS, el, entityIdItem } from "../../custom_components/haghs/panel/frontend/dom.js";
import { listRow } from "../../custom_components/haghs/panel/frontend/list-pages.js";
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

const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;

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
    "rows of the same reason move together");
  const byKind = (kind) => rows.find((row) => row.row.kind === kind);
  assert.deepEqual([byKind("disabled_entity").entityId, byKind("disabled_entity").detail],
    [byKind("disabled_entity").row.entity_id, null]);
  assert.deepEqual([byKind("disabled_device").entityId, byKind("disabled_device").detail], [null, "2 entities"]);
  assert.deepEqual([byKind("ignored_integration_entry").entityId, byKind("ignored_integration_entry").detail],
    [null, EN.panel_excluded_integration_entry]);
});

test("rows of one reason under one heading outside their card; each row name and device in two lines", async () => {
  await loadHooks();
  const items = [
    label("sensor.freezer", { name: "Freezer", device_name: "Freezer plug" }),
    label("sensor.lost", { name: "Lost", device_name: null, would_count: false }),
    label("sensor.attic", { name: "Attic", via: "area", undo: { kind: "link", path: "/config/areas/area/attic" } }),
    label("sensor.cellar", { name: "Cellar", device_name: "Cellar hub" }),
  ];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    const headings = byClass(page, "xgroup");
    // The heading names where it was set, without a count (owner design), and is no part of a card.
    assert.deepEqual(headings.map((node) => [node.tagName, node.textContent]), [
      // Review of #322 (round 3): h2 under the page's h1, like the other lists' headings.
      ["H2", "label Ignore on the entity · in Home Assistant"],
      ["H2", "label Ignore on the area"],
    ]);
    const list = byClass(page, "xlist")[0];
    assert.deepEqual(list.children.map((node) => node.className), ["xgroup", "card xcard", "xgroup", "card xcard"]);
    const cards = byClass(page, "xcard");
    assert.deepEqual(cards.map((card) => byClass(card, "xrow").map((row) => textOf(row, "name"))),
      [["Freezer", "Lost", "Cellar"], ["Attic"]]);
    assert.equal(byClass(page, "xcount").length, 0);
    const rows = byClass(page, "xrow");
    for (const row of rows) {
      const text = byClass(row, "txt")[0];
      // The name line and the detail line, the chip line only where the row would count; no entity ID, no reason.
      const wouldCount = textOf(row, "name") !== "Lost";
      assert.deepEqual(text.children.map((node) => node.className.split(" ")[0]),
        wouldCount ? ["nm", "meta", "badges"] : ["nm", "meta"]);
      assert.ok(!text.textContent.includes("label Ignore"));
      assert.ok(!text.textContent.includes("sensor."));
    }
    assert.equal(textOf(rows[0], "meta"), "Freezer plug");
    assert.equal(textOf(rows[1], "meta"), EN.panel_group_no_device);
  });
  resetRowHooks();
});

test("Undo and Enable are icon buttons, named with the entity ID, the label as tooltip; 44 px round hit area", async () => {
  await loadHooks();
  const items = [
    label("sensor.freezer"),
    { ...label("sensor.off"), kind: "disabled_entity", via: null, label_id: null, undo: { kind: "enable_entity" } },
  ];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    const buttons = byClass(page, "icon-act");
    assert.equal(buttons.length, 2);
    for (const [button, text, entityId] of [[buttons[0], EN.panel_action_undo, "sensor.freezer"],
      [buttons[1], EN.panel_action_enable, "sensor.off"]]) {
      assert.equal(button.tagName, "BUTTON");
      assert.equal(button.type, "button");
      assert.equal(button.getAttribute("aria-label"), `${text}: ${entityId}`);
      assert.equal(button.title, text);
      assert.equal(textOf(button, "sr-only"), text, "the text stays for screen readers, hidden");
      const [svg] = byTag(button, "svg");
      assert.equal(svg.getAttribute("aria-hidden"), "true");
      // Code review of 9c779a3: Undo keeps the arrow back, Enable draws its own icon (an eye).
      assert.equal(byTag(svg, "path")[0].getAttribute("d"), entityId === "sensor.off" ? ICONS.eye : ICONS.undo);
    }
  });
  const rule = /\n\.icon-act \{([^}]*)\}/.exec(DISPLAY_STYLES)[1].replace(/\s+/g, " ");
  assert.match(rule, /width: 44px; height: 44px;/);
  assert.match(rule, /border-radius: 50%;/);
  assert.match(DISPLAY_STYLES, /\.icon-act:hover:not\(:disabled\), \.icon-act:focus-visible \{/);
  resetRowHooks();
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


test("the note reads 'counts as a zombie otherwise' (pending update for an update entity) in every language", () => {
  assert.equal(EN.panel_chip_would_count, "counts as a zombie otherwise");
  assert.equal(EN.panel_chip_would_count_update, "counts as a pending update otherwise");
  assert.equal(STRINGS.panel_chip_would_count, EN.panel_chip_would_count);
  assert.equal(LANGUAGES.de.panel_chip_would_count, "zählt sonst als Zombie");
  assert.equal(LANGUAGES.de.panel_chip_would_count_update, "zählt sonst als ausstehendes Update");
  assert.equal(LANGUAGES.de.panel_action_copy_id, "Entitäts-ID kopieren");
  for (const language of ["en", "ja", "pt-BR"]) {
    assert.equal(LANGUAGES[language].panel_chip_would_count, EN.panel_chip_would_count, language);
    assert.equal(LANGUAGES[language].panel_action_copy_id, "Copy entity ID", language);
  }
  // Shorter than before in both maintained languages.
  assert.ok(LANGUAGES.de.panel_chip_would_count.length < "würde als Zombie zählen".length);
});

test("'counts as a zombie otherwise' is an amber outlined chip on its own line, only on rows that would count", async () => {
  await loadHooks();
  const items = [
    label("sensor.a", { device_name: "Plug" }),
    label("sensor.b", { device_name: null }),
    label("sensor.c", { device_name: "Lamp", would_count: false }),
  ];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot(items), {}));
    const rows = byClass(page, "xrow");
    assert.deepEqual(rows.map((row) => textOf(row, "meta")), ["Plug", EN.panel_group_no_device, "Lamp"]);
    for (const row of rows.slice(0, 2)) {
      assert.equal(byClass(byClass(row, "meta")[0], "chip").length, 0, "not inline in the details");
      const [badges] = byClass(row, "badges");
      assert.deepEqual(badges.children.map((node) => [node.className, node.textContent]),
        [["chip warn", EN.panel_chip_would_count]]);
    }
    assert.equal(byClass(rows[2], "badges").length, 0);
    assert.equal(byClass(rows[2], "chip").length, 0);
  });
  resetRowHooks();
  // The warning text colour on the card colour, outlined in it; in the sans font of the row.
  assert.match(DISPLAY_STYLES,
    /\n\.chip\.warn \{ color: var\(--hg-warn-fg\); background: var\(--hg-card\); border-color: var\(--hg-warn-fg\); \}/);
  assert.match(DISPLAY_STYLES, /\n\.badges \.chip\.warn \{ font-family: inherit; font-size: 12\.5px; padding: 2px 10px; \}/);
  assert.match(DISPLAY_STYLES, /\n\.txt\.item \.badges \{ display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; \}/);
  // On a phone the details line stays one line, cut with an ellipsis.
  assert.match(DISPLAY_STYLES, new RegExp(":host\\(\\.narrow\\) \\.zrow \\.txt\\.item \\.meta, :host\\(\\.narrow\\) "
    + "\\.xrow \\.txt\\.item \\.meta \\{ white-space: nowrap; overflow: hidden;\\s+text-overflow: ellipsis; \\}"));
  assert.doesNotMatch(DISPLAY_STYLES, /\.chip\.inline/);
  assert.doesNotMatch(DISPLAY_STYLES, /\.hint\.warn/);
});

test("on a phone the details take at most half the line, a label keeps the rest: details, separator, label", async () => {
  await withDom(async () => {
    const ctx = { t: (key) => EN[key] ?? key };
    // The Zombies row's "can be deleted" is such a label (listRow's tags).
    const row = listRow(ctx, { name: "A", details: ["Living room ceiling light controller"],
      tags: [el("span", "hint", EN.panel_chip_removable)] });
    const meta = byClass(row, "meta")[0];
    assert.equal(meta.className, "meta tagged");
    assert.deepEqual(meta.children.map((node) => [node.className, node.textContent]), [
      ["det", "Living room ceiling light controller"], ["msep", " · "], ["hint", EN.panel_chip_removable],
    ]);
  });
  for (const pattern of [
    /:host\(\.narrow\) \.txt\.item \.meta\.tagged \{ display: flex; align-items: baseline; \}/,
    /:host\(\.narrow\) \.txt\.item \.meta\.tagged > \.det \{ flex: 0 1 auto; min-width: 0; max-width: 50%; overflow: hidden;\s+text-overflow: ellipsis; \}/,
    /:host\(\.narrow\) \.txt\.item \.meta\.tagged > \.msep \{ flex: none; white-space: pre; \}/,
    /:host\(\.narrow\) \.txt\.item \.meta\.tagged > \.hint \{ flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/,
  ]) assert.match(DISPLAY_STYLES, pattern);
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
