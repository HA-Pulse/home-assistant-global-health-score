// node --test: the second review round on Q2 (PR #295): the (i) note when the browser's matchMedia or :focus-visible
// throws (A), one pair of document listeners however often a pinned note is drawn (B), a pin that ends when its note
// is not drawn any more (C), and "Disable instead" that is never silent when Disable has no preview (D).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { COMMANDS } from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, button, byTag, fakeDocument, settle } from "./actions-support.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const info = () => import(new URL("info.js", FRONTEND));

// The shared fake DOM plus document listeners (recorded), text nodes, replaceChildren and Home Assistant's root
// element that records the events it gets (hass-more-info opens HA's entity settings).
function richDocument({ matchMedia } = {}) {
  const doc = fakeDocument();
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const node = create(tag);
    node.style = {};
    node.replaceChildren = (...nodes) => {
      for (const child of [...node.children]) node._detach(child);
      node._text = "";
      node.append(...nodes);
    };
    return node;
  };
  doc.createTextNode = (text) => Object.assign(create("#text"), { _text: String(text) });
  doc.events = [];
  doc.listeners = {};
  doc.addEventListener = (type, listener) => (doc.listeners[type] ??= new Set()).add(listener);
  doc.removeEventListener = (type, listener) => doc.listeners[type]?.delete(listener);
  doc.querySelector = () => ({ dispatchEvent: (event) => doc.events.push(event) });
  doc.defaultView = { matchMedia: matchMedia ?? (() => ({ matches: false })) };
  return doc;
}

async function withDocument(options, run) {
  const original = globalThis.document;
  const originalEvent = globalThis.CustomEvent;
  const doc = richDocument(options);
  globalThis.document = doc;
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  try {
    return await run(doc);
  } finally {
    globalThis.document = original;
    globalThis.CustomEvent = originalEvent;
  }
}

const listenerCount = (doc) => (doc.listeners.keydown?.size ?? 0) + (doc.listeners.pointerdown?.size ?? 0);
const isOpen = (note) => note.classList.contains("open");
const infoButton = (note) => byTag(note, "BUTTON")[0];

// --- A ------------------------------------------------------------------------------------------------------------

test("A: when matchMedia throws, hover opens nothing and a click still opens the note", async () => {
  const { infoNote, resetInfoNotes } = await info();
  resetInfoNotes();
  const throwing = () => {
    throw new Error("matchMedia failed");
  };
  await withDocument({ matchMedia: throwing }, async () => {
    const note = infoNote("Short", "Long", "More information");
    await note.dispatch("mouseenter");
    assert.equal(infoButton(note).attributes["aria-expanded"], "false");
    await infoButton(note).click();
    assert.ok(isOpen(note));
    assert.equal(infoButton(note).attributes["aria-expanded"], "true");
  });
});

test("A: when :focus-visible throws, focus opens nothing and a tap still opens the note", async () => {
  const { infoNote, resetInfoNotes } = await info();
  resetInfoNotes();
  await withDocument({}, async () => {
    const note = infoNote("Short", "Long", "More information");
    infoButton(note).matches = () => {
      throw new SyntaxError("unknown pseudo-class");
    };
    await infoButton(note).dispatch("focus");
    assert.ok(!isOpen(note));
    await infoButton(note).click();
    assert.ok(isOpen(note));
  });
});

// --- B ------------------------------------------------------------------------------------------------------------

test("B: a pinned note drawn again and again keeps one pair of document listeners; none once it left the page", async () => {
  const { infoNote, infoNotesDrawn, resetInfoNotes } = await info();
  resetInfoNotes();
  await withDocument({}, async (doc) => {
    let note = infoNote("Short", "Long", "More information", { key: "help" });
    await infoButton(note).click(); // pinned
    assert.equal(listenerCount(doc), 2);
    const drawnNotes = [note];
    for (let redraw = 0; redraw < 4; redraw += 1) {
      note = infoNote("Short", "Long", "More information", { key: "help" }); // the page draws itself again
      assert.equal(listenerCount(doc), 2, `redraw ${redraw}: built`);
      drawnNotes.at(-1).isConnected = false; // the old page leaves after the new one is built
      infoNotesDrawn();
      drawnNotes.push(note);
      assert.ok(isOpen(note), `redraw ${redraw}`);
      assert.equal(listenerCount(doc), 2, `redraw ${redraw}: drawn`);
    }
    // Escape reaches the live note once and closes it.
    for (const listener of [...doc.listeners.keydown]) listener({ key: "Escape" });
    assert.ok(!isOpen(note));
    assert.equal(listenerCount(doc), 0);
  });
});

test("B: a pinned note that left the page lets go of the document at the next draw", async () => {
  const { infoNote, infoNotesDrawn, resetInfoNotes } = await info();
  resetInfoNotes();
  await withDocument({}, async (doc) => {
    const note = infoNote("Short", "Long", "More information", { key: "zombies" });
    await infoButton(note).click();
    assert.equal(listenerCount(doc), 2);
    note.isConnected = false; // another page
    infoNotesDrawn();
    assert.equal(listenerCount(doc), 0);
  });
});

// --- C ------------------------------------------------------------------------------------------------------------

test("C: a pin ends when its note is not drawn any more; it holds across a plain redraw", async () => {
  const { infoNote, infoNotesDrawn, resetInfoNotes } = await info();
  resetInfoNotes();
  await withDocument({}, async () => {
    const first = infoNote("Short", "Long", "More information", { key: "zombies" });
    await infoButton(first).click();
    // A redraw of the same page: the new note is built while the old one is still on the page.
    const second = infoNote("Short", "Long", "More information", { key: "zombies" });
    first.isConnected = false;
    infoNotesDrawn();
    assert.ok(isOpen(second));
    // Another page (or the card without the note): nothing with this key drawn, the last note left.
    second.isConnected = false;
    infoNotesDrawn();
    const later = infoNote("Short", "Long", "More information", { key: "zombies" });
    assert.ok(!isOpen(later), "does not reopen after the note was gone");
  });
});

test("C: the panel tells the notes after every draw of a page", () => {
  const source = readFileSync(new URL("haghs-panel.js", FRONTEND), "utf-8");
  assert.match(source, /import \{ infoNotesDrawn \} from "\.\/info\.js";/);
  assert.match(source, /this\._root\.replaceChildren\(\.\.\.nodes\);\n\s*infoNotesDrawn\(\);/);
});

// --- D ------------------------------------------------------------------------------------------------------------

const ON = { delete_entity: true, delete_device: true, disable: true };

function zombie() {
  return {
    entity_id: "switch.old_plug", name: "Old plug", integration: "zha", device_id: "d1", device_name: "Old plug",
    removable: true, removable_reason: null, device_removable: true, reason: "not_provided", since: null,
  };
}

function deleteContext(disableAnswer) {
  const calls = [];
  return {
    calls,
    t: (key, values) => P7.tr({ texts: EN }, key, values),
    snapshot: { actions_enabled: ON },
    hass: { themes: { darkMode: false } },
    refresh: () => {},
    async call(type, params) {
      calls.push({ type, params });
      if (type === "haghs/action/delete_entity") {
        return { ok: false, confirm_required: true, preview: {
          action: "delete_entity", expected: "abc", unlinked: [],
          items: [{ kind: "entity", entity_id: "switch.old_plug", zombie: true, reason: "not_provided", since: null }],
        } };
      }
      if (disableAnswer?.error) throw disableAnswer.error;
      return disableAnswer;
    },
  };
}

const dialogTexts = (doc) => all(doc.body, (node) => node.tagName === "DIALOG")
  .map((dialog) => dialog.children.filter((child) => child.tagName === "P").map((child) => child.textContent));

for (const [name, answer, text] of [
  ["an answer without a preview", { ok: true }, EN.panel_error_error],
  ["confirm_required without a preview", { ok: false, code: "confirm_required" }, EN.panel_error_error],
  ["a refusal code as answer", { ok: false, code: "busy" }, EN.panel_error_busy],
]) {
  test(`D: Disable instead with ${name} shows P4's error dialog, never nothing`, async () => {
    await withDocument({}, async (doc) => {
      const ctx = deleteContext(answer);
      await P7.openDeleteDialog(zombie(), ctx, "delete_entity", null);
      await button(doc.body, EN.panel_action_disable_instead).click();
      await settle();
      assert.deepEqual(ctx.calls.at(-1), { type: COMMANDS.disable, params: { entity_id: "switch.old_plug", confirm: false } });
      assert.deepEqual(dialogTexts(doc), [[text, ""]]);
      assert.equal(button(doc.body, EN.panel_close).textContent, EN.panel_close);
      assert.deepEqual(doc.events, []);
    });
  });
}

test("D: a rejected Disable preview shows P4's own error once, not a second dialog", async () => {
  await withDocument({}, async (doc) => {
    const ctx = deleteContext({ error: { code: "busy", message: "busy" } });
    await P7.openDeleteDialog(zombie(), ctx, "delete_entity", null);
    await button(doc.body, EN.panel_action_disable_instead).click();
    await settle();
    assert.equal(all(doc.body, (node) => node.tagName === "DIALOG").length, 1);
    // P4's dialog closes: nothing else opens.
    await button(doc.body, EN.panel_close).click();
    await settle();
    assert.deepEqual(dialogTexts(doc), []);
  });
});
