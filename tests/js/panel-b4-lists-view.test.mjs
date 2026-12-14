// node --test: b4 (U2, D1) the View menu of the Zombies page. The three toggle rows (group by, group order, sort)
// become one line "View: <grouping> · <sort>" with a chevron icon that opens them: a disclosure button (aria-expanded,
// aria-controls), closed by default, Escape and Close shut it and give the focus back, a click elsewhere on the page
// shuts it too, in place without a redraw, so a row's ⋯ menu opened by that click stays open. Each choice sets and stores what it did before (zombie-sort.js); the group order is left out without
// groups. A popover on wide screens, a sheet at the bottom on phones (CSS).
import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { ICONS } from "../../custom_components/haghs/panel/frontend/dom.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";
import { draw, group, installStorage, memoryStorage, zombie } from "./panel-q4b-fixtures.mjs";
import { byClass, byFocus, byTag, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const SORT_KEY = "haghs-zombies-sort";
const ORDER_KEY = "haghs-zombies-group-order";

const ITEMS = [
  zombie("sensor.a", "Alpha", "2026-12-05T08:00:00+00:00", { device_id: "d1", device_name: "Hall", area_id: "hall" }),
  zombie("sensor.b", "Bravo", "2026-12-09T08:00:00+00:00", { device_id: "d1", device_name: "Hall", area_id: "hall" }),
  zombie("sensor.c", "Charlie", "2026-12-01T08:00:00+00:00", { integration: "hue" }),
];

function snapshot() {
  const value = snapshotOf("snapshot-sample", { bulk: false });
  value.zombies = {
    total: ITEMS.length, denominator: 100, items: ITEMS,
    groups: {
      integration: [group("zha", 2), group("hue", 1)],
      device: [group("d1", 2, "Hall"), group(null, 1, null)],
      area: [group("hall", 2, "Hall"), group(null, 1, null)],
    },
  };
  return value;
}

afterEach(() => {
  delete globalThis.localStorage;
});

const parts = (page) => {
  const wrap = byClass(page, "view-menu")[0];
  return { wrap, toggle: byFocus(page, "view-menu"), panel: byClass(page, "view-panel")[0] };
};

// A page state as after the first visit of entry e1, with the menu open (a new entry starts with it closed).
const opened = (extra = {}) => ({ entryId: "e1", query: "", open: {}, shown: {}, viewOpen: true, ...extra });

// The body of the first rule whose selector is exactly `selector`, whitespace folded.
function rule(css, selector) {
  const escaped = selector.replace(/[.()*+?[\]\\:]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)\\s*${escaped} \\{([^}]*)\\}`).exec(css);
  assert.ok(match, `rule ${selector} exists`);
  return match[1].replace(/\s+/g, " ").trim();
}

test("one View line instead of three toggle rows: a closed disclosure next to the search, with the summary", async () => {
  installStorage(memoryStorage());
  const { page } = await draw(snapshot(), {});
  const filters = byClass(page, "filters")[0];
  // The filter bar holds the search and the View menu only (no seg row of its own any more).
  // b5 (owner design): the search sits in its box with the magnifier.
  assert.deepEqual(filters.children.map((node) => node.className), ["search-box", "view-menu"]);
  assert.equal(byClass(filters, "search-box")[0].children[1].className, "search");
  const { toggle, panel } = parts(page);
  assert.equal(toggle.tagName, "BUTTON");
  assert.equal(toggle.type, "button");
  // b5 (owner design): the pill shows the choices; its accessible name keeps "View: …".
  assert.equal(toggle.textContent, "By integration · Name A to Z");
  assert.equal(toggle.getAttribute("aria-label"), "View: By integration · Name A to Z");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(toggle.getAttribute("aria-controls"), panel.id);
  assert.ok(panel.id);
  // The arrow is the panel's chevron icon (mdi-chevron-down), not a character.
  const [svg] = byTag(toggle, "svg");
  assert.equal(byTag(svg, "path")[0].getAttribute("d"), ICONS.chevron_down);
  assert.equal(panel.hidden, true);
  assert.equal(panel.getAttribute("role"), "group");
  assert.equal(panel.getAttribute("aria-label"), EN.panel_view);
  assert.equal(EN.panel_view, "View");
  assert.equal(EN.panel_view_summary, "View: {group} · {sort}");
  // Its three rows, each a labelled group of toggle buttons, live inside the menu.
  for (const name of ["seg", "group-order", "sort"]) {
    assert.ok(byClass(page, name).every((node) => node.parent.parent === panel), name);
  }
  assert.equal(byClass(page, "card")[0].classList.contains("view-open"), false);
  assert.equal(byClass(page, "list-toolbar")[0].classList.contains("view-open"), false); // b5: the toolbar holds View
});

test("the button opens the menu; open, the toolbar (b5; the card before) lets the popover out and the button says so", async () => {
  installStorage(memoryStorage());
  const state = {};
  const first = await draw(snapshot(), state);
  await parts(first.page).toggle.click();
  assert.equal(state.viewOpen, true);
  assert.equal(first.ctx.redraw.mock.callCount(), 1);
  const { page } = await draw(snapshot(), state);
  const { toggle, panel } = parts(page);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(panel.hidden, false);
  // b5 (Z-20261214-14): View sits in the toolbar above the list card, which lets the popover out.
  assert.ok(byClass(page, "list-toolbar")[0].classList.contains("view-open"));
  assert.deepEqual(byClass(panel, "view-label").map((node) => node.textContent),
    [EN.panel_group_by, EN.panel_group_order_by, EN.panel_sort_by]);
  // The button closes it again, and the focus stays on the button.
  await toggle.click();
  assert.equal(state.viewOpen, false);
  assert.equal(state.viewFocus, true);
});

test("each choice sets and stores what it did before; the menu stays open for the next one", async () => {
  const storage = memoryStorage();
  installStorage(storage);
  const state = opened();
  let drawn = await draw(snapshot(), state);
  await byFocus(drawn.page, "group-area").click();
  assert.equal(state.mode, "area");
  drawn = await draw(snapshot(), state);
  await byFocus(drawn.page, "group-order-name").click();
  assert.equal(state.groupOrder, "name");
  drawn = await draw(snapshot(), state);
  await byFocus(drawn.page, "sort-oldest").click();
  assert.equal(state.sort, "oldest");
  assert.deepEqual(storage.calls.filter((call) => call[0] === "set"), [["set", ORDER_KEY, "name"], ["set", SORT_KEY, "oldest"]]);
  assert.equal(state.viewOpen, true);
  drawn = await draw(snapshot(), state);
  const pressed = (name) => byClass(drawn.page, name)[0].children
    .filter((node) => node.getAttribute("aria-pressed") === "true").map((node) => node.textContent);
  assert.deepEqual(pressed("sort"), [EN.panel_sort_oldest]);
  assert.deepEqual(pressed("group-order"), [EN.panel_group_order_name]);
  assert.equal(parts(drawn.page).toggle.getAttribute("aria-label"), "View: By area · Since, oldest first");
  assert.equal(parts(drawn.page).toggle.textContent, "By area · Since, oldest first");
  assert.equal(parts(drawn.page).panel.hidden, false);
  // A fresh visit reads both back.
  const fresh = await draw(snapshot(), {});
  assert.equal(parts(fresh.page).toggle.getAttribute("aria-label"), "View: By integration · Since, oldest first");
});

test("the menu leaves out the group order for No grouping and shows it again with a grouping", async () => {
  installStorage(memoryStorage());
  const state = opened({ mode: "none" });
  let drawn = await draw(snapshot(), state);
  assert.equal(byClass(drawn.page, "group-order").length, 0);
  assert.equal(byFocus(drawn.page, "group-order-size"), null);
  assert.deepEqual(byClass(drawn.page, "view-label").map((node) => node.textContent), [EN.panel_group_by, EN.panel_sort_by]);
  assert.equal(parts(drawn.page).toggle.getAttribute("aria-label"), "View: No grouping · Name A to Z");
  assert.equal(parts(drawn.page).toggle.textContent, "No grouping · Name A to Z");
  await byFocus(drawn.page, "group-device").click();
  drawn = await draw(snapshot(), state);
  assert.equal(byClass(drawn.page, "group-order").length, 1);
});

test("keyboard: Escape closes the open menu and the focus goes back to its button", async () => {
  installStorage(memoryStorage());
  const state = opened();
  const ctx = pageCtx(snapshot(), state);
  await withDom(async () => {
    const page = renderZombies(ctx);
    const { wrap } = parts(page);
    let stopped = 0;
    await wrap.dispatch("keydown", { key: "Escape", stopPropagation: () => { stopped += 1; } });
    assert.equal(state.viewOpen, false);
    assert.equal(ctx.redraw.mock.callCount(), 1);
    assert.equal(stopped, 1, "the page's own Escape (leaving Select several) does not fire as well");
    // Closed, Escape and other keys do nothing.
    await wrap.dispatch("keydown", { key: "Escape", stopPropagation: () => {} });
    await wrap.dispatch("keydown", { key: "Enter", stopPropagation: () => {} });
    assert.equal(ctx.redraw.mock.callCount(), 1);
  });
  await withDom(async (doc) => {
    const page = renderZombies(ctx);
    await Promise.resolve();
    assert.equal(doc.focused, parts(page).toggle);
    assert.equal(state.viewFocus, false);
  });
  // Close in the menu does the same.
  state.viewOpen = true;
  await withDom(async (doc) => {
    const page = renderZombies(ctx);
    const close = byFocus(page, "view-close");
    assert.equal(close.textContent, EN.panel_close);
    await close.click();
    assert.equal(state.viewOpen, false);
    const again = renderZombies(ctx);
    await Promise.resolve();
    assert.equal(doc.focused, parts(again).toggle);
  });
});

test("a click elsewhere on the page closes the menu without moving the focus; a click inside it does not", async () => {
  installStorage(memoryStorage());
  const state = opened();
  const ctx = pageCtx(snapshot(), state);
  await withDom(async (doc) => {
    const page = renderZombies(ctx);
    const { wrap } = parts(page);
    await page.dispatch("click", { composedPath: () => [wrap, page] });
    assert.equal(state.viewOpen, true);
    assert.equal(ctx.redraw.mock.callCount(), 0);
    await page.dispatch("click", { composedPath: () => [page] });
    assert.equal(state.viewOpen, false);
    assert.equal(ctx.redraw.mock.callCount(), 0);
    renderZombies(ctx);
    await Promise.resolve();
    assert.equal(doc.focused, null);
  });
});

test("with View open, a click on a zombie's ⋯ closes View in place and leaves the ⋯ menu open", async () => {
  installStorage(memoryStorage());
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
  const state = opened();
  const ctx = pageCtx(snapshot(), state);
  await withDocument({}, async () => {
    const page = renderZombies(ctx);
    const { toggle, panel } = parts(page);
    const card = byClass(page, "list-toolbar")[0]; // b5: the toolbar, which holds View, carries view-open
    assert.equal(card.classList.contains("view-open"), true);
    const more = byFocus(page, "more-sensor.a");
    const box = more.parent;
    // The click opens the ⋯ menu, then reaches the page (the fake DOM has no bubbling: dispatched by hand).
    await more.click();
    await page.dispatch("click", { composedPath: () => [more, box, page] });
    assert.equal(ctx.redraw.mock.callCount(), 0, "no redraw that would throw the ⋯ menu away");
    assert.equal(state.viewOpen, false);
    assert.equal(panel.hidden, true);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(card.classList.contains("view-open"), false);
    assert.equal(more.getAttribute("aria-expanded"), "true");
    assert.equal(byClass(box, "hg-irr-menu").length, 1);
    // The button opens View again from here (the menu was closed without a redraw).
    await toggle.click();
    assert.equal(state.viewOpen, true);
    assert.equal(ctx.redraw.mock.callCount(), 1);
  });
  resetRowHooks();
});

test("popover on wide screens, sheet at the bottom on phones; hidden means not shown", () => {
  assert.match(rule(DISPLAY_STYLES, ".view-panel"), /position: absolute;/);
  assert.match(rule(DISPLAY_STYLES, ".row-menu-list[hidden], .view-panel[hidden]"), /display: none;/);
  assert.match(rule(DISPLAY_STYLES, ".card.view-open"), /overflow: visible;/);
  const narrow = rule(DISPLAY_STYLES, ":host(.narrow) .view-panel");
  for (const part of [/position: fixed;/, /left: 0;/, /right: 0;/, /bottom: 0;/, /overflow-y: auto;/]) {
    assert.match(narrow, part);
  }
  const phone = DISPLAY_STYLES.slice(DISPLAY_STYLES.indexOf("@media (max-width: 480px) {"));
  assert.match(rule(phone, ".view-panel"), /position: fixed;.*bottom: 0;/);
  // Above the phone's bottom tab bar (z-index 2 in styles.js).
  assert.ok(Number(/z-index: (\d+);/.exec(rule(DISPLAY_STYLES, ".view-panel"))[1]) > 2);
});

// The fake DOM keeps no capture flag: recorded here (on the q8 node class) while `run` draws pages.
async function withCapture(doc, run) {
  const proto = Object.getPrototypeOf(doc.createElement("div"));
  const had = Object.hasOwn(proto, "addEventListener");
  const original = proto.addEventListener;
  const capture = new WeakSet();
  proto.addEventListener = function add(type, listener, options) {
    if (options === true || options?.capture === true) capture.add(listener);
    return original.call(this, type, listener, options);
  };
  try {
    return await run(capture);
  } finally {
    if (had) proto.addEventListener = original;
    else delete proto.addEventListener;
  }
}

// A click as the browser runs it: the capture listeners from the top down to the target, the target's own, then the
// bubbling ones back up.
async function browserClick(target, capture) {
  const path = [];
  for (let node = target; node; node = node.parent) path.push(node);
  const event = { type: "click", composedPath: () => path, stopPropagation: () => {} };
  const run = async (node, phase) => {
    for (const listener of [...(node.listeners.click ?? [])]) {
      if (phase === "target" || (phase === "capture") === capture.has(listener)) await listener(event);
    }
  };
  for (const node of path.slice(1).reverse()) await run(node, "capture");
  await run(target, "target");
  for (const node of path.slice(1)) await run(node, "bubble");
}

test("with View open, a click on a group header (which redraws at once) draws the new page with View closed", async () => {
  installStorage(memoryStorage());
  // The row hooks loaded first: their late arrival redraws the page too, which is not what this test counts.
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
  const state = opened();
  const ctx = pageCtx(snapshot(), state);
  await withDom(async (doc) => withCapture(doc, async (capture) => {
    let current = null;
    ctx.redraw = mock.fn(() => {
      current = renderZombies(ctx);
    });
    const page = renderZombies(ctx);
    const header = byClass(page, "ghead")[0];
    await browserClick(header, capture);
    assert.equal(ctx.redraw.mock.callCount(), 1, "the header redraws the page");
    assert.ok(current && current !== page);
    assert.equal(state.viewOpen, false);
    const drawn = parts(current);
    assert.equal(drawn.panel.hidden, true, "the new page draws View closed");
    assert.equal(drawn.toggle.getAttribute("aria-expanded"), "false");
    assert.equal(byClass(current, "list-toolbar")[0].classList.contains("view-open"), false); // b5: the toolbar
    // Afterwards the button opens it with one click, and Escape closes it again.
    await drawn.toggle.click();
    assert.equal(state.viewOpen, true);
    assert.equal(ctx.redraw.mock.callCount(), 2);
    const reopened = parts(current);
    assert.equal(reopened.panel.hidden, false);
    assert.equal(reopened.toggle.getAttribute("aria-expanded"), "true");
    await reopened.wrap.dispatch("keydown", { key: "Escape", stopPropagation: () => {} });
    assert.equal(state.viewOpen, false);
    assert.equal(ctx.redraw.mock.callCount(), 3);
    assert.equal(parts(current).panel.hidden, true);
  }));
  resetRowHooks();
});
