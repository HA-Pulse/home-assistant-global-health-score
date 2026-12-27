// node --test: the export page of Q7. Back leads to the page the export page was opened from (the shell pushes that
// page as history state with the Export link; Back pops it like the browser's and the app's back button), the CSV
// preview hint counts rows and says rows (6-6), and after a failed copy the card shows the whole file to copy by hand.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  BACK_STATE, backState, backTarget, withoutBackState,
} from "../../custom_components/haghs/panel/frontend/router.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const COMPONENT = new URL("../../custom_components/haghs/", import.meta.url);
const ALL = ["overview", "zombies", "excluded", "history", "settings", "export"];

// A minimal stand-in for a DOM element: what the export page calls, plus texts() and find() for the asserts.
const isNode = (value) => Boolean(value && value.isFakeNode);
const childNodes = (node) => node.children.filter(isNode);

function fakeNode(tag) {
  const node = {
    isFakeNode: true, tag, children: [], attributes: {}, dataset: {}, listeners: {}, textContent: "", className: "",
    style: { setProperty() {} },
    tagName: tag.toUpperCase(), // Z-20261220-01: id-text.js reads the tag (a style sheet stays one plain text)
  };
  // Children with a parent, as patchChildren (dom.js) uses them: a node that goes in elsewhere leaves its old parent.
  node.parent = null;
  Object.defineProperty(node, "childNodes", { get: () => node.children });
  node.insertBefore = (child, before) => {
    child.remove?.();
    const at = before === null ? node.children.length : node.children.indexOf(before);
    node.children.splice(at, 0, child);
    child.parent = node;
  };
  node.append = (...nodes) => nodes.forEach((child) => node.insertBefore(child, null));
  node.remove = () => {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = null;
  };
  node.setAttribute = (name, value) => Object.assign(node.attributes, { [name]: value });
  node.addEventListener = (name, fn) => Object.assign(node.listeners, { [name]: fn });
  node.texts = () => [node.textContent, ...childNodes(node).flatMap((child) => child.texts())].filter(Boolean);
  node.find = (predicate) => [
    ...(predicate(node) ? [node] : []), ...childNodes(node).flatMap((child) => child.find(predicate)),
  ];
  return node;
}

function withDocument(fn) {
  const previous = globalThis.document;
  globalThis.document = { createElement: fakeNode, createElementNS: (_ns, tag) => fakeNode(tag) };
  try {
    return fn();
  } finally {
    globalThis.document = previous;
  }
}

function context(answers, extra = {}) {
  const ctx = {
    entry: { entry_id: "home" },
    snapshot: { rev: 3 },
    status: "ok",
    state: {},
    t: (key, values) => format(EN, key, values),
    call: async (type) => answers[type],
    redraw: () => {},
    ...extra,
  };
  return ctx;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the Export link remembers the page it was opened from; Back pops back to it", () => {
  assert.deepEqual(backState("zombies", "?entry=home"), { [BACK_STATE]: { page: "zombies", search: "?entry=home" } });
  const from = backState("zombies", "?entry=home");
  assert.deepEqual(backTarget(from, "/haghs", "?entry=home", ALL), { href: "/haghs/zombies?entry=home", pop: true });
  // ?config_entry= and ?entry= name the same entry
  assert.equal(backTarget(backState("settings", "?config_entry=home"), "/haghs", "?entry=home", ALL).pop, true);
});

test("opened without the Export link (bookmark, link, reload of an old entry) Back shows the overview in place", () => {
  for (const state of [null, undefined, {}, { root: true }, { [BACK_STATE]: { page: "export" } },
    { [BACK_STATE]: { page: "nonsense", search: "" } }, { [BACK_STATE]: "zombies" }]) {
    assert.deepEqual(backTarget(state, "/haghs", "?entry=home", ALL), { href: "/haghs?entry=home", pop: false },
      JSON.stringify(state));
  }
  const hidden = backTarget(backState("history", ""), "/haghs", "", ["overview", "export"]);
  assert.deepEqual(hidden, { href: "/haghs", pop: false }, "a page that is not shipped is not a target");
});

test("another entry picked on the export page: Back shows the origin page of that entry, without a pop", () => {
  const target = backTarget(backState("zombies", "?entry=home"), "/haghs", "?entry=cabin", ALL);
  assert.deepEqual(target, { href: "/haghs/zombies?entry=cabin", pop: false });
});

test("Back that replaces the export page keeps Home Assistant's own history state, without the origin", () => {
  assert.equal(withoutBackState(backState("zombies", "")), null);
  assert.deepEqual(withoutBackState({ root: true, ...backState("zombies", "") }), { root: true });
  assert.equal(withoutBackState(null), null);
  assert.equal(withoutBackState("x"), null);
});

test("the export page draws Back first, as a link to its target; a click goes through the shell", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const followed = [];
  const ctx = context({}, { back: { href: "/haghs/zombies?entry=home", follow: (event) => followed.push(event) } });
  const page = withDocument(() => render(ctx));
  const [link] = page.find((node) => node.className.includes("export-back"));
  assert.equal(page.children.indexOf(link), 1, "right after the style, above the cards");
  assert.equal(link.tag, "a", "a link: no extra button among Copy and Download");
  assert.equal(link.href, "/haghs/zombies?entry=home");
  assert.deepEqual(link.texts(), [EN.panel_back]);
  assert.equal(link.dataset.focusKey, "export-back");
  assert.equal(link.find((node) => node.tag === "svg").length, 1, "the back arrow");
  const event = { button: 0 };
  link.listeners.click(event);
  assert.deepEqual(followed, [event]);
});

test("the shell pushes the origin with a link and pops on Back; no Export icon in the top bar", () => {
  const shell = readFileSync(new URL("haghs-panel.js", FRONTEND), "utf8");
  const bars = readFileSync(new URL("shell-bars.js", FRONTEND), "utf8");
  assert.match(bars, /icon\("/, "the icons of the bars are drawn here");
  assert.doesNotMatch(shell + bars, /icon\("download"\)/, "the report stands under All, not in the top bar");
  assert.match(shell, /window\.history\.pushState\(state, "", href\);/);
  assert.match(shell, /\n {2}_back\(event\) \{\n\s*if \(!this\._plainClick\(event\)\) return;\n\s*event\.preventDefault\(\);\n\s*this\._leave\(\);/);
  const back = shell.match(/\n {2}_leave\(\) \{\n([\s\S]*?)\n {2}\}\n/);
  assert.ok(back, "_leave is there");
  assert.match(back[1], /if \(target\.pop\) \{\n\s*this\._step\.back\(\);/);
  assert.match(shell, /this\._step = oneStep\(globalThis\);/, "a double tap is one step (router.js)");
  assert.doesNotMatch(shell + bars, /history\.back\(\)/, "no way back beside it");
  assert.match(back[1], /window\.history\.replaceState\(withoutBackState\(window\.history\.state\), "", target\.href\);/);
  assert.match(back[1], /new CustomEvent\("location-changed", \{ detail: \{ replace: true \} \}\)/);
  assert.match(shell, /back: \{\n\s*href: backTarget\(window\.history\.state, this\._route\?\.prefix, search, view\.available, view\.page\)\.href,/);
});

test("the shell reads the focused control before the page draws (the kept text area moves into the new tree)", () => {
  const shell = readFileSync(new URL("haghs-panel.js", FRONTEND), "utf8");
  const method = shell.match(/\n {2}_render\(view\) \{\n([\s\S]*?)\n {2}\}\n/);
  assert.ok(method, "_render is there");
  const focus = method[1].indexOf("const focusKey = this._root.activeElement?.dataset?.focusKey;");
  const page = method[1].indexOf("this._page(view, ctx)");
  assert.ok(focus >= 0 && page > focus, "focusKey is read first");
});

test("the CSV preview hint says rows and counts rows; the report's says lines and counts lines", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const rows = Array.from({ length: 41 }, (_, n) => `sensor.entity_${n},"two\r\nlines"`);
  const report = Array.from({ length: 45 }, (_, n) => `line ${n}`).join("\n") + "\n";
  const ctx = context({
    "haghs/export/report": { markdown: report, filename: "r.md" },
    "haghs/export/zombies_csv": { csv: ["entity_id,name", ...rows].join("\r\n") + "\r\n", filename: "z.csv" },
  });
  withDocument(() => render(ctx));
  await settle();
  const texts = withDocument(() => render(ctx)).texts();
  assert.ok(texts.includes("Preview. The whole table has 42 rows."), "header + 41 rows");
  assert.ok(texts.includes("Preview. The whole text has 45 lines."));
  assert.ok(!texts.some((text) => /\b42 lines\b/.test(text)), "no 'lines' for records");
});

test("the hint texts agree with their counts in every language file", () => {
  const read = (name) => JSON.parse(readFileSync(new URL(name, COMPONENT), "utf8")).common;
  const strings = read("strings.json");
  for (const name of ["translations/en.json", "translations/pt-BR.json", "translations/ja.json"]) {
    const texts = read(name);
    for (const key of ["panel_export_preview_cut", "panel_export_preview_cut_report", "panel_export_manual",
      "panel_export_select_all", "panel_back"]) {
      assert.equal(texts[key], strings[key], `${name} ${key}`);
      assert.equal(EN[key], strings[key], `texts.js ${key}`);
    }
  }
  assert.match(strings.panel_export_preview_cut, /\{count\} rows\.$/);
  assert.match(strings.panel_export_preview_cut_report, /\{count\} lines\.$/);
  const de = read("translations/de.json");
  assert.match(de.panel_export_preview_cut, /\{count\} Zeilen\.$/);
  assert.match(de.panel_export_preview_cut_report, /\{count\} Zeilen\.$/);
  assert.equal(de.panel_back, "Zurück");
  assert.equal(de.panel_export_select_all, "Alles markieren");
});

test("after a failed copy the card shows the whole file to copy by hand, the same text area on every redraw", async () => {
  const { render } = await import(new URL("pages/export.js", FRONTEND));
  const report = Array.from({ length: 60 }, (_, n) => `line ${n}`).join("\n") + "\n";
  const answers = {
    "haghs/export/report": { markdown: report, filename: "r.md" },
    "haghs/export/zombies_csv": { csv: "entity_id\r\n", filename: "z.csv" },
  };
  const ctx = context(answers);
  withDocument(() => render(ctx));
  await settle();
  const before = withDocument(() => render(ctx));
  const copy = before.find((node) => node.dataset.focusKey === "copy-report")[0];
  await withDocument(() => copy.listeners.click()); // no clipboard API and no document body here: the copy fails
  const drawn = withDocument(() => render(ctx));
  const [area] = drawn.find((node) => node.tag === "textarea");
  assert.equal(area.value, report, "the whole file, not the 40-line preview");
  assert.equal(area.readOnly, true);
  assert.equal(area.dataset.focusKey, "manual-report");
  assert.equal(drawn.find((node) => node.tag === "pre").length, 1, "only the CSV card still shows its preview");
  assert.ok(drawn.texts().includes(EN.panel_export_copy_failed));
  assert.ok(drawn.texts().includes(EN.panel_export_manual));
  const [all] = drawn.find((node) => node.dataset.focusKey === "select-all-report");
  assert.equal(all.textContent, EN.panel_export_select_all);
  const picked = [];
  Object.assign(area, {
    focus: () => picked.push("focus"),
    select: () => picked.push("select"),
    setSelectionRange: (start, end) => picked.push([start, end]),
  });
  all.listeners.click();
  assert.deepEqual(picked, ["focus", "select", [0, report.length]]);

  answers["haghs/export/report"] = { markdown: "newer\n", filename: "r.md" };
  ctx.snapshot = { rev: 4 }; // the next calculation, a minute later
  withDocument(() => render(ctx));
  await settle();
  const later = withDocument(() => render(ctx));
  assert.equal(later.find((node) => node.tag === "textarea")[0], area, "the same node: its selection stays");
  assert.equal(area.value, "newer\n", "the file Copy and Download take");
});
