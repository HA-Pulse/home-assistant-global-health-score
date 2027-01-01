// node --test: how the panel feels (v2.7), what a person sees and can do: pushing a row pauses its cause and says what
// came of it, pushing a page goes back, Back returns to the place, a full score shows what was checked, the phone's
// vibration follows the profile. The pictures in between need a browser; without one everything stands at its end.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { mock, test } from "node:test";

import {
  checkFromRow, leavingCause, pauseCause, pauseFromRow,
  resetSessions, session,
} from "../../custom_components/haghs/panel/frontend/cause-view.js";
import { Feel } from "../../custom_components/haghs/panel/frontend/feel.js";
import { Swipes, swipeable } from "../../custom_components/haghs/panel/frontend/feel-swipe.js";
import { haptic, still } from "../../custom_components/haghs/panel/frontend/motion.js";
import { render as renderCause } from "../../custom_components/haghs/panel/frontend/pages/cause.js";
import { render as renderToday } from "../../custom_components/haghs/panel/frontend/pages/today.js";
import { render as renderTour } from "../../custom_components/haghs/panel/frontend/pages/tour.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, settle, stillClock } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";
import { listCtx, withPageDom as withDom } from "./panel-q4c-fixtures.mjs";
import { byClass, snapshotOf } from "./panel-q8-fixtures.mjs";
import { loadPanel } from "./panel-shell-fixtures.mjs";

const PLUG = "device:device_smart_plug";

function ctxOf(snapshot = snapshotOf("snapshot-sample")) {
  const ctx = listCtx(snapshot, { state: {} });
  return Object.assign(ctx, {
    narrow: true, search: "?entry=e1", backState: null, error: null, leave: mock.fn(), latest: () => ctx.snapshot,
    stateObj: { entity_id: "sensor.score", state: String(snapshot.causes.score), last_updated: "x", attributes: { score_deductions: [] } },
    refresh: mock.fn(async () => null), call: mock.fn(async () => ({ ok: true })),
  });
}

const full = () => {
  const snapshot = snapshotOf("snapshot-sample");
  Object.assign(snapshot.causes, { items: [], score: 100 });
  return snapshot;
};

// --- The finger ----------------------------------------------------------------------------------------------------

// A finger on `row` (or beside every row) of a phone 390 wide. Returns push(from, to), which moves and lets go.
function finger(row, { canLeave = false, over = [] } = {}) {
  const host = { listeners: {}, addEventListener(type, run) { (this.listeners[type] ??= []).push(run); } };
  const seen = { left: 0, taps: 0, pushes: 0, released: 0, acted: 0 };
  const main = { style: {} };
  const swipes = new Swipes(host, {
    canLeave: () => canLeave, leave: () => { seen.left += 1; }, main: () => main, tap: () => { seen.taps += 1; },
    acted: () => { seen.acted += 1; },
    push: () => { seen.pushes += 1; return () => { seen.released += 1; }; },
  });
  const path = [...over, ...(row ? [row] : []), host];
  for (const node of path.slice(0, -1)) Object.assign(node, { nodeType: 1, matches: node.matches ?? (() => false), scrollWidth: 0, clientWidth: 0 });
  const send = (type, x, y, fields = {}) => {
    const event = { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, timeStamp: 0, composedPath: () => path, ...fields };
    for (const run of host.listeners[type] ?? []) run(event);
  };
  const push = (from, to, { down = 0, type = "touch", ms = 1_000, cancel = false } = {}) => {
    const kind = { pointerType: type };
    send("pointerdown", from, 300, kind);
    for (const part of [0.2, 0.6, 1]) send("pointermove", from + (to - from) * part, 300 + down * part, kind);
    const held = swipes.held;
    send(cancel ? "pointercancel" : "pointerup", to, 300 + down, { ...kind, timeStamp: ms });
    return held;
  };
  return { push, seen, swipes, main, send };
}

function withPhone(run) {
  return withDom(async (doc) => {
    const style = globalThis.getComputedStyle;
    Object.assign(globalThis, { innerWidth: 390, getComputedStyle: () => ({ transform: "none", getPropertyValue: () => "" }) });
    try {
      await run(doc);
    } finally {
      delete globalThis.innerWidth;
      globalThis.getComputedStyle = style;
    }
  });
}

function rowWith(run, right = null) {
  const row = document.createElement("li");
  const content = document.createElement("a");
  row.append(content);
  Object.defineProperty(row, "firstElementChild", { get: () => row.children[0] });
  row.prepend = (node) => row.insertBefore(node, row.children[0]);
  return swipeable(row, {
    left: { label: "Pause", icon: "pause", run }, right: right && { label: "Check again", icon: "recalculate", run: right },
  });
}

test("a row pushed far to the left does its action once and stands as before", async () => {
  await withPhone(() => {
    const run = mock.fn();
    const row = rowWith(run);
    const { push, seen, swipes } = finger(row);
    assert.equal(push(300, 150), true); // held meanwhile: new data waits
    assert.equal(run.mock.callCount(), 1);
    assert.deepEqual([seen.taps, seen.acted], [1, 1]); // acted: its result is worth a vibration, as after a tap
    assert.equal(swipes.held, false);
    assert.equal(row.children.length, 1);
    assert.equal(row.classList.contains("feel-swiped"), false);
  });
});

test("not far enough, down, from the edge, with a mouse or cancelled: nothing happens", async () => {
  await withPhone(() => {
    const run = mock.fn();
    const row = rowWith(run);
    const { push } = finger(row);
    push(300, 240);
    push(300, 280, { down: 200 });
    push(370, 150);
    push(20, 200);
    push(300, 150, { type: "mouse" });
    push(300, 150, { cancel: true });
    push(150, 300); // to the right, on a page that has nowhere to go back to
    assert.equal(run.mock.callCount(), 0);
    assert.equal(row.children.length, 1);
  });
});

test("a row pushed to the right does its other action; where a page leads back, the right side is the page's", async () => {
  await withPhone(() => {
    const [left, right] = [mock.fn(), mock.fn()];
    const row = rowWith(left, right);
    const { push, seen } = finger(row);
    push(100, 150);
    assert.equal(right.mock.callCount(), 0);
    push(100, 260);
    assert.deepEqual([left.mock.callCount(), right.mock.callCount(), seen.acted, seen.left], [0, 1, 1, 0]);
    assert.equal(row.children.length, 1);
    const back = finger(rowWith(left, right), { canLeave: true });
    back.push(100, 260);
    assert.deepEqual([right.mock.callCount(), back.seen.left], [1, 1]);
  });
});

test("the way back can be pushed on the whole panel, also below a short page", () => {
  const host = { style: {}, addEventListener() {} };
  const main = { style: {} };
  let leaves = true;
  const feel = new Feel(host, { children: [], querySelector: () => null }, { main: () => main, canLeave: () => leaves, leave() {}, hass: () => null });
  feel.after({ kind: "plain" }, {});
  assert.equal(host.style.touchAction, "pan-y pinch-zoom");
  leaves = false;
  feel.after({ kind: "plain" }, {});
  assert.equal(host.style.touchAction, "");
});

test("a finger on the chart, in a search field or a menu belongs to them", async () => {
  await withPhone(() => {
    const run = mock.fn();
    const field = { matches: (selector) => selector.includes("input") };
    const { push, seen } = finger(rowWith(run), { over: [field], canLeave: true });
    push(300, 150);
    push(100, 300);
    assert.equal(run.mock.callCount(), 0);
    assert.equal(seen.left, 0);
  });
});

test("a page pushed to the right goes back once; not far enough, it returns to its place", async () => {
  await withPhone(() => {
    const { push, seen, swipes, main } = finger(null, { canLeave: true });
    push(60, 130);
    assert.deepEqual([seen.left, seen.released, main.style.transform], [0, 1, ""]);
    push(60, 260);
    assert.equal(seen.left, 1);
    assert.equal(swipes.hand(), 160); // the page before goes on from there: it began to move after the first 40
    assert.equal(seen.released, 2);
    assert.equal(swipes.hand(), 0);
  });
});

test("where the way back does nothing, the pushed page returns by itself", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await withPhone(() => {
    const { push, seen, swipes, main } = finger(null, { canLeave: true });
    push(60, 260);
    push(60, 260); // no second step back meanwhile
    assert.equal(seen.left, 1);
    t.mock.timers.tick(1_000);
    assert.deepEqual([seen.released, main.style.transform, swipes.hand()], [1, "", 0]);
  });
});

test("a panel taken away in the middle of a push holds nothing any more", async () => {
  await withPhone(() => {
    const row = rowWith(mock.fn());
    const { send, swipes, push, seen } = finger(row, { canLeave: true });
    send("pointerdown", 300, 300);
    send("pointermove", 200, 300);
    assert.equal(swipes.held, true);
    swipes.end();
    assert.deepEqual([swipes.held, row.children.length, row.classList.contains("feel-swiped")], [false, 1, false]);
    send("pointerdown", 60, 300);
    send("pointermove", 200, 300);
    swipes.end();
    assert.equal(seen.released, 1);
    push(60, 260);
    assert.equal(seen.left, 1);
  });
});

// --- The start page ------------------------------------------------------------------------------------------------

const rowOf = (page, key) => all(page, (node) => node.tagName === "LI" && all(node, (item) => item.dataset?.focusKey === key).length)[0];
const pushable = (row) => row.classList.contains("swipes");

test("a row can be pushed exactly where the cause's page offers the pause; without the right it cannot", async () => {
  await withDom(() => {
    resetSessions();
    const page = renderToday(ctxOf(snapshotOf("snapshot-sample", { recalculate: false })));
    assert.equal(pushable(rowOf(page, `cause-${PLUG}`)), true);
    const offers = byClass(page, "lines")[0].children.filter(pushable).length;
    assert.ok(offers < byClass(page, "lines")[0].children.length); // an update or a repair cannot be paused
    const rows = byClass(renderToday(ctxOf()), "lines")[0].children; // but looked at again, like every cause
    assert.equal(rows.filter(pushable).length, rows.filter((row) => all(row, (node) => node.dataset?.focusKey?.startsWith("cause-")).length).length);
    const snapshot = snapshotOf("snapshot-sample", { recalculate: false, pause: false });
    assert.equal(byClass(renderToday(ctxOf(snapshot)), "swipes").length, 0);
  });
});

test("a pushed row pauses its cause as the answer does; a refusal says why at the bottom and leaves the row", async () => {
  await withPhone(async () => {
    resetSessions();
    const ctx = ctxOf();
    const row = rowOf(renderToday(ctx), `cause-${PLUG}`);
    Object.defineProperty(row, "firstElementChild", { get: () => row.children[0] });
    row.prepend = (node) => row.insertBefore(node, row.children[0]);
    ctx.call = mock.fn(async () => { throw { code: "ha_refused", message: "No" }; });
    finger(row).push(300, 150);
    assert.deepEqual(ctx.call.mock.calls[0].arguments, ["haghs/action/pause", { cause: PLUG, confirm: true }]);
    const waiting = rowOf(renderToday(ctx), `cause-${PLUG}`);
    assert.ok(waiting.textContent.includes(EN.panel_dialog_working));
    assert.equal(pushable(waiting), false); // no second pause meanwhile
    await settle();
    assert.ok(session(ctx).flash.failed && session(ctx).flash.text);
    assert.equal(session(ctx).failed, null);
    assert.equal(pushable(rowOf(renderToday(ctx), `cause-${PLUG}`)), true);
  });
});

test("rows pushed quickly one after the other are all done, one after the other; the same one only once", async () => {
  await withPhone(async () => {
    resetSessions();
    const ctx = ctxOf();
    const [a, b, c] = ctx.snapshot.causes.items;
    let now = ctx.snapshot;
    ctx.latest = () => now;
    const open = [];
    ctx.call = mock.fn((type, { cause }) => new Promise((resolve, reject) => { open.push({ cause, resolve, reject }); }));
    ctx.refresh = mock.fn(async () => {
      now = structuredClone(now);
      now.rev += 1;
      now.causes.items = now.causes.items.filter((item) => item.id !== open.at(-1).cause && item.id !== c.id);
      now.causes.score += 2;
      return null;
    });
    const running = [pauseFromRow(ctx, a, "A"), pauseFromRow(ctx, b, "B"), pauseFromRow(ctx, a, "A"), pauseFromRow(ctx, c, "C")];
    assert.deepEqual(open.map(({ cause }) => cause), [a.id]);
    open[0].resolve({ ok: true });
    await settle();
    assert.deepEqual(open.map(({ cause }) => cause), [a.id, b.id]);
    open[1].resolve({ ok: true });
    await Promise.all(running);
    assert.equal(open.length, 2); // the third was gone by then
    const { score } = ctx.snapshot.causes;
    assert.ok(session(ctx).flash.text.includes(`${score + 2} to ${score + 4}`), session(ctx).flash.text);
    assert.equal(session(ctx).turns.size, 0);
    // The first was done before the second let go, but the page still shows the old result.
    now = structuredClone(ctx.snapshot);
    now.causes.score = score + 7;
    const later = pauseFromRow(ctx, b, "B");
    open.at(-1).resolve({ ok: true });
    await later;
    assert.ok(session(ctx).flash.text.includes(`${score + 7} to ${score + 9}`), session(ctx).flash.text);
  });
});

test("a second row still asks when the result before it is unfinished, and it is told apart by what it costs now", async () => {
  await withPhone(async () => {
    for (const complete of [false, true]) {
      resetSessions();
      const ctx = ctxOf();
      const cause = ctx.snapshot.causes.items.find((item) => item.id === PLUG);
      const newer = structuredClone(ctx.snapshot);
      newer.causes.items = complete ? newer.causes.items.map((item) => (item.id === PLUG ? { ...item, cost: 2 } : item)) : [];
      newer.causes.complete = complete;
      const after = structuredClone(newer);
      Object.assign(after.causes, { complete: true, items: after.causes.items.filter((item) => item.id !== PLUG), score: newer.causes.score + 2 });
      let now = newer;
      ctx.latest = () => now;
      ctx.refresh = mock.fn(async () => { now = after; return null; });
      await pauseFromRow(ctx, cause, "Plug");
      assert.equal(ctx.call.mock.callCount(), 1);
      if (complete) assert.ok(!session(ctx).flash.text.includes(EN.panel_flash_rest), session(ctx).flash.text); // all it cost is back
    }
  });
});

// Pushes the plug's row to the right; `change(causes)` is what the new result found. Returns the note.
async function lookAgain(change, id = PLUG) {
  resetSessions();
  const ctx = ctxOf();
  const row = rowOf(renderToday(ctx), `cause-${id}`);
  Object.defineProperty(row, "firstElementChild", { get: () => row.children[0] });
  row.prepend = (node) => row.insertBefore(node, row.children[0]);
  ctx.refresh = mock.fn(async () => {
    const next = structuredClone(ctx.snapshot);
    next.rev += 1;
    change(next.causes, next);
    ctx.latest = () => next; // the page keeps the snapshot it was drawn from
    return null;
  });
  finger(row).push(100, 260);
  await settle();
  assert.deepEqual(ctx.call.mock.calls.map((call) => call.arguments[0]), ["haghs/recalculate"]);
  const { flash } = session(ctx);
  assert.equal(flash.before, null); // nothing was changed, so there is no Undo
  return flash;
}

test("a row pushed to the right says what became of its cause, and only what the new result shows", async () => {
  await withPhone(async () => {
    const plug = (causes) => causes.items.find((item) => item.id === PLUG);
    const gone = (causes) => { causes.items = causes.items.filter((item) => item.id !== PLUG); };
    const texts = {};
    const cases = {
      open: () => {},
      cheaper: (causes) => { plug(causes).cost -= 1; causes.score += 1; },
      worse: (causes) => { causes.score -= 3; },
      partly: (causes) => { Object.assign(plug(causes), { id: "partial:device_smart_plug", kind: "partial", count: 1 }); },
      done: (causes) => { gone(causes); causes.score += 2; },
      flat: (causes) => { gone(causes); causes.score -= 1; }, // something else got worse at the same time
      unfinished: (causes) => { Object.assign(causes, { complete: false, items: [] }); },
      old: (causes, next) => { gone(causes); next.rev -= 1; },
    };
    for (const [name, change] of Object.entries(cases)) texts[name] = (await lookAgain(change)).text;
    const { score } = snapshotOf("snapshot-sample").causes;
    for (const name of ["open", "cheaper", "worse"]) assert.equal(texts[name], texts.open);
    assert.match(texts.open, /^Checked, still open: .*Smart Plug/);
    assert.match(texts.partly, /^Checked, still open: .*Smart Plug/);
    assert.notEqual(texts.partly, texts.open); // as it is now, not as it was
    assert.ok(texts.done.startsWith(`Done: Smart Plug. Your score rises from ${score} to ${score + 2}.`), texts.done);
    assert.equal(texts.flat, "Done: Smart Plug.");
    assert.equal(texts.unfinished, EN.panel_flash_check_none);
    assert.equal(texts.old, EN.panel_flash_check_none);
  });
});

test("a cause without a name of its own is solved, not \"Done: No backup found\"", async () => {
  await withPhone(async () => {
    const text = (await lookAgain((causes) => { causes.items = causes.items.filter((item) => item.id !== "updates"); }, "updates")).text;
    assert.ok(text.startsWith(EN.panel_cause_solved), text);
  });
});

test("a second row pushed too soon waits for its turn instead of failing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await withPhone(async () => {
    resetSessions();
    const ctx = ctxOf();
    const cause = ctx.snapshot.causes.items.find((item) => item.id === PLUG);
    let refused = 2;
    ctx.call = mock.fn(async () => {
      refused -= 1;
      if (refused >= 0) throw { code: "rate_limited", message: "rate_limited" };
      return { ok: true };
    });
    const running = checkFromRow(ctx, cause);
    for (let step = 0; step < 3; step += 1) {
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
      t.mock.timers.tick(4_000);
    }
    t.mock.timers.reset();
    await running;
    assert.equal(ctx.call.mock.callCount(), 3);
    assert.equal(session(ctx).flash.failed, undefined);
  });
});

test("above the rows stands which way does what, until each way was used once; not without a finger", async () => {
  const kept = new Map();
  const [media, store] = [globalThis.matchMedia, Object.getOwnPropertyDescriptor(globalThis, "localStorage")];
  let coarse = true;
  globalThis.matchMedia = (query) => ({ matches: query.includes("coarse") ? coarse : true });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) } });
  try {
    await withPhone(() => {
      resetSessions();
      const hint = () => byClass(renderToday(ctxOf()), "push-hint")[0];
      assert.equal(hint().textContent, "← PauseCheck again →");
      const working = ctxOf();
      session(working).busy = PLUG;
      assert.ok(byClass(renderToday(working), "push-hint")[0]); // the list does not jump while an answer runs
      session(working).busy = null;
      assert.equal(hint().classList.contains("peek"), true); // the first row shows it as well
      finger(rowWith(mock.fn(), mock.fn())).push(300, 150);
      assert.equal(hint().textContent, "Check again →");
      assert.equal(hint().classList.contains("peek"), false);
      finger(rowWith(mock.fn(), mock.fn())).push(100, 260);
      assert.equal(hint(), undefined);
      kept.clear();
      coarse = false;
      assert.equal(hint(), undefined);
    });
  } finally {
    globalThis.matchMedia = media;
    if (store) Object.defineProperty(globalThis, "localStorage", store);
    else delete globalThis.localStorage;
  }
});

test("a full score lists what was checked, one tick each; with a cause or below 100 the list is not there", async () => {
  await withDom(() => {
    resetSessions();
    const page = renderToday(ctxOf(full()));
    assert.ok(page.textContent.includes(EN.panel_today_proven));
    const ticks = byClass(page, "feel-tick");
    assert.ok(ticks.length >= 4);
    assert.ok(ticks.every((node) => node.getAttribute("aria-label") === EN.panel_details_ok));
    resetSessions();
    assert.ok(!renderToday(ctxOf()).textContent.includes(EN.panel_today_proven));
    const snapshot = full();
    snapshot.causes.score = 99;
    assert.ok(!renderToday(ctxOf(snapshot)).textContent.includes(EN.panel_today_proven));
  });
});

// --- A solved cause ------------------------------------------------------------------------------------------------

test("the page of a cause that was just answered keeps it until it closes, later it says that it is solved", async (t) => {
  const clock = stillClock(t);
  await withDom(async () => {
    resetSessions();
    const ctx = ctxOf();
    ctx.search = `?entry=e1&cause=${encodeURIComponent(PLUG)}`;
    renderCause(ctx);
    const cause = ctx.snapshot.causes.items.find((item) => item.id === PLUG);
    session(ctx).flash = { text: "paused", cause, at: Date.now() };
    ctx.snapshot = structuredClone(ctx.snapshot);
    ctx.snapshot.causes.items = ctx.snapshot.causes.items.filter((item) => item.id !== PLUG);
    assert.equal(leavingCause(ctx, PLUG), true);
    assert.equal(byClass(renderCause(ctx), "solved").length, 0);
    clock.tick(2_000);
    assert.equal(byClass(renderCause(ctx), "solved").length, 1);
    await settle(); // the question who uses it
  });
});

test("no drawing between the answer and its page closing says that it is solved", async () => {
  await withDom(async () => {
    resetSessions();
    const ctx = ctxOf();
    ctx.search = `?entry=e1&cause=${encodeURIComponent(PLUG)}`;
    const drawn = [];
    ctx.redraw = () => drawn.push(byClass(renderCause(ctx), "solved").length);
    ctx.refresh = mock.fn(async () => {
      ctx.snapshot = structuredClone(ctx.snapshot);
      ctx.snapshot.causes.items = ctx.snapshot.causes.items.filter((item) => item.id !== PLUG);
      ctx.redraw(); // the new result arrives
      return null;
    });
    const cause = ctx.snapshot.causes.items.find((item) => item.id === PLUG);
    renderCause(ctx);
    assert.equal(await pauseCause(ctx, cause, "Plug"), true);
    assert.ok(drawn.length >= 3);
    assert.ok(drawn.every((solved) => solved === 0), String(drawn));
  });
});

test("the check-up names its step, so the next one can come in from the side", async () => {
  await withDom(() => {
    resetSessions();
    const ctx = ctxOf();
    const first = renderTour(ctx).dataset.step;
    assert.equal(first, ctx.snapshot.causes.items[0].id);
    ctx.state.index += 1;
    assert.notEqual(renderTour(ctx).dataset.step, first);
    const done = ctxOf(full());
    assert.equal(renderTour(done).dataset.step, "end");
  });
});

// --- The shell -----------------------------------------------------------------------------------------------------

test("Back shows the page where it was left; a link forward and a tab start at the top", async () => {
  const { Panel } = await loadPanel("feel-back-test");
  await withDocument(async (doc) => {
    doc.createElementNS = (ns, tag) => doc.createElement(tag);
    const saved = globalThis.window;
    const win = {
      scrollY: 0, location: { pathname: "/haghs/all", search: "?entry=e1" }, history: { state: null, pushState() {}, replaceState() {} },
      scrollTo() {}, requestAnimationFrame() {}, dispatchEvent() {}, addEventListener() {}, removeEventListener() {},
    };
    globalThis.window = win;
    try {
      const panel = new Panel();
      const scroller = { scrollTop: 0, parentNode: null };
      panel.parentNode = scroller;
      panel._source.close();
      panel._source = {
        state: { status: "ok", snapshot: snapshotOf("snapshot-sample"), error: null, offline: false },
        connect() {}, close() {}, refresh() {}, retry() {}, call: async () => ({}),
      };
      panel.panel = { config: { entries: [{ entry_id: "e1", title: "Home", entity_id: "sensor.score" }] } };
      panel.route = { prefix: "/haghs", path: "/all" };
      panel.hass = { states: {}, themes: { darkMode: false }, locale: { language: "en" } };
      await settle();
      const go = (path, tap) => {
        panel._feel._tap = tap ? { at: Date.now(), ...tap } : null;
        win.location.pathname = `/haghs${path}`;
        panel.route = { prefix: "/haghs", path };
      };
      scroller.scrollTop = 640;
      go("/zombies", { key: "all-zombies", tab: false });
      assert.equal(scroller.scrollTop, 0);
      scroller.scrollTop = 200;
      go("/all"); // the browser's Back: nothing was tapped
      assert.equal(scroller.scrollTop, 640);
      scroller.scrollTop = 0;
      go("/zombies", { key: "all-zombies", tab: false });
      scroller.scrollTop = 500;
      go("/all"); // left at its very top: shows there, not where the other page stood
      assert.equal(scroller.scrollTop, 0);
      const field = { blur: mock.fn() }; // a number typed in Settings is saved when its field is left
      panel._root.activeElement = field;
      panel._leave = mock.fn();
      panel._feel._swipes._panel.leave();
      assert.deepEqual([field.blur.mock.callCount(), panel._leave.mock.callCount()], [1, 1]);
      go("/history", { key: "tab-history", tab: true });
      assert.equal(scroller.scrollTop, 0);
      await settle();
    } finally {
      globalThis.window = saved;
    }
  });
});

test("a browser that cannot do a movement still draws the page", () => {
  const warn = mock.method(console, "warn", () => {});
  try {
    const feel = new Feel({}, {}, { main: () => { throw new SyntaxError("not a valid selector"); }, canLeave: () => false, hass: () => null });
    assert.equal(feel.before({ from: "all", to: "all", rev: 1, score: 90, order: () => 0 }).kind, "plain");
    feel.after({ kind: "same" }, { rev: 1, score: 90, complete: true });
    assert.equal(warn.mock.callCount(), 2);
  } finally {
    warn.mock.restore();
  }
});

test("the scripts use no selector that a browser of the panel's age may not know", () => {
  const folder = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
  for (const name of readdirSync(folder).filter((file) => file.startsWith("feel") && !file.endsWith("styles.js"))) {
    assert.doesNotMatch(readFileSync(new URL(name, folder), "utf8"), /:has\(/, name); // it stops the script there, unlike in CSS
  }
});

test("the constructor leaves the element bare: a browser refuses a new element that carries anything", () => {
  const source = readFileSync(new URL("../../custom_components/haghs/panel/frontend/feel.js", import.meta.url), "utf8");
  const constructor = source.slice(source.indexOf("  constructor("), source.indexOf("  open() {"));
  assert.doesNotMatch(constructor, /style|setAttribute|classList|className/);
});

// --- Vibration and less motion --------------------------------------------------------------------------------------

test("the phone vibrates through Home Assistant's own event, and not when the profile switched it off", async () => {
  await withDom(() => {
    const saved = globalThis.window;
    const events = [];
    globalThis.window = { dispatchEvent: (event) => events.push([event.type, event.detail]) };
    try {
      haptic({ vibrate: true }, "success");
      haptic({}, "light"); // the setting is not known: Home Assistant's own default is on
      haptic({ vibrate: false }, "success");
      haptic(null, "success");
      assert.deepEqual(events, [["haptic", "success"], ["haptic", "light"]]);
    } finally {
      globalThis.window = saved;
    }
  });
});

test("nothing moves where the device asks for less motion, nor where a browser cannot say", () => {
  const saved = globalThis.matchMedia;
  try {
    for (const [matches, wanted] of [[true, true], [false, false]]) {
      globalThis.matchMedia = () => ({ matches });
      assert.equal(still(), wanted);
    }
    delete globalThis.matchMedia;
    assert.equal(still(), true);
  } finally {
    if (saved) globalThis.matchMedia = saved;
  }
});
