// node --test: the panel note for the Core lag of a Core version skipped in Home Assistant (C-2).
// Started by tests/test_panel_js.py so the normal pytest run (CI, pre-push) covers it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { UPDATES_PATH, excludedView, undoOf } from "../../custom_components/haghs/panel/frontend/displays.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import {
  buildModel, noteRows, skippedCoreEntity,
} from "../../custom_components/haghs/panel/frontend/view-model.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));

test("a skipped Core version is a note without points that links to the updates page", () => {
  const notes = noteRows({ rec_core_lag_skipped: true }, EN);
  // The page opens the Core update entity's dialog (moreInfo); the updates page is the new-tab fallback only.
  assert.deepEqual(notes.map((note) => [note.source, note.tag, note.text, note.subtitle, note.href, note.moreInfo]), [
    ["core_lag_skipped", "// core lag skipped", "Core 3 or more months behind · update skipped in Home Assistant",
      "Information only · no points", "/config/updates", true],
  ]);
  assert.equal(noteRows({ rec_core_lag_ignored: true }, EN)[0].moreInfo, undefined);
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

const CORE = "update.home_assistant_core_update";
const SKIPPED_ROW = {
  kind: "core_lag_skipped", via: null, entity_id: CORE, entity_ids: [CORE], name: "Home Assistant Core Update",
  label_id: null, label_name: null, pattern: null, helper: null, target_id: null, would_count: true,
  set_by: "home_assistant", undo: { kind: "more_info", entity_id: CORE },
};
const SNAPSHOT = { exclusions: { counts: { core_lag_skipped: 1 }, items: [SKIPPED_ROW], truncated: false } };

test("the note finds the Core update entity in the snapshot's skipped row", () => {
  assert.equal(skippedCoreEntity(SNAPSHOT), CORE);
  assert.equal(skippedCoreEntity({ exclusions: { items: [{ ...SKIPPED_ROW, kind: "core_lag_ignored" }] } }), null);
  assert.equal(skippedCoreEntity(null), null);
});

test("the skipped row: section Integrations and Core, its origin, a link to the entity's dialog", () => {
  assert.deepEqual(undoOf(SKIPPED_ROW, EN, () => null), {
    kind: "more_info", entityId: CORE, href: UPDATES_PATH, label: "Open update",
  });
  assert.equal(UPDATES_PATH, "/config/updates");
  const view = excludedView(SNAPSHOT, EN, {}, () => null);
  assert.deepEqual(view.sections.map((section) => section.id), ["integrations"]);
  const [row] = view.sections[0].rows;
  assert.deepEqual([row.name, row.id, row.origin, row.wouldCount, row.undo.kind], [
    "Home Assistant Core Update", CORE, "Skipped in Home Assistant (no points)",
    "counts as a pending update otherwise", "more_info", // b5 (Z-20261214-14): the shortened note
  ]);
  assert.equal(EN.panel_kind_core_lag_skipped, "Core lag skipped");
});
