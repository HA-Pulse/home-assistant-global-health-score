// node --test: Q4 changes in the existing display models: the first zombie group shown is open (3-7), a disabled
// device row never says "0 entities" (3-13), integration groups and the overview's biggest group carry the
// integration's name instead of its domain.
import assert from "node:assert/strict";
import { test } from "node:test";

import { excludedView, helpModel, zombieView } from "../../custom_components/haghs/panel/frontend/displays.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

function zombie(entityId, integration) {
  return { entity_id: entityId, name: entityId, integration, device_id: null, area_id: null, reason: "unavailable" };
}

// The items list is capped while the groups are not: the biggest group can have no member in the list.
function cappedSnapshot() {
  return {
    complete: true,
    zombies: {
      total: 5,
      denominator: 100,
      items: [zombie("sensor.b1", "mobile_app"), zombie("sensor.b2", "mobile_app")],
      groups: {
        integration: [
          { key: "zha", name: "zha", count: 3, gain: 2, blocked_by: null, blockers: [] },
          { key: "mobile_app", name: "mobile_app", count: 2, gain: 1, blocked_by: null, blockers: [] },
        ],
        device: [],
        area: [],
      },
    },
  };
}

test("3-7: without a search the first group shown is open, also when the first group of the list has no row", () => {
  const view = zombieView(cappedSnapshot(), EN, { mode: "integration" });
  assert.deepEqual(view.groups.map((group) => [group.id, group.open]), [["integration:mobile_app", true]]);
  assert.equal(view.groups[0].rows.length, 2);
  // A group the user closed stays closed.
  const closed = zombieView(cappedSnapshot(), EN, { mode: "integration", open: { "integration:mobile_app": false } });
  assert.equal(closed.groups[0].open, false);
  assert.deepEqual(closed.groups[0].rows, []);
  // With several groups shown only the first is open.
  const snapshot = cappedSnapshot();
  snapshot.zombies.items.push(zombie("sensor.z1", "zha"));
  const both = zombieView(snapshot, EN, { mode: "integration" });
  assert.deepEqual(both.groups.map((group) => [group.id, group.open]), [
    ["integration:zha", true], ["integration:mobile_app", false],
  ]);
});

test("integration groups show the integration's name, the domain while HA has given none", () => {
  const named = zombieView(cappedSnapshot(), EN, { mode: "integration", titles: { mobile_app: "Mobile App" } });
  assert.equal(named.groups[0].name, "Mobile App");
  const bare = zombieView(cappedSnapshot(), EN, { mode: "integration", titles: {} });
  assert.equal(bare.groups[0].name, "mobile_app");
  // Names apply to integration groups only, and the group without an integration keeps its text.
  const snapshot = cappedSnapshot();
  snapshot.zombies.items = [zombie("sensor.n1", null)];
  snapshot.zombies.groups.integration = [{ key: null, name: null, count: 1, gain: 1, blocked_by: null, blockers: [] }];
  snapshot.zombies.groups.device = [{ key: null, name: null, count: 1, gain: 1, blocked_by: null, blockers: [] }];
  const integration = zombieView(snapshot, EN, { mode: "integration", titles: { null: "Wrong" } });
  assert.equal(integration.groups[0].name, EN.panel_group_no_integration);
  const device = zombieView(snapshot, EN, { mode: "device", titles: { null: "Wrong" } });
  assert.equal(device.groups[0].name, EN.panel_group_no_device);
});

test("the overview's zombie row names the biggest group by the integration's name", () => {
  const snapshot = cappedSnapshot();
  snapshot.zombies.groups.integration[0] = { key: "mobile_app", name: "mobile_app", count: 3, gain: 2, blocked_by: null, blockers: [] };
  snapshot.scores = { global: 80 };
  snapshot.gains = {
    rows: [{ source: "zombies", pillar: "application", points: -6, count: 5, gain: 4, fix: "/config/entities", blocked_by: null, blockers: [] }],
    together: null,
    held: [],
  };
  const named = helpModel(snapshot, EN, {}, { mobile_app: "Mobile App" });
  assert.equal(named.rows[0].group, "biggest group: Mobile App (3) +2");
  const bare = helpModel(snapshot, EN, {}, {});
  assert.equal(bare.rows[0].group, "biggest group: mobile_app (3) +2");
});

function exclusions(row) {
  return { exclusions: { counts: { [row.kind]: 1 }, items: [row], truncated: false } };
}

function disabledDevice(entityIds) {
  return {
    kind: "disabled_device", via: null, entity_id: entityIds.length === 1 ? entityIds[0] : null, entity_ids: entityIds,
    name: "Garage hub", target_id: "dev1", would_count: false, set_by: "home_assistant",
    undo: { kind: "link", path: "/config/devices/device/dev1" },
  };
}

test("3-13: a disabled device or entry row without listed entities never says 0 entities, others keep the count", () => {
  for (const kind of ["disabled_device", "disabled_config_entry"]) {
    const view = excludedView(exclusions({ ...disabledDevice([]), kind }), EN);
    const row = view.sections[0].rows[0];
    assert.equal(row.id, null, kind);
  }
  const one = excludedView(exclusions(disabledDevice(["sensor.a"])), EN).sections[0].rows[0];
  assert.equal(one.id, "1 entity");
  const two = excludedView(exclusions(disabledDevice(["sensor.a", "sensor.b"])), EN).sections[0].rows[0];
  assert.equal(two.id, "2 entities");
});
