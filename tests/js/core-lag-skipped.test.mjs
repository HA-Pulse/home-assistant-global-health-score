// node --test: the panel note for the Core lag of a Core version skipped in Home Assistant (C-2).
// Started by tests/test_panel_js.py so the normal pytest run (CI, pre-push) covers it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { buildModel, noteRows } from "../../custom_components/haghs/panel/frontend/view-model.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));

test("a skipped Core version is a note without points that links to the updates page", () => {
  const notes = noteRows({ rec_core_lag_skipped: true }, EN);
  assert.deepEqual(notes.map((note) => [note.source, note.tag, note.text, note.subtitle, note.href]), [
    ["core_lag_skipped", "// core lag skipped", "Core 3 or more months behind · update skipped in Home Assistant",
      "Information only · no points", "/config/updates"],
  ]);
  // No note while the flag is false or missing.
  assert.deepEqual(noteRows({ rec_core_lag_skipped: false }, EN), []);
  assert.deepEqual(noteRows({}, EN), []);
});

test("the skipped note stays out of the advisor rows and the score", () => {
  const state = fixture("clean");
  assert.equal(state.attributes.rec_core_lag_skipped, false);
  const plain = buildModel(state, EN);
  const flagged = buildModel(
    { ...state, attributes: { ...state.attributes, rec_core_lag_skipped: true } }, EN);
  assert.deepEqual(flagged.advisor, plain.advisor);
  assert.equal(flagged.score, plain.score);
  assert.deepEqual(flagged.notes.map((note) => note.source), [...plain.notes.map((note) => note.source),
    "core_lag_skipped"]);
});
