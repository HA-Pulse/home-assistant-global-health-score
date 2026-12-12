// node --test: #290 review of PR #294, the "More" menu. A scroll inside a shadow root (keys, a scrollbar drag) never
// reaches the window, so the menu also listens on every root up from its button and closes when the button moves
// or leaves the page; the viewport width leaves out the scrollbar.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  anchorMoved, menuViewport, placeMenu, scrollRoots, zombieMoreMenu,
} from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

class Target {
  constructor() {
    this.listeners = {};
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= new Set()).add(listener);
  }

  removeEventListener(type, listener) {
    this.listeners[type]?.delete(listener);
  }

  count(type) {
    return this.listeners[type]?.size ?? 0;
  }

  fire(type, path = []) {
    for (const listener of [...(this.listeners[type] ?? [])]) listener({ type, composedPath: () => path });
  }
}

// document > home-assistant (shadow) > haghs-panel (shadow) > button
function chain() {
  const doc = new Target();
  const haRoot = Object.assign(new Target(), { host: { getRootNode: () => doc } });
  const panelRoot = Object.assign(new Target(), { host: { getRootNode: () => haRoot }, querySelector: () => null });
  return { doc, haRoot, panelRoot };
}

class Box extends Target {
  constructor(tag, root) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parent = null;
    this.className = "";
    this.dataset = {};
    this.attributes = {};
    this.style = {};
    this._text = "";
    this.root = root;
    this.rect = { top: 800, bottom: 832, left: 920, right: 1000, width: 80, height: 32 };
    this.isConnected = true;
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

  getBoundingClientRect() {
    if (this.className === "hg-irr-menu") return { top: 0, left: 0, width: 240, height: 150, bottom: 150, right: 240 };
    return { ...this.rect };
  }

  getRootNode() {
    return this.root;
  }

  click() {
    this.fire("click");
  }
}

function setup() {
  const saved = {};
  for (const key of ["document", "addEventListener", "removeEventListener", "requestAnimationFrame", "cancelAnimationFrame",
    "innerHeight", "innerWidth"]) saved[key] = globalThis[key];
  const { doc, haRoot, panelRoot } = chain();
  const win = new Target();
  const frames = [];
  Object.assign(doc, { createElement: (tag) => new Box(tag, panelRoot), documentElement: { clientWidth: 1265, clientHeight: 900 } });
  globalThis.document = doc;
  globalThis.addEventListener = win.addEventListener.bind(win);
  globalThis.removeEventListener = win.removeEventListener.bind(win);
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = (id) => {
    frames[id - 1] = null;
  };
  globalThis.innerHeight = 900;
  globalThis.innerWidth = 1280;
  const ctx = { t: (key, values) => format(EN, key, values), snapshot: { actions_enabled: {} } };
  const [wrap] = zombieMoreMenu({ entity_id: "sensor.x", removable: false, device_id: null }, ctx);
  const more = wrap.children.find((child) => child.tagName === "BUTTON");
  const menu = () => wrap.children.find((child) => child.className === "hg-irr-menu") ?? null;
  const tick = () => {
    const due = frames.splice(0).filter(Boolean);
    for (const callback of due) callback();
  };
  const restore = () => Object.assign(globalThis, saved);
  return { doc, haRoot, panelRoot, win, wrap, more, menu, tick, frames, restore };
}

test("review 1: the roots from a button in nested shadow roots up to the document", () => {
  const { doc, haRoot, panelRoot } = chain();
  const button = { getRootNode: () => panelRoot };
  assert.deepEqual(scrollRoots(button), [panelRoot, haRoot, doc]);
  const loose = { getRootNode() { return this; } }; // not in a document: no roots
  assert.deepEqual(scrollRoots(loose), []);
  assert.deepEqual(scrollRoots(null), []);
  assert.equal(anchorMoved({ top: 10, left: 5 }, { top: 10.5, left: 5 }), false);
  assert.equal(anchorMoved({ top: 10, left: 5 }, { top: 8, left: 5 }), true);
  assert.equal(anchorMoved({ top: 10, left: 5 }, { top: 10, left: 7 }), true);
});

test("review 1: a scroll inside a shadow root closes the menu; its listeners go with it", () => {
  const t = setup();
  try {
    t.more.click();
    assert.ok(t.menu());
    for (const root of [t.panelRoot, t.haRoot, t.doc]) assert.equal(root.count("scroll"), 1);
    t.panelRoot.fire("scroll", [t.menu()]); // a scroll inside the menu itself: stays
    assert.ok(t.menu());
    t.haRoot.fire("scroll", []); // HA's own scroll container, a shadow root the window never hears
    assert.equal(t.menu(), null);
    assert.equal(t.more.attributes["aria-expanded"], "false");
    for (const root of [t.panelRoot, t.haRoot, t.doc]) assert.equal(root.count("scroll"), 0);
    assert.equal(t.win.count("scroll"), 0);
  } finally {
    t.restore();
  }
});

test("review 1: the menu closes when its button moves (scrollbar drag, keys) or leaves the page", () => {
  const t = setup();
  try {
    t.more.click();
    t.tick();
    t.tick();
    assert.ok(t.menu()); // nothing moved: still open, still watching
    assert.equal(t.frames.filter(Boolean).length, 1);
    t.more.rect = { ...t.more.rect, top: 760, bottom: 792 }; // the page scrolled by 40 px without an event we hear
    t.tick();
    assert.equal(t.menu(), null);
    assert.equal(t.frames.filter(Boolean).length, 0);

    t.more.rect = { ...t.more.rect, top: 800, bottom: 832 };
    t.more.click();
    t.more.isConnected = false; // a redraw replaced the row
    t.tick();
    assert.equal(t.menu(), null);
    for (const root of [t.panelRoot, t.haRoot, t.doc]) assert.equal(root.count("scroll"), 0);

    t.more.isConnected = true;
    t.more.click();
    t.more.click(); // closed by its own button: the frame is cancelled
    assert.equal(t.frames.filter(Boolean).length, 0);
  } finally {
    t.restore();
  }
});

test("review 5: the viewport width leaves out the scrollbar (the root element's client width)", () => {
  const anchor = { getRootNode: () => ({ querySelector: () => null }) };
  const doc = { documentElement: { clientWidth: 1265, clientHeight: 885 } };
  assert.deepEqual(menuViewport(anchor, { innerWidth: 1280, innerHeight: 900 }, doc), { top: 0, bottom: 885, width: 1265 });
  assert.deepEqual(menuViewport(anchor, { innerWidth: 1280, innerHeight: 900 }, undefined), { top: 0, bottom: 900, width: 1280 });
  // A button at the right edge: the menu ends 8 px left of the scrollbar, not under it.
  const menu = { style: {}, dataset: {}, getBoundingClientRect: () => ({ top: 0, left: 0, width: 240, height: 150 }) };
  const button = { ...anchor, getBoundingClientRect: () => ({ top: 100, bottom: 132, left: 1180, right: 1260 }) };
  const place = placeMenu(menu, button, { innerWidth: 1280, innerHeight: 900 }, doc);
  assert.equal(place.left, 1265 - 8 - 240);
});
