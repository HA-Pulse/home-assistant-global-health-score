// node --test: the start page, one cause, the check-up, the bill and All (v2.6), drawn from real payload fixtures.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

import {
  FLASH_LONG_MS, FLASH_MS, flashNode, forgetFailure, resetSessions, resumePauses, session,
} from "../../custom_components/haghs/panel/frontend/cause-view.js";
import { causeAnswers } from "../../custom_components/haghs/panel/frontend/cause-answers.js";
import { trend } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { render as renderAll } from "../../custom_components/haghs/panel/frontend/pages/all.js";
import { causeParam, render as renderCause } from "../../custom_components/haghs/panel/frontend/pages/cause.js";
import { render as renderDetails } from "../../custom_components/haghs/panel/frontend/pages/details.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderToday } from "../../custom_components/haghs/panel/frontend/pages/today.js";
import { advance, leave, render as renderTour } from "../../custom_components/haghs/panel/frontend/pages/tour.js";
import { render as renderWhy } from "../../custom_components/haghs/panel/frontend/pages/why.js";
import { RELATED, names, resetUsage, usageOf, usageTargets } from "../../custom_components/haghs/panel/frontend/usage.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle, stillClock } from "./actions-support.mjs";
import { listCtx, withPageDom as withDom } from "./panel-q4c-fixtures.mjs";
import { byClass, byTag, snapshotOf, t } from "./panel-q8-fixtures.mjs";

const PLUG = "device:device_smart_plug";
const sensor = (score) => ({ entity_id: "sensor.score", state: String(score), last_updated: "x", attributes: { score_deductions: [] } });

// The ctx the shell gives these pages, on the sample fixture (score 81, five causes).
function ctxOf({ snapshot = snapshotOf("snapshot-sample"), narrow = true, search = "?entry=e1", state = {} } = {}) {
  const ctx = listCtx(snapshot, { state });
  Object.assign(ctx, {
    narrow, search, stateObj: sensor(snapshot?.causes?.score ?? 81), backState: null, error: null,
    leave: mock.fn(), latest: () => ctx.snapshot, refresh: mock.fn(async () => null), call: mock.fn(async () => ({ ok: true })),
  });
  return ctx;
}

// The snapshot after a pause: without the cause, with the row on Excluded.
function paused(snapshot, id) {
  const next = structuredClone(snapshot);
  next.causes.items = next.causes.items.filter((cause) => cause.id !== id);
  next.causes.score += 5;
  next.exclusions.counts.paused = 1;
  next.exclusions.items.unshift({
    kind: "paused", via: null, entity_id: null, entity_ids: ["sensor.a", "sensor.b"], name: "Smart Plug", label_id: null,
    label_name: null, pattern: null, helper: null, target_id: "device_smart_plug", would_count: true, set_by: "haghs",
    undo: { kind: "resume", pause: "device", target: "device_smart_plug" }, device_name: null, integration: null, since: "2026-12-22T10:00:00+00:00",
  });
  return next;
}
const buttonOf = (page, text) => byTag(page, "button").find((node) => node.textContent.includes(text));

beforeEach(() => {
  resetSessions();
  resetUsage();
});

test("start page on a phone: the score, one sentence, the green check-up card, then every cause", async () => {
  await withDom(() => {
    const ctx = ctxOf();
    const page = renderToday(ctx);
    assert.equal(byClass(page, "arc")[0].children.at(-1).textContent, "81");
    assert.equal(byTag(page, "h1")[0].textContent, "5 things cost you points.");
    const [card] = byClass(page, "checkup");
    assert.equal(byTag(card, "h2")[0].textContent, "Check-up");
    assert.ok(card.textContent.includes("All 5 things"));
    assert.deepEqual(byClass(page, "big").map((node) => [node.textContent, node.href]), [["Start check-up", "/haghs/tour?entry=e1"]],
      "one green button on the page");
    assert.equal(byClass(page, "lead").length, 0);
    const lines = byClass(page, "line");
    assert.equal(lines.length, 5);
    assert.equal(lines[0].href, `/haghs/cause?entry=e1&cause=${encodeURIComponent(PLUG)}`);
    assert.ok(lines[0].textContent.startsWith("Smart Plug cannot be reached"));
    assert.ok(lines[0].textContent.includes("3 values are missing"));
    assert.equal(byClass(lines[0], "cost")[0].textContent, "−9");
    assert.ok(!page.textContent.toLowerCase().includes("zombie"), "plain words on the start page");
    const wide = renderToday(ctxOf({ narrow: false }));
    assert.equal(byClass(wide, "checkup").length, 1, "the same card on a desktop");
  });
});

test("start page with a single cause: no round of one, the cause itself is the next step", async () => {
  await withDom(() => {
    const snapshot = snapshotOf("snapshot-sample");
    snapshot.causes.items = snapshot.causes.items.slice(0, 1);
    const page = renderToday(ctxOf({ snapshot }));
    assert.equal(byClass(page, "checkup").length, 0);
    assert.equal(byTag(byClass(page, "lead")[0], "h2")[0].textContent, "Smart Plug cannot be reached");
    assert.deepEqual(byClass(page, "big").map((node) => node.href), [`/haghs/cause?entry=e1&cause=${encodeURIComponent(PLUG)}`]);
  });
});

const REPAIRS = ["1", "2"].map((n) => ({ domain: "hacs", issue_id: `restart_required_${n}` }));
const restartRow = (repairs) => ({
  kind: "ignored_restart", via: null, entity_id: null, entity_ids: [], name: "Browser Mod, Mushroom", label_id: null,
  label_name: null, pattern: null, helper: null, target_id: "restart", would_count: false, set_by: "haghs",
  undo: { kind: "count_restart", repairs }, device_name: null, integration: null, since: null,
});

function waiting() {
  const snapshot = snapshotOf("snapshot-sample");
  snapshot.causes.items.unshift({
    ...snapshot.causes.items[1], id: "restart", kind: "restart", integration: null, count: 2, cost: 6, repairs: REPAIRS,
  });
  snapshot.repairs.items = REPAIRS.map((item, index) => ({
    ...item, severity: "warning", translation_key: "restart_required",
    translation_placeholders: { name: ["Browser Mod", "Mushroom"][index] },
  }));
  return snapshot;
}

test("'Ignore' on a needed restart is one tap, says what it brought, and Undo takes back only these repairs", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ snapshot: waiting(), search: "?cause=restart" });
    const mine = { domain: "hacs", issue_id: "restart_required_0" }; // ignored in Home Assistant long ago
    ctx.snapshot.exclusions.items = [restartRow([mine])];
    const page = renderCause(ctx);
    assert.ok(page.textContent.includes("Waiting for it: Browser Mod, Mushroom"));
    buttonOf(page, EN.panel_answer_ignore_restart_sub).dispatch("click");
    assert.ok(buttonOf(renderCause(ctx), EN.panel_dialog_working), "the answer says that it works");
    const after = structuredClone(ctx.snapshot);
    after.causes.items.shift();
    after.causes.score += 6;
    after.exclusions.items = [restartRow([mine, ...REPAIRS])];
    ctx.latest = () => after;
    await settle();
    assert.deepEqual(ctx.call.mock.calls[0].arguments, ["haghs/action/ignore_restart", { confirm: true }]);
    assert.equal(ctx.leave.mock.callCount(), 1);
    ctx.snapshot = after;
    const flash = flashNode(ctx);
    assert.ok(flash.textContent.startsWith(`${EN.panel_flash_restart_ignored} Your score rises from 81 to 87.`));
    buttonOf(flash, EN.panel_action_undo).dispatch("click");
    await settle();
    assert.deepEqual(ctx.call.mock.calls[1].arguments, ["haghs/action/count_restart", { repairs: REPAIRS }]);
    assert.ok(flashNode(ctx).textContent.includes(EN.panel_flash_restart_counts));
  });
});

test("an ignored restart stands on Excluded and counts again from there", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ snapshot: snapshotOf("snapshot-sample") });
    ctx.snapshot.exclusions = { counts: { ignored_restart: 1 }, items: [restartRow(REPAIRS)], truncated: false };
    const page = renderExcluded(ctx);
    assert.ok(page.textContent.includes("Browser Mod, Mushroom"));
    buttonOf(page, EN.panel_action_resume).dispatch("click");
    await settle();
    assert.deepEqual(ctx.call.mock.calls[0].arguments, ["haghs/action/count_restart", { repairs: REPAIRS }]);
    ctx.snapshot.actions_enabled.count_restart = false;
    assert.equal(buttonOf(renderExcluded(ctx), EN.panel_action_resume), undefined);
  });
});

test("start page: nothing wrong, still loading, an unfinished calculation, no sensor", async () => {
  await withDom(() => {
    const healthy = renderToday(ctxOf({ snapshot: snapshotOf("snapshot-healthy") }));
    assert.equal(byTag(healthy, "h1")[0].textContent, EN.panel_today_clear);
    assert.equal(byClass(healthy, "lead").length, 0);
    const wide = renderToday(ctxOf({ snapshot: snapshotOf("snapshot-healthy"), narrow: false }));
    assert.equal(byClass(wide, "desk").length, 0, "no empty columns");
    const small = ctxOf({ narrow: false });
    small.width = 640; // a small window beside Home Assistant's sidebar
    assert.equal(byClass(renderToday(small), "desk").length, 0);
    const loading = ctxOf();
    loading.snapshot = null;
    assert.ok(renderToday(loading).textContent.includes(EN.panel_today_reading));
    const incomplete = renderToday(ctxOf({ snapshot: snapshotOf("snapshot-incomplete") }));
    assert.equal(byClass(incomplete, "arc").length, 1);
    assert.equal(byClass(incomplete, "lead").length, 0, "no causes that may be wrong");
    assert.ok(incomplete.textContent.includes(EN.panel_why_details));
    const gone = ctxOf();
    gone.stateObj = undefined;
    assert.ok(renderToday(gone).textContent.includes(EN.panel_no_sensor));
  });
});

test("start page on a desktop: the bill to choose from adds up, and the chosen cause stands beside it", async () => {
  await withDom(() => {
    const state = {};
    const ctx = ctxOf({ narrow: false, state });
    let page = renderToday(ctx);
    const costs = byClass(byClass(page, "second")[0], "cost").map((node) => Number(node.textContent.replace("−", "-")));
    assert.equal(100 + costs.reduce((sum, cost) => sum + cost, 0), 81);
    assert.equal(byTag(byClass(page, "solution")[0], "h1")[0].textContent, "Smart Plug cannot be reached");
    const picks = byClass(page, "pick");
    assert.deepEqual(picks.map((node) => node.getAttribute("aria-pressed")), ["true", "false", "false", "false", "false"]);
    picks[2].dispatch("click");
    page = renderToday(ctx);
    assert.equal(byTag(byClass(page, "solution")[0], "h1")[0].textContent, "1 update has been waiting for a while");
  });
});

test("one cause: why, the answers, the affected entries on request; a gone one says so", async () => {
  await withDom(() => {
    const state = {};
    const snapshot = snapshotOf("snapshot-sample");
    const plug = snapshot.causes.items.find((cause) => cause.id === PLUG);
    plug.entity_ids.push("sensor.smart_plug_current");
    plug.names.push("Smart Plug Current");
    const ctx = ctxOf({ snapshot, search: `?entry=e1&cause=${encodeURIComponent(PLUG)}`, state });
    let page = renderCause(ctx);
    assert.ok(page.textContent.includes("costs 9"));
    assert.ok(!/brings|\+5/.test(page.textContent), "one number per cause: what it costs");
    assert.equal(byClass(page, "affected").length, 0);
    buttonOf(page, "Show the 4").dispatch("click");
    page = renderCause(ctx);
    assert.equal(byClass(page, "affected")[0].children.length, 4);
    const gone = renderCause(ctxOf({ search: "?cause=device:nope" }));
    assert.ok(gone.textContent.includes(EN.panel_cause_solved));
    assert.equal(causeParam("?entry=e1"), null);
  });
});

test("'It is off on purpose' pauses with one tap, leaves the page and can be undone", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ search: `?cause=${encodeURIComponent(PLUG)}` });
    buttonOf(renderCause(ctx), EN.panel_answer_pause).dispatch("click");
    assert.equal(session(ctx).busy, PLUG, "no second tap while it runs");
    assert.ok(byTag(renderCause(ctx), "button").filter((node) => node.className === "answer").every((node) => node.disabled));
    await settle();
    assert.deepEqual(ctx.call.mock.calls[0].arguments, ["haghs/action/pause", { cause: PLUG, confirm: true }]);
    assert.equal(ctx.leave.mock.callCount(), 1);

    ctx.snapshot = paused(ctx.snapshot, PLUG);
    const page = renderToday(ctx);
    assert.equal(byClass(page, "flash").length, 0, "the shell draws the note, over every page");
    assert.ok(page.textContent.includes("Smart Plug is paused"));
    // Somebody else pauses something meanwhile: Undo leaves that alone.
    const theirs = { ...ctx.snapshot.exclusions.items[0], name: "Other", undo: { kind: "resume", pause: "device", target: "d2" } };
    ctx.snapshot.exclusions.items.push(theirs);
    const flash = flashNode(ctx);
    assert.ok(flash.textContent.includes("Smart Plug is paused."));
    buttonOf(flash, EN.panel_action_undo).dispatch("click");
    await settle();
    assert.deepEqual(ctx.call.mock.calls[1].arguments, ["haghs/action/resume", { pauses: [{ kind: "device", target: "device_smart_plug" }] }]);
    assert.ok(flashNode(ctx).textContent.includes("Smart Plug counts again"));
  });
});

test("Undo takes back every entity of the cause, also beyond the 50 names a cause carries, and nothing else", async () => {
  await withDom(async () => {
    const ctx = ctxOf();
    const ids = Array.from({ length: 80 }, (_, index) => `sensor.p_${index}`);
    const row = (id) => ({
      kind: "paused", entity_ids: [id], name: "Power", undo: { kind: "resume", pause: "entity", target: `r-${id}` },
    });
    const cause = { id: "partial:d1", kind: "partial", names: ids.slice(0, 50), entity_ids: ids, device_ids: ["d1"] };
    session(ctx).flash = { text: "paused", name: "Hub", before: new Set(), cause, at: Date.now() };
    ctx.snapshot = structuredClone(ctx.snapshot);
    ctx.snapshot.exclusions.items = [...ids.map(row), row("sensor.of_another_cause")];
    buttonOf(flashNode(ctx), EN.panel_action_undo).dispatch("click");
    await settle();
    assert.deepEqual(ctx.call.mock.calls[0].arguments[1].pauses.map((item) => item.target), ids.map((id) => `r-${id}`));
  });
});

test("the note after an answer goes by itself, whatever page is drawn, and nothing keeps it", async (tc) => {
  const clock = stillClock(tc, 1_000_000);
  await withDom(async () => {
    const ctx = ctxOf();
    ctx.later = mock.fn();
    const note = (more) => {
      session(ctx).flash = { text: "Whisper counts again", before: null, at: Date.now(), ...more };
      return flashNode(ctx);
    };
    // Its time starts with the first drawing; a redraw keeps the node, so it neither fades in nor is read out again.
    const first = note();
    assert.equal(ctx.later.mock.calls.at(-1).arguments[0], FLASH_MS);
    clock.tick(FLASH_MS - 1);
    assert.equal(flashNode(ctx), first);
    assert.equal(ctx.later.mock.calls.at(-1).arguments[0], 1);
    clock.tick(1);
    assert.equal(flashNode(ctx), null);
    assert.equal(session(ctx).flash, null);
    // With Undo, or with what went wrong, it stays a little longer.
    for (const more of [{ before: new Set() }, { failed: true }]) {
      note(more);
      clock.tick(FLASH_LONG_MS - 1);
      assert.ok(flashNode(ctx));
      clock.tick(1);
      assert.equal(flashNode(ctx), null);
    }
    // One nobody was shown in time never comes up later.
    session(ctx).flash = { text: "old", before: null, at: Date.now() };
    clock.tick(200_000);
    assert.equal(flashNode(ctx), null);
  });
});

test("an undo that fails says so in the note, and a failed answer is forgotten once another page shows", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ search: `?cause=${encodeURIComponent(PLUG)}` });
    ctx.call = mock.fn(async () => {
      throw { code: "changed" };
    });
    await resumePauses(ctx, [{ kind: "device", target: "d1" }], "Smart Plug");
    const note = flashNode(ctx);
    assert.equal(note.getAttribute("role"), "alert");
    assert.ok(note.textContent.includes(EN.panel_error_changed));
    buttonOf(renderCause(ctx), EN.panel_answer_pause).dispatch("click");
    await settle();
    assert.equal(byClass(renderCause(ctx), "failed").length, 1);
    forgetFailure(ctx.entry?.entry_id);
    assert.equal(byClass(renderCause(ctx), "failed").length, 0);
  });
});

test("'Just checked' does not stay on the page: Today asks to be drawn again when a minute is over", async (tc) => {
  const clock = stillClock(tc, Date.parse("2026-12-22T17:44:00Z"));
  await withDom(async () => {
    const ctx = ctxOf();
    ctx.later = mock.fn();
    ctx.snapshot = { ...ctx.snapshot, computed_at: "2026-12-22T17:43:20Z" };
    assert.ok(renderToday(ctx).textContent.includes(EN.panel_today_checked_now));
    assert.equal(ctx.later.mock.calls.at(-1).arguments[0], 20_000);
    clock.tick(20_000);
    assert.ok(!renderToday(ctx).textContent.includes(EN.panel_today_checked_now));
  });
});

test("a pause says what it brought, from the result without the cause; nothing while that is not there yet", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ search: `?cause=${encodeURIComponent(PLUG)}` });
    const after = paused(ctx.snapshot, PLUG);
    ctx.latest = () => after;
    buttonOf(renderCause(ctx), EN.panel_answer_pause).dispatch("click");
    await settle();
    // 9 was its share, 5 came back: the note says where the rest is.
    assert.equal(session(ctx).flash.text, `Smart Plug is paused. Your score rises from 81 to 86. ${EN.panel_flash_rest}`);
    resetSessions();
    const slow = ctxOf({ search: `?cause=${encodeURIComponent(PLUG)}` });
    buttonOf(renderCause(slow), EN.panel_answer_pause).dispatch("click");
    await settle();
    assert.equal(session(slow).flash.text, "Smart Plug is paused.");
  });
});

test("a refused pause stays on the page and says why", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ search: `?cause=${encodeURIComponent(PLUG)}` });
    ctx.call = mock.fn(async () => {
      throw { code: "changed" };
    });
    buttonOf(renderCause(ctx), EN.panel_answer_pause).dispatch("click");
    await settle();
    assert.equal(ctx.leave.mock.callCount(), 0);
    assert.equal(byClass(renderCause(ctx), "failed")[0].textContent, EN.panel_error_changed);
  });
});

test("'I will switch it on again' writes nothing and says that HAGHS keeps an eye on it", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ search: `?cause=${encodeURIComponent(PLUG)}` });
    buttonOf(renderCause(ctx), EN.panel_answer_wait).dispatch("click");
    await settle();
    assert.equal(ctx.call.mock.callCount(), 0);
    assert.equal(ctx.leave.mock.callCount(), 1);
    assert.equal(byTag(flashNode(ctx), "button").length, 0, "nothing to undo");
  });
});

test("check-up: every cause once, solved ones are skipped, and it starts over next time", async () => {
  await withDom(async () => {
    const ctx = ctxOf();
    const { state } = ctx;
    let page = renderTour(ctx);
    assert.equal(byTag(page, "h1")[0].textContent, "Is Smart Plug off on purpose?");
    assert.equal(byClass(page, "steps")[0].getAttribute("aria-label"), t("panel_tour_step", { step: 1, count: 5 }));
    buttonOf(page, EN.panel_answer_pause).dispatch("click");
    ctx.snapshot = paused(ctx.snapshot, PLUG); // the snapshot after the pause
    await settle();
    assert.equal(advance(state, ctx.snapshot.causes.items).index, 1, "moved on once, not twice");
    for (let left = 4; left > 0; left -= 1) {
      page = renderTour(ctx);
      buttonOf(page, EN.panel_cause_later).dispatch("click");
    }
    page = renderTour(ctx);
    assert.ok(page.textContent.includes(EN.panel_tour_done_some));
    assert.equal(byClass(page, "end")[0].children[0].textContent, "86");
    buttonOf(page, EN.panel_tour_finish).dispatch("click");
    assert.equal(ctx.leave.mock.callCount(), 1);
    leave(state);
    assert.equal(advance(state, ctx.snapshot.causes.items).index, 0);
    assert.ok(renderTour(ctxOf({ snapshot: snapshotOf("snapshot-healthy") })).textContent.includes(EN.panel_tour_done_all));
  });
});

test("the bill: from 100 down to the score", async () => {
  await withDom(() => {
    const page = renderWhy(ctxOf());
    const points = byClass(page, "p").map((node) => node.textContent);
    assert.deepEqual(points, ["100", "−9", "−3", "−3", "−3", "−1", "81"]);
    assert.ok(byClass(renderWhy(ctxOf({ snapshot: snapshotOf("snapshot-incomplete") })), "arc").length === 1);
  });
});

test("All: every list with its number, the measured values, the settings and the report", async () => {
  await withDom(() => {
    const page = renderAll(ctxOf());
    assert.deepEqual(byClass(page, "tile-link").map((node) => node.textContent), [
      "4Zombie entities", "1Updates", "1Repairs", "2Devices to look at", "0Excluded",
    ]);
    assert.deepEqual(byClass(page, "line").map((node) => node.href),
      ["/haghs/details?entry=e1", "/haghs/settings?entry=e1", "/haghs/export?entry=e1"]);
  });
});

test("the check-up names what is missing, where it is and who uses it", async () => {
  await withDom(async () => {
    const snapshot = snapshotOf("snapshot-sample");
    const lamp = snapshot.causes.items.find((cause) => cause.name === "Desk Lamp");
    snapshot.causes.items = [lamp];
    const ctx = ctxOf({ snapshot });
    ctx.hass = {
      ...ctx.hass, areas: { office: { name: "Office" } },
      devices: { [lamp.device_ids[0]]: { area_id: "office", manufacturer: "Acme", model: "L1" } },
      states: { "automation.evening": { attributes: { friendly_name: "Evening light" } } },
      callWS: mock.fn(async (message) => {
        if (message.type === "search/related") return { automation: ["automation.evening"], area: ["office"] };
        if (message.type === "lovelace/dashboards/list") return [{ url_path: "my-home", title: "My home" }];
        if (message.type === "lovelace/config") {
          return message.url_path === "my-home" ? { views: [{ entity: "light.desk_lamp" }] } : { views: [{ entity: "light.desk_lamp_2" }] };
        }
        return { resources: {} };
      }),
    };
    renderTour(ctx);
    await settle();
    await settle();
    const text = renderTour(ctx).textContent;
    for (const part of ["Office · Acme L1", "light.desk_lamp", "Evening light", "My home"]) assert.ok(text.includes(part), part);
    assert.equal(ctx.hass.callWS.mock.calls.filter((call) => call.arguments[0].type === "search/related").length, 1, "asked once");
  });
});

test("usage: what to ask, IDs that only look alike, and no claim without an answer", async () => {
  assert.deepEqual(usageTargets({ kind: "device", device_ids: ["d1"], entity_ids: ["a.b"] }), [{ item_type: "device", item_id: "d1" }]);
  assert.deepEqual(usageTargets({ kind: "partial", device_ids: ["d1"], entity_ids: ["a.b"] }), [{ item_type: "entity", item_id: "a.b" }]);
  assert.equal(usageTargets({ kind: "network", device_ids: Array.from({ length: 60 }, (_, i) => `d${i}`), entity_ids: [] }).length, 8);
  assert.equal(names('{"entity":"light.lamp"}', "light.lamp"), true);
  for (const other of ["light.lamp_2", "flash_light.lamp", "x.light.lamp"]) assert.equal(names(`"${other}"`, "light.lamp"), false, other);
  const cause = { kind: "entity", device_ids: [], entity_ids: ["light.lamp"] };
  const warn = mock.method(console, "warn", () => {});
  const ctx = { hass: { callWS: async () => { throw new Error("no"); } }, redraw: mock.fn() };
  assert.equal(usageOf(ctx, cause).status, "reading");
  await settle();
  assert.equal(usageOf(ctx, cause).status, "none");
  warn.mock.restore();
  resetUsage();
  const partly = { redraw: mock.fn(), hass: { callWS: async ({ type }) => {
    if (type === "search/related") return {};
    throw Object.assign(new Error("x"), { code: type === "lovelace/config" ? "config_not_found" : "error" });
  } } };
  usageOf(partly, cause);
  await settle();
  assert.deepEqual([usageOf(partly, cause).items, usageOf(partly, cause).dashboards], [[], false]);
  // More than it asks for: "nothing uses it" would be a guess, so it says nothing.
  resetUsage();
  const many = { kind: "leftover", device_ids: [], entity_ids: Array.from({ length: 9 }, (_, i) => `light.l${i}`) };
  const silent = { redraw: mock.fn(), hass: { callWS: async ({ type }) => (type === RELATED ? {} : []) } };
  usageOf(silent, many);
  usageOf(silent, { ...many, entity_ids: many.entity_ids.slice(1) });
  await settle();
  assert.equal(usageOf(silent, many).status, "none");
  assert.equal(usageOf(silent, { ...many, entity_ids: many.entity_ids.slice(1) }).status, "ok");
});

test("all measured values: one row per check, the points of each part add up, notes with their list", async () => {
  await withDom(() => {
    const ctx = ctxOf();
    ctx.stateObj = { ...sensor(81), attributes: {
      hardware_score: 97, application_score: 70, unregistered_count: 1, unregistered_entities: ["sensor.loose"], dead_device_count: 2,
      score_deductions: [
        { source: "cpu", pillar: "hardware", points: -3 }, { source: "zombies", pillar: "application", points: -20, count: 4 },
        { source: "repairs", pillar: "application", points: -5, count: 1 }, { source: "backup_missing", pillar: "application", points: -10 },
        { source: "config_bonus", pillar: "application", points: 5 },
      ],
    } };
    let page = renderDetails(ctx);
    assert.equal(byClass(page, "arc").length, 0, "the score is not shown twice");
    const rows = byClass(page, "line").map((node) => node.textContent);
    assert.ok(rows.some((row) => row.startsWith("Zombie entities") && row.includes("−20")));
    assert.ok(rows.some((row) => row.startsWith("Backup") && row.includes("−10")), "a missing backup is the backup's row");
    assert.ok(rows.some((row) => row.startsWith(EN.panel_details_bonus) && row.includes("+5")));
    const points = [...byClass(page, "cost"), ...byClass(page, "plus")].map((node) => Number(node.textContent.replace("−", "-")));
    assert.equal(points.reduce((sum, value) => sum + value, 0), 97 + 70 - 200);
    byTag(page, "button")[0].dispatch("click");
    page = renderDetails(ctx);
    assert.ok(byClass(page, "affected")[0].textContent.includes("sensor.loose"));
    ctx.stateObj = undefined;
    assert.ok(renderDetails(ctx).textContent.includes(EN.panel_no_sensor));
  });
});

test("Excluded: a pause with its date and 'Count again'", async () => {
  await withDom(async () => {
    const ctx = ctxOf({ snapshot: paused(snapshotOf("snapshot-sample"), PLUG) });
    const page = renderExcluded(ctx);
    assert.ok(page.textContent.includes(EN.panel_origin_paused));
    assert.ok(page.textContent.includes("2 entries · paused since Dec 22"), page.textContent);
    buttonOf(page, EN.panel_action_resume).dispatch("click");
    await settle();
    assert.equal(ctx.call.mock.calls[0].arguments[0], "haghs/action/resume");
    const off = ctxOf({ snapshot: paused(snapshotOf("snapshot-sample", { resume: false }), PLUG) });
    assert.equal(buttonOf(renderExcluded(off), EN.panel_action_resume), undefined);
  });
});

test("the history in one sentence", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const payload = { points: [
    { t: "2026-11-01T00:00:00Z", global: 90 }, { t: "2026-12-20T00:00:00Z", global: 97 }, { t: "2026-12-22T11:00:00Z", global: 96 },
  ] };
  assert.equal(trend(payload, 30, now, EN), "6 points more in the last 30 days");
  assert.equal(trend(payload, 1, now, EN), "1 point less in the last 24 hours");
  assert.equal(trend({ points: [payload.points[0], { t: "2026-12-22T11:00:00Z", global: 90 }] }, 365, now, EN), "Stable in the last year");
  assert.equal(trend({ points: [payload.points[0]] }, 30, now, EN), null);
  assert.equal(trend(null, 30, now, EN), null);
});

test("Today is drawn anew only when a new width changes the number of columns", async () => {
  const { TWO_COLUMNS, columnsWatch } = await import("../../custom_components/haghs/panel/frontend/pages/today.js");
  let drawn = 0;
  const watch = columnsWatch(() => { drawn += 1; });
  for (const width of [0, 1100, 900, 0, TWO_COLUMNS]) watch(width);
  assert.equal(drawn, 0);
  watch(TWO_COLUMNS - 1);
  watch(500);
  assert.equal(drawn, 1);
  watch(1100);
  assert.equal(drawn, 2);
});

test("what Home Assistant has no entry of is not offered a pause", () => {
  const snapshot = snapshotOf("snapshot-sample");
  const cause = (integration) => ({ id: "entity:sensor.x", kind: "entity", entity_ids: ["sensor.x"], names: ["X"], device_ids: [], integration });
  const offered = (integration) => causeAnswers(cause(integration), snapshot, EN, { page: () => "", settings: () => "" })
    .some((answer) => answer.id === "pause");
  assert.equal(offered("zha"), true);
  assert.equal(offered(null), false);
});

test("before the first complete calculation neither the check-up nor a cause says that all is solved", async () => {
  await withDom(() => {
    const ctx = ctxOf({ search: `?cause=${encodeURIComponent(PLUG)}` });
    const full = ctx.snapshot;
    const waiting = { ...full, complete: false, causes: { ...full.causes, complete: false, score: null, items: [] } };
    ctx.snapshot = waiting;
    const early = renderTour(ctx);
    assert.ok(!early.textContent.includes(EN.panel_tour_done_all));
    assert.equal(byClass(early, "unfinished").length, 1);
    assert.equal(byClass(early, "close").length, 1, "it can be left");
    assert.ok(!renderCause(ctx).textContent.includes(EN.panel_cause_solved));
    // The calculation is there: the walk starts. Another gap in between does not end it.
    ctx.snapshot = full;
    renderTour(ctx);
    buttonOf(renderTour(ctx), EN.panel_cause_later).dispatch("click");
    ctx.snapshot = waiting;
    renderTour(ctx);
    ctx.snapshot = full;
    assert.equal(byClass(renderTour(ctx), "steps")[0].getAttribute("aria-label"), t("panel_tour_step", { step: 2, count: 5 }));
  });
});

test("Home Assistant's own restart notice is a line on Today without points, and only where no cause says it", async () => {
  await withDom(() => {
    const keys = (page) => byClass(page, "line").filter((node) => node.dataset.focusKey === "restart-notice");
    const withNotice = (name, options = {}) => {
      const snapshot = snapshotOf(name);
      snapshot.restart_notice = ["browser_mod", "mushroom"];
      return ctxOf({ snapshot, ...options });
    };
    for (const name of ["snapshot-healthy", "snapshot-sample"]) {
      for (const narrow of [true, false]) {
        const [line, ...more] = keys(renderToday(withNotice(name, { narrow })));
        assert.equal(more.length, 0);
        assert.ok(line.textContent.startsWith(EN.panel_cause_restart));
        assert.ok(line.textContent.includes("Waiting for it: browser_mod, mushroom"));
        assert.equal(byClass(line, "cost").length, 0);
        assert.equal(line.href, "/config");
        assert.equal(keys(renderToday(ctxOf({ snapshot: snapshotOf(name), narrow }))).length, 0);
      }
    }
    const both = waiting();
    both.restart_notice = ["mushroom"];
    assert.equal(keys(renderToday(ctxOf({ snapshot: both }))).length, 0);
  });
});
