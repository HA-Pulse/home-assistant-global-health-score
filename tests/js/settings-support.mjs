// Shared stand-ins for the settings page tests: a minimal `document` that draws the page where a test looks at it,
// a fake server with the stored options and every request, and the page context. Importing this module installs
// the stand-in `document`.
import { readFileSync } from "node:fs";

import { SET } from "../../custom_components/haghs/panel/frontend/pages/settings-model.js";
import { pageState } from "../../custom_components/haghs/panel/frontend/pages/settings-state.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

export const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));

export const tick = async (n = 3) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

export class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.className = "";
    this.textContent = "";
    const node = this;
    this.classList = {
      add: (name) => { node.className = `${node.className} ${name}`.trim(); },
      toggle() {},
    };
  }

  append(...nodes) {
    this.children.push(...nodes.filter((node) => typeof node === "object"));
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  addEventListener(type, listener) {
    (this.listeners ??= {})[type] = listener;
  }

  get text() {
    return [this.textContent, ...this.children.map((child) => child.text)].join(" ");
  }

  all(predicate) {
    const found = predicate(this) ? [this] : [];
    return found.concat(...this.children.map((child) => child.all(predicate)));
  }
}

globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createElementNS: (_ns, tag) => new FakeNode(tag),
  // A text node keeps its text as its own (Z-20261220-01: the score sensor's ID goes in as parts between <wbr>).
  createTextNode: (text) => Object.assign(new FakeNode("#text"), { textContent: String(text) }),
};

// A fake server: the stored values, every request, and the answers to options/set (by default the change is
// saved). `hold` keeps set requests waiting until `release` answers them.
export function server(values = fixture("options-default").values) {
  const sent = [];
  const waiting = [];
  const fake = {
    stored: { ...values },
    sent,
    hold: false,
    answer: null, // (changes) => result, or throws
    sets: () => sent.filter((message) => message.type === SET).map((message) => message.changes),
    reads: (type) => sent.filter((message) => message.type === type).length,
    release(result) {
      const { resolve, reject, message } = waiting.shift();
      if (result instanceof Error || result?.code) reject(result);
      else resolve(result ?? fake.apply(message.changes));
    },
    apply(changes) {
      fake.stored = { ...fake.stored, ...changes };
      return { format: "haghs-options/1", ok: true, values: { ...fake.stored }, errors: {} };
    },
    callWS: async (message) => {
      sent.push(message);
      if (message.type === "haghs/options/get") return { ...fixture("options-default"), values: { ...fake.stored } };
      if (message.type === "config_entries/get") return [];
      if (message.type === "config/label_registry/list") return [];
      if (message.type === "frontend/get_translations") {
        return { resources: {
          "component.haghs.options.step.init.data.stale_threshold_hours": "Stale threshold (hours)",
          "component.haghs.options.error.invalid_stale_threshold": "Enter a whole number of hours from 1 to 8760.",
        } };
      }
      if (message.type === SET) {
        if (fake.hold) return new Promise((resolve, reject) => waiting.push({ resolve, reject, message }));
        return fake.answer ? fake.answer(message.changes) : fake.apply(message.changes);
      }
      throw { code: "error" };
    },
  };
  return fake;
}

export function context(fake, overrides = {}) {
  return {
    hass: { language: "en", states: {}, callWS: fake.callWS },
    narrow: false,
    texts: EN,
    t: (key, values) => format(EN, key, values),
    entry: { entry_id: "home", title: "Home" },
    listed: true,
    section: null,
    state: {},
    snapshot: { rev: 1 },
    status: "ok",
    link: (className, href, text) => {
      const node = new FakeNode("a");
      node.className = className ?? "";
      node.href = href;
      node.textContent = text ?? "";
      return node;
    },
    href: () => "/haghs/settings?entry=home",
    redraw: () => {},
    ...overrides,
  };
}

export async function loaded(fake, overrides = {}) {
  const ctx = context(fake, overrides);
  render(ctx);
  await tick();
  return { ctx, state: pageState(ctx) };
}
