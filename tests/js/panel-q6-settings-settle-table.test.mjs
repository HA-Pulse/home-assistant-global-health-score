// node --test: the decision a saved answer makes at one field of its item (savedField), one row per case.
import assert from "node:assert/strict";
import { test } from "node:test";

import { savedField } from "../../custom_components/haghs/panel/frontend/pages/settings-state.js";

const F = false;
const T = true;
// [later, laterText, fromText, typed, same] -> [clearDraft, clearTried, status, keepTextError]
const CASES = [
  ["later item, the text sent, no later text", [T, F, T, T, T], [T, T, "keep", F]],
  ["later item that sends a text, the text equals this one's", [T, T, T, T, T], [F, F, "keep", F]],
  ["later item, another text in the field", [T, T, T, T, F], [F, F, "keep", F]],
  ["later item, not sent from a text", [T, F, F, T, F], [F, F, "keep", F]],
  ["later item, nothing typed", [T, F, F, F, F], [F, F, "keep", F]],
  ["nothing typed, not sent from a text", [F, F, F, F, F], [F, T, "saved", F]],
  ["nothing typed, the sent text was removed meanwhile", [F, F, T, F, F], [F, T, "saved", F]],
  ["the text sent is still in the field", [F, F, T, T, T], [T, T, "saved", F]],
  ["another text typed meanwhile", [F, F, T, T, F], [F, T, "none", T]],
  ["not sent from a text, a text in the field", [F, F, F, T, F], [F, F, "saved", T]],
];

for (const [name, facts, outcome] of CASES) {
  const [later, laterText, fromText, typed, same] = facts;
  const [clearDraft, clearTried, status, keepTextError] = outcome;
  test(`savedField: ${name}`, () => {
    assert.deepEqual(savedField({ later, laterText, fromText, typed, same }),
      { clearDraft, clearTried, status, keepTextError });
  });
}
