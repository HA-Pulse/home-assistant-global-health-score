// node --test: P5 ships the settings page. It is available, draws its sections and fields (no stub), reads the
// options, labels and texts once, and its section links keep the entry. A minimal stand-in for `document` is
// enough: the page builds nodes with createElement / createElementNS and textContent only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as settings from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.className = "";
    this.textContent = "";
    this.listeners = {};
    const node = this;
    this.classList = {
      add: (name) => { node.className = `${node.className} ${name}`.trim(); },
      toggle() {},
    };
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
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
};

function context(answers, section = null) {
  const calls = [];
  const ctx = {
    hass: {
      language: "en",
      states: {},
      callWS: async (message) => {
        calls.push(message);
        return answers[message.type];
      },
    },
    narrow: false,
    t: (key, values) => format(EN, key, values),
    entry: { entry_id: "haghs_entry", title: "Home" },
    listed: true,
    section,
    state: {},
    link: (className, href, text) => {
      const node = new FakeNode("a");
      node.className = className ?? "";
      node.href = href;
      node.textContent = text ?? "";
      return node;
    },
    href: () => "/haghs/settings?entry=haghs_entry",
    redraw: () => {},
  };
  return { ctx, calls };
}

const ANSWERS = {
  "haghs/options/get": fixture("options-default"),
  "frontend/get_translations": {
    resources: { "component.haghs.options.step.init.data.backup_outside_ha": "Backups are made outside" },
  },
  "config/label_registry/list": [{ label_id: "haghs_ignore", name: "HAGHS ignore" }],
  "config_entries/get": [],
};

test("P5: the settings page is available and has no stub", () => {
  assert.equal(settings.available, true);
  const source = readFileSync(new URL("pages/settings.js", FRONTEND), "utf8");
  assert.doesNotMatch(source, /pendingPage|panel_page_pending/);
});

test("the settings page reads its data once and then draws the section with its fields", async () => {
  const { ctx, calls } = context(ANSWERS, "backup");
  const loading = settings.render(ctx);
  assert.match(loading.text, new RegExp(EN.panel_loading));
  await tick();
  const page = settings.render(ctx);
  assert.deepEqual(calls.map((call) => call.type).sort(), [
    "config/label_registry/list", "config_entries/get", "frontend/get_translations", "haghs/options/get",
  ]);
  assert.deepEqual(calls.find((call) => call.type === "frontend/get_translations"),
    { type: "frontend/get_translations", language: "en", category: "options", integration: ["haghs"] });
  assert.doesNotMatch(page.text, new RegExp(EN.panel_page_pending));
  const sections = page.all((node) => node.tagName === "A" && node.className.startsWith("sec"));
  assert.deepEqual(sections.map((node) => node.href), [
    "ignore", "zombies_stale", "backup", "measurement", "integrations", "panel",
  ].map((id) => `/haghs/settings?entry=haghs_entry&section=${id}`));
  assert.deepEqual(sections.filter((node) => node.getAttribute("aria-current") === "page").map((n) => n.textContent),
    [EN.panel_settings_section_backup]);
  const fields = page.all((node) => node.className === "field").map((node) => node.dataset.key);
  assert.deepEqual(fields, ["backup_external_sensor", "backup_external_max_age_days", "backup_outside_ha"]);
  assert.match(page.text, /Backups are made outside/);
  assert.match(page.text, /\/haghs\/settings\?section=backup/);
  const toggle = page.all((node) => node.attributes.role === "switch");
  assert.equal(toggle.length, 1);
  assert.equal(toggle[0].checked, false);
});

test("an entry that is not loaded: its settings with a note naming it", async () => {
  const answers = { ...ANSWERS, "config_entries/get": [
    { entry_id: "haghs_entry", domain: "haghs", title: "Cabin", state: "setup_retry", disabled_by: null },
  ] };
  const { ctx } = context(answers);
  ctx.listed = false;
  settings.render(ctx);
  await tick();
  const page = settings.render(ctx);
  assert.match(page.text, /Cabin is not loaded right now/);
  assert.ok(page.all((node) => node.className === "field").length > 0);
});

test("a refused read shows its error and Try again", async () => {
  const { ctx } = context({ ...ANSWERS, "haghs/options/get": undefined });
  ctx.hass.callWS = async (message) => {
    if (message.type === "haghs/options/get") throw { code: "not_found", message: "gone" };
    return ANSWERS[message.type];
  };
  settings.render(ctx);
  await tick();
  const page = settings.render(ctx);
  assert.match(page.text, new RegExp(EN.panel_error_not_found));
  assert.match(page.text, new RegExp(EN.panel_retry));
});
