// node --test: v2.6.1 list, the settings page (plan HAGHS-20261214-004). 5-3: an entry that is setting up or
// unloading is not listed as "Not loaded". 5-4: an entry that is not loaded gets its own note at the top (the change
// takes effect at its next setup) instead of "recalculate the score". 5-8: a failed label read draws the page again.
// 5-11: a new result without a reload reads neither the options nor the entries again. 5-12: one save queue per
// entry, kept when the user leaves the entry and picks it again (never two saves of one entry at a time, none lost or
// sent twice). 5-13: a failed translation load is tried again at the next drawing. Review of #314: F1, a reload that
// started and ended while another page was shown still makes the next save read the saved values first; F2, an entry
// read while it sets up or unloads makes the page read the "Not loaded" list again a few times. Round 2: R1, a change
// queued on an earlier visit of the entry reads the saved values itself instead of failing with this visit's re-read;
// R2, its error or refusal shows at the fields of this visit; R4, the list is read again with growing waits for up to
// ten minutes while an entry sets up; R5, a waiting read stops once Settings is left and the list is read when it is
// drawn again. Round 3: an earlier visit's answer that fails on the page, and a refusal of one key of a two-key item,
// show at the fields of this visit; an earlier visit's error never lands on a field holding a text typed now.
// (shared stand-ins in settings-support.mjs).
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import {
  OTHERS_AGAIN, OTHERS_AGAIN_MS, OTHERS_FOR_MS, PAIR, notLoadedEntries,
} from "../../custom_components/haghs/panel/frontend/pages/settings-model.js";
import { change, pageState } from "../../custom_components/haghs/panel/frontend/pages/settings-state.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { SnapshotSource } from "../../custom_components/haghs/panel/frontend/ws.js";
import { manualTimers } from "./panel-q2-fixtures.mjs";
import { context, loaded, server, tick } from "./settings-support.mjs";

const entry = (entryId, state) => ({ domain: "haghs", entry_id: entryId, title: entryId.toUpperCase(), disabled_by: null, state });

test("5-3: entries in setup_in_progress or unload_in_progress are not counted as Not loaded", () => {
  const entries = [
    entry("a", "setup_in_progress"),
    entry("b", "unload_in_progress"),
    entry("c", "setup_error"),
    entry("d", "loaded"),
    entry("e", "setup_retry"),
  ];
  assert.deepEqual(notLoadedEntries(entries, "home"), [{ entry_id: "c", title: "C" }, { entry_id: "e", title: "E" }]);
});

test("5-4: an entry that is not loaded gets its own note at the top, not 'recalculate the score'", async () => {
  const { ctx } = await loaded(server(), { listed: false });
  const page = render(ctx);
  const [banner] = page.all((node) => String(node.className).includes("page-sub"));
  assert.equal(banner.text.trim(), "Changes apply once HAGHS starts again");
  assert.doesNotMatch(page.text, /recalculate the score/);
  const listed = await loaded(server());
  const [shown] = render(listed.ctx).all((node) => String(node.className).includes("page-sub"));
  assert.equal(shown.text.trim(),
    "Changes apply right away");
});

test("5-8: a failed label read draws the page again", async () => {
  const fake = server();
  let refuse;
  const callWS = (message) => {
    if (message.type === "config/label_registry/list") {
      fake.sent.push(message);
      return new Promise((_resolve, reject) => {
        refuse = reject;
      });
    }
    return fake.callWS(message);
  };
  let redraws = 0;
  const ctx = context(fake, {
    hass: { language: "en", states: {}, callWS },
    redraw: () => {
      redraws += 1;
    },
  });
  render(ctx);
  await tick();
  const before = redraws;
  refuse({ code: "unknown_command", message: "x" });
  await tick();
  assert.deepEqual(pageState(ctx).labels, []);
  assert.equal(redraws, before + 1);
});

test("5-11: a new result without a reload reads neither options/get nor config_entries/get; a reload reads each once", async () => {
  const fake = server();
  const { ctx } = await loaded(fake);
  const options = fake.reads("haghs/options/get");
  const entries = fake.reads("config_entries/get");
  for (const rev of [2, 3, 4]) {
    render({ ...ctx, snapshot: { rev } });
    await tick();
  }
  assert.equal(fake.reads("haghs/options/get"), options);
  assert.equal(fake.reads("config_entries/get"), entries);
  render({ ...ctx, snapshot: { rev: 4 }, status: "reloading" });
  render({ ...ctx, snapshot: { rev: 1 }, status: "ok" });
  await tick();
  assert.equal(fake.reads("haghs/options/get"), options + 1);
  assert.equal(fake.reads("config_entries/get"), entries + 1);
});

test("5-12: A, B, back to A with a save of A still running: one queue for A, one save at a time, none lost", async () => {
  const fake = server();
  fake.hold = true;
  const home = context(fake);
  render(home);
  await tick();
  const state = pageState(home);
  change(state, "ignore_labels", "a", "add");
  await tick();
  assert.equal(fake.sets().length, 1); // the save of A is on its way
  render({ ...home, entry: { entry_id: "other", title: "Other" } });
  await tick();
  render(home); // back to A while its save still runs
  await tick();
  assert.equal(state.entryId, "home");
  change(state, "ignore_labels", "b", "add");
  await tick();
  assert.equal(fake.sets().length, 1, "at most one save of A in flight");
  fake.release();
  await tick();
  // The second save waits for the first and is built on what the first saved.
  assert.deepEqual(fake.sent.filter((message) => message.type === "haghs/options/set")
    .map((message) => [message.entry_id, message.changes]),
  [["home", { ignore_labels: ["a"] }], ["home", { ignore_labels: ["a", "b"] }]]);
  fake.release();
  await tick();
  assert.deepEqual(fake.stored.ignore_labels, ["a", "b"]);
  assert.equal(fake.sets().length, 2, "each save sent once");
  assert.deepEqual(state.status.ignore_labels, { kind: "saved" });
  assert.equal(state.queues.size, 2);
});

test("5-13: a failed translation load is tried again at the next drawing", async () => {
  const fake = server();
  let fail = true;
  const callWS = async (message) => {
    if (message.type === "frontend/get_translations" && fail) {
      fail = false;
      fake.sent.push(message);
      throw { code: "unknown_error", message: "x" };
    }
    return fake.callWS(message);
  };
  const ctx = context(fake, { hass: { language: "en", states: {}, callWS } });
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 2, "the options and the words for the choices");
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 4);
  assert.equal(pageState(ctx).texts.labels.stale_threshold_hours, "Stale threshold (hours)");
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 4, "loaded once it worked");
});

// --- Review of #314 -----------------------------------------------------------------------------------------------

// A Home Assistant connection for SnapshotSource: `emit` sends an event to the subscription, `fire` a connection event.
function connection() {
  const subscriptions = [];
  const listeners = {};
  const conn = {
    subscribeMessage: mock.fn((callback) => {
      subscriptions.push(callback);
      return Promise.resolve(mock.fn());
    }),
    addEventListener: (name, handler) => {
      (listeners[name] ??= []).push(handler);
    },
    removeEventListener: mock.fn(),
  };
  const emit = (event) => subscriptions.at(-1)(event);
  const fire = (name) => (listeners[name] ?? []).forEach((handler) => handler());
  return { conn, emit, fire };
}

// What the shell hands the page from its source (haghs-panel.js, _context).
const fromSource = (ctx, source) => ({
  ...ctx, status: source.state.status, snapshot: source.state.snapshot, reloads: source.state.reloads,
});

test("F1: the source counts reloads, new subscriptions and reconnects; new results alone leave the count", async () => {
  const { conn, emit, fire } = connection();
  const hass = { connection: conn, callWS: mock.fn(async () => ({ rev: 1 })) };
  const source = new SnapshotSource();
  assert.equal(source.state.reloads, 0);
  source.connect(hass, "home");
  assert.equal(source.state.reloads, 1, "a new subscription");
  emit({ rev: 1 });
  await tick();
  emit({ rev: 2 });
  await tick();
  assert.equal(source.state.reloads, 1, "new results alone");
  emit({ rev: null });
  assert.equal(source.state.status, "reloading");
  assert.equal(source.state.reloads, 2, "a reload");
  emit({ rev: 1 });
  await tick();
  assert.equal(source.state.reloads, 2);
  fire("disconnected");
  fire("ready");
  assert.equal(source.state.reloads, 3, "a reconnect");
  source.connect(hass, null);
  assert.equal(source.state.reloads, 3, "no entry: nothing new");
  source.close();
});

test("F1: a reload that started and ended while another page was shown makes the next save read first", async () => {
  const fake = server();
  const { conn, emit } = connection();
  const source = new SnapshotSource();
  source.connect({ connection: conn, callWS: mock.fn(async () => ({ rev: 1 })) }, "home");
  emit({ rev: 1 });
  await tick();
  const base = context(fake);
  render(fromSource(base, source));
  await tick();
  const state = pageState(base);
  const reads = fake.reads("haghs/options/get");
  // New results without a reload, Settings shown: nothing is read again.
  emit({ rev: 2 });
  await tick();
  render(fromSource(base, source));
  await tick();
  assert.equal(fake.reads("haghs/options/get"), reads);
  // On Zombies: Ignore creates the ignore label, adds it to ignore_labels and the entry reloads. The shell draws
  // only Zombies meanwhile, so Settings never sees "reloading".
  fake.stored = { ...fake.stored, ignore_labels: ["haghs_ignore"] };
  emit({ rev: null });
  emit({ rev: 1 });
  await tick();
  assert.equal(source.state.status, "ok");
  // Back on Settings: a new chip is added to the list as it is saved now, haghs_ignore stays.
  render(fromSource(base, source));
  await tick();
  change(state, "ignore_labels", "away", "add");
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_labels: ["haghs_ignore", "away"] }]);
  assert.deepEqual(fake.stored.ignore_labels, ["haghs_ignore", "away"]);
  assert.equal(fake.reads("config_entries/get"), 2, "the Not loaded list is read again too");
  source.close();
});

test("F1: the shell hands the pages the source's reload count", async () => {
  // Just enough of a browser to construct the panel element and build a page's ctx.
  globalThis.HTMLElement ??= class {
    attachShadow() {
      return globalThis.document.createElement("#shadow-root");
    }
  };
  let Panel = null;
  globalThis.customElements ??= { get: mock.fn(), define: mock.fn() };
  const define = globalThis.customElements.define;
  globalThis.customElements.define = (name, cls) => {
    Panel = cls;
  };
  await import("../../custom_components/haghs/panel/frontend/haghs-panel.js?b4-v261-reloads");
  globalThis.customElements.define = define;
  globalThis.window ??= { location: { pathname: "/haghs/settings", search: "?entry=home" }, history: { state: null } };
  const panel = new Panel();
  const source = { status: "ok", snapshot: { rev: 3 }, error: null, offline: false, reloads: 4 };
  const ctx = panel._context({ entry: { entry_id: "home" }, source, page: "settings", available: ["settings"] });
  assert.equal(ctx.reloads, 4);
  assert.equal(ctx.status, "ok");
});

// config_entries/get answers from `answers` in turn (the last one stays).
function entriesServer(answers) {
  const fake = server();
  let next = 0;
  const callWS = async (message) => {
    if (message.type !== "config_entries/get") return fake.callWS(message);
    fake.sent.push(message);
    const answer = answers[Math.min(next, answers.length - 1)];
    next += 1;
    return answer;
  };
  return { fake, hass: { language: "en", states: {}, callWS } };
}

test("F2: an entry read while it sets up is read again after a while; listed once in setup_retry, then no more reads", async () => {
  const shown = entry("home", "loaded");
  const { fake, hass } = entriesServer([
    [shown, entry("b", "setup_in_progress")],
    [shown, entry("b", "setup_retry")],
  ]);
  const timers = manualTimers();
  const redraw = mock.fn();
  const ctx = context(fake, { hass, timers, redraw });
  render(ctx);
  await tick();
  const state = pageState(ctx);
  assert.equal(fake.reads("config_entries/get"), 1);
  assert.deepEqual(notLoadedEntries(state.others, "home"), []);
  assert.deepEqual([...timers.pending.values()].map((timer) => timer.ms), [OTHERS_AGAIN_MS]);
  const redraws = redraw.mock.callCount();
  timers.fire();
  await tick();
  assert.equal(fake.reads("config_entries/get"), 2);
  assert.ok(redraw.mock.callCount() > redraws, "the page is drawn again");
  assert.deepEqual(notLoadedEntries(state.others, "home"), [{ entry_id: "b", title: "B" }]);
  assert.match(render(ctx).text, /B/);
  assert.equal(timers.pending.size, 0, "no entry sets up or unloads: no more reads");
  render(ctx);
  await tick();
  assert.equal(fake.reads("config_entries/get"), 2);
});

test("F2: the list is read again at most OTHERS_AGAIN times, and never for an entry no longer shown", async () => {
  const { fake, hass } = entriesServer([[entry("home", "loaded"), entry("b", "unload_in_progress")]]);
  const timers = manualTimers();
  const ctx = context(fake, { hass, timers });
  render(ctx);
  await tick();
  for (let round = 0; round < OTHERS_AGAIN + 2; round += 1) {
    timers.fire();
    await tick();
  }
  assert.equal(fake.reads("config_entries/get"), 1 + OTHERS_AGAIN);
  assert.equal(timers.pending.size, 0);
  // Another entry shown while a read is waiting: the waiting read is dropped, the new entry reads for itself.
  const other = entriesServer([[entry("home", "loaded"), entry("b", "setup_in_progress")]]);
  const later = manualTimers();
  const first = context(other.fake, { hass: other.hass, timers: later });
  render(first);
  await tick();
  assert.equal(later.pending.size, 1);
  render({ ...first, entry: { entry_id: "b", title: "B" } });
  await tick();
  assert.equal(other.fake.reads("config_entries/get"), 2, "the entry shown now reads the list once");
  assert.equal(later.pending.size, 1, "only the new entry's read waits");
  later.fire();
  await tick();
  assert.equal(other.fake.reads("config_entries/get"), 3);
  assert.equal(first.state.entryId, "b");
});

// --- Round 2 of #314 ----------------------------------------------------------------------------------------------

// options/get answers at once, except the reads listed in `held` (1-based count of options/get reads): those wait
// until the test answers them (`answer(n, error)`).
function heldReads(fake, held) {
  const waiting = new Map();
  let count = 0;
  const callWS = (message) => {
    if (message.type !== "haghs/options/get") return fake.callWS(message);
    count += 1;
    if (!held.includes(count)) return fake.callWS(message);
    fake.sent.push(message);
    return new Promise((resolve, reject) => waiting.set(count, { resolve, reject }));
  };
  const answer = (n, error) => waiting.get(n).reject(error);
  return { hass: { language: "en", states: {}, callWS }, answer };
}

test("R1: a change queued on an earlier visit is sent on its own read, not failed by this visit's re-read", async () => {
  const fake = server();
  fake.hold = true;
  // Reads: 1 the first visit, 2 the other entry, 3 the second visit's load, 4 its re-read after a reload (fails),
  // 5 the item's own.
  const { hass, answer } = heldReads(fake, [4]);
  const home = context(fake, { hass, reloads: 1 });
  render(home);
  await tick();
  const state = pageState(home);
  change(state, "ignore_labels", "x", "add");
  change(state, "ignore_labels", "a", "add"); // waits behind "x"
  await tick();
  assert.equal(fake.sets().length, 1);
  render({ ...home, entry: { entry_id: "other", title: "Other" } });
  await tick();
  render(home); // back to the entry: a new visit
  await tick();
  render({ ...home, reloads: 2 }); // the entry reloaded: this visit reads its saved values again (read 4 waits)
  await tick();
  fake.release(); // "x" is saved; "a" is next
  await tick();
  answer(4, { code: "home_assistant_error", message: "lost" }); // this visit's re-read fails
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_labels: ["x"] }, { ignore_labels: ["x", "a"] }]);
  fake.release();
  await tick();
  assert.deepEqual(fake.stored.ignore_labels, ["x", "a"]);
  assert.equal(state.readError.code, "home_assistant_error", "this visit's own read error stays for its banner");
});

test("R2: a refusal of a save from an earlier visit shows at the fields of this visit", async () => {
  const fake = server();
  fake.hold = true;
  const home = context(fake);
  render(home);
  await tick();
  const state = pageState(home);
  change(state, "stale_threshold_hours", 0);
  change(state, "ignore_labels", "x", "add"); // waits behind the refused value
  await tick();
  render({ ...home, entry: { entry_id: "other", title: "Other" } });
  await tick();
  render(home);
  await tick();
  change(state, "ignore_labels", "y", "add"); // this visit saves the list itself
  await tick();
  fake.release({
    format: "haghs-options/1", ok: false, values: { ...fake.stored },
    errors: { stale_threshold_hours: "invalid_stale_threshold", base: "invalid_format" },
  });
  await tick();
  assert.deepEqual(state.status.stale_threshold_hours, { kind: "error", code: "invalid_stale_threshold", server: true });
  assert.equal(state.baseError, "invalid_format", "a refusal without a field shows above the fields");
  assert.match(render(home).text, /Enter a whole number of hours from 1 to 8760\./);
  assert.deepEqual(state.status.ignore_labels, { kind: "saving" }, "this visit's own save keeps its status");
});

test("R2: a failed command of a save from an earlier visit shows at its field in this visit", async () => {
  const fake = server();
  fake.hold = true;
  const home = context(fake);
  render(home);
  await tick();
  const state = pageState(home);
  change(state, "ignore_labels", "x", "add");
  await tick();
  render({ ...home, entry: { entry_id: "other", title: "Other" } });
  await tick();
  render(home);
  await tick();
  fake.release({ code: "busy", message: "Another action for this entry is still running." });
  await tick();
  assert.deepEqual(state.status.ignore_labels,
    { kind: "error", code: "busy", message: null }); // as toError gives it: the text comes from the code
});

test("R4: while an entry stays in setup_in_progress the list is read again with growing waits, up to ten minutes", async () => {
  const { fake, hass } = entriesServer([[entry("home", "loaded"), entry("b", "setup_in_progress")]]);
  const timers = manualTimers();
  const ctx = context(fake, { hass, timers });
  render(ctx);
  await tick();
  const waits = [];
  for (let round = 0; round < 20 && timers.pending.size; round += 1) {
    waits.push(...[...timers.pending.values()].map((timer) => timer.ms));
    timers.fire();
    await tick();
  }
  assert.deepEqual(waits, [5_000, 10_000, 20_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 60_000,
    60_000]);
  assert.ok(waits.reduce((sum, ms) => sum + ms, 0) <= OTHERS_FOR_MS);
  assert.equal(fake.reads("config_entries/get"), 1 + waits.length);
  assert.equal(timers.pending.size, 0);
});

test("R5: a waiting read of the list stops once Settings is left; the next drawing of Settings reads it", async () => {
  const shownEntry = entry("home", "loaded");
  const { fake, hass } = entriesServer([
    [shownEntry, entry("b", "setup_in_progress")],
    [shownEntry, entry("b", "setup_retry")],
  ]);
  const timers = manualTimers();
  const redraw = mock.fn();
  const ctx = context(fake, { hass, timers, redraw });
  const page = render(ctx);
  await tick();
  assert.equal(timers.pending.size, 1);
  page.isConnected = false; // the shell draws another page: Settings' node is gone
  const redraws = redraw.mock.callCount();
  timers.fire();
  await tick();
  assert.equal(fake.reads("config_entries/get"), 1, "no read while another page shows");
  assert.equal(redraw.mock.callCount(), redraws, "another page is not drawn again");
  assert.equal(timers.pending.size, 0);
  render(ctx); // back on Settings
  await tick();
  assert.equal(fake.reads("config_entries/get"), 2);
  assert.deepEqual(notLoadedEntries(pageState(ctx).others, "home"), [{ entry_id: "b", title: "B" }]);
});

// --- Round 3 of #314 ----------------------------------------------------------------------------------------------

// Entry "home", a save of it waiting, then "other" and back to "home": the state of the second visit.
async function secondVisit(fake, overrides = {}, edit = (state) => change(state, "ignore_labels", "x", "add")) {
  fake.hold = true;
  const home = context(fake, overrides);
  render(home);
  await tick();
  const state = pageState(home);
  edit(state);
  await tick();
  render({ ...home, entry: { entry_id: "other", title: "Other" } });
  await tick();
  render(home);
  await tick();
  return { home, state };
}

test("Round 3: an earlier visit's answer that fails on the page shows the page error at its field", async () => {
  const fake = server();
  let fail = false;
  const redraw = mock.fn(() => {
    if (!fail) return;
    fail = false;
    throw new Error("drawing failed");
  });
  const logged = mock.method(console, "error", mock.fn());
  try {
    const { state } = await secondVisit(fake, { redraw });
    fail = true; // drawing after the answer fails once
    fake.release();
    await tick();
    assert.deepEqual(state.status.ignore_labels, { kind: "error", code: "page", message: undefined });
    assert.equal(logged.mock.callCount(), 1);
  } finally {
    logged.mock.restore();
  }
});

test("Round 3: a refusal of one key of an earlier visit's pair marks the other key 'blocked'", async () => {
  const fake = server();
  const { state } = await secondVisit(fake, {}, (first) => {
    change(first, PAIR[0], "away", "add");
    change(first, PAIR[1], "input_boolean.away"); // the pair is complete: one item with both keys
  });
  fake.release({
    format: "haghs-options/1", ok: false, values: { ...fake.stored },
    errors: { [PAIR[1]]: "entity_not_found" },
  });
  await tick();
  assert.deepEqual(state.status[PAIR[1]], { kind: "error", code: "entity_not_found", server: true });
  assert.deepEqual(state.status[PAIR[0]], { kind: "error", code: "blocked", field: PAIR[1], server: true });
});

test("Round 3: an earlier visit's failed save leaves a field with a text typed now without an error", async () => {
  const fake = server();
  const { state } = await secondVisit(fake, {}, (first) => change(first, "update_interval", 90));
  state.drafts.update_interval = "120"; // typed in this visit, not sent yet
  fake.release({ code: "busy", message: "Another action for this entry is still running." });
  await tick();
  assert.equal(state.status.update_interval, undefined);
  assert.equal(state.drafts.update_interval, "120");
  // A refusal of that field, or "blocked" for it, does not land there either.
  const refused = server();
  const second = await secondVisit(refused, {}, (first) => {
    change(first, PAIR[0], "away", "add");
    change(first, PAIR[1], "input_boolean.away");
  });
  second.state.drafts[PAIR[1]] = "input_boolean.typed";
  refused.release({
    format: "haghs-options/1", ok: false, values: { ...refused.stored },
    errors: { [PAIR[1]]: "entity_not_found" },
  });
  await tick();
  assert.equal(second.state.status[PAIR[1]], undefined);
  assert.deepEqual(second.state.status[PAIR[0]], { kind: "error", code: "blocked", field: PAIR[1], server: true });
});
