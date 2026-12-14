// node --test: Q4 review round 2 (PR #296 /code-review on 7b25473): config entries read again after each sensor
// update (not per snapshot), ignored integration entries never matched, integration groups of equal size ordered by
// the name shown, and a neutral text for an unmeasured database size.
import assert from "node:assert/strict";
import { test } from "node:test";

import { helpModel, zombieView } from "../../custom_components/haghs/panel/frontend/displays.js";
import { listFor, recorderLine } from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { loadConfigEntries } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

const settle = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

test("config entries are read again when the score sensor updates, not for a new snapshot alone", async () => {
  const calls = [];
  const state = {};
  let fail = false;
  const ctx = {
    hass: {
      async callWS(message) {
        calls.push(message);
        if (fail) throw new Error("lost");
        return [{ entry_id: "h1", domain: "hue", title: "Living room", state: "setup_retry", reason: "new reason" }];
      },
    },
    snapshot: { rev: 1 },
    stateObj: { last_updated: "2026-12-12T10:00:00+00:00" },
    redraw: () => {},
  };
  const attributes = { integration_unhealthy_entries: ["hue: Living room"] };
  loadConfigEntries(ctx, state, attributes);
  await settle();
  ctx.snapshot = { rev: 2 };
  loadConfigEntries(ctx, state, attributes);
  await settle();
  assert.equal(calls.length, 1);
  ctx.stateObj = { last_updated: "2026-12-12T10:01:00+00:00" };
  loadConfigEntries(ctx, state, attributes);
  await settle();
  assert.equal(calls.length, 2);
  // A failed read still leaves nothing behind and is asked again.
  fail = true;
  ctx.stateObj = { last_updated: "2026-12-12T10:02:00+00:00" };
  loadConfigEntries(ctx, state, attributes);
  await settle();
  assert.equal(state.configEntries, null);
  assert.equal(state.entriesFor, undefined);
});

function lists(snapshot) {
  const attributes = { integration_unhealthy_count: 1, integration_unhealthy_entries: ["hue: Living room"] };
  const configEntries = [
    { entry_id: "ignored", domain: "hue", title: "Living room", state: "setup_error", reason: "ignored one" },
    { entry_id: "counted", domain: "hue", title: "Living room", state: "setup_retry", reason: "counted one" },
  ];
  return { attributes, snapshot, configEntries, titles: {}, texts: EN, states: {} };
}

test("an integration entry the user ignored is never matched to a failed entry of the list", () => {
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

function group(key, count) {
  return { key, name: key, count, gain: 1, blocked_by: null, blockers: [] };
}

function tiedSnapshot() {
  const zombie = (entityId, integration) => ({ entity_id: entityId, name: entityId, integration, reason: "unavailable" });
  return {
    complete: true,
    scores: { global: 80 },
    gains: {
      rows: [{ source: "zombies", pillar: "application", points: -6, count: 6, gain: 4, fix: "/config/entities", blocked_by: null, blockers: [] }],
      together: null,
      held: [],
    },
    zombies: {
      total: 6,
      denominator: 100,
      items: [zombie("sensor.h", "hue"), zombie("sensor.m", "met"), zombie("sensor.n", null), zombie("sensor.z", "zha")],
      // Python: count, then the domain (hue before met), the group without an integration last among equals.
      groups: { integration: [group("hue", 2), group("met", 2), group(null, 2), group("zha", 1)], device: [], area: [] },
    },
  };
}

const TITLES = { hue: "Philips Hue", met: "Meteorologisk institutt (Met.no)", zha: "Zigbee Home Automation" };

test("integration groups of equal size follow the name shown; the group without an integration stays last", () => {
  const view = zombieView(tiedSnapshot(), EN, { mode: "integration", titles: TITLES });
  assert.deepEqual(view.groups.map((item) => [item.name, item.open]), [
    ["Meteorologisk institutt (Met.no)", true], ["Philips Hue", false], [EN.panel_group_no_integration, false],
    ["Zigbee Home Automation", true], // b4 (U2): a group of one is always shown, as a plain row
  ]);
  // Without titles the domains decide, as in Python.
  const bare = zombieView(tiedSnapshot(), EN, { mode: "integration", titles: {} });
  assert.deepEqual(bare.groups.map((item) => item.name), ["hue", "met", EN.panel_group_no_integration, "zha"]);
  // The overview's biggest group is the first the Zombies page shows.
  assert.equal(helpModel(tiedSnapshot(), EN, {}, TITLES).rows[0].group, "biggest group: Meteorologisk institutt (Met.no) (2) +1");
});

test("an unmeasured database size is said neutrally, without claiming an external database", () => {
  assert.equal(recorderLine({ db_size_mb: 0, recorder_keep_days: 10, recorder_filter_active: true, config_audit_bonus: 5 }, EN),
    "Database size not measured · recorder keeps 10 days · entity filter on · Config-Audit bonus 5/10");
  assert.equal(EN.panel_recorder_db_none, "Database size not measured");
  assert.equal(Object.hasOwn(EN, "panel_recorder_db_external"), false);
});
