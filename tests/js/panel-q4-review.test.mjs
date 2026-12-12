// node --test: Q4 review fixes (PR #296 /code-review): a failed title request is asked again, the config entries
// are read for a comma-separated list too, once per list (not per result) and again after a failure, and the
// recorder line leaves out the entity filter without a recorder.
import assert from "node:assert/strict";
import { test } from "node:test";

import { integrationTitles, resetIntegrationTitles } from "../../custom_components/haghs/panel/frontend/integration-names.js";
import { recorderLine } from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { loadConfigEntries } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

const settle = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

test("a failed title request is forgotten: the next drawing asks again and then shows the name", async () => {
  resetIntegrationTitles();
  const calls = [];
  let fail = true;
  const hass = {
    async callWS(message) {
      calls.push(message);
      if (fail) throw new Error("lost");
      return { resources: { "component.zha.title": "Zigbee Home Automation" } };
    },
  };
  assert.deepEqual(integrationTitles(hass, "en", ["zha"], () => {}), {});
  await settle();
  fail = false;
  assert.deepEqual(integrationTitles(hass, "en", ["zha"], () => {}), {});
  await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(integrationTitles(hass, "en", ["zha"], () => {}), { zha: "Zigbee Home Automation" });
  assert.equal(calls.length, 2);
  resetIntegrationTitles();
});

function context(calls, answer) {
  return {
    hass: {
      async callWS(message) {
        calls.push(message);
        return answer();
      },
    },
    snapshot: { rev: 1 },
    stateObj: { last_updated: "a" },
    redraw: () => {},
  };
}

test("config entries: a comma-separated list is read too, once per list and not again for a new result", async () => {
  const calls = [];
  const state = {};
  const ctx = context(calls, () => [{ entry_id: "h1", domain: "hue", title: "Living room", state: "setup_retry" }]);
  const attributes = { integration_unhealthy_entries: "hue: Living room, met" };
  loadConfigEntries(ctx, state, attributes);
  await settle();
  assert.deepEqual(calls, [{ type: "config_entries/get" }]);
  assert.equal(state.configEntries.length, 1);
  ctx.snapshot = { rev: 2 };
  ctx.stateObj = { last_updated: "b" };
  loadConfigEntries(ctx, state, attributes);
  await settle();
  assert.equal(calls.length, 1);
  loadConfigEntries(ctx, state, { integration_unhealthy_entries: ["met"] });
  await settle();
  assert.equal(calls.length, 2);
});

test("config entries: a failed request is asked again on the next drawing", async () => {
  const calls = [];
  const state = {};
  let fail = true;
  const ctx = context(calls, () => {
    if (fail) throw new Error("lost");
    return [{ entry_id: "m1", domain: "met", title: "", state: "setup_error" }];
  });
  const attributes = { integration_unhealthy_entries: ["met"] };
  loadConfigEntries(ctx, state, attributes);
  await settle();
  fail = false;
  loadConfigEntries(ctx, state, attributes);
  await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(state.configEntries.map((entry) => entry.entry_id), ["m1"]);
});

test("config entries: after a failed read no older read of another list stays behind", async () => {
  const calls = [];
  const state = {};
  let fail = false;
  const ctx = context(calls, () => {
    if (fail) throw new Error("lost");
    return [{ entry_id: "h1", domain: "hue", title: "Living room", state: "setup_retry" }];
  });
  loadConfigEntries(ctx, state, { integration_unhealthy_entries: ["hue: Living room"] });
  await settle();
  assert.equal(state.configEntries.length, 1);
  fail = true;
  loadConfigEntries(ctx, state, { integration_unhealthy_entries: ["met"] });
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(state.configEntries, null);
  assert.equal(state.entriesFor, undefined);
});

test("the recorder line says nothing about an entity filter when no recorder was found", () => {
  assert.equal(recorderLine({ db_size_mb: 3, recorder_keep_days: null, recorder_filter_active: false, config_audit_bonus: 0 }, EN),
    "Database 3.0 MB · recorder not found · Config-Audit bonus 0/10");
  assert.equal(recorderLine({ db_size_mb: 3, recorder_keep_days: "unknown", recorder_filter_active: true, config_audit_bonus: 5 }, EN),
    "Database 3.0 MB · recorder not found · Config-Audit bonus 5/10");
});
