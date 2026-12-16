// node --test: a failed integration entry that Home Assistant is setting up again right now (state
// setup_in_progress, a retry or a reload) stays in HAGHS's list (the coordinator keeps an entry it counted before
// counting during the attempt); the panel shows it as "Setting up again", not as a row without a state. A namesake
// in a failed state is matched first.
import assert from "node:assert/strict";
import { test } from "node:test";

import { failedEntries } from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

function configEntry(fields) {
  return { entry_id: "e1", domain: "wyoming", title: "Whisper", state: "setup_retry", reason: null, ...fields };
}

test("a listed entry in its setup attempt shows as setting up again", () => {
  const attributes = { integration_unhealthy_count: 1, integration_unhealthy_entries: ["wyoming: Whisper"] };
  const model = failedEntries(attributes, [configEntry({ state: "setup_in_progress" })], { wyoming: "Wyoming Protocol" }, EN);
  assert.deepEqual(model.items, [
    {
      key: "e1",
      name: "Whisper",
      code: null,
      parts: ["Wyoming Protocol", EN.panel_failed_setup_in_progress],
      href: "/config/integrations/integration/wyoming#config_entry=e1",
    },
  ]);
});

test("of two namesakes the one in its setup attempt is matched before a loaded one", () => {
  const attributes = { integration_unhealthy_count: 1, integration_unhealthy_entries: ["wyoming: Whisper"] };
  const entries = [
    configEntry({ entry_id: "ok", state: "loaded" }),
    configEntry({ entry_id: "retrying", state: "setup_in_progress" }),
  ];
  const model = failedEntries(attributes, entries, {}, EN);
  assert.deepEqual(model.items.map((item) => [item.key, item.parts]), [["retrying", ["wyoming", EN.panel_failed_setup_in_progress]]]);
});

test("of two namesakes the failed one is matched before one in its setup attempt", () => {
  const attributes = { integration_unhealthy_count: 1, integration_unhealthy_entries: ["wyoming: Whisper"] };
  const entries = [
    configEntry({ entry_id: "new", state: "setup_in_progress" }),
    configEntry({ entry_id: "failed", state: "setup_retry", reason: "Timeout" }),
  ];
  const model = failedEntries(attributes, entries, {}, EN);
  assert.deepEqual(model.items.map((item) => [item.key, item.parts]), [["failed", ["wyoming", EN.panel_failed_setup_retry, "Timeout"]]]);
});

test("the other states read as before", () => {
  const attributes = { integration_unhealthy_count: 1, integration_unhealthy_entries: ["wyoming: Whisper"] };
  const read = (state, reason = null) => failedEntries(attributes, [configEntry({ state, reason })], {}, EN).items[0].parts;
  assert.deepEqual(read("setup_retry", "Timeout"), ["wyoming", EN.panel_failed_setup_retry, "Timeout"]);
  assert.deepEqual(read("setup_error"), ["wyoming", EN.panel_failed_setup_error]);
  assert.deepEqual(read("failed_unload"), ["wyoming", EN.panel_failed_failed_unload]);
  assert.deepEqual(read("loaded", "old"), ["wyoming", EN.panel_failed_recovered]);
  assert.deepEqual(read("not_loaded"), ["wyoming"]);
});
