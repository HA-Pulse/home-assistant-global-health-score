// Shared scaffolding of the #290 panel tests (not a test file itself): elements with layout on top of the action
// tests' tiny DOM (actions-support.mjs), event targets for roots and the window, swapping globals, a fake document,
// a tree walk and the page context of the Excluded page.
import { mock } from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { fakeDocument } from "./actions-support.mjs";

const BaseNode = fakeDocument().createElement("div").constructor;
const NO_RECT = Object.freeze({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 });
// Where an open "More" menu measures itself at the fixed origin (its size; a shifted origin moves top and left).
export const MENU_ORIGIN = Object.freeze({ top: 0, left: 0, width: 240, height: 150, bottom: 150, right: 240 });

// A root, a document or the window: listeners per type, counted, fired with a composed path.
export class FakeTarget {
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

// An element with a style, a rect (a menu answers MENU_ORIGIN or `menuOrigin`) and a root node.
export class LayoutNode extends BaseNode {
  constructor(tag, { rect = NO_RECT, root = null, menuOrigin = MENU_ORIGIN } = {}) {
    super(tag);
    this.style = {};
    this.rect = rect;
    this.root = root;
    this.menuOrigin = menuOrigin;
    this.isConnected = true;
  }

  replaceChildren(...nodes) {
    for (const child of [...this.children]) this._detach(child);
    this.append(...nodes);
  }

  getBoundingClientRect() {
    return this.className === "hg-irr-menu" ? { ...this.menuOrigin } : { ...this.rect };
  }

  getRootNode() {
    return this.root ?? { querySelector: () => null };
  }
}

// A document whose elements are LayoutNodes made with `options`.
export function fakeDom(options = {}) {
  return {
    createElement: (tag) => new LayoutNode(tag, options),
    createElementNS: (_ns, tag) => new LayoutNode(tag, options),
    createTextNode: (text) => Object.assign(new LayoutNode("#text"), { _text: String(text) }),
    addEventListener() {},
    removeEventListener() {},
  };
}

// Sets globals for a test; the function it returns puts the old values back.
export function setGlobals(values) {
  const saved = Object.keys(values).map((key) => [key, Object.hasOwn(globalThis, key), globalThis[key]]);
  Object.assign(globalThis, values);
  return () => {
    for (const [key, had, value] of saved) {
      if (had) globalThis[key] = value;
      else delete globalThis[key];
    }
  };
}

// Runs `run` (sync or async) with a fake document.
export async function withDocument(run, options = {}) {
  const restore = setGlobals({ document: fakeDom(options) });
  try {
    return await run();
  } finally {
    restore();
  }
}

export function walk(root, test, found = []) {
  if (test(root)) found.push(root);
  for (const child of root.children) walk(child, test, found);
  return found;
}

// The `ctx` the shell gives the Excluded page.
export function pageContext(snapshot, state = {}) {
  return {
    snapshot, state, texts: EN, redraw: mock.fn(), entry: { entry_id: "e1" }, hass: { localize: mock.fn(() => "") },
    t: (key, values) => format(EN, key, values), href: (page) => `/haghs/${page}`,
    link: (_icon, href, label) => Object.assign(new LayoutNode("a"), { href, _text: label ?? "" }),
    moreInfo: (_icon, entityId, label) => Object.assign(new LayoutNode("a"), { href: entityId, _text: label ?? "" }),
    call: mock.fn(), refresh: mock.fn(),
  };
}
