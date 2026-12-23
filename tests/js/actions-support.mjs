// Support for the action tests (not a test file itself): a tiny DOM (node has none) with children, text,
// attributes, classes, listeners, a shadow root and the <dialog> / <select> parts the dialog uses; and action
// previews that follow the schema Python validates its real previews against.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { validate } from "./schema.mjs";

const SCHEMA = JSON.parse(readFileSync(new URL("../fixtures/panel/schema/actions_api/preview.schema.json",
  import.meta.url)));

// One preview as `haghs/action/*` answers without `confirm` (checked against the shared JSON Schema).
export function preview(action, fields = {}) {
  const value = {
    format: "haghs-action-preview/1", action, entity_id: "sensor.garage_door_battery", name: "Garage door battery",
    integration: "zha", area_name: "Garage", gain: null, label: null, labels: [], create_label: null, adds_ignore_label: false,
    would_count: null, still_excluded: null, reload_after_s: null, ...fields,
  };
  assert.deepEqual(validate(SCHEMA, value), []);
  return value;
}

class FakeClassList {
  constructor(element) {
    this._element = element;
  }

  _list() {
    return this._element.className.split(/\s+/).filter(Boolean);
  }

  add(name) {
    if (!this.contains(name)) this._element.className = [...this._list(), name].join(" ");
  }

  remove(name) {
    this._element.className = this._list().filter((item) => item !== name).join(" ");
  }

  toggle(name, on) {
    if (on ?? !this.contains(name)) this.add(name);
    else this.remove(name);
  }

  contains(name) {
    return this._list().includes(name);
  }
}

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parent = null;
    this.className = "";
    this.classList = new FakeClassList(this);
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.shadowRoot = null;
    this.disabled = false;
    this.open = false;
    this._text = "";
  }

  // Like the DOM: the parent node (b6, focusTarget skips a control inside a hidden panel).
  get parentElement() {
    return this.parent;
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  get value() {
    if (this.tagName !== "SELECT") return this._value ?? "";
    const chosen = this.children.find((option) => option.selected) ?? this.children[0];
    return chosen?.value ?? "";
  }

  set value(value) {
    if (this.tagName !== "SELECT") {
      this._value = value;
      return;
    }
    for (const option of this.children) option.selected = option.value === value;
  }

  append(...nodes) {
    for (const node of nodes) {
      // Like the DOM's append: a string becomes a text node.
      const child = typeof node === "string" ? Object.assign(new FakeNode("#text"), { _text: node }) : node;
      child.parent?._detach(child);
      child.parent = this;
      this.children.push(child);
    }
  }

  insertBefore(child, before) {
    child.parent?._detach(child);
    child.parent = this;
    const at = this.children.indexOf(before);
    this.children.splice(at < 0 ? this.children.length : at, 0, child);
  }

  _detach(child) {
    this.children = this.children.filter((item) => item !== child);
    child.parent = null;
  }

  remove() {
    this.parent?._detach(this);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === "open") this.open = true;
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  attachShadow() {
    this.shadowRoot = new FakeNode("#shadow-root");
    this.shadowRoot.host = this;
    return this.shadowRoot;
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }

  async dispatch(type, event = {}) {
    const results = (this.listeners[type] ?? []).map((listener) => listener({ type, ...event }));
    await Promise.all(results);
  }

  async click() {
    if (!this.disabled) await this.dispatch("click");
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
  }

  focus() {}
}

export function fakeDocument() {
  const doc = {
    body: new FakeNode("body"),
    documentElement: new FakeNode("html"),
    defaultView: null,
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (_ns, tag) => new FakeNode(tag),
    // Like the DOM's text node, as append makes from a string (Z-20261220-01: IDs go in as parts between <wbr>).
    createTextNode: (text) => Object.assign(new FakeNode("#text"), { _text: String(text) }),
  };
  return doc;
}

// Depth first, into shadow roots.
export function all(root, test) {
  const found = [];
  const walk = (item) => {
    if (test(item)) found.push(item);
    if (item.shadowRoot) walk(item.shadowRoot);
    for (const child of item.children) walk(child);
  };
  walk(root);
  return found;
}

export function byTag(root, tag) {
  return all(root, (item) => item.tagName === tag.toUpperCase());
}

export function button(root, text) {
  const found = byTag(root, "button").find((item) => item.textContent === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

// A clock that stands still until `tick(ms)`, back to the real one after the test (mock.timers cannot do that before
// Node 20.11).
export function stillClock(t, now = Date.now()) {
  const real = Date.now;
  let at = now;
  Date.now = () => at;
  t.after(() => {
    Date.now = real;
  });
  return { tick: (ms) => { at += ms; } };
}

// Let pending promise callbacks run (the hooks await the fake WebSocket calls).
export async function settle() {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
}
