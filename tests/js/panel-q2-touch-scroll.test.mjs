// Q2 round 4 (must-condition "tap to open" on a phone): a finger that starts to scroll the page outside an opened
// (i) note sends pointerdown but no click, so the note stays open while it is read; a tap beside it (a click) closes it.
import assert from "node:assert/strict";
import { test } from "node:test";

import { byTag } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";

const info = () => import("../../custom_components/haghs/panel/frontend/info.js");
const outside = { composedPath: () => [] };
const fire = (doc, type, event) => {
  for (const listener of [...(doc.listeners[type] ?? [])]) listener(event);
};
const button = (note) => byTag(note, "BUTTON")[0];
const isOpen = (note) => String(note.classList.contains("open"));

test("touch scroll: a pointerdown outside keeps a tapped-open note open, a click outside closes it", async () => {
  const { infoNote, resetInfoNotes } = await info();
  resetInfoNotes();
  await withDocument({ hover: false }, async (doc) => {
    const note = infoNote("Short", "Long", "More information", { key: "gains" });
    await button(note).click();
    assert.equal(isOpen(note), "true");
    // The finger lands beside the note to scroll the page: no document listener reacts to pointerdown.
    assert.equal(doc.listeners.pointerdown?.size ?? 0, 0);
    fire(doc, "pointerdown", outside);
    assert.equal(isOpen(note), "true");
    // A tap beside the note ends with a click: the note closes.
    fire(doc, "click", outside);
    assert.equal(isOpen(note), "false");
  });
});

test("touch scroll: a click inside the opened note keeps it open", async () => {
  const { infoNote, resetInfoNotes } = await info();
  resetInfoNotes();
  await withDocument({ hover: false }, async (doc) => {
    const note = infoNote("Short", "Long", "More information", { key: "zombies" });
    await button(note).click();
    fire(doc, "click", { composedPath: () => [note] });
    assert.equal(isOpen(note), "true");
  });
});
