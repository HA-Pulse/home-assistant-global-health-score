// node --test: the export page module (P6) is shipped: `available = true`, no pending stub, and render(ctx) draws
// both cards and asks for both files, anonymized. A tiny stand-in for `document` replaces the browser here; the
// browser check of the real page runs with Playwright outside the repository.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { PAGES, availablePages } from "../../custom_components/haghs/panel/frontend/router.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);

class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.listeners = {};
    this.textContent = "";
    this.className = "";
  }

  // Z-20261220-01: id-text.js reads the tag (a style sheet stays one plain text).
  get tagName() {
    return this.tag.toUpperCase();
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  addEventListener(name, fn) {
    this.listeners[name] = fn;
  }

  // Every text in the tree, depth first.
  texts() {
    return [this.textContent, ...this.children.flatMap((child) => (child instanceof FakeNode ? child.texts() : []))]
      .filter(Boolean);
  }

  find(predicate) {
    if (predicate(this)) return [this];
    return this.children.flatMap((child) => (child instanceof FakeNode ? child.find(predicate) : []));
  }
}

function withDocument(fn) {
  const previous = globalThis.document;
  globalThis.document = { createElement: (tag) => new FakeNode(tag) };
  try {
    return fn();
  } finally {
    globalThis.document = previous;
  }
}

function context(answers) {
  const calls = [];
  let redraws = 0;
  const ctx = {
    entry: { entry_id: "home" },
    snapshot: { rev: 3 },
    status: "ok",
    state: {},
    t: (key, values) => format(EN, key, values),
    call: async (type, params) => {
      calls.push([type, params]);
      return answers[type];
    },
    redraw: () => {
      redraws += 1;
    },
  };
  return { ctx, calls, redraws: () => redraws };
}

test("the export page is shipped: available, in the page list, without the pending stub", async () => {
  const page = await import(new URL("pages/export.js", FRONTEND));
  assert.equal(page.available, true);
  const source = readFileSync(new URL("pages/export.js", FRONTEND), "utf8");
  assert.doesNotMatch(source, /pendingPage|pending\.js/);
  assert.ok(availablePages({ export: page }).includes("export"));
  assert.equal(PAGES.find((item) => item.id === "export").tab ?? false, false, "reached from the toolbar icon and All");
});

test("render draws both cards, asks for both files anonymized and shows them once they arrive", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const answers = {
    "haghs/export/report": { markdown: "# HAGHS report\n\n## Summary\n", filename: "haghs-report-2026-12-10.md" },
    "haghs/export/zombies_csv": { csv: "entity_id,name\r\nsensor.entity_001,Entity 001\r\n", filename: "z.csv" },
  };
  const { ctx, calls, redraws } = context(answers);
  const first = withDocument(() => render(ctx));
  const texts = first.texts();
  for (const key of ["panel_export_report_title", "panel_export_csv_title", "panel_export_anonymize",
    "panel_export_anonymize_csv", "panel_export_note", "panel_export_download_md", "panel_export_download_csv"]) {
    assert.ok(texts.includes(EN[key]), key);
  }
  assert.ok(!texts.includes(EN.panel_page_pending));
  assert.ok(texts.includes(EN.panel_loading));
  assert.deepEqual(calls, [
    ["haghs/export/report", { anonymize: true }],
    ["haghs/export/zombies_csv", { anonymize: true }],
  ]);
  const switches = first.find((node) => node.attributes.role === "switch");
  assert.equal(switches.length, 2);
  assert.ok(switches.every((node) => node.checked === true), "anonymize is on by default");
  const buttons = first.find((node) => node.tag === "button");
  assert.ok(buttons.every((node) => node.disabled === true), "no Copy or Download before the file is there");

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(redraws(), 2);
  const second = withDocument(() => render(ctx));
  assert.equal(calls.length, 2, "the same rev and variant are not read again");
  const pre = second.find((node) => node.tag === "pre").map((node) => node.textContent);
  assert.deepEqual(pre, ["# HAGHS report\n\n## Summary", "entity_id,name\nsensor.entity_001,Entity 001"]);
  assert.ok(second.find((node) => node.tag === "button" && node.textContent === EN.panel_export_copy)
    .every((node) => node.disabled === false));
});

test("while the first snapshot loads the page asks for nothing; then once, with its rev", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const { ctx, calls } = context({
    "haghs/export/report": { markdown: "# HAGHS report\n", filename: "r.md" },
    "haghs/export/zombies_csv": { csv: "entity_id\r\n", filename: "z.csv" },
  });
  Object.assign(ctx, { snapshot: null, status: "loading" });
  const waiting = withDocument(() => render(ctx));
  assert.deepEqual(calls, []);
  assert.equal(waiting.texts().filter((text) => text === EN.panel_loading).length, 2);
  Object.assign(ctx, { snapshot: { rev: 1 }, status: "ok" });
  withDocument(() => render(ctx));
  await new Promise((resolve) => setImmediate(resolve));
  withDocument(() => render(ctx));
  assert.equal(calls.length, 2);
  ctx.snapshot = { rev: 2 };
  withDocument(() => render(ctx));
  assert.equal(calls.length, 4, "a new cycle reads both files again");
});

test("an error shows the text of its code and a Retry button", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const { ctx } = context({});
  ctx.call = async () => {
    throw { code: "incomplete", message: "No complete HAGHS cycle yet" };
  };
  withDocument(() => render(ctx));
  await new Promise((resolve) => setImmediate(resolve));
  const drawn = withDocument(() => render(ctx));
  assert.equal(drawn.texts().filter((text) => text === EN.panel_error_incomplete).length, 2);
  assert.equal(drawn.find((node) => node.tag === "button" && node.textContent === EN.panel_retry).length, 2);
});

test("a new cycle keeps the last files on screen with Copy and Download until the new ones arrive", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const { ctx, calls } = context({
    "haghs/export/report": { markdown: "# HAGHS report\n", filename: "r.md" },
    "haghs/export/zombies_csv": { csv: "entity_id\r\nsensor.entity_001\r\n", filename: "z.csv" },
  });
  withDocument(() => render(ctx));
  await new Promise((resolve) => setImmediate(resolve));
  ctx.call = () => new Promise(() => {}); // the files of the next cycle are still on their way
  ctx.snapshot = { rev: 4 };
  const drawn = withDocument(() => render(ctx));
  assert.equal(calls.length, 2, "only the first cycle answered");
  assert.ok(!drawn.texts().includes(EN.panel_loading));
  const pre = drawn.find((node) => node.tag === "pre").map((node) => node.textContent);
  assert.deepEqual(pre, ["# HAGHS report", "entity_id\nsensor.entity_001"]);
  const buttons = drawn.find((node) => node.tag === "button");
  assert.equal(buttons.length, 4);
  assert.ok(buttons.every((node) => node.disabled === false));
});

test("after an entry reload the same rev with a new calculation time reads both files again", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const { ctx, calls } = context({
    "haghs/export/report": { markdown: "# HAGHS report\n", filename: "r.md" },
    "haghs/export/zombies_csv": { csv: "entity_id\r\n", filename: "z.csv" },
  });
  ctx.snapshot = { rev: 1, computed_at: "2026-12-10T10:00:00+00:00" };
  withDocument(() => render(ctx));
  await new Promise((resolve) => setImmediate(resolve));
  withDocument(() => render(ctx));
  assert.equal(calls.length, 2);
  ctx.snapshot = { rev: 1, computed_at: "2026-12-10T10:05:00+00:00" }; // the new coordinator's first cycle
  withDocument(() => render(ctx));
  assert.equal(calls.length, 4);
});

test("the CSV card counts records in its preview note", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const rows = Array.from({ length: 41 }, (_, n) => `sensor.entity_${n},"two\r\nlines"`);
  const { ctx } = context({
    "haghs/export/report": { markdown: "# HAGHS report\n", filename: "r.md" },
    "haghs/export/zombies_csv": { csv: ["entity_id,name", ...rows].join("\r\n") + "\r\n", filename: "z.csv" },
  });
  withDocument(() => render(ctx));
  await new Promise((resolve) => setImmediate(resolve));
  const drawn = withDocument(() => render(ctx));
  assert.ok(drawn.texts().includes(format(EN, "panel_export_preview_cut", { count: 42 })));
  const csv = drawn.find((node) => node.tag === "pre")[1].textContent;
  assert.ok(csv.endsWith(`sensor.entity_38,"two\nlines"`), "40 whole records: the header and 39 rows");
});
