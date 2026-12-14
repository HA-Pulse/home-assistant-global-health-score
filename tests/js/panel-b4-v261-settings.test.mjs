// node --test: v2.6.1 list, the settings page (plan HAGHS-20261214-004). 5-3: an entry that is setting up or
// unloading is not listed as "Not loaded". 5-4: an entry that is not loaded gets its own note at the top (the change
// takes effect at its next setup) instead of "recalculate the score". 5-8: a failed label read draws the page again.
// 5-11: a new result without a reload reads neither the options nor the entries again. 5-12: one save queue per
// entry, kept when the user leaves the entry and picks it again (never two saves of one entry at a time, none lost or
// sent twice). 5-13: a failed translation load is tried again at the next drawing. Review of #314: F1, a reload that
// started and ended while another page was shown still makes the next save read the saved values first; F2, an entry
// read while it sets up or unloads makes the page read the "Not loaded" list again a few times.
// (shared stand-ins in settings-support.mjs).
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import {
  OTHERS_AGAIN, OTHERS_AGAIN_MS, change, notLoadedEntries, pageState, render,
} from "../../custom_components/haghs/panel/frontend/pages/settings.js";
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
  const [banner] = page.all((node) => String(node.className).includes("settings-banner"));
  assert.equal(banner.text.trim(), "Changes are saved at once and take effect at the entry's next setup.");
  assert.doesNotMatch(page.text, /recalculate the score/);
  // A loaded entry keeps the note with the recalculation and the gear.
  const listed = await loaded(server());
  const [shown] = render(listed.ctx).all((node) => String(node.className).includes("settings-banner"));
  assert.equal(shown.text.trim(),
    "Changes are saved at once and recalculate the score. The gear on the integration opens this page.");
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
  assert.equal(fake.reads("frontend/get_translations"), 1);
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 2);
  assert.equal(pageState(ctx).texts.labels.stale_threshold_hours, "Stale threshold (hours)");
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 2, "loaded once it worked");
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
