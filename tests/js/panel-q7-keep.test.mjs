// node --test: the text area to copy by hand stays in place (Q7, correction round 2). A browser drops a text area's
// scroll position, its selection and a touch in progress when the node is taken out of the document, so a redraw
// (every calculation, every ctx.redraw) must never move it: patchChildren (dom.js) keeps nodes that stay, the shell
// keeps `main`, and the export page keeps its page, grid, card and wrapper while the area is open. A second failed
// copy of the same file keeps the open area too.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { patchChildren } from "../../custom_components/haghs/panel/frontend/dom.js";
import { exportState, load, markCopied } from "../../custom_components/haghs/panel/frontend/pages/export-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);

// A tree that behaves like the browser where it matters here: taking a node out of its parent counts as a move and
// clears what a browser clears (scroll position and selection of a text area).
class TreeNode {
  constructor(tag) {
    Object.assign(this, { tag, parent: null, childNodes: [], attributes: {}, dataset: {}, listeners: {}, style: {} });
    Object.assign(this, { className: "", textContent: "", value: "", moves: 0, scrollTop: 0 });
    Object.assign(this, { selectionStart: 0, selectionEnd: 0 });
  }

  // Z-20261220-01: id-text.js reads the tag (a style sheet stays one plain text).
  get tagName() {
    return this.tag.toUpperCase();
  }

  insertBefore(child, before) {
    if (child.parent) child.remove();
    const at = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(at, 0, child);
    child.parent = this;
  }

  append(...nodes) {
    for (const node of nodes) this.insertBefore(node, null);
  }

  remove() {
    if (!this.parent) return;
    this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1);
    this.parent = null;
    this.moves += 1;
    this.scrollTop = 0;
    this.selectionStart = 0;
    this.selectionEnd = 0;
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  addEventListener(name, fn) {
    this.listeners[name] = fn;
  }

  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  all() {
    return [this, ...this.childNodes.flatMap((child) => child.all())];
  }

  texts() {
    return this.all().map((node) => node.textContent).filter(Boolean);
  }
}

const tree = { createElement: (tag) => new TreeNode(tag), createElementNS: (_ns, tag) => new TreeNode(tag) };

async function inTree(fn) {
  const previous = globalThis.document;
  globalThis.document = tree;
  try {
    return await fn();
  } finally {
    globalThis.document = previous;
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const report = `${Array.from({ length: 80 }, (_, n) => `line ${n}`).join("\n")}\n`;

// The export page inside a `main` the way the shell draws it (patchChildren), with a failed copy behind it.
async function openArea() {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const answers = {
    "haghs/export/report": { markdown: report, filename: "r.md" },
    "haghs/export/zombies_csv": { csv: "entity_id\r\n", filename: "z.csv" },
  };
  const ctx = {
    entry: { entry_id: "home" }, snapshot: { rev: 1 }, status: "ok", state: {},
    t: (key, values) => format(EN, key, values), call: async (type) => answers[type], redraw: () => {},
  };
  const main = new TreeNode("main");
  const draw = () => inTree(() => patchChildren(main, [render(ctx)]));
  await draw();
  await settle();
  await draw();
  const copy = main.all().find((node) => node.dataset.focusKey === "copy-report");
  await inTree(() => copy.listeners.click()); // no clipboard API, no copy command here: the copy fails
  await draw();
  const area = main.all().find((node) => node.tag === "textarea");
  return { ctx, main, draw, area, answers };
}

test("patchChildren never moves a node that stays; the others go and the new ones go in around it", () => {
  const parent = new TreeNode("div");
  const [a, kept, b] = ["a", "kept", "b"].map((tag) => new TreeNode(tag));
  parent.append(a, kept, b);
  const moves = kept.moves;
  const [c, d] = ["c", "d"].map((tag) => new TreeNode(tag));
  patchChildren(parent, [c, kept, d]);
  assert.deepEqual(parent.childNodes.map((node) => node.tag), ["c", "kept", "d"]);
  assert.equal(kept.moves, moves, "the kept node was not taken out");
  assert.equal(a.parent, null);
  patchChildren(parent, [kept]);
  assert.deepEqual(parent.childNodes, [kept]);
  assert.equal(kept.moves, moves);
});

test("a redraw keeps the text area in place: its scroll position and selection stay", async () => {
  const { main, draw, area } = await openArea();
  assert.ok(area, "the area is open");
  const page = main.childNodes[0];
  const card = area.parent.parent;
  area.scrollTop = 300;
  area.setSelectionRange(0, report.length);
  const moves = area.moves;
  await draw();
  await draw();
  assert.equal(area.moves, moves, "never taken out of the document");
  assert.equal(area.scrollTop, 300);
  assert.deepEqual([area.selectionStart, area.selectionEnd], [0, report.length]);
  assert.equal(main.childNodes[0], page, "the same page node");
  assert.equal(area.parent.parent, card, "the same card");
  assert.ok(main.texts().includes(EN.panel_export_copy_failed), "the rest of the card is drawn anew");
});

test("a new file of the same variant: the area takes it in place, a whole selection stays whole", async () => {
  const { ctx, main, draw, area, answers } = await openArea();
  area.setSelectionRange(0, report.length);
  const moves = area.moves;
  answers["haghs/export/report"] = { markdown: "newer\n", filename: "r.md" };
  ctx.snapshot = { rev: 2 };
  await draw();
  await settle();
  await draw();
  assert.equal(main.all().find((node) => node.tag === "textarea"), area);
  assert.equal(area.moves, moves);
  assert.equal(area.value, "newer\n");
  assert.deepEqual([area.selectionStart, area.selectionEnd], [0, "newer\n".length]);
});

test("a second failed copy of the same file keeps the open area, its scroll position and selection", async () => {
  const { main, draw, area } = await openArea();
  area.scrollTop = 120;
  area.setSelectionRange(5, 40);
  const copy = main.all().find((node) => node.dataset.focusKey === "copy-report");
  await inTree(() => copy.listeners.click());
  await draw();
  assert.equal(main.all().find((node) => node.tag === "textarea"), area, "the same area");
  assert.equal(area.scrollTop, 120);
  assert.deepEqual([area.selectionStart, area.selectionEnd], [5, 40]);
});

test("the model: a second failed copy keeps the area of the same file; another file opens a new one", async () => {
  const slot = exportState({}, "home").slots.report;
  await load(slot, "report", async () => ({ markdown: "one\n", filename: "a.md" }), "1@t");
  markCopied(slot, false, () => {}, () => 1);
  const open = slot.manual;
  open.area = { kept: true };
  markCopied(slot, false, () => {}, () => 2);
  assert.equal(slot.manual, open);
  slot.text = "two\n"; // a file the area does not show (followFile normally prevents this)
  markCopied(slot, false, () => {}, () => 3);
  assert.notEqual(slot.manual, open);
  assert.equal(slot.manual.text, "two\n");
});

test("the shell keeps `main` and patches the root instead of replacing every node", () => {
  const shell = readFileSync(new URL("haghs-panel.js", FRONTEND), "utf8");
  const method = shell.match(/\n {2}_render\(view\) \{\n([\s\S]*?)\n {2}\}\n/);
  assert.ok(method, "_render is there");
  assert.match(method[1], /const main = \(this\._main \?\?= el\("main"\)\);/);
  assert.match(method[1], /patchChildren\(main, \[\.\.\.this\._banners\(view\), \.\.\.back, this\._page\(view, ctx\)\]\);/);
  assert.match(method[1], /patchChildren\(this\._root, nodes\);/);
  assert.doesNotMatch(method[1], /replaceChildren/);
});
