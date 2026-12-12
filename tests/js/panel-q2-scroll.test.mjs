// node --test: Q2 addendum (#290, an iPhone): after scrolling down one page, another tab starts at the top. The
// helper puts the window and every scrolled ancestor of the panel back to 0, across shadow roots (a); the shell calls
// it when the page changes (a tab, the bottom bar on a phone) and never on a redraw of the same page (b).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { all, settle } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const MANY = JSON.parse(readFileSync(new URL("../fixtures/panel/snapshot-many-zombies.json", import.meta.url)));
const ENTRY = Object.freeze({ entry_id: "e1", title: "Home", entity_id: "sensor.home" });

// Just enough of a browser to construct the panel element; its shadow root is a node of the fake document.
globalThis.HTMLElement ??= class {
  constructor() {
    this.isConnected = true;
    this.classList = { toggle: () => {} };
  }

  attachShadow() {
    const root = globalThis.document.createElement("#shadow-root");
    root.host = this;
    root.querySelectorAll = () => all(root, (node) => node.dataset?.focusKey !== undefined);
    return root;
  }

  dispatchEvent() {}
};
globalThis.customElements ??= { get: () => undefined, define: () => {} };
globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => "" });

let Panel = null;
const define = globalThis.customElements.define;
globalThis.customElements.define = (name, cls) => {
  Panel = cls;
};
const { scrollToTop } = await import(new URL("haghs-panel.js?scroll-test", FRONTEND));
globalThis.customElements.define = define;

// A window that records scrollTo and the frames asked for and, like Home Assistant, hands a pushed URL to the panel
// as its new route.
function fakeWindow(path) {
  const location = { pathname: path, search: `?entry=${ENTRY.entry_id}` };
  const win = { scrolls: [], frames: [], location, panel: null };
  const go = (href) => {
    const url = new URL(href, "http://ha.local");
    Object.assign(win.location, { pathname: url.pathname, search: url.search });
  };
  const move = (state, title, href) => go(href);
  win.history = { state: null, pushState: move, replaceState: move };
  win.dispatchEvent = (event) => {
    if (event.type === "location-changed") win.panel.route = { prefix: "/haghs", path: win.location.pathname.slice(6) };
  };
  win.scrollTo = (...args) => win.scrolls.push(args);
  win.requestAnimationFrame = (callback) => win.frames.push(callback);
  return win;
}

// The ancestors Home Assistant puts around a panel: a scrolling container in a shadow root of a scrolling element.
function ancestors() {
  const outer = { scrollTop: 300, parentNode: null };
  const shadow = { nodeType: 11, host: outer, parentNode: null };
  const container = { scrollTop: 900, parentNode: shadow };
  return { outer, container };
}

// The real shell on the zombies page with 1200 zombies (a long page), drawn into the fake document.
async function shell(doc, { narrow = false } = {}) {
  doc.createElementNS = (ns, tag) => doc.createElement(tag);
  const win = fakeWindow("/haghs/zombies");
  globalThis.window = win;
  const panel = new Panel();
  win.panel = panel;
  panel._source.close();
  panel._source = {
    state: { status: "ok", snapshot: MANY, error: null, offline: false },
    connect: () => {}, close: () => {}, refresh: () => {}, retry: () => {}, call: () => Promise.resolve({}),
  };
  const around = ancestors();
  panel.parentNode = around.container;
  panel.narrow = narrow;
  panel.panel = { config: { entries: [ENTRY] } };
  panel.route = { prefix: "/haghs", path: "/zombies" };
  panel.hass = { states: {}, themes: { darkMode: false }, locale: { language: "en" } };
  await settle(); // the row hooks load and redraw the same page once
  return { panel, win, around };
}

const byKey = (panel, key) => all(panel._root, (node) => node.dataset?.focusKey === key)[0];
const click = (link) => link.dispatch("click", { button: 0, preventDefault: () => {} });

// Where the page stands: the container's and the outer element's scrollTop, how often the window scrolled and how
// many frames wait.
const places = ({ around, win }) => [around.container.scrollTop, around.outer.scrollTop, win.scrolls.length,
  win.frames.length];
const TOP = [0, 0, 1, 1];
const DOWN = [900, 300, 0, 0];

function scrolledDown({ around, win }) {
  around.container.scrollTop = 900;
  around.outer.scrollTop = 300;
  win.scrolls.length = 0;
  win.frames.length = 0;
}

// The next frame: the frames asked for run.
function nextFrame({ win }) {
  const due = win.frames.splice(0);
  due.forEach((callback) => callback());
}

// --- a: the helper ------------------------------------------------------------------------------------------------

test("a: scrollToTop resets the window and every scrolled ancestor across a shadow root, the others stay", () => {
  const html = { scrollTop: 40, parentNode: null };
  const outer = { scrollTop: 300, parentNode: html };
  const plain = { scrollTop: 0, parentNode: outer, scrollLeft: 0 };
  const shadow = { nodeType: 11, host: plain, parentNode: null, scrollTop: undefined };
  const inner = { scrollTop: 900, scrollLeft: 25, parentNode: shadow };
  const host = { scrollTop: 0, parentNode: inner };
  const scrolls = [];
  scrollToTop(host, { scrollTo: (...args) => scrolls.push(args) });
  assert.deepEqual([html.scrollTop, outer.scrollTop, inner.scrollTop], [0, 0, 0]);
  assert.equal(inner.scrollLeft, 25); // only the vertical place
  assert.equal(plain.scrollTop, 0);
  assert.equal(shadow.scrollTop, undefined); // a shadow root is passed through, never given a scrollTop
  assert.deepEqual(scrolls, [[{ top: 0, behavior: "instant" }]]);
});

test("a: an element with host (a link) is no shadow root; a browser without 'instant' scrolls with (0, 0)", () => {
  const above = { scrollTop: 50, parentNode: null };
  const link = { host: above, parentNode: null, scrollTop: 0 }; // <a>.host is its URL's host, not a parent
  const scrolls = [];
  const old = {
    scrollTo: (...args) => {
      if (typeof args[0] === "object") throw new TypeError("'instant' is not a valid ScrollBehavior");
      scrolls.push(args);
    },
  };
  scrollToTop(link, old);
  assert.equal(above.scrollTop, 50);
  assert.deepEqual(scrolls, [[0, 0]]);
  scrollToTop({ scrollTop: 7, parentNode: null }, undefined); // no window: the ancestors alone
});

// --- b: the shell -------------------------------------------------------------------------------------------------

test("b: a tab click starts the new page at the top; a new snapshot and Show more keep the place", async () => {
  await withDocument(async (doc) => {
    const view = await shell(doc);
    assert.deepEqual(places(view), DOWN); // the first draw moves nothing
    view.panel._source.state = { ...view.panel._source.state, snapshot: { ...MANY, rev: MANY.rev + 1 } };
    view.panel._queueUpdate(); // new results after a cycle
    await settle();
    const drawn = all(view.panel._root, () => true).length;
    await click(all(view.panel._root, (node) => node.dataset?.focusKey?.startsWith("more-"))[0]); // Show 100 more
    await settle();
    assert.ok(all(view.panel._root, () => true).length > drawn); // more rows drawn
    assert.deepEqual(places(view), DOWN);
    await click(byKey(view.panel, "tab-excluded"));
    assert.equal(byKey(view.panel, "tab-excluded").getAttribute("aria-current"), "page");
    assert.deepEqual(places(view), TOP);
    assert.deepEqual(view.win.scrolls, [[{ top: 0, behavior: "instant" }]]);
  });
});

test("b: Export and the browser's back change the page (top); the same route set again keeps the place", async () => {
  await withDocument(async (doc) => {
    const view = await shell(doc);
    await click(byKey(view.panel, "export")); // the toolbar's Export
    assert.deepEqual(places(view), TOP);
    scrolledDown(view);
    view.panel.route = { prefix: "/haghs", path: "/zombies" }; // the browser's back (or Export's Back)
    assert.deepEqual(places(view), TOP);
    // A phone's browser puts back the old place of that URL after the draw: the next frame starts at the top again.
    Object.assign(view.around.container, { scrollTop: 900 });
    nextFrame(view);
    assert.deepEqual(places(view), [0, 0, 2, 0]);
    scrolledDown(view);
    view.panel.route = { prefix: "/haghs", path: "/zombies" }; // Home Assistant hands the same page over again
    assert.deepEqual(places(view), DOWN);
  });
});

test("b: on a phone the bottom bar starts the new page at the top; a redraw of that page keeps the place", async () => {
  await withDocument(async (doc) => {
    const view = await shell(doc, { narrow: true });
    assert.equal(byKey(view.panel, "tab-overview"), undefined); // no top tabs on a phone
    await click(byKey(view.panel, "bottom-tab-history"));
    assert.deepEqual(places(view), TOP);
    scrolledDown(view);
    view.panel._update(true); // the same page drawn again
    assert.deepEqual(places(view), DOWN);
    await click(byKey(view.panel, "bottom-tab-zombies"));
    assert.deepEqual(places(view), TOP);
  });
});
