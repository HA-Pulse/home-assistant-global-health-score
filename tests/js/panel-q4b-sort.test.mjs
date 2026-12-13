// node --test: #290 (Q4b) the sort order of the Zombies page. "Name A to Z" (the snapshot's order, the default),
// "Since, newest first" and "Since, oldest first" inside each group and in the list without groups; the groups keep
// their order by size; rows without a readable since last in both, ties by name. The choice is kept per browser in
// localStorage, and a storage that is missing, throws or holds anything else falls back to the default. Q8's "select
// all filtered" takes the first 100 in the chosen order.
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
import { byClass, byFocus, loadBulk, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const KEY = "haghs-zombies-sort";
const LABELS = ["Name A to Z", "Since, newest first", "Since, oldest first"];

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

// A snapshot with `items` (in the order given) and the integration groups `groups` (largest first, as Python sends).
function snapshotWith(items, groups = [group("zha", items.length)]) {
  const snapshot = snapshotOf("snapshot-sample");
  snapshot.zombies = {
    total: items.length, denominator: 500, items,
    groups: { integration: groups, device: [group(null, items.length, null)], area: [group(null, items.length, null)] },
  };
  return snapshot;
}

// The integration groups: zha (3) before hue (2); within each, the snapshot's name order differs from both since
// orders.
const GROUPED = [
  zombie("sensor.a_hue", "Alpha hue", "2026-12-05T08:00:00+00:00", { integration: "hue" }),
  zombie("sensor.b_zha", "Bravo zha", "2026-12-02T08:00:00+00:00"),
  zombie("sensor.c_zha", "Charlie zha", "2026-12-09T08:00:00+00:00"),
  zombie("sensor.d_hue", "Delta hue", "2026-12-01T08:00:00+00:00", { integration: "hue" }),
  zombie("sensor.e_zha", "Echo zha", "2026-12-04T08:00:00+00:00"),
];
const GROUPED_SNAPSHOT = () => snapshotWith(GROUPED, [group("zha", 3), group("hue", 2)]);

// Out of name order on purpose, with ties, missing and broken times.
const FLAT = [
  zombie("sensor.no_time", "Nadir", null),
  zombie("sensor.tie_b", "beta tie", "2026-12-03T10:00:00+01:00"),
  zombie("sensor.old", "Oldest", "2026-11-20T10:00:00+00:00"),
  zombie("sensor.broken", "Broken time", "not a time"),
  zombie("sensor.tie_a", "Alpha tie", "2026-12-03T09:00:00+00:00"), // the same moment as beta tie
  zombie("sensor.new", "Newest", "2026-12-10T10:00:00+00:00"),
  zombie("sensor.missing", "Absent", undefined),
];

const ids = (rows) => rows.map((row) => row.entityId);

// localStorage as the browser gives it, replaced per test; `null` removes it again.
function installStorage(storage) {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => storage });
}

function installThrowingStorageGetter() {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new Error("SecurityError: the operation is insecure");
    },
  });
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

function sortControl(page) {
  return byClass(page, "sort")[0] ?? null;
}

function pressed(page) {
  const control = sortControl(page);
  assert.ok(control, "the page has a sort control");
  return control.children.filter((node) => node.getAttribute("aria-pressed") === "true").map((node) => node.textContent);
}

const rowIds = (page) => byClass(page, "zrow").map((node) => node.dataset.entityId);

test("newest and oldest sort inside each group; the groups keep their order by size; name keeps the snapshot's", () => {
  const snapshot = GROUPED_SNAPSHOT();
  const open = { "integration:zha": true, "integration:hue": true };
  const view = (sort) => zombieView(snapshot, EN, { mode: "integration", query: "", open, shown: {}, sort });
  const byName = view("name");
  const newest = view("newest");
  const oldest = view("oldest");
  for (const model of [byName, newest, oldest]) {
    assert.deepEqual(model.groups.map((item) => item.id), ["integration:zha", "integration:hue"]);
  }
  assert.deepEqual(byName.groups.map((item) => ids(item.rows)),
    [["sensor.b_zha", "sensor.c_zha", "sensor.e_zha"], ["sensor.a_hue", "sensor.d_hue"]]);
  assert.deepEqual(newest.groups.map((item) => ids(item.rows)),
    [["sensor.c_zha", "sensor.e_zha", "sensor.b_zha"], ["sensor.a_hue", "sensor.d_hue"]]);
  assert.deepEqual(oldest.groups.map((item) => ids(item.rows)),
    [["sensor.b_zha", "sensor.e_zha", "sensor.c_zha"], ["sensor.d_hue", "sensor.a_hue"]]);
  // `matching` (what Q8 selects from) follows: group by group, each in the chosen order.
  assert.deepEqual(newest.matching.map((item) => item.entity_id),
    ["sensor.c_zha", "sensor.e_zha", "sensor.b_zha", "sensor.a_hue", "sensor.d_hue"]);
  assert.equal(newest.sort, "newest");
  // The device and area groupings keep their groups as sent too.
  const device = zombieView(snapshot, EN, { mode: "device", sort: "oldest" });
  assert.deepEqual(device.groups.map((item) => item.id), ["device:"]);
  assert.deepEqual(ids(device.groups[0].rows),
    ["sensor.d_hue", "sensor.b_zha", "sensor.e_zha", "sensor.a_hue", "sensor.c_zha"]);
});

test("without groups: newest and oldest over the whole list, rows without a readable since last, ties by name", () => {
  const snapshot = snapshotWith(FLAT);
  const flat = (sort) => ids(zombieView(snapshot, EN, { mode: "none", sort }).flat.rows);
  // Name: the snapshot's order, untouched (Python sorted it).
  assert.deepEqual(flat("name"), FLAT.map((item) => item.entity_id));
  assert.deepEqual(flat(undefined), FLAT.map((item) => item.entity_id), "the default is the name order");
  assert.deepEqual(flat("newest"), [
    "sensor.new", "sensor.tie_a", "sensor.tie_b", "sensor.old",
    "sensor.missing", "sensor.broken", "sensor.no_time", // no time: last, by name (Absent, Broken time, Nadir)
  ]);
  assert.deepEqual(flat("oldest"), [
    "sensor.old", "sensor.tie_a", "sensor.tie_b", "sensor.new",
    "sensor.missing", "sensor.broken", "sensor.no_time",
  ]);
  // A search keeps the order among its hits.
  const hits = zombieView(snapshot, EN, { mode: "none", query: "tie", sort: "oldest" });
  assert.deepEqual(ids(hits.flat.rows), ["sensor.tie_a", "sensor.tie_b"]);
  // An unknown order is the default.
  assert.deepEqual(flat("random"), FLAT.map((item) => item.entity_id));
  assert.equal(zombieView(snapshot, EN, { mode: "none", sort: "random" }).sort, "name");
});

test("the sort control: a labelled group of three, Name A to Z pressed by default, a click sorts and is kept", async () => {
  const storage = memoryStorage();
  installStorage(storage);
  const snapshot = snapshotWith(FLAT);
  const state = { mode: "none" };
  const first = await draw(snapshot, state);
  const control = sortControl(first.page);
  assert.ok(control, "the page has a sort control");
  assert.equal(control.getAttribute("role"), "group");
  assert.equal(control.getAttribute("aria-label"), EN.panel_sort_by);
  assert.equal(EN.panel_sort_by, "Sort");
  assert.deepEqual(control.children.map((node) => node.textContent), LABELS);
  assert.deepEqual(control.children.map((node) => node.type), ["button", "button", "button"]);
  assert.deepEqual(pressed(first.page), ["Name A to Z"]);
  assert.ok(control.parent.classList.contains("filters"), "next to the grouping and the search");
  assert.deepEqual(rowIds(first.page), FLAT.map((item) => item.entity_id));
  await byFocus(first.page, "sort-newest").click();
  assert.equal(first.ctx.redraw.mock.callCount(), 1);
  assert.equal(state.sort, "newest");
  assert.deepEqual(storage.calls.filter((call) => call[0] === "set"), [["set", KEY, "newest"]]);
  const again = await draw(snapshot, state);
  assert.deepEqual(pressed(again.page), ["Since, newest first"]);
  assert.deepEqual(rowIds(again.page).slice(0, 2), ["sensor.new", "sensor.tie_a"]);
  // Another entry keeps the browser's order (the search and open groups are per entry).
  const other = pageCtx(snapshot, state);
  other.entry = { entry_id: "e2" };
  const page = await withDom(() => renderZombies(other));
  assert.deepEqual(pressed(page), ["Since, newest first"]);
});

test("a stored order is read on a fresh visit; each valid value maps to its button", async () => {
  for (const [value, label] of [["oldest", "Since, oldest first"], ["newest", "Since, newest first"],
    ["name", "Name A to Z"]]) {
    const storage = memoryStorage({ [KEY]: value });
    installStorage(storage);
    const { page } = await draw(snapshotWith(FLAT), { mode: "none" });
    assert.deepEqual(pressed(page), [label]);
    assert.deepEqual(storage.calls.filter((call) => call[1] === KEY), [["get", KEY]]);
    if (value === "oldest") assert.deepEqual(rowIds(page).slice(0, 2), ["sensor.old", "sensor.tie_a"]);
  }
});

test("storage that throws on read falls back to the default; the page still draws and sorts", async () => {
  installStorage({
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {},
  });
  const state = { mode: "none" };
  const { ctx, page } = await draw(snapshotWith(FLAT), state);
  assert.deepEqual(pressed(page), ["Name A to Z"]);
  assert.equal(rowIds(page).length, FLAT.length);
  await byFocus(page, "sort-oldest").click();
  assert.equal(ctx.redraw.mock.callCount(), 1);
  assert.deepEqual(pressed((await draw(snapshotWith(FLAT), state)).page), ["Since, oldest first"]);
  // Blocked storage: reading the property itself throws.
  installThrowingStorageGetter();
  const blocked = await draw(snapshotWith(FLAT), { mode: "none" });
  assert.deepEqual(pressed(blocked.page), ["Name A to Z"]);
  await byFocus(blocked.page, "sort-newest").click();
  assert.equal(blocked.ctx.redraw.mock.callCount(), 1);
  // No storage at all (an old browser, node): the default.
  delete globalThis.localStorage;
  assert.deepEqual(pressed((await draw(snapshotWith(FLAT), { mode: "none" })).page), ["Name A to Z"]);
});

test("storage that throws on write (quota, private mode) keeps the choice for this visit without an error", async () => {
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
  const state = { mode: "none" };
  const { ctx, page } = await draw(snapshotWith(FLAT), state);
  await byFocus(page, "sort-newest").click();
  assert.deepEqual(tried, [[KEY, "newest"]]);
  assert.equal(ctx.redraw.mock.callCount(), 1);
  assert.equal(state.sort, "newest");
  const again = await draw(snapshotWith(FLAT), state);
  assert.deepEqual(pressed(again.page), ["Since, newest first"]);
  assert.equal(rowIds(again.page)[0], "sensor.new");
});

test("a malformed stored value is the default", async () => {
  for (const value of ["banana", "", "NEWEST", "\"newest\"", "{", "null", " oldest"]) {
    installStorage(memoryStorage({ [KEY]: value }));
    const { page } = await draw(snapshotWith(FLAT), { mode: "none" });
    assert.deepEqual(pressed(page), ["Name A to Z"], `stored ${JSON.stringify(value)}`);
    assert.deepEqual(rowIds(page), FLAT.map((item) => item.entity_id));
  }
  // A storage whose getItem gives no string (a broken polyfill) is the default too.
  installStorage({ getItem: () => ({ toString: () => "newest" }), setItem: () => {} });
  assert.deepEqual(pressed((await draw(snapshotWith(FLAT), { mode: "none" })).page), ["Name A to Z"]);
});

// 150 zombies: the name order is the index order; `since` is a permutation of it, every tenth without one.
const BASE = Date.UTC(2026, 10, 1);
function many(split = null) {
  return Array.from({ length: 150 }, (_, index) => {
    const id = `sensor.z${String(index).padStart(3, "0")}`;
    const since = index % 10 === 3 ? null : new Date(BASE + ((index * 7919) % 150) * 60_000).toISOString();
    const integration = split === null || index % 5 < 3 ? "zha" : "hue";
    return zombie(id, `Zombie ${String(index).padStart(3, "0")}`, since, { integration });
  });
}

// The expected order, written out independently: by time (newest or oldest), timeless last, ties and timeless by name.
function expectedOrder(items, newest) {
  const timed = items.filter((item) => item.since).sort((a, b) => (newest
    ? Date.parse(b.since) - Date.parse(a.since) : Date.parse(a.since) - Date.parse(b.since)));
  const timeless = items.filter((item) => !item.since);
  return [...timed, ...timeless].map((item) => item.entity_id);
}

test("select all filtered takes the first 100 in the chosen order (more than 100 matching)", () => {
  const items = many();
  const snapshot = snapshotWith(items);
  for (const [sort, newest] of [["newest", true], ["oldest", false]]) {
    const model = zombieView(snapshot, EN, { mode: "none", query: "zombie", sort });
    const keys = matchingKeys("zombies", model.matching);
    assert.equal(keys.length, 150);
    const want = expectedOrder(items, newest);
    assert.deepEqual(keys, want);
    const selection = createSelection();
    setMode(selection, true);
    const found = toggleAll(selection, keys, BULK_LIMIT);
    assert.equal(found.capped, true);
    assert.deepEqual([...selection.ids], want.slice(0, 100), `${sort}: the first 100 in that order`);
    assert.notDeepEqual([...selection.ids], items.slice(0, 100).map((item) => item.entity_id));
  }
});

test("on the page, the bar's select all takes the first 100 group by group in the chosen order", async () => {
  await bulkReady();
  const items = many(true);
  const zha = items.filter((item) => item.integration === "zha");
  const hue = items.filter((item) => item.integration === "hue");
  assert.deepEqual([zha.length, hue.length], [90, 60]);
  const snapshot = snapshotWith(items, [group("zha", 90), group("hue", 60)]);
  installStorage(memoryStorage({ [KEY]: "oldest" }));
  const state = {};
  const first = await draw(snapshot, state);
  assert.deepEqual(pressed(first.page), ["Since, oldest first"]);
  await byFocus(first.page, "bulk-select").click();
  const selecting = await draw(snapshot, state);
  await byFocus(selecting.page, "bulk-all").click({});
  const want = [...expectedOrder(zha, false), ...expectedOrder(hue, false)].slice(0, 100);
  assert.deepEqual([...state.selection.ids], want);
  const after = await draw(snapshot, state);
  assert.equal(byFocus(after.page, "bulk-count").textContent, "100 selected");
  // The open first group lists its rows in that order too.
  assert.deepEqual(rowIds(after.page).slice(0, 5), expectedOrder(zha, false).slice(0, 5));
});
