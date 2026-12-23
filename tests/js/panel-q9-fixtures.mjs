// Shared stand-ins for the overview page tests (Q4 lists, Q9 texts and look): a minimal `document` whose nodes keep
// their text, children, listeners and the custom properties set through `style.setProperty`, and the page context
// of the overview with a given sensor state and snapshot.
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

export class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = { props: {}, setProperty(name, value) { this.props[name] = value; } };
    this.listeners = {};
    this.className = "";
    this.open = false;
    this._text = "";
    // The (i) note of #295 on the overview and the Zombies page toggles classes.
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, on = !classes.has(name)) => (on ? classes.add(name) : classes.delete(name), on),
    };
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  get lastChild() {
    return this.children.at(-1);
  }

  append(...nodes) {
    this.children.push(...nodes.map((node) => (typeof node === "string" ? Object.assign(new FakeNode("#text"), { _text: node }) : node)));
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  addEventListener(name, fn) {
    this.listeners[name] = fn;
  }

  find(predicate) {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap((child) => child.find(predicate))];
  }
}

// Runs `fn` with the stand-in `document` and puts the previous one back.
export function withDocument(fn) {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (ns, tag) => new FakeNode(tag),
    createTextNode: (text) => Object.assign(new FakeNode("#text"), { _text: text }),
  };
  try {
    return fn();
  } finally {
    globalThis.document = previous;
  }
}

// The overview's page context: the score sensor in `state` with `attributes`, the snapshot, and `callWS` for the
// requests the page makes (by default no translations).
export function overviewContext({ state, attributes, snapshot, callWS = async () => ({ resources: {} }) }) {
  return {
    hass: { locale: { language: "en" }, states: {}, callWS },
    texts: EN,
    t: (key, values) => format(EN, key, values),
    state: {},
    entry: { entry_id: "entry" },
    stateObj: { entity_id: "sensor.system_ha_global_health_score", state, attributes },
    snapshot,
    moreInfo: (className, id, text) => Object.assign(new FakeNode("a"), { className: className ?? "", href: id, _text: text ?? "" }),
    link: (className, href, text) => Object.assign(new FakeNode("a"), { className: className ?? "", href, _text: text ?? "" }),
    href: (page) => `/haghs/${page}?entry=entry`,
    redraw: () => {},
  };
}
