// node --test: one number per problem, a history told in devices, and a quiet start page (v2.6). A cause costs the same
// on the start page and in the list of zombie entities; the history says "Kitchen tablet failed" instead of 25
// names; a start page with hardly any points missing asks for nothing and shows what happened since yesterday.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { headline, isCalm } from "../../custom_components/haghs/panel/frontend/causes-model.js";
import { resetSessions } from "../../custom_components/haghs/panel/frontend/cause-view.js";
import { groupCost, zombieView } from "../../custom_components/haghs/panel/frontend/displays.js";
import { moveRows, shareRows } from "../../custom_components/haghs/panel/frontend/history-model.js";
import {
  repairDomains, withDevices, withRepairTitles,
} from "../../custom_components/haghs/panel/frontend/history-words.js";
import { pastRepairTitle } from "../../custom_components/haghs/panel/frontend/issue-titles.js";
import { render as renderToday } from "../../custom_components/haghs/panel/frontend/pages/today.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { withPageDom as withDom } from "./panel-q4c-fixtures.mjs";
import { byClass, byFocus, byTag, pageCtx, snapshotOf } from "./panel-q8-fixtures.mjs";

const entry = (id) => ({ entity_id: id });

test("a group costs what its causes cost; a part of a cause or an unknown cause gives no number", () => {
  const causes = [{ entity_ids: ["a", "b"], cost: 9 }, { entity_ids: ["c"], cost: 0 }];
  assert.equal(groupCost(causes, [entry("a"), entry("b")]), 9);
  assert.equal(groupCost(causes, [entry("a"), entry("b"), entry("c")]), 9);
  assert.equal(groupCost(causes, [entry("c")]), 0, "less than one point");
  assert.equal(groupCost(causes, [entry("a")]), null, "one device of a failed stick");
  assert.equal(groupCost(causes, [entry("a"), entry("b"), entry("x")]), null);
  assert.equal(groupCost([], [entry("a")]), null);
});

test("the list of zombie entities shows the numbers of the start page; none without a bill", () => {
  const snapshot = snapshotOf("snapshot-sample");
  const costs = (value) => {
    const view = zombieView(value, EN, { mode: "device" }, "en", "UTC");
    return [view.head.cost, view.groups.map((group) => group.cost)];
  };
  assert.deepEqual(costs(snapshot), ["that costs 12 points", [9, 3]]);
  assert.deepEqual(costs({ ...snapshot, causes: { ...snapshot.causes, score: 100 } }), [null, [null, null]]);
  assert.deepEqual(costs({ ...snapshot, causes: { complete: false, items: [] } }), [null, [null, null]]);
});

// --- The history in devices ---------------------------------------------------------------------------------------

const reason = (fields) => ({ source: "zombies", before: -10, after: 0, count_before: 25, count_after: 0, ...fields });
const titleOf = (reasons, kind = "move") => moveRows({
  moves: [{ t: "2026-12-22T10:00:00+00:00", from: 85, to: 98, kind, reasons }],
}, EN, "en", "UTC")[0].title;
const devices = (side, items, count = items.length) => ({ [`${side}_devices`]: items, [`${side}_devices_count`]: count });
const back = (name, count, whole = true) => ({ name, count, whole, back: true });
const out = (name, count, whole = true) => ({ name, count, whole });

test("a device that went or came back is one thing; several are counted; a part says how many values", () => {
  const cases = [
    [devices("removed", [back("Tablet", 25)]), "Tablet back"],
    [devices("added", [out("Tablet", 25)]), "Tablet failed"],
    [devices("added", [out("Tablet", 25), out("Plug", 4)]), "2 devices failed: Tablet, Plug"],
    [devices("added", [out("A", 3), out("B", 3), out("C", 3)], 7), "7 devices failed: A, B, C, +4 more"],
    [devices("added", [out("Tablet", 3, false)]), "Tablet: 3 values missing"],
    [devices("added", [out("Terrace Battery", 1, false)]), "Zombie entity: Terrace Battery"],
    [devices("removed", [back("Tablet", 3, false), back("Lamp", 1, false)]), "Tablet: 3 values back · Lamp back"],
    // Ignored or deleted: nothing came back, so the line does not say so.
    [devices("removed", [{ name: "Tablet", count: 25, whole: false, back: false }]), "Tablet: 25 values no longer count"],
    [devices("removed", [{ name: "Lamp", count: 1, whole: false, back: false }]), "Lamp no longer counts"],
  ];
  for (const [fields, title] of cases) assert.equal(titleOf([reason(fields)]), title);
});

test("a failed integration with the name of its one device is said once", () => {
  const failed = { source: "integrations", before: 0, after: -5, count_before: 0, count_after: 1, added: ["Tablet"], added_count: 1 };
  assert.equal(titleOf([reason(devices("added", [out("Tablet", 25)])), failed]), "Tablet failed");
});

test("malformed devices fall back to the names", () => {
  const names = { removed: ["A"], removed_count: 1 };
  for (const bad of [devices("removed", []), devices("removed", [{ count: 2 }]), devices("removed", [back("A", 2)], 0)]) {
    assert.equal(titleOf([reason({ ...names, ...bad })]), "No longer missing: A");
  }
});

test("a move from before v2.6 names the device where Home Assistant still knows it, never as the whole", () => {
  const old = reason({
    removed: ["Tablet", "Tablet Battery", "Tablet Light"], removed_count: 25,
    removed_keys: ["media_player.t", "sensor.t_b", "sensor.t_l"],
  });
  const payload = { moves: [{ t: "2026-12-20T10:00:00+00:00", from: 85, to: 98, kind: "move", reasons: [old] }] };
  const title = (hass) => moveRows(withDevices(payload, hass), EN, "en", "UTC")[0].title;
  const entities = Object.fromEntries(old.removed_keys.map((key) => [key, { device_id: "d1" }]));
  assert.equal(title({ entities, devices: { d1: { name: "x", name_by_user: "Tablet A9" } } }),
    "25 entries no longer missing, among them Tablet A9");
  assert.equal(title({ entities: {}, devices: {} }), "25 entries no longer missing, among them Tablet, Tablet Battery, Tablet Light");
  assert.equal(title(null), "25 entries no longer missing, among them Tablet, Tablet Battery, Tablet Light");
  assert.equal("removed_among" in old, false, "the read payload stays as it is");
});

test("a repair is called by its title; two that read alike are named once", () => {
  const repair = { source: "repairs", before: -5, after: 0, count_before: 2, count_after: 0,
    removed: ["zha/old_firmware", "zha/weak"], removed_count: 2, removed_keys: ["zha/old_firmware", "zha/weak"] };
  const payload = { moves: [{ t: "2026-12-20T10:00:00+00:00", from: 95, to: 98, kind: "move", reasons: [repair] }] };
  const title = (nameOf) => moveRows(withRepairTitles(payload, nameOf), EN, "en", "UTC")[0].title;
  assert.deepEqual(repairDomains(payload), ["zha"]);
  assert.equal(title((domain, id) => (id === "weak" ? "The channel is noisy" : "Zigbee")), "2 repairs solved: Zigbee, The channel is noisy");
  assert.equal(title(() => "Zigbee"), "2 repairs solved: Zigbee");
  assert.equal(title(() => null), "2 repairs solved: zha: old_firmware, zha: weak");
});

// --- The quiet start page -----------------------------------------------------------------------------------------

test("quiet: up to five points missing and nothing serious among them", () => {
  const small = [{ kind: "partial", cost: 2 }];
  assert.equal(isCalm(small, 2), true);
  assert.equal(isCalm(small, 6), false);
  for (const kind of ["backup", "backup_missing", "disk", "power"]) {
    assert.equal(isCalm([...small, { kind, cost: 1 }], 3), false, kind);
    assert.equal(headline([{ kind, cost: 3 }], 3, EN), EN.panel_today_one, kind);
  }
  assert.equal(headline(small, 2, EN), "Running well. Only one small thing is open.");
  assert.equal(headline([...small, ...small], 4, EN), "Running well. Only 2 small things are open.");
  assert.equal(headline([], 0, EN), "Everything runs. Nothing to do today.");
});

function quiet(moves, more = []) {
  resetSessions();
  const snapshot = snapshotOf("snapshot-sample");
  const [first] = snapshot.causes.items;
  snapshot.causes = { ...snapshot.causes, score: 98, items: [{ ...first, cost: 2 }, ...more] };
  const ctx = pageCtx(snapshot, {});
  ctx.status = "ok";
  ctx.stateObj = { state: "98", attributes: {} };
  ctx.hass.config.time_zone = "UTC";
  const points = [{ t: "2026-12-20T10:00:00+00:00", global: 98 }]; // a running history has at least its first point
  ctx.call = mock.fn(async () => ({ days: 7, points, actions: [], moves }));
  return ctx;
}

test("a quiet start page: no card that asks for something, and what happened since yesterday", async () => {
  const now = Date.now();
  const move = (age, kind, name) => ({
    t: new Date(now - age).toISOString(), from: 98, to: kind === "restart" ? 98 : 95, kind,
    reasons: kind === "restart" ? [] : [reason({ before: 0, after: -3, ...devices("added", [out(name, 9)]) })],
  });
  const ctx = quiet([move(1000, "restart"), move(2000, "move", "Tablet"), move(9 * 86_400_000, "move", "Old")]);
  await withDom(async () => {
    let page = renderToday(ctx);
    assert.equal(byClass(page, "lead").length, 0);
    assert.equal(byTag(page, "h1")[0].textContent, "Running well. Only one small thing is open.");
    assert.equal(byClass(page, "since").length, 0, "the page never waits for the history");
    await settle();
    page = renderToday(ctx);
    assert.deepEqual(ctx.call.mock.calls.map((call) => call.arguments), [["haghs/history/list", { days: 7 }]]);
    assert.equal(byClass(page, "since")[0].textContent, EN.panel_today_since);
    assert.ok(page.textContent.includes("Tablet failed"));
    assert.ok(page.textContent.includes("−3"));
    assert.ok(!page.textContent.includes("Old failed"));
  });
});

test("a quiet start page offers the check-up for two open things, and none for one", async () => {
  await withDom(() => {
    const two = quiet([], [{ ...snapshotOf("snapshot-sample").causes.items[2], cost: 0 }]);
    const page = renderToday(two);
    assert.equal(byClass(page, "checkup").length, 1, "the same green card as on every other day");
    assert.equal(byClass(page, "lead").length, 0, "no single cause asks for attention");
    assert.equal(byFocus(page, "tour").textContent, EN.panel_checkup_start);
    assert.ok(!renderToday(quiet([])).textContent.includes(EN.panel_checkup_start));
  });
});

test("a quiet start page without a change says so; a failed read leaves it out", async () => {
  await withDom(async () => {
    const ctx = quiet([]);
    renderToday(ctx);
    await settle();
    assert.equal(byClass(renderToday(ctx), "since-none")[0].textContent, EN.panel_today_since_none);
    const broken = quiet([]);
    broken.call = mock.fn(async () => { throw { code: "error" }; });
    renderToday(broken);
    await settle();
    const page = renderToday(broken);
    assert.equal(byClass(page, "since").length + byClass(page, "since-none").length, 0);
    assert.equal(broken.call.mock.callCount(), 1, "no read in a loop");
  });
});

// --- What counted how much ----------------------------------------------------------------------------------------

const part = (source, before, after, fields = {}) => ({ source, before, after, count_before: null, count_after: null, ...fields });
const shares = (from, to, reasons) => shareRows({ from, to, kind: "move", reasons }, EN).map(({ title, points }) => [title, points]);

test("what counted how much: points of the score that add up to the change; nothing where one cause says it all", () => {
  // The owner's entry of December 19: two times 5 in the part "Home Assistant" are two times 3 in the score.
  const repair = part("repairs", -5, 0, { count_before: 1, count_after: 0 });
  const update = part("updates", -5, 0, { count_before: 1, count_after: 0 });
  assert.deepEqual(shares(92, 98, [repair, update]), [["Repair solved", 3], ["Update no longer counted", 3]]);
  assert.deepEqual(shares(95, 98, [repair]), []);
  // Up and down in one entry, the device's part with its 40 percent.
  assert.deepEqual(shares(92, 94, [repair, part("cpu", 0, -2.5)]), [["Repair solved", 3], ["Processor under heavy load", -1]]);
  // What a limit of the formula held back has its own line.
  assert.deepEqual(shares(97, 99, [repair, update]), [["Repair solved", 3], ["Update no longer counted", 3], ["Limit of the score", -4]]);
});

test("the lines always add up to the change, whatever comes together", () => {
  const sources = ["zombies", "repairs", "updates", "cpu", "ram", "disk", "backup", "database", "config_bonus"];
  let seed = 7;
  const random = (limit) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % limit; };
  for (let run = 0; run < 3000; run += 1) {
    const reasons = sources.filter(() => random(2)).map((source) => part(source, -random(41) / 2, -random(41) / 2));
    const from = random(101);
    const to = random(101);
    const rows = shares(from, to, reasons);
    if (rows.length) assert.equal(rows.reduce((sum, [, points]) => sum + points, 0), to - from, JSON.stringify({ from, to, reasons }));
    else assert.ok(reasons.filter((reason) => reason.before !== reason.after).length < 2);
  }
});

test("a repair that is gone keeps its title: the ID starts with its key; a title with a gap is none", () => {
  const texts = {
    "component.hacs.issues.restart_required.title": "Restart required",
    "component.hacs.issues.restart.title": "Wrong one",
    "component.zha.issues.lost.title": "{name} is lost",
  };
  assert.equal(pastRepairTitle(texts, "hacs", "restart_required_1234_v2"), "Restart required");
  assert.equal(pastRepairTitle(texts, "hacs", "restart_required"), "Restart required");
  assert.equal(pastRepairTitle(texts, "hacs", "removed_1"), null);
  assert.equal(pastRepairTitle(texts, "zha", "lost_1"), null);
  assert.equal(pastRepairTitle({}, "zha", "lost_1"), null);
});
