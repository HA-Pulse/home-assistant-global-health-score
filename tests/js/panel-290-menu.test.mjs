// node --test: #290 (a), the "More" menu of a zombie row on the last rows. menuPlacement decides from the rects
// whether it opens below or above its button and where it sits; placeMenu applies that as a fixed position, so the
// card's `overflow: hidden` no longer cuts it; scrolling or resizing closes the open menu.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  menuPlacement, placeMenu, zombieMoreMenu,
} from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const MENU = { width: 240, height: 150 };
const DESKTOP = { top: 0, bottom: 900, width: 1280 };
const PHONE = { top: 0, bottom: 667 - 64, width: 375 }; // above the 64 px bottom tab bar
const button = (top, right = 1000, height = 32) => ({ top, bottom: top + height, right, left: right - 80 });

test("room below: the menu opens below its button, right edges aligned", () => {
  assert.deepEqual(menuPlacement(button(200), MENU, DESKTOP), {
    up: false, top: 236, left: 760, maxHeight: 900 - 8 - 232 - 4,
  });
});

test("the last row: too little room below, more above, so it opens upward", () => {
  const place = menuPlacement(button(800), MENU, DESKTOP);
  assert.equal(place.up, true);
  assert.equal(place.top, 800 - 4 - 150); // its bottom 4 px above the button
  assert.equal(place.maxHeight, 800 - 8 - 4);
  // On a phone the bottom tab bar is the edge: a row just above it opens upward too.
  const phone = menuPlacement(button(540, 360), MENU, PHONE);
  assert.equal(phone.up, true);
  assert.ok(phone.top + MENU.height <= 540);
});

test("exactly enough room below stays below; less room on both sides takes the larger and scrolls", () => {
  // 900 - 8 - (714 + 32) - 4 = 142 < 150 and above is larger: up. 8 px higher there are 150 px below: it fits.
  assert.equal(menuPlacement(button(714), MENU, DESKTOP).up, true);
  assert.equal(menuPlacement(button(706), MENU, DESKTOP).up, false); // 150 px below: fits
  const tall = { width: 240, height: 500 };
  const small = { top: 0, bottom: 600, width: 400 };
  const below = menuPlacement(button(200, 380), tall, small);
  assert.deepEqual([below.up, below.maxHeight], [false, 600 - 8 - 232 - 4]); // more room below: down, scrolls
  const above = menuPlacement(button(380, 380), tall, small);
  assert.deepEqual([above.up, above.top, above.maxHeight], [true, 8, 380 - 8 - 4]); // never above the top edge
});

test("the menu stays inside the viewport sideways on a phone", () => {
  // A button near the left edge: the menu does not start left of the margin.
  assert.equal(menuPlacement(button(100, 120), MENU, PHONE).left, 8);
  // A button at the right edge: its right edge stays 8 px inside.
  assert.equal(menuPlacement(button(100, 375), MENU, PHONE).left, 375 - 8 - 240);
});

// A minimal element with layout for placeMenu and the menu itself.
class Box {
  constructor(tag, rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parent = null;
    this.className = "";
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.rect = rect;
    this._text = "";
    this.disabled = false;
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === "string" ? Object.assign(new Box("#text"), { _text: node }) : node;
      child.parent = this;
      this.children.push(child);
    }
  }

  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }

  removeEventListener() {}

  getBoundingClientRect() {
    // A menu measures its size at the fixed origin (0, 0), here shifted by 10 px as under a transformed container.
    if (this.className === "hg-irr-menu") return { top: 10, left: 10, width: 240, height: 150, bottom: 160, right: 250 };
    return this.rect;
  }

  getRootNode() {
    return { querySelector: () => null };
  }

  dispatch(type) {
    for (const listener of this.listeners[type] ?? []) listener({ type, composedPath: () => [] });
  }
}

test("placeMenu fixes the menu at the computed spot, corrected for a shifted origin", () => {
  const anchor = new Box("button", { top: 800, bottom: 832, left: 920, right: 1000, width: 80, height: 32 });
  const menu = new Box("div");
  menu.className = "hg-irr-menu";
  const place = placeMenu(menu, anchor, { innerHeight: 900, innerWidth: 1280 });
  assert.equal(place.up, true);
  assert.deepEqual(menu.style, {
    position: "fixed", top: `${800 - 4 - 150 - 10}px`, left: `${760 - 10}px`, right: "auto", maxHeight: `${800 - 12}px`,
  });
  assert.equal(menu.dataset.side, "up");
  // Without layout (no rects) nothing is placed: the style's own position under the button stays.
  assert.equal(placeMenu({ style: {} }, {}, {}), null);
});

test("the open menu of the last row opens upward and closes on scroll or resize", () => {
  const originalDocument = globalThis.document;
  const originalAdd = globalThis.addEventListener;
  const originalRemove = globalThis.removeEventListener;
  const originalHeight = globalThis.innerHeight;
  const originalWidth = globalThis.innerWidth;
  const windowListeners = {};
  globalThis.document = {
    createElement: (tag) => new Box(tag, { top: 800, bottom: 832, left: 920, right: 1000, width: 80, height: 32 }),
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.addEventListener = (type, listener) => {
    (windowListeners[type] ??= new Set()).add(listener);
  };
  globalThis.removeEventListener = (type, listener) => windowListeners[type]?.delete(listener);
  globalThis.innerHeight = 900;
  globalThis.innerWidth = 1280;
  try {
    const ctx = { t: (key, values) => format(EN, key, values), snapshot: { actions_enabled: {} } };
    const [wrap] = zombieMoreMenu({ entity_id: "sensor.x", removable: false, device_id: null }, ctx);
    const more = wrap.children.find((child) => child.tagName === "BUTTON");
    more.dispatch("click");
    const menu = wrap.children.find((child) => child.className === "hg-irr-menu");
    assert.ok(menu);
    assert.equal(menu.dataset.side, "up");
    assert.equal(menu.style.position, "fixed");
    assert.equal(more.attributes["aria-expanded"], "true");
    for (const type of ["scroll", "resize"]) assert.equal(windowListeners[type]?.size, 1, type);
    [...windowListeners.scroll][0]({ type: "scroll", composedPath: () => [] });
    assert.equal(wrap.children.some((child) => child.className === "hg-irr-menu"), false);
    assert.equal(more.attributes["aria-expanded"], "false");
    for (const type of ["scroll", "wheel", "touchmove", "resize"]) assert.equal(windowListeners[type]?.size ?? 0, 0, type);
    // A scroll inside the open menu leaves it open.
    more.dispatch("click");
    const again = wrap.children.find((child) => child.className === "hg-irr-menu");
    [...windowListeners.wheel][0]({ type: "wheel", composedPath: () => [again, wrap] });
    assert.ok(wrap.children.includes(again));
    [...windowListeners.resize][0]({ type: "resize", composedPath: () => [] });
    assert.equal(wrap.children.includes(again), false);
  } finally {
    globalThis.document = originalDocument;
    globalThis.addEventListener = originalAdd;
    globalThis.removeEventListener = originalRemove;
    globalThis.innerHeight = originalHeight;
    globalThis.innerWidth = originalWidth;
  }
});
