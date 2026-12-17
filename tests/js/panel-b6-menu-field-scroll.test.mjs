// node --test: b6 (smoke of #338, Z-20261217-11). On a phone a long search overflows the narrow search field; when the
// focus leaves it for ⋯, the browser scrolls the field's text back, which is a `scroll` event in the panel's shadow
// root. Both ⋯ menus (a zombie row's, and the row menu of updates, repairs and devices) closed on every scroll and so
// closed at once. Now a scroll closes them only when it can move the button: the page's own, or one of an element that
// holds the button (scrollMovesAnchor); wheel, touch move, resize and a moved button still close them.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as dom from "../../custom_components/haghs/panel/frontend/dom.js";
import { zombieMoreMenu } from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { rowMenu } from "../../custom_components/haghs/panel/frontend/view-menu.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { FakeTarget, LayoutNode, fakeDom, setGlobals } from "./panel-290-fixtures.mjs";

const RECT = Object.freeze({ top: 360, bottom: 404, left: 329, right: 373, width: 44, height: 44 });
const t = (key, values) => format(EN, key, values);

// The page around a button: document > container (HA's scroller, light DOM of an outer root) > outer shadow root >
// panel host > panel shadow root > list > row > the button; the search field sits in the same panel root beside it.
function page(button) {
  const doc = { nodeType: 9 };
  const container = { nodeType: 1, parentNode: doc, name: "container" };
  const host = { nodeType: 1, parentNode: container, name: "haghs-panel" };
  const panelRoot = { nodeType: 11, parentNode: null, host };
  const list = { nodeType: 1, parentNode: panelRoot, name: "list" };
  const row = { nodeType: 1, parentNode: list, name: "row" };
  const field = { nodeType: 1, parentNode: panelRoot, name: "input.search" };
  const tabs = { nodeType: 1, parentNode: panelRoot, name: "nav.tabs" };
  button.parentNode = row;
  return { doc, container, host, list, row, field, tabs };
}

const scroll = (path) => ({ type: "scroll", composedPath: () => path });

test("scrollMovesAnchor: the page and every holder of the button can move it, a field or a side scroller cannot", () => {
  assert.equal(typeof dom.scrollMovesAnchor, "function", "dom.js has scrollMovesAnchor");
  const { scrollMovesAnchor } = dom;
  const button = { nodeType: 1 };
  const at = page(button);
  const body = { nodeType: 1 };
  const restore = setGlobals({ document: { body, documentElement: { nodeType: 1 } } });
  try {
    assert.equal(scrollMovesAnchor(scroll([at.field, at.doc]), button), false, "the search field's own text");
    assert.equal(scrollMovesAnchor(scroll([at.tabs]), button), false, "a scroller beside the button");
    assert.equal(scrollMovesAnchor(scroll([at.list]), button), true, "the list holding the row");
    assert.equal(scrollMovesAnchor(scroll([at.container]), button), true, "HA's scroller, across the shadow root");
    assert.equal(scrollMovesAnchor(scroll([at.doc]), button), true, "the document");
    assert.equal(scrollMovesAnchor(scroll([body]), button), true, "the body");
    assert.equal(scrollMovesAnchor(scroll([globalThis.document.documentElement]), button), true, "the root element");
    assert.equal(scrollMovesAnchor(scroll([]), button), true, "no target: closes as before");
    assert.equal(scrollMovesAnchor({ type: "scroll" }, button), true, "no path at all: closes as before");
  } finally {
    restore();
  }
});

// A zombie row's ⋯ menu, opened, with the window's and the roots' listeners.
function openZombieMenu() {
  const win = new FakeTarget();
  const restore = setGlobals({
    document: fakeDom({ rect: RECT }),
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    innerHeight: 844,
    innerWidth: 390,
  });
  const ctx = { t, snapshot: { actions_enabled: { delete_entity: true } } };
  const [wrap] = zombieMoreMenu({ entity_id: "sensor.haghs_gallery_shed_signal_strength", removable: true,
    device_id: null }, ctx);
  const more = wrap.children.find((child) => child.tagName === "BUTTON");
  const at = page(more);
  more.dispatch("click");
  const open = () => wrap.children.some((child) => child.className === "hg-irr-menu");
  const fire = (type, path) => [...(win.listeners[type] ?? [])].forEach((listener) => listener({ type, composedPath: () => path }));
  return { win, wrap, more, at, open, fire, restore };
}

test("a zombie row's ⋯ menu stays open when the search field scrolls its text, and a page scroll still closes it", () => {
  const z = openZombieMenu();
  try {
    assert.equal(z.open(), true);
    z.fire("scroll", [z.at.field, z.at.doc]); // the long search's text scrolls back as the focus leaves the field
    assert.equal(z.open(), true, "the field's own scroll leaves the menu open");
    assert.equal(z.more.attributes["aria-expanded"], "true");
    z.fire("scroll", [z.at.tabs]); // a scroller beside the button
    assert.equal(z.open(), true);
    z.fire("scroll", [z.at.container]); // HA's scroller under the panel: the page scrolls
    assert.equal(z.open(), false, "a real page scroll still closes it");
    assert.equal(z.more.attributes["aria-expanded"], "false");
    for (const type of ["scroll", "wheel", "touchmove", "resize"]) assert.equal(z.win.count(type), 0, type);
  } finally {
    z.restore();
  }
});

test("a zombie row's ⋯ menu: wheel, touch move and resize still close it whatever their target", () => {
  const z = openZombieMenu();
  try {
    for (const type of ["wheel", "touchmove", "resize"]) {
      if (!z.open()) z.more.dispatch("click");
      assert.equal(z.open(), true, type);
      z.fire(type, [z.at.field]);
      assert.equal(z.open(), false, type);
    }
  } finally {
    z.restore();
  }
});

test("the row ⋯ menu (updates, repairs, devices) stays open on the field's scroll and closes on a page scroll", () => {
  const panelRoot = new FakeTarget();
  const win = new FakeTarget();
  const doc = new FakeTarget();
  Object.assign(doc, {
    createElement: (tag) => new LayoutNode(tag, { rect: RECT, root: panelRoot }),
    createElementNS: (_ns, tag) => new LayoutNode(tag, { rect: RECT, root: panelRoot }),
  });
  panelRoot.host = { getRootNode: () => doc };
  const restore = setGlobals({
    document: doc,
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    innerHeight: 844,
    innerWidth: 390,
  });
  try {
    const link = Object.assign(doc.createElement("a"), { href: "/config/updates", _text: EN.panel_fix_open });
    const [wrap] = rowMenu({ t }, [link], "more-update.a");
    const [button, menu] = wrap.children;
    const at = page(button);
    button.click();
    assert.equal(menu.hidden, false);
    panelRoot.fire("scroll", [at.field]);
    assert.equal(menu.hidden, false, "the field's own scroll leaves the menu open");
    win.fire("scroll", [at.field, at.doc]);
    assert.equal(menu.hidden, false);
    panelRoot.fire("scroll", [at.list]); // the list holding the row scrolls: the button moves
    assert.equal(menu.hidden, true);
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.equal(panelRoot.count("scroll"), 0);
    for (const type of ["scroll", "wheel", "touchmove", "resize"]) assert.equal(win.count(type), 0, type);
  } finally {
    restore();
  }
});
