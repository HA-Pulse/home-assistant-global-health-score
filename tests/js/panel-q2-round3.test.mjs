// node --test: the third review round on Q2: the (i) note asks whether the pointer is over it right now (a mouseenter
// or :hover) before it holds the text closed against the hover. Escape away from the pointer leaves the next hover
// free, a note drawn under a resting pointer closes on a click that unpins it, and Escape under the pointer still
// holds the hover closed.
import assert from "node:assert/strict";
import { test } from "node:test";

import { byTag } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";

const info = () => import("../../custom_components/haghs/panel/frontend/info.js");
const expanded = (note) => byTag(note, "BUTTON")[0].attributes["aria-expanded"];
const held = (note) => note.classList.contains("esc");

// A fresh note with its (i) button (the document says whether the device hovers).
async function freshNote() {
  const { infoNote, resetInfoNotes } = await info();
  resetInfoNotes();
  const note = infoNote("Short", "Long", "More information");
  return { note, button: byTag(note, "BUTTON")[0] };
}

test("round 3: Escape after a keyboard or tap opening with the pointer away leaves the next hover free", async () => {
  await withDocument({ hover: true }, async () => {
    // Keyboard: Tab to (i) opens it, Escape closes it; later the mouse comes over the note.
    const typed = await freshNote();
    typed.button.matches = (selector) => selector === ":focus-visible";
    await typed.button.dispatch("focus");
    assert.ok(typed.note.classList.contains("open"));
    await typed.note.dispatch("keydown", { key: "Escape" });
    assert.ok(!typed.note.classList.contains("open"));
    assert.ok(!held(typed.note), "away from the pointer Escape does not hold the hover closed");
    await typed.note.dispatch("mouseenter");
    assert.ok(!held(typed.note));
    assert.equal(expanded(typed.note), "true", "the hover opens the text");
  });
  await withDocument({ hover: true }, async () => {
    // Tap: pinned open, Escape closes it; later the mouse comes over the note.
    const tapped = await freshNote();
    await tapped.button.click();
    await tapped.note.dispatch("keydown", { key: "Escape" });
    assert.ok(!held(tapped.note));
    await tapped.note.dispatch("mouseenter");
    assert.equal(expanded(tapped.note), "true");
  });
});

test("round 3: a note drawn under a resting pointer closes on the click that unpins it", async () => {
  await withDocument({ hover: true }, async () => {
    const { note, button } = await freshNote();
    note.matches = (selector) => selector === ":hover"; // no mouseenter: the pointer has not moved since the redraw
    await button.click(); // pins it
    assert.ok(note.classList.contains("open"));
    await button.click(); // unpins it
    assert.ok(!note.classList.contains("open"));
    assert.ok(held(note), "the hover no longer shows the text");
    assert.equal(expanded(note), "false");
  });
});

test("round 3: Escape under the pointer still holds the hover closed until it leaves", async () => {
  await withDocument({ hover: true }, async () => {
    const { note } = await freshNote();
    await note.dispatch("mouseenter");
    assert.equal(expanded(note), "true");
    await note.dispatch("keydown", { key: "Escape" });
    assert.ok(held(note));
    assert.equal(expanded(note), "false");
    await note.dispatch("mouseleave");
    assert.ok(!held(note));
  });
});

test("round 3: a throwing :hover counts as away; without a hover device nothing is held", async () => {
  await withDocument({ hover: true }, async () => {
    const { note, button } = await freshNote();
    note.matches = () => {
      throw new SyntaxError("unknown pseudo-class");
    };
    await button.click();
    await button.click();
    assert.ok(!note.classList.contains("open"));
    assert.ok(!held(note));
  });
  await withDocument({ hover: false }, async () => {
    const { note, button } = await freshNote();
    note.matches = (selector) => selector === ":hover";
    await button.click();
    await note.dispatch("keydown", { key: "Escape" });
    assert.ok(!note.classList.contains("open"));
    assert.ok(!held(note));
  });
});
