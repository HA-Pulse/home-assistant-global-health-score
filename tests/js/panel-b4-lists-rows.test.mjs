// node --test: b4 (U2) the rows of the lists. A group of one entry was a plain row (no header, nothing to open) with
// its gain chip (b6, Z-20261216-03: a header like every group, the chip in it); every row shows its name, its device
// ("No device" without one), since when (relative, the exact time as tooltip; left out where the list has no time), the entity ID small below, one main action (zombies:
// Ignore; Excluded: Undo or Enable; updates: Install… where offered, else the HA link; repairs and devices: the HA
// link) and everything else in a ⋯ menu (zombies: Disable, Delete…, Open in Home Assistant; updates next to
// Install…: Open in Home Assistant). The same layout on Zombies, Excluded, repairs, updates and devices.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import * as displays from "../../custom_components/haghs/panel/frontend/displays.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { rowMenu, rowMenuPlacement } from "../../custom_components/haghs/panel/frontend/view-menu.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { settle } from "./actions-support.mjs";
import { FakeTarget, LayoutNode, setGlobals } from "./panel-290-fixtures.mjs";
import { zombie } from "./panel-q4b-fixtures.mjs";
import { withDocument, zombie as q2Zombie } from "./panel-q2-fixtures.mjs";
import { byClass, byTag, pageCtx, withDom } from "./panel-q8-fixtures.mjs";

const DAY = 86_400_000;

// P4 and P7 as the row hooks, as the shell loads them.
async function loadHooks() {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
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
      // b5 (Z-20261214-14, owner design): where it was set heads the rows; the entity ID is the row's tooltip; that
      // it would count in the details.
      assert.equal(textOf(byKind.core_lag_skipped, "meta"), EN.panel_chip_would_count_update);
      assert.equal(byClass(byClass(byKind.core_lag_skipped, "txt")[0], "eid").length, 0);
      assert.equal(byKind.core_lag_skipped.title, "update.home_assistant_core_update");
      assert.equal(textOf(byKind.core_lag_ignored, "meta"),
        `${EN.panel_group_no_device} · ${EN.panel_chip_would_count_update}`);
      assert.deepEqual(byTag(page, "h2").map((node) => node.textContent),
        [EN.panel_origin_core_lag_skipped, EN.panel_origin_core_lag_ignored]);
    });
    resetRowHooks();
  });
