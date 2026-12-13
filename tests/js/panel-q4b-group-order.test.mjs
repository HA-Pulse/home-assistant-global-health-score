// node --test: #290 (Q4b, second part) the order of the groups on the Zombies page. "Groups by size" (as today, the
// default) or "Groups by name" (the name the page shows, case-insensitive, ties by key) for the integration, device
// and area groupings; no control without groups. The choice is kept per browser in localStorage under its own key,
// with the row sort's error handling. Q8's "select all filtered" takes the first 100 in the shown order: group order,
// then the row order inside each group.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { zombieView } from "../../custom_components/haghs/panel/frontend/displays.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import {
  BULK_LIMIT, createSelection, matchingKeys, setMode, toggleAll,
} from "../../custom_components/haghs/panel/frontend/selection.js";
import { bulkHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { byClass, byFocus, byTag, loadBulk, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const KEY = "haghs-zombies-group-order";
const SORT_KEY = "haghs-zombies-sort";
const LABELS = ["Groups by size", "Groups by name"];

function zombie(entityId, name, since, fields = {}) {
  return {
    entity_id: entityId, name, domain: entityId.split(".")[0], integration: "zha", device_id: null, device_name: null,
    area_id: null, area_name: null, reason: "unavailable", since, removable: false, removable_reason: null,
    device_removable: false, ...fields,
  };
}

function group(key, count, name = key) {
  return { key, name, count, gain: 1, blocked_by: null, blockers: [] };
}

// Nine zombies over four integrations, four devices (two named "Hallway" and "hallway") and two areas; in the
// snapshot's name order, as Python sends them.
const ITEMS = [
  zombie("sensor.z1", "Alpha", "2026-12-05T08:00:00+00:00", { device_id: "d1", area_id: "kitchen" }),
  zombie("sensor.z2", "Bravo", "2026-12-09T08:00:00+00:00", { device_id: "d1", area_id: "kitchen" }),
  zombie("sensor.z3", "Charlie", "2026-12-01T08:00:00+00:00", { device_id: "d3", area_id: "bedroom" }),
  zombie("sensor.m1", "Delta", "2026-12-03T08:00:00+00:00", { integration: "mqtt", device_id: "d2" }),
  zombie("sensor.m2", "Echo", "2026-12-07T08:00:00+00:00", { integration: "mqtt" }),
  zombie("sensor.h1", "Foxtrot", "2026-12-02T08:00:00+00:00", { integration: "hue", device_id: "d1", area_id: "kitchen" }),
  zombie("sensor.h2", "Golf", "2026-12-08T08:00:00+00:00", { integration: "hue", device_id: "d1" }),
  zombie("sensor.n1", "Hotel", null, { integration: null, device_id: "d1" }),
];
// The groups as Python sends them: by count, then the name (None last among equals).
const GROUPS = {
  integration: [group("zha", 3), group("hue", 2), group("mqtt", 2), group(null, 1)],
  device: [group("d1", 5, "Hallway"), group("d3", 1, "attic"), group("d2", 1, "hallway"), group(null, 1, null)],
  area: [group(null, 4, null), group("kitchen", 3, "Kitchen"), group("bedroom", 1, "bedroom")],
};
const TITLES = { zha: "Zigbee Home Automation", hue: "Philips Hue", mqtt: "MQTT" };

function snapshotWith(items = ITEMS, groups = GROUPS) {
  const snapshot = snapshotOf("snapshot-sample");
  snapshot.zombies = { total: items.length, denominator: 500, items, groups };
  return snapshot;
}

function installStorage(storage) {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => storage });
}

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const calls = [];
  return {
    data, calls,
    getItem(key) {
      calls.push(["get", key]);
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      calls.push(["set", key, value]);
      data.set(key, String(value));
    },
  };
}

// The bulk module, loaded and settled: its first import can take longer than one settle when an earlier draw already
// started it.
async function bulkReady() {
  await loadBulk();
  for (let round = 0; round < 50 && !bulkHooks(null); round += 1) await settle();
  assert.ok(bulkHooks(null), "the bulk module is loaded");
}

afterEach(() => {
  delete globalThis.localStorage;
});

async function draw(snapshot, state) {
  const ctx = pageCtx(snapshot, state);
  const page = await withDom(() => renderZombies(ctx));
  return { ctx, page };
}

const orderControl = (page) => byClass(page, "group-order")[0] ?? null;

function pressed(page) {
  const control = orderControl(page);
  assert.ok(control, "the page has a group order control");
  return control.children.filter((node) => node.getAttribute("aria-pressed") === "true").map((node) => node.textContent);
}

const headings = (page) => byClass(page, "ghead").map((node) => byTag(node, "b")[0].textContent);
const allOpen = (mode, keys) => Object.fromEntries(keys.map((key) => [`${mode}:${key ?? ""}`, true]));

test("integration groups by name: the name shown, case-insensitive; by size stays as today; matching follows", () => {
  const snapshot = snapshotWith();
  const open = allOpen("integration", ["zha", "hue", "mqtt", null]);
  const view = (groupOrder, sort) => zombieView(snapshot, EN,
    { mode: "integration", query: "", open, shown: {}, titles: TITLES, groupOrder, sort });
  const ids = (model) => model.groups.map((item) => item.id);
  // By size (the default and "size"): the count, then the name shown (MQTT before Philips Hue), no integration last.
  const size = ["integration:zha", "integration:mqtt", "integration:hue", "integration:"];
  assert.deepEqual(ids(view(undefined)), size);
  assert.deepEqual(ids(view("size")), size);
  assert.deepEqual(ids(view("unknown")), size);
  // By name: MQTT, No integration, Philips Hue, Zigbee Home Automation.
  const byName = view("name");
  assert.equal(byName.groupOrder, "name");
  assert.deepEqual(byName.groups.map((item) => item.name), ["MQTT", "No integration", "Philips Hue",
    "Zigbee Home Automation"]);
  // The row order applies inside each group; `matching` (what Q8 selects from) is group by group in that order.
  const sorted = view("name", "newest");
  assert.deepEqual(sorted.groups.map((item) => item.rows.map((row) => row.entityId)),
    [["sensor.m2", "sensor.m1"], ["sensor.n1"], ["sensor.h2", "sensor.h1"], ["sensor.z2", "sensor.z1", "sensor.z3"]]);
  assert.deepEqual(sorted.matching.map((item) => item.entity_id),
    ["sensor.m2", "sensor.m1", "sensor.n1", "sensor.h2", "sensor.h1", "sensor.z2", "sensor.z1", "sensor.z3"]);
  // Without a search the first group shown is the open one.
  const closed = zombieView(snapshot, EN, { mode: "integration", titles: TITLES, groupOrder: "name" });
  assert.deepEqual(closed.groups.map((item) => item.open), [true, false, false, false]);
});

test("device and area groups by name: case-insensitive, equal names by key, the group without a key by its name", () => {
  const snapshot = snapshotWith();
  const order = (mode, groupOrder) => zombieView(snapshot, EN, { mode, groupOrder }).groups
    .map((item) => [item.id, item.name]);
  assert.deepEqual(order("device", "size"), [
    ["device:d1", "Hallway"], ["device:d3", "attic"], ["device:d2", "hallway"], ["device:", "No device"],
  ]);
  assert.deepEqual(order("device", "name"), [
    ["device:d3", "attic"], ["device:d1", "Hallway"], ["device:d2", "hallway"], ["device:", "No device"],
  ]);
  assert.deepEqual(order("area", "size"), [["area:", "No area"], ["area:kitchen", "Kitchen"], ["area:bedroom", "bedroom"]]);
  assert.deepEqual(order("area", "name"), [["area:bedroom", "bedroom"], ["area:kitchen", "Kitchen"], ["area:", "No area"]]);
  // Equal names in reverse key order as sent still come out by key.
  const twins = snapshotWith(ITEMS.slice(0, 3).map((item, index) => ({ ...item, device_id: ["b2", "a1", "a1"][index] })),
    { ...GROUPS, device: [group("b2", 1, "Lamp"), group("a1", 2, "lamp")] });
  assert.deepEqual(zombieView(twins, EN, { mode: "device", groupOrder: "name" }).groups.map((item) => item.id),
    ["device:a1", "device:b2"]);
  // Without groups the group order changes nothing.
  assert.deepEqual(zombieView(snapshot, EN, { mode: "none", groupOrder: "name" }).flat.rows.map((row) => row.entityId),
    ITEMS.map((item) => item.entity_id));
});

test("the group order control: labelled, two choices, by size by default; a click orders the groups and is kept", async () => {
  const storage = memoryStorage();
  installStorage(storage);
  const snapshot = snapshotWith();
  const state = { mode: "device" };
  const first = await draw(snapshot, state);
  const control = orderControl(first.page);
  assert.ok(control, "the page has a group order control");
  assert.equal(control.getAttribute("role"), "group");
  assert.equal(control.getAttribute("aria-label"), EN.panel_group_order_by);
  assert.equal(EN.panel_group_order_by, "Group order");
  assert.deepEqual(control.children.map((node) => node.textContent), LABELS);
  assert.deepEqual(control.children.map((node) => node.type), ["button", "button"]);
  assert.ok(control.parent.classList.contains("filters"));
  assert.deepEqual(pressed(first.page), ["Groups by size"]);
  assert.deepEqual(headings(first.page), ["Hallway", "attic", "hallway", "No device"]);
  await byFocus(first.page, "group-order-name").click();
  assert.equal(first.ctx.redraw.mock.callCount(), 1);
  assert.equal(state.groupOrder, "name");
  assert.deepEqual(storage.calls.filter((call) => call[0] === "set"), [["set", KEY, "name"]]);
  const again = await draw(snapshot, state);
  assert.deepEqual(pressed(again.page), ["Groups by name"]);
  assert.deepEqual(headings(again.page), ["attic", "Hallway", "hallway", "No device"]);
  // The row sort keeps its own key and value.
  assert.equal(storage.data.get(SORT_KEY), undefined);
  // Another entry keeps the browser's group order.
  const other = pageCtx(snapshot, state);
  other.entry = { entry_id: "e2" };
  assert.deepEqual(pressed(await withDom(() => renderZombies(other))), ["Groups by name"]);
});

test("without groups the group order control is not drawn; it comes back with a grouping", async () => {
  installStorage(memoryStorage({ [KEY]: "name" }));
  const snapshot = snapshotWith();
  const state = { mode: "none" };
  const flat = await draw(snapshot, state);
  assert.equal(orderControl(flat.page), null);
  assert.equal(byFocus(flat.page, "group-order-name"), null);
  assert.ok(byClass(flat.page, "sort")[0], "the row sort stays");
  await byFocus(flat.page, "group-area").click();
  const grouped = await draw(snapshot, state);
  assert.deepEqual(pressed(grouped.page), ["Groups by name"]);
  assert.deepEqual(headings(grouped.page), ["bedroom", "Kitchen", "No area"]);
});

test("both choices are read on a fresh visit, each from its own key", async () => {
  const storage = memoryStorage({ [KEY]: "name", [SORT_KEY]: "oldest" });
  installStorage(storage);
  const { page } = await draw(snapshotWith(), { mode: "integration" });
  assert.deepEqual(pressed(page), ["Groups by name"]);
  const sortPressed = byClass(page, "sort")[0].children
    .filter((node) => node.getAttribute("aria-pressed") === "true").map((node) => node.textContent);
  assert.deepEqual(sortPressed, ["Since, oldest first"]);
  assert.deepEqual(storage.calls.filter((call) => call[1] === KEY), [["get", KEY]]);
  // The page has no HA integration titles here: the groups are headed by their domains.
  assert.deepEqual(headings(page), ["hue", "mqtt", "No integration", "zha"]);
  // The first group (open) lists its zombies oldest first.
  assert.deepEqual(byClass(page, "zrow").map((node) => node.dataset.entityId), ["sensor.h1", "sensor.h2"]);
});

test("storage errors and malformed values fall back to by size without breaking the page", async () => {
  const snapshot = snapshotWith();
  // Reading throws.
  installStorage({
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {},
  });
  const state = { mode: "device" };
  const thrown = await draw(snapshot, state);
  assert.deepEqual(pressed(thrown.page), ["Groups by size"]);
  await byFocus(thrown.page, "group-order-name").click();
  assert.deepEqual(pressed((await draw(snapshot, state)).page), ["Groups by name"]);
  // The storage property itself throws.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new Error("SecurityError: the operation is insecure");
    },
  });
  const blocked = await draw(snapshot, { mode: "device" });
  assert.deepEqual(pressed(blocked.page), ["Groups by size"]);
  await byFocus(blocked.page, "group-order-name").click();
  assert.equal(blocked.ctx.redraw.mock.callCount(), 1);
  // Writing throws (quota, private mode): the choice holds for this visit.
  const tried = [];
  installStorage({
    getItem: () => null,
    setItem: (key, value) => {
      tried.push([key, value]);
      const error = new Error("The quota has been exceeded.");
      error.name = "QuotaExceededError";
      throw error;
    },
  });
  const quotaState = { mode: "device" };
  const quota = await draw(snapshot, quotaState);
  await byFocus(quota.page, "group-order-name").click();
  assert.deepEqual(tried, [[KEY, "name"]]);
  assert.equal(quotaState.groupOrder, "name");
  assert.deepEqual(headings((await draw(snapshot, quotaState)).page), ["attic", "Hallway", "hallway", "No device"]);
  // Malformed values.
  for (const value of ["NAME", "", "\"name\"", "{", "newest", " name", "null"]) {
    installStorage(memoryStorage({ [KEY]: value }));
    const { page } = await draw(snapshot, { mode: "device" });
    assert.deepEqual(pressed(page), ["Groups by size"], `stored ${JSON.stringify(value)}`);
    assert.deepEqual(headings(page), ["Hallway", "attic", "hallway", "No device"]);
  }
  // No storage at all.
  delete globalThis.localStorage;
  assert.deepEqual(pressed((await draw(snapshot, { mode: "device" })).page), ["Groups by size"]);
});

// 150 zombies in three integrations: zha 70, hue 50, mqtt 30 (by size zha, hue, mqtt; by name hue, mqtt, zha). The
// name order is the index order; `since` is a permutation of it.
const BASE = Date.UTC(2026, 10, 1);
function many() {
  return Array.from({ length: 150 }, (_, index) => {
    const integration = index < 70 ? "zha" : index < 120 ? "hue" : "mqtt";
    const since = new Date(BASE + ((index * 7919) % 150) * 60_000).toISOString();
    return zombie(`sensor.z${String(index).padStart(3, "0")}`, `Zombie ${String(index).padStart(3, "0")}`, since,
      { integration });
  });
}
const MANY_GROUPS = { integration: [group("zha", 70), group("hue", 50), group("mqtt", 30)], device: [], area: [] };
const newestFirst = (items) => [...items].sort((a, b) => Date.parse(b.since) - Date.parse(a.since))
  .map((item) => item.entity_id);
const of = (items, integration) => items.filter((item) => item.integration === integration);

test("select all filtered takes the first 100 in the shown order: groups by name, then the rows newest first", () => {
  const items = many();
  const snapshot = snapshotWith(items, MANY_GROUPS);
  const model = zombieView(snapshot, EN, { mode: "integration", query: "zombie", groupOrder: "name", sort: "newest" });
  const keys = matchingKeys("zombies", model.matching);
  const want = [...newestFirst(of(items, "hue")), ...newestFirst(of(items, "mqtt")), ...newestFirst(of(items, "zha"))];
  assert.deepEqual(keys, want);
  const selection = createSelection();
  setMode(selection, true);
  assert.equal(toggleAll(selection, keys, BULK_LIMIT).capped, true);
  assert.deepEqual([...selection.ids], want.slice(0, 100));
  // By size it would be zha's 70 first: a different selection.
  const bySize = zombieView(snapshot, EN, { mode: "integration", query: "zombie", groupOrder: "size", sort: "newest" });
  assert.deepEqual(matchingKeys("zombies", bySize.matching).slice(0, 70), newestFirst(of(items, "zha")));
});

test("on the page, the bar's select all follows the stored group order and row order", async () => {
  await bulkReady();
  const items = many();
  const snapshot = snapshotWith(items, MANY_GROUPS);
  installStorage(memoryStorage({ [KEY]: "name", [SORT_KEY]: "newest" }));
  const state = {};
  const first = await draw(snapshot, state);
  assert.deepEqual(pressed(first.page), ["Groups by name"]);
  assert.deepEqual(headings(first.page), ["hue", "mqtt", "zha"]);
  await byFocus(first.page, "bulk-select").click();
  const selecting = await draw(snapshot, state);
  await byFocus(selecting.page, "bulk-all").click({});
  const want = [...newestFirst(of(items, "hue")), ...newestFirst(of(items, "mqtt")), ...newestFirst(of(items, "zha"))];
  assert.deepEqual([...state.selection.ids], want.slice(0, 100));
  const after = await draw(snapshot, state);
  assert.equal(byFocus(after.page, "bulk-count").textContent, "100 selected");
});
