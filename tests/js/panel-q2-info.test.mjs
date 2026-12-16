// node --test: package Q2 of v2.6.0b3, the (i) building block (info.js) for long explanations: a short line with an
// (i) button; hover opens it where the device hovers, a click or tap toggles it everywhere, keyboard focus opens it,
// Escape closes it; the footnote of "What helps most" and the hint of the Zombies page use it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, byTag } from "./actions-support.mjs";
import { richDocument } from "./panel-q2-fixtures.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const sample = JSON.parse(readFileSync(new URL("../fixtures/panel/snapshot-sample.json", import.meta.url), "utf-8"));
const info = () => import(new URL("info.js", FRONTEND));

// A rich fake document in place; the hover is on unless the options say otherwise.
async function withDocument(options, run) {
  const original = globalThis.document;
  const doc = richDocument({ hover: true, ...options });
  globalThis.document = doc;
  try {
    return await run(doc);
  } finally {
    globalThis.document = original;
  }
}

function parts(note) {
  const [button] = byTag(note, "BUTTON");
  const pop = all(note, (node) => node.className === "info-pop")[0];
  const style = byTag(note, "STYLE")[0];
  return { button, pop, style, open: () => note.classList.contains("open") };
}

test("(i): a short line and a button that names and controls the long text", async () => {
  const { infoNote } = await info();
  await withDocument({}, () => {
    const note = infoNote("Short", "The long explanation.", "More information");
    const { button, pop } = parts(note);
    assert.ok(note.classList.contains("note") && note.classList.contains("info"));
    assert.equal(all(note, (node) => node.className === "info-line")[0].textContent, "Shorti");
    assert.equal(button.attributes.type ?? button.type, "button");
    assert.equal(button.attributes["aria-label"], "More information");
    assert.equal(button.attributes["aria-expanded"], "false");
    assert.equal(button.attributes["aria-controls"], pop.id);
    assert.equal(button.attributes["aria-describedby"], pop.id);
    assert.equal(pop.attributes.role, "tooltip");
    assert.equal(pop.textContent, "The long explanation.");
    // Two notes never share an ID.
    assert.notEqual(parts(infoNote("a", "b", "c")).pop.id, pop.id);
  });
});

test("(i): hover opens only where the device hovers, through the CSS media query", async () => {
  const { INFO_STYLES, HOVER_QUERY } = await info();
  assert.equal(HOVER_QUERY, "(hover: hover) and (pointer: fine)");
  const media = INFO_STYLES.slice(INFO_STYLES.indexOf(`@media ${HOVER_QUERY}`));
  assert.match(media, /^@media \(hover: hover\) and \(pointer: fine\) \{\s*\.info:hover \.info-pop \{ display: block; \}/);
  // Outside the query the text is closed unless opened by click, tap or keyboard.
  assert.match(INFO_STYLES, /\.info-pop \{ display: none;/);
  assert.match(INFO_STYLES, /\.info\.open \.info-pop \{ display: block; \}/);
  assert.match(INFO_STYLES, /\.info\.esc \.info-pop \{ display: none; \}/);
});

test("(i): a click or tap toggles the text on every device", async () => {
  const { infoNote, resetInfoNotes } = await info();
  for (const hover of [true, false]) {
    resetInfoNotes();
    await withDocument({ hover }, async () => {
      const note = infoNote("Short", "Long", "More information");
      const { button, open } = parts(note);
      await button.click();
      assert.equal(open(), true, `hover ${hover}`);
      assert.equal(button.attributes["aria-expanded"], "true");
      await button.click();
      assert.equal(open(), false);
      assert.equal(button.attributes["aria-expanded"], "false");
    });
  }
});

test("(i): keyboard focus opens, a tap's focus does not, blur closes", async () => {
  const { infoNote } = await info();
  await withDocument({ hover: false }, async () => {
    const note = infoNote("Short", "Long", "More information");
    const { button, open } = parts(note);
    button.matches = () => false; // a tap focuses without :focus-visible
    await button.dispatch("focus");
    assert.equal(open(), false);
    button.matches = (selector) => selector === ":focus-visible";
    await button.dispatch("focus");
    assert.equal(open(), true);
    assert.equal(button.attributes["aria-expanded"], "true");
    await button.dispatch("blur");
    assert.equal(open(), false);
  });
});

test("(i): Escape closes, also over a hover, until the pointer leaves", async () => {
  const { infoNote } = await info();
  await withDocument({ hover: true }, async (doc) => {
    const note = infoNote("Short", "Long", "More information");
    const { button, open } = parts(note);
    await note.dispatch("mouseenter");
    assert.equal(button.attributes["aria-expanded"], "true");
    assert.ok(doc.listeners.keydown?.size, "listens for Escape while hovered");
    await button.click();
    assert.equal(open(), true);
    for (const listener of doc.listeners.keydown) listener({ key: "Escape" });
    assert.equal(open(), false);
    assert.ok(note.classList.contains("esc"));
    assert.equal(button.attributes["aria-expanded"], "false");
    await note.dispatch("mouseleave");
    assert.ok(!note.classList.contains("esc"));
    assert.equal(doc.listeners.keydown.size, 0, "lets go of the document when closed and not hovered");
    // Escape on the focused button itself.
    button.matches = (selector) => selector === ":focus-visible";
    await button.dispatch("focus");
    assert.equal(open(), true);
    await note.dispatch("keydown", { key: "Escape" });
    assert.equal(open(), false);
  });
});

test("(i): without a hover device, mouseenter opens nothing", async () => {
  const { infoNote } = await info();
  await withDocument({ hover: false }, async () => {
    const note = infoNote("Short", "Long", "More information");
    await note.dispatch("mouseenter");
    assert.equal(parts(note).button.attributes["aria-expanded"], "false");
  });
});

test("(i): a pinned text stays open when the page draws again; a tap outside closes it", async () => {
  const { infoNote, resetInfoNotes } = await info();
  resetInfoNotes();
  await withDocument({ hover: false }, async (doc) => {
    const first = infoNote("Short", "Long", "More information", { key: "zombies" });
    assert.equal(parts(first).button.dataset.focusKey, "info-zombies");
    await parts(first).button.click();
    first.isConnected = false; // the page drew itself again
    const second = infoNote("Short", "Long", "More information", { key: "zombies" });
    assert.equal(parts(second).open(), true);
    // A tap somewhere else: the old note lets go, the new one closes.
    for (const listener of [...doc.listeners.click]) listener({ composedPath: () => [] });
    assert.equal(parts(second).open(), false);
    assert.equal(parts(infoNote("Short", "Long", "More information", { key: "zombies" })).open(), false);
  });
});

test("the Zombies page shows a title with (i) instead of the long hint (b6: the title of three lines)", async () => {
  await withDocument({}, async () => {
    const { render } = await import(new URL("pages/zombies.js", FRONTEND));
    const ctx = {
      snapshot: sample, texts: EN, t: (key) => EN[key], state: {}, entry: { entry_id: "e1" }, hass: {},
      redraw: () => {}, call: () => Promise.reject(new Error("not called")), refresh: () => {},
      href: (page) => `/haghs/${page}`, link: () => globalThis.document.createElement("a"),
    };
    const page = render(ctx);
    const notes = all(page, (node) => node.classList?.contains("info"));
    assert.equal(notes.length, 1);
    const { button, pop } = parts(notes[0]);
    // b6 (Z-20261216-03): the visible line is the title "How the actions work" (b3: "About gains, undo and Delete").
    assert.equal(all(notes[0], (node) => node.className === "info-line")[0].textContent,
      `${EN.panel_zombies_actions_title}i`);
    assert.equal(pop.textContent, EN.panel_zombies_note);
    assert.equal(button.attributes["aria-label"], EN.panel_info_more);
    // No always-visible paragraph with the long text any more.
    assert.deepEqual(all(page, (node) => node.className === "note" && node.textContent === EN.panel_zombies_note), []);
  });
});

test("the footnote of What helps most is a short line with (i) holding how the gain is computed", () => {
  const source = readFileSync(new URL("pages/overview.js", FRONTEND), "utf-8");
  assert.match(source, /infoNote\(ctx\.t\("panel_help_note_short"\), ctx\.t\("panel_help_note"\), ctx\.t\("panel_info_more"\)/);
  assert.doesNotMatch(source, /el\("div", "note", ctx\.t\("panel_help_note"\)\)/);
});

test("the new texts exist in English and say less than the long ones", () => {
  // b6 (Z-20261216-03): the Zombies note's short line is its title panel_zombies_actions_title (b3:
  // panel_zombies_note_short, gone).
  for (const key of ["panel_help_note_short", "panel_zombies_actions_title", "panel_info_more",
    "panel_dialog_update_core_ack"]) {
    assert.equal(typeof EN[key], "string", key);
  }
  assert.equal(EN.panel_zombies_note_short, undefined);
  assert.ok(EN.panel_help_note_short.length < EN.panel_help_note.length / 3);
  assert.ok(EN.panel_zombies_actions_title.length < EN.panel_zombies_note.length / 3);
});
