// node --test: b4 (U2) the rows of the lists. A group of one entry was a plain row (no header, nothing to open) with
// its gain chip (b6, Z-20261216-03: a header like every group, the chip in it); every row shows its name, its device
// ("No device" without one), since when (relative, the exact time as tooltip; left out where the list has no time), the entity ID small below, one main action (zombies:
// Ignore; Excluded: Undo or Enable; updates: Install… where offered, else the HA link; repairs and devices: the HA
// link) and everything else in a ⋯ menu (zombies: Disable, Delete…, Open in Home Assistant; updates next to
// Install…: Open in Home Assistant). The same layout on Zombies, Excluded, repairs, updates and devices.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import * as displays from "../../custom_components/haghs/panel/frontend/displays.js";
import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { ICONS } from "../../custom_components/haghs/panel/frontend/dom.js";
import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { rowMenu, rowMenuPlacement } from "../../custom_components/haghs/panel/frontend/view-menu.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { settle } from "./actions-support.mjs";
import { FakeTarget, LayoutNode, setGlobals } from "./panel-290-fixtures.mjs";
import { group, zombie } from "./panel-q4b-fixtures.mjs";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { withDocument, zombie as q2Zombie } from "./panel-q2-fixtures.mjs";
import { byClass, byFocus, byTag, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const DAY = 86_400_000;

// P4 and P7 as the row hooks, as the shell loads them.
async function loadHooks() {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
}

function zombieSnapshot(items, groups, enabled = {}) {
  const value = snapshotOf("snapshot-sample", { bulk: false, ...enabled });
  value.zombies = { total: items.length, denominator: 100, items, groups: { device: [], area: [], ...groups } };
  return value;
}

const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;

test("relative since: the largest unit that fits, in the user's language; now, missing and broken times", () => {
  const { relativeTime } = displays;
  assert.equal(typeof relativeTime, "function");
  const now = Date.parse("2026-12-14T10:00:00Z");
  const ago = (ms, locale = "en") => relativeTime(new Date(now - ms).toISOString(), locale, now);
  assert.equal(ago(30_000), "now");
  assert.equal(ago(5 * 60_000), "5 minutes ago");
  assert.equal(ago(2 * 3_600_000), "2 hours ago");
  assert.equal(ago(DAY), "yesterday");
  assert.equal(ago(3 * DAY), "3 days ago");
  assert.equal(ago(45 * DAY), "last month");
  assert.equal(ago(400 * DAY), "last year");
  assert.equal(ago(3 * DAY, "de"), "vor 3 Tagen");
  assert.equal(ago(3 * DAY, "not a locale!"), "3 days ago");
  assert.equal(ago(-DAY), "now", "a time ahead of the clock reads as now");
  assert.equal(relativeTime(null, "en", now), null);
  assert.equal(relativeTime("not a time", "en", now), null);
});

test("a group of one (b6): its own header with name and gain chip, open; the row carries neither", async () => {
  await loadHooks();
  const items = [
    zombie("sensor.z1", "Alpha", null, { device_id: "d1", device_name: "Hall" }),
    zombie("sensor.z2", "Bravo", null, { device_id: "d1", device_name: "Hall" }),
    zombie("sensor.h1", "Charlie", null, { integration: "hue", device_id: "d2", device_name: "Garage" }),
  ];
  const hue = { ...group("hue", 1), gain: 0, blocked_by: "deduction_cap" };
  const snapshot = zombieSnapshot(items, {
    integration: [group("zha", 2), hue], device: [group("d1", 2, "Hall"), group("d2", 1, "Garage")],
  });
  await withDom(async () => {
    const page = renderZombies(pageCtx(snapshot, {}));
    const boxes = byClass(page, "group");
    assert.equal(boxes.length, 2);
    assert.equal(byClass(boxes[0], "ghead").length, 1, "the group of two keeps its header");
    // b6 (Z-20261216-03; b4/b5: a plain row without a header, the group's name and chip on the row): the group of one
    // is headed like the others and starts open.
    const single = boxes[1];
    assert.equal(byClass(page, "single").length, 0);
    const [head] = byClass(single, "ghead");
    assert.equal(byTag(head, "b")[0].textContent, "hue");
    assert.equal(head.getAttribute("aria-expanded"), "true");
    const rows = byClass(single, "zrow");
    assert.deepEqual(rows.map((node) => node.dataset.entityId), ["sensor.h1"]);
    // No group name on the row any more. b5 (Z-20261214-14): a group that gains nothing shows neither "+0" nor why.
    assert.equal(byClass(rows[0], "grp").length, 0);
    assert.equal(textOf(single, "why-zero"), null);
    assert.equal(byClass(single, "gain").length, 0);
    assert.ok(!single.textContent.includes("+0"));
    // By device: the header names the device and carries the gain chip; the row neither.
    const byDevice = renderZombies(pageCtx(snapshot, { mode: "device" }));
    const garage = byClass(byDevice, "group")[1];
    assert.equal(byTag(byClass(garage, "ghead")[0], "b")[0].textContent, "Garage");
    assert.equal(textOf(byClass(garage, "ghead")[0], "gain"), "+1");
    const [deviceRow] = byClass(garage, "zrow");
    assert.equal(byClass(deviceRow, "grp").length, 0);
    assert.equal(byClass(deviceRow, "gain").length, 0);
  });
  resetRowHooks();
});

test("a zombie row: name, device, why, since (relative, exact as tooltip); entity ID in ⋯ (b5); Ignore and ⋯ only", async () => {
  await loadHooks();
  const since = new Date(Date.now() - 3 * DAY - 60_000).toISOString();
  const items = [
    zombie("binary_sensor.kitchen_motion", "Kitchen motion", since,
      { device_id: "d1", device_name: "Kitchen sensor", removable: true }),
    zombie("switch.plug", "Plug", null),
  ];
  const snapshot = zombieSnapshot(items, { integration: [group("zha", 2)] }, { ignore: true, disable: true });
  await withDom(async () => {
    const page = renderZombies(pageCtx(snapshot, {}));
    const [kitchen, plug] = byClass(page, "zrow");
    assert.equal(textOf(kitchen, "name"), "Kitchen motion");
    // b5 (Z-20261214-14): two lines at most, the entity ID left the row for its ⋯ menu.
    assert.equal(byClass(byClass(kitchen, "txt")[0], "eid").length, 0);
    assert.equal(textOf(kitchen, "meta"), `Kitchen sensor · ${EN.panel_reason_unavailable} · 3 days ago · ${EN.panel_chip_removable}`);
    const exact = format(EN, "panel_zombie_since", { date: displays.shortDate(since, "en", "UTC") });
    assert.equal(byClass(kitchen, "since")[0].title, exact);
    // Without a device: "No device"; without a since time the time is left out.
    assert.equal(textOf(plug, "meta"), `${EN.panel_group_no_device} · ${EN.panel_reason_unavailable}`);
    assert.equal(byClass(plug, "since").length, 0);
    // One main action and the ⋯ menu; no Disable or More button on the row itself.
    const acts = byClass(kitchen, "acts")[0];
    assert.equal(acts.children.length, 2);
    const [ignore, more] = acts.children;
    assert.equal(ignore.textContent, EN.panel_action_ignore);
    assert.equal(more.className, "hg-irr-more");
    const dots = byTag(more, "button")[0];
    assert.equal(dots.textContent, "");
    assert.equal(dots.getAttribute("aria-label"), EN.panel_action_more);
    assert.equal(dots.getAttribute("aria-haspopup"), "menu");
    assert.equal(byTag(byTag(dots, "svg")[0], "path")[0].getAttribute("d"), ICONS.dots);
    const labels = byTag(page, "button").map((node) => node.textContent);
    assert.ok(!labels.includes(EN.panel_action_disable));
    assert.ok(!labels.some((label) => label.startsWith(EN.panel_action_more)));
  });
  resetRowHooks();
});

test("the zombie ⋯ menu: Disable, Delete…, Open in Home Assistant; keyboard opens into it, Escape closes it", async () => {
  await withDocument({}, async (doc) => {
    const ctx = { t: (key, values) => format(EN, key, values), snapshot: { actions_enabled: { delete_entity: true } } };
    const item = q2Zombie({ device_id: null });
    const [wrap] = P7.zombieMoreMenu(item, ctx);
    const dots = byTag(wrap, "button")[0];
    dots.focus = mock.fn();
    await dots.click();
    assert.equal(dots.getAttribute("aria-expanded"), "true");
    const entries = byTag(wrap, "button").filter((node) => node.getAttribute("role") === "menuitem");
    // b5 (Z-20261214-14): the entity ID, out of the row, as the last entry ("Copy entity ID").
    assert.deepEqual(entries.map((node) => node.textContent),
      [EN.panel_action_disable, EN.panel_action_delete_entity, EN.panel_fix_open,
        `${EN.panel_action_copy_id}${item.entity_id}`]);
    assert.equal(entries[2].className, "", "Open in Home Assistant is no destructive entry");
    assert.equal(entries[3].className, "eid-item", "Copy entity ID is no destructive entry");
    let stopped = 0;
    await wrap.dispatch("keydown", { key: "Escape", stopPropagation: () => { stopped += 1; } });
    assert.equal(byClass(wrap, "hg-irr-menu").length, 0);
    assert.equal(dots.getAttribute("aria-expanded"), "false");
    assert.equal(dots.focus.mock.callCount(), 1, "the focus goes back to ⋯");
    assert.equal(stopped, 1);
    // Open in Home Assistant opens the entity's own dialog there.
    await dots.click();
    const open = byTag(wrap, "button").find((node) => node.textContent === EN.panel_fix_open);
    await open.click();
    assert.deepEqual(doc.events.map((event) => [event.type, event.detail]),
      [["hass-more-info", { entityId: item.entity_id }]]);
    assert.equal(byClass(wrap, "hg-irr-menu").length, 0);
  });
});

test("Excluded rows (b5): name and device, the reason as group heading, Undo as icon button, the entity ID as tooltip", async () => {
  await loadHooks();
  const row = (entityId, fields) => ({
    kind: "label", via: "entity", entity_id: entityId, entity_ids: [entityId], name: "Freezer", label_id: "ignore",
    label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: true, set_by: "home_assistant",
    undo: { kind: "remove_label", label_id: "ignore" }, device_name: "Freezer plug", integration: "zha", ...fields,
  });
  const items = [row("sensor.freezer", {}), row("sensor.lost", { name: "Lost", device_name: null, would_count: false })];
  const snapshot = { actions_enabled: { unignore: true }, exclusions: { counts: { label: 2 }, items, truncated: false } };
  await withDom(async () => {
    const page = renderExcluded(pageCtx(snapshot, {}));
    const [freezer, lost] = byClass(page, "xrow");
    assert.equal(textOf(freezer, "name"), "Freezer");
    assert.equal(byClass(byClass(freezer, "txt")[0], "eid").length, 0);
    // b5 (owner design 2026-12-14): the device on the second line, "counts as a zombie otherwise" as a chip on a line
    // of its own, only on the row that would count.
    assert.equal(textOf(freezer, "meta"), "Freezer plug");
    assert.deepEqual(byClass(freezer, "badges")[0].children.map((node) => [node.className, node.textContent]),
      [["chip warn", EN.panel_chip_would_count]]);
    assert.equal(textOf(lost, "meta"), EN.panel_group_no_device);
    assert.equal(byClass(lost, "badges").length, 0);
    // Where it was set heads both rows once.
    assert.deepEqual(byClass(page, "xgroup").map((node) => node.textContent),
      ["label Ignore on the entity · in Home Assistant"]);
    const acts = byClass(freezer, "acts")[0];
    // b5 (owner design): Undo as an icon button, then ⋯ with "Copy entity ID" (code review of 9c779a3: the ID within
    // reach on touch); the entity ID also in Undo's name and as the row's tooltip.
    assert.deepEqual(acts.children.map((node) => node.className), ["icon-act", "row-menu"]);
    assert.equal(acts.children[0].textContent, EN.panel_action_undo);
    assert.equal(acts.children[0].getAttribute("aria-label"), `${EN.panel_action_undo}: sensor.freezer`);
    assert.equal(freezer.title, "sensor.freezer");
    assert.equal(byClass(page, "dots").length, 2); // one ⋯ per row of one entity
    assert.equal(byClass(page, "hg-irr-more").length, 0);
  });
  resetRowHooks();
});

test("Excluded: a disabled device or integration entry with one entity shows no device detail, the rest as before",
  async () => {
    await loadHooks();
    const grouped = (kind, fields) => ({
      kind, via: null, entity_ids: [fields.entity_id], label_id: null, label_name: null, pattern: null, helper: null,
      would_count: false, set_by: "home_assistant", integration: "test_platform", ...fields,
    });
    const items = [
      grouped("disabled_device", {
        entity_id: "sensor.old_hub_one", name: "Old Hub", device_name: "Old Hub", target_id: "device_old_hub",
        undo: { kind: "link", path: "/config/devices/device/device_old_hub" },
      }),
      grouped("disabled_config_entry", {
        entity_id: "sensor.on_disabled_entry", name: "Disabled hub", device_name: null, target_id: "disabled_entry",
        undo: { kind: "link", path: "/config/integrations/integration/test_platform" },
      }),
    ];
    const counts = { disabled_device: 1, disabled_config_entry: 1 };
    const snapshot = { actions_enabled: { unignore: true }, exclusions: { counts, items, truncated: false } };
    await withDom(async () => {
      const page = renderExcluded(pageCtx(snapshot, {}));
      const [device, entry] = byClass(page, "xrow");
      assert.deepEqual([device.dataset.kind, entry.dataset.kind], ["disabled_device", "disabled_config_entry"]);
      assert.equal(textOf(device, "name"), "Old Hub");
      // b5 (Z-20261214-14): the reason heads the group, the count of entities is the row's detail.
      assert.equal(textOf(device, "meta"), EN.panel_entities_one);
      assert.equal(textOf(device, "eid"), null);
      assert.deepEqual(byClass(device, "acts")[0].children.map((node) => [node.textContent, node.href]),
        [[EN.panel_undo_open_device, "/config/devices/device/device_old_hub"]]);
      assert.equal(textOf(entry, "name"), "Disabled hub");
      assert.equal(textOf(entry, "meta"), EN.panel_entities_one);
      assert.equal(textOf(entry, "eid"), null);
      assert.deepEqual(byClass(page, "xgroup").map((node) => node.textContent),
        [EN.panel_origin_disabled_device, EN.panel_origin_disabled_config_entry]);
      assert.deepEqual(byClass(entry, "acts")[0].children.map((node) => [node.textContent, node.href]),
        [[EN.panel_undo_open_integration, "/config/integrations/integration/test_platform"]]);
      assert.ok(!page.textContent.includes(EN.panel_group_no_device), "no \"No device\" on these rows");
    });
    resetRowHooks();
  });

test("repairs and devices: name and details, Open in Home Assistant as the one action", async () => {
  await withDom(async () => {
    const repairs = renderRepairs(listCtx(q4cSnapshot()));
    const [first] = byClass(repairs, "lrow");
    assert.equal(textOf(first, "name"), "hue: bridge_offline");
    assert.equal(textOf(first, "meta"), "hue · Critical");
    assert.equal(byClass(first, "eid").length, 0, "a repair has no entity ID");
    const [link] = byClass(first, "acts")[0].children;
    assert.deepEqual([link.tagName, link.textContent, link.href, link.dataset.focusKey],
      ["A", EN.panel_fix_open, "/config/repairs", "item-hue/bridge_offline"]);
    const devices = renderDevices(listCtx(q4cSnapshot()));
    const [plug, lamp] = byClass(devices, "lrow");
    assert.equal(textOf(plug, "name"), "Smart Plug");
    assert.equal(textOf(plug, "meta"), "Kitchen");
    assert.equal(byClass(lamp, "meta").length, 0, "no area: no detail line");
    assert.deepEqual(byClass(plug, "acts")[0].children.map((node) => [node.textContent, node.href]),
      [[EN.panel_fix_open, "/config/devices/device/dev_plug"]]);
  });
});

test("updates: entity ID in ⋯ (b5); Install… with ⋯ (Open in Home Assistant), else the HA link and ⋯ with the ID", async () => {
  await loadP7();
  await withDom(async (doc) => {
    const two = q4cSnapshot({ updates: [update("update.a"), update("update.b", { installable: false }), update("update.c")] });
    const page = renderUpdates(listCtx(two));
    const [a, b] = byClass(page, "lrow");
    assert.equal(textOf(a, "name"), "a");
    assert.equal(textOf(a, "eid"), "update.a");
    assert.equal(textOf(a, "meta"), "1.0 → 1.1");
    const [install, menu] = byClass(a, "acts")[0].children;
    assert.equal(install.textContent, EN.panel_action_install);
    assert.equal(menu.className, "row-menu");
    const dots = byFocus(menu, "more-update.a");
    assert.equal(dots.getAttribute("aria-label"), EN.panel_action_more);
    assert.equal(dots.getAttribute("aria-haspopup"), "menu");
    assert.equal(dots.getAttribute("aria-expanded"), "false");
    const list = byClass(menu, "row-menu-list")[0];
    assert.equal(list.hidden, true);
    assert.equal(list.getAttribute("role"), "menu");
    await dots.click();
    assert.equal(list.hidden, false);
    assert.equal(dots.getAttribute("aria-expanded"), "true");
    const [entry] = list.children;
    assert.deepEqual([entry.textContent, entry.getAttribute("role"), entry.href],
      [EN.panel_fix_open, "menuitem", "update.a"]);
    assert.equal(doc.focused, entry, "the keyboard goes on in the menu");
    await menu.dispatch("keydown", { key: "Escape", stopPropagation: () => {} });
    assert.equal(list.hidden, true);
    assert.equal(dots.getAttribute("aria-expanded"), "false");
    assert.equal(doc.focused, dots);
    // Not installable: the HA link is the one action; b5: its ⋯ menu holds only "Copy entity ID".
    assert.deepEqual(byClass(b, "acts")[0].children.map((node) => [node.tagName, node.textContent]),
      [["A", EN.panel_fix_open], ["SPAN", `${EN.panel_action_copy_id}update.b`]]);
    assert.equal(byClass(b, "row-menu").length, 1);
  });
});

test("the row layout (b5): name and details one under the other on every width, at most two lines", () => {
  const rule = (css, selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `rule ${selector} exists`);
    return css.slice(start, css.indexOf("}", start) + 1).replace(/\s+/g, " ");
  };
  // b5 (Z-20261214-14): no column of details beside the name any more on wide screens (b4: "nm meta" "eid meta").
  assert.match(rule(DISPLAY_STYLES, ".txt.item"), /grid-template-areas: "nm" "meta" "eid";/);
  assert.match(rule(DISPLAY_STYLES, ":host(.narrow) .txt.item"), /grid-template-areas: "nm" "meta" "eid";/);
  const phone = DISPLAY_STYLES.slice(DISPLAY_STYLES.indexOf("@media (max-width: 480px) {"));
  assert.match(rule(phone, ".txt.item"), /grid-template-areas: "nm" "meta" "eid";/);
  // b6 (Z-20261216-03): no plain-row group of one any more (b4/b5: `.group.single .zrow` 20 px in); every zombie row
  // starts 20 px in, under its group's header.
  assert.ok(!DISPLAY_STYLES.includes(".group.single"));
  assert.match(rule(DISPLAY_STYLES, ".zrow"), /padding: 6px 8px 6px 20px;/);
});

// The listeners on the fake document and window: what is added, what is taken off again (same type and function).
function listenerLog(target) {
  const live = [];
  target.addEventListener = mock.fn((type, listener) => live.push({ type, listener }));
  target.removeEventListener = mock.fn((type, listener) => {
    const at = live.findIndex((item) => item.type === type && item.listener === listener);
    if (at >= 0) live.splice(at, 1);
  });
  return live;
}

// Runs `run(doc, docLive, winLive)` with listener logs on the fake document and on the window (globalThis).
async function withListeners(run) {
  const saved = { add: globalThis.addEventListener, remove: globalThis.removeEventListener };
  try {
    return await withDom(async (doc) => {
      const docLive = listenerLog(doc);
      const winLive = listenerLog(globalThis);
      return run(doc, docLive, winLive);
    });
  } finally {
    if (saved.add === undefined) delete globalThis.addEventListener;
    else globalThis.addEventListener = saved.add;
    if (saved.remove === undefined) delete globalThis.removeEventListener;
    else globalThis.removeEventListener = saved.remove;
  }
}

// An updates row's ⋯ (rowMenu) with one link in it, opened.
async function openRowMenu() {
  const link = Object.assign(document.createElement("a"), { href: "/config/updates", _text: EN.panel_fix_open });
  const [wrap] = rowMenu({ t: (key, values) => format(EN, key, values) }, [link], "more-update.a");
  const [button, menu] = wrap.children;
  await button.click();
  return { wrap, button, menu, link };
}

test("the row ⋯ menu: a click inside keeps it open, a click outside closes it and takes its listeners off", async () => {
  await withListeners(async (doc, docLive, winLive) => {
    const { wrap, button, menu, link } = await openRowMenu();
    assert.equal(menu.hidden, false);
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.deepEqual(docLive.map((item) => item.type), ["click"]);
    assert.deepEqual(winLive.map((item) => item.type), ["scroll", "wheel", "touchmove", "resize"]);
    const [outside] = docLive;
    await outside.listener({ type: "click", composedPath: () => [menu, wrap, doc.body] });
    assert.equal(menu.hidden, false, "a click inside the menu leaves it open");
    assert.equal(docLive.length, 1);
    await outside.listener({ type: "click", composedPath: () => [doc.body] });
    assert.equal(menu.hidden, true, "a click outside closes it");
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.deepEqual(docLive, [], "the document's click listener is off again");
    assert.deepEqual(winLive, [], "the window's scroll and resize listeners are off again");
    assert.equal(doc.removeEventListener.mock.callCount(), 1);
    assert.equal(globalThis.removeEventListener.mock.callCount(), 4);
    assert.equal(doc.focused, link, "the focus stays where it was (the entry opening put it there), not on ⋯");
  });
});

test("the row ⋯ menu: a scroll or a resize of the page closes it, a scroll inside the menu does not", async () => {
  await withListeners(async (doc, docLive, winLive) => {
    const { menu } = await openRowMenu();
    const scroll = winLive.find((item) => item.type === "scroll").listener;
    await scroll({ type: "scroll", composedPath: () => [menu, doc.body] });
    assert.equal(menu.hidden, false, "a scroll inside the menu leaves it open");
    await scroll({ type: "scroll", composedPath: () => [doc.body] });
    assert.equal(menu.hidden, true);
    assert.deepEqual([docLive, winLive], [[], []]);
  });
  await withListeners(async (_doc, docLive, winLive) => {
    const { menu } = await openRowMenu();
    const resize = winLive.find((item) => item.type === "resize").listener;
    await resize({ type: "resize" });
    assert.equal(menu.hidden, true);
    assert.deepEqual([docLive, winLive], [[], []]);
  });
});

test("row ⋯ menu placement: below the button, up when there is no room below, clamped to the viewport", () => {
  const viewport = { width: 400, height: 600 };
  // Room below: under the button, right edges aligned.
  assert.deepEqual(rowMenuPlacement({ top: 100, bottom: 120, right: 300 }, { height: 80 }, viewport),
    { up: false, top: 124, right: 100 });
  // No room below, more above: flipped up, its bottom 4px over the button.
  assert.deepEqual(rowMenuPlacement({ top: 500, bottom: 520, right: 390 }, { height: 120 }, viewport),
    { up: true, top: 376, right: 10 });
  // Too tall either way but less room above: stays below.
  assert.deepEqual(rowMenuPlacement({ top: 10, bottom: 30, right: 300 }, { height: 700 }, viewport),
    { up: false, top: 34, right: 100 });
  // Flipped up past the top edge: top 0; a button past the right edge: right 0.
  assert.deepEqual(rowMenuPlacement({ top: 300, bottom: 580, right: 450 }, { height: 400 }, viewport),
    { up: true, top: 0, right: 0 });
  // The gap is a parameter.
  assert.deepEqual(rowMenuPlacement({ top: 100, bottom: 120, right: 300 }, { height: 80 }, viewport, 0),
    { up: false, top: 120, right: 100 });
});

test("the row ⋯ menu: a scroll in a shadow root up from it (HA's scroll container) closes it, listeners go too", () => {
  // document > home-assistant (shadow) > haghs-panel (shadow) > the ⋯ button
  const doc = new FakeTarget();
  const haRoot = Object.assign(new FakeTarget(), { host: { getRootNode: () => doc } });
  const panelRoot = Object.assign(new FakeTarget(), { host: { getRootNode: () => haRoot } });
  const win = new FakeTarget();
  const frames = [];
  const rect = { top: 800, bottom: 832, left: 920, right: 1000, width: 80, height: 32 };
  Object.assign(doc, {
    createElement: (tag) => new LayoutNode(tag, { rect, root: panelRoot }),
    createElementNS: (_ns, tag) => new LayoutNode(tag, { rect, root: panelRoot }),
  });
  const restore = setGlobals({
    document: doc,
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    requestAnimationFrame: (callback) => frames.push(callback),
    cancelAnimationFrame: (id) => {
      frames[id - 1] = null;
    },
    innerHeight: 900,
    innerWidth: 1280,
  });
  try {
    const link = Object.assign(doc.createElement("a"), { href: "/config/updates", _text: EN.panel_fix_open });
    const [wrap] = rowMenu({ t: (key, values) => format(EN, key, values) }, [link], "more-update.a");
    const [button, menu] = wrap.children;
    button.click();
    assert.equal(menu.hidden, false);
    for (const root of [panelRoot, haRoot, doc]) assert.equal(root.count("scroll"), 1);
    for (const type of ["scroll", "wheel", "touchmove", "resize"]) assert.equal(win.count(type), 1, type);
    assert.equal(frames.filter(Boolean).length, 1, "the button is watched each frame");
    panelRoot.fire("scroll", [menu]); // a scroll inside the menu itself: stays
    assert.equal(menu.hidden, false);
    haRoot.fire("scroll", []); // HA's own scroll container, a shadow root the window never hears
    assert.equal(menu.hidden, true);
    assert.equal(button.getAttribute("aria-expanded"), "false");
    for (const root of [panelRoot, haRoot, doc]) assert.equal(root.count("scroll"), 0);
    for (const type of ["scroll", "wheel", "touchmove", "resize"]) assert.equal(win.count(type), 0, type);
    assert.equal(frames.filter(Boolean).length, 0, "the frame watch is cancelled");
    // The button moves without an event the menu hears (a scrollbar drag): the next frame closes it.
    button.click();
    assert.equal(menu.hidden, false);
    button.rect = { ...rect, top: 760, bottom: 792 };
    frames.splice(0).filter(Boolean).forEach((callback) => callback());
    assert.equal(menu.hidden, true);
    for (const root of [panelRoot, haRoot, doc]) assert.equal(root.count("scroll"), 0);
  } finally {
    restore();
  }
});

test("Excluded: a device detail only where the row's kind has one; \"No device\" when that kind's device is none",
  async () => {
    await loadHooks();
    const items = [
      {
        kind: "core_lag_skipped", via: null, entity_id: "update.home_assistant_core_update",
        entity_ids: ["update.home_assistant_core_update"], name: "Home Assistant Core", label_id: null,
        label_name: null, pattern: null, helper: null, target_id: null, would_count: true, set_by: "home_assistant",
        undo: { kind: "more_info", entity_id: "update.home_assistant_core_update" }, device_name: null,
        integration: null,
      },
      {
        kind: "core_lag_ignored", via: "entity", entity_id: "update.home_assistant_core_update",
        entity_ids: ["update.home_assistant_core_update"], name: "Home Assistant Core", label_id: "ignore",
        label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: true,
        set_by: "home_assistant", undo: { kind: "none", reason: "core" }, device_name: null, integration: "hassio",
      },
    ];
    const snapshot = {
      actions_enabled: { unignore: true },
      exclusions: { counts: { core_lag_skipped: 1, core_lag_ignored: 1 }, items, truncated: false },
    };
    await withDom(async () => {
      const page = renderExcluded(pageCtx(snapshot, {}));
      const rows = byClass(page, "xrow");
      const byKind = Object.fromEntries(rows.map((node) => [node.dataset.kind, node]));
      assert.deepEqual(Object.keys(byKind).sort(), ["core_lag_ignored", "core_lag_skipped"]);
      // b5 (Z-20261214-14, owner design): where it was set heads the rows; the entity ID is the row's tooltip; the
      // would-count chip on a line of its own.
      assert.equal(textOf(byKind.core_lag_skipped, "meta"), null);
      assert.equal(textOf(byKind.core_lag_skipped, "badges"), EN.panel_chip_would_count_update);
      assert.equal(byClass(byClass(byKind.core_lag_skipped, "txt")[0], "eid").length, 0);
      assert.equal(byKind.core_lag_skipped.title, "update.home_assistant_core_update");
      assert.equal(textOf(byKind.core_lag_ignored, "meta"), EN.panel_group_no_device);
      assert.equal(textOf(byKind.core_lag_ignored, "badges"), EN.panel_chip_would_count_update);
      assert.deepEqual(byClass(page, "xgroup").map((node) => node.textContent),
        [EN.panel_origin_core_lag_skipped, EN.panel_origin_core_lag_ignored]);
    });
    resetRowHooks();
  });
