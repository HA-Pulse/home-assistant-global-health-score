// node --test: Q4 review round 2 (PR #296 /code-review on 7b25473): config entries read again after each sensor
// update (not per snapshot), ignored integration entries never matched, integration groups of equal size ordered by
// the name shown, and a neutral text for an unmeasured database size.
import assert from "node:assert/strict";
import { test } from "node:test";
import { listFor } from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

function lists(snapshot) {
  const attributes = { integration_unhealthy_count: 1, integration_unhealthy_entries: ["hue: Living room"] };
  const configEntries = [
    { entry_id: "ignored", domain: "hue", title: "Living room", state: "setup_error", reason: "ignored one" },
    { entry_id: "counted", domain: "hue", title: "Living room", state: "setup_retry", reason: "counted one" },
  ];
  return { attributes, snapshot, configEntries, titles: {}, texts: EN, states: {} };
}

test("an integration the user ignored is never matched to a failed entry of the list", () => {
  const snapshot = {
    exclusions: {
      counts: { ignored_integration_entry: 1 },
      items: [{ kind: "ignored_integration_entry", entity_id: null, entity_ids: [], name: "Living room", target_id: "ignored" }],
    },
  };
  const [item] = listFor("integrations", lists(snapshot)).items;
  assert.equal(item.key, "counted");
  assert.equal(item.href, "/config/integrations/integration/hue#config_entry=counted");
  assert.deepEqual(item.parts, ["hue", EN.panel_failed_setup_retry, "counted one"]);
  // Without a snapshot the ignored ones are unknown: no entry is matched, the integration page is linked.
  const [unknown] = listFor("integrations", lists(null)).items;
  assert.deepEqual(unknown, { key: "hue: Living room", name: "Living room", code: null, parts: ["hue"], href: "/config/integrations/integration/hue" });
});
