// node --test: ws.js (P2): subscription, a new read per event, reloads (rev null), errors, reconnect, entry change.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ERROR_CODES, SNAPSHOT, SUBSCRIBE, SnapshotSource, keepActionError, toError } from "../../custom_components/haghs/panel/frontend/ws.js";
import * as ws from "../../custom_components/haghs/panel/frontend/ws.js";

const sample = JSON.parse(readFileSync(new URL("../fixtures/panel/snapshot-sample.json", import.meta.url)));
const errors = JSON.parse(readFileSync(new URL("../fixtures/panel/errors-all-codes.json", import.meta.url)));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// A fake HA connection: records subscriptions and listeners; `emit` sends an event to the live subscription.
function fakeHass({ snapshot = sample, fail = null, subscribeFail = null } = {}) {
  const calls = [];
  const listeners = {};
  const subscriptions = [];
  const connection = {
    subscribeMessage(callback, message, options) {
      const sub = { callback, message, options, closed: false };
      subscriptions.push(sub);
      if (subscribeFail) return Promise.reject(subscribeFail);
      return Promise.resolve(() => { sub.closed = true; });
    },
    addEventListener(name, handler) { (listeners[name] ??= []).push(handler); },
    removeEventListener(name, handler) { listeners[name] = (listeners[name] ?? []).filter((h) => h !== handler); },
  };
  const hass = {
    connection,
    calls,
    async callWS(message) {
      calls.push(message);
      if (fail) throw fail;
      return typeof snapshot === "function" ? snapshot(calls.length) : snapshot;
    },
  };
  const emit = (event) => subscriptions.filter((sub) => !sub.closed).at(-1)?.callback(event);
  const fire = (name) => (listeners[name] ?? []).forEach((handler) => handler());
  return { hass, subscriptions, emit, fire, listeners };
}

test("connect subscribes once per entry with resubscribe on, and reads after each event", async () => {
  const { hass, subscriptions, emit } = fakeHass();
  const seen = [];
  const source = new SnapshotSource((state) => seen.push(state.status));
  source.connect(hass, "e1");
  source.connect({ ...hass }, "e1"); // a new hass object, same connection: nothing new
  assert.equal(subscriptions.length, 1);
  assert.deepEqual(subscriptions[0].message, { type: SUBSCRIBE, entry_id: "e1" });
  assert.equal(subscriptions[0].options.resubscribe, true);
  assert.equal(source.state.status, "loading");
  emit({ rev: 1 });
  await tick();
  assert.deepEqual(hass.calls, [{ type: SNAPSHOT, entry_id: "e1" }]);
  assert.equal(source.state.status, "ok");
  assert.equal(source.state.snapshot, sample);
  emit({ rev: 2 });
  await tick();
  assert.equal(hass.calls.length, 2);
  assert.deepEqual(seen, ["loading", "ok", "ok"]);
});

test("rev null keeps the last snapshot as reloading; the next rev reads again", async () => {
  const { hass, emit } = fakeHass();
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: 3 });
  await tick();
  emit({ rev: null });
  assert.equal(source.state.status, "reloading");
  assert.equal(source.state.snapshot, sample);
  emit({ rev: 1 }); // the new coordinator counts from 1 again
  await tick();
  assert.equal(source.state.status, "ok");
  assert.equal(hass.calls.length, 2);
});

test("rev null before any snapshot stays loading", () => {
  const { hass, emit } = fakeHass();
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: null });
  assert.equal(source.state.status, "loading");
});

test("not_loaded while reloading is no error: the last snapshot stays", async () => {
  let fail = false;
  const { hass, emit } = fakeHass();
  const callWS = hass.callWS.bind(hass);
  hass.callWS = async (message) => {
    if (fail) throw { code: "not_loaded", message: "The HAGHS entry is not loaded" };
    return callWS(message);
  };
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: 1 });
  await tick();
  emit({ rev: null });
  fail = true;
  source.refresh();
  await tick();
  assert.equal(source.state.status, "reloading");
  assert.equal(source.state.snapshot, sample);
});

test("a failed read shows the fixed error code; unknown codes are 'error'", async () => {
  const { hass, emit } = fakeHass({ fail: { code: "not_loaded", message: "The HAGHS entry is not loaded" } });
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: 1 });
  await tick();
  assert.equal(source.state.status, "error");
  assert.deepEqual(source.state.error, { code: "not_loaded", message: null });
  assert.deepEqual(toError({ code: 3, message: "Connection lost" }), { code: "error", message: null });
  assert.deepEqual(toError(undefined), { code: "error", message: null });
  assert.deepEqual(toError({ code: "ha_refused", message: "No backup location" }), {
    code: "ha_refused", message: "No backup location",
  });
});

test("every fixed error code of the shared fixture is known to the panel", () => {
  assert.deepEqual([...new Set(errors.map((error) => error.code))].sort(), [...ERROR_CODES].sort());
  for (const error of errors) assert.equal(toError(error).code, error.code);
});

test("a refused subscription (unknown entry) is an error", async () => {
  const { hass } = fakeHass({ subscribeFail: { code: "not_found", message: "No HAGHS entry with this ID" } });
  const source = new SnapshotSource();
  source.connect(hass, "gone");
  await tick();
  assert.equal(source.state.status, "error");
  assert.equal(source.state.error.code, "not_found");
});

test("reads never overlap: an event during a read gives exactly one more read", async () => {
  let release;
  const { hass, emit } = fakeHass();
  hass.callWS = async (message) => {
    hass.calls.push(message);
    await new Promise((resolve) => { release = resolve; });
    return sample;
  };
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: 1 });
  emit({ rev: 2 });
  emit({ rev: 3 });
  assert.equal(hass.calls.length, 1);
  release();
  await tick();
  assert.equal(hass.calls.length, 2);
  release();
  await tick();
  assert.equal(hass.calls.length, 2);
  assert.equal(source.state.status, "ok");
});

test("another entry closes the old subscription and ignores its late events", async () => {
  const { hass, subscriptions } = fakeHass();
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  await tick();
  source.connect(hass, "e2");
  await tick();
  assert.equal(subscriptions.length, 2);
  assert.equal(subscriptions[0].closed, true);
  subscriptions[0].callback({ rev: 9 });
  await tick();
  assert.equal(hass.calls.length, 0);
  assert.deepEqual(subscriptions[1].message, { type: SUBSCRIBE, entry_id: "e2" });
});

test("no entry: idle, no subscription", () => {
  const { hass, subscriptions } = fakeHass();
  const source = new SnapshotSource();
  source.connect(hass, null);
  assert.equal(source.state.status, "idle");
  assert.equal(subscriptions.length, 0);
});

test("a lost connection marks the page offline; HA's re-subscription brings the next read", async () => {
  const { hass, emit, fire } = fakeHass();
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: 1 });
  await tick();
  fire("disconnected");
  assert.equal(source.state.offline, true);
  assert.equal(source.state.snapshot, sample);
  fire("ready");
  assert.equal(source.state.offline, false);
  emit({ rev: 1 }); // the server answers the re-subscription with the current rev
  await tick();
  assert.equal(hass.calls.length, 2);
});

test("close removes the connection listeners and unsubscribes", async () => {
  const { hass, subscriptions, listeners } = fakeHass();
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  await tick();
  source.close();
  await tick();
  assert.equal(subscriptions[0].closed, true);
  assert.deepEqual(listeners.disconnected, []);
  assert.deepEqual(listeners.ready, []);
});

test("call adds the entry and turns errors into fixed codes", async () => {
  const { hass } = fakeHass();
  const source = new SnapshotSource();
  await assert.rejects(source.call("haghs/recalculate"), { code: "not_found" });
  source.connect(hass, "e1");
  await source.call("haghs/recalculate", { x: 1 });
  assert.deepEqual(hass.calls.at(-1), { type: "haghs/recalculate", entry_id: "e1", x: 1 });
  hass.callWS = async () => { throw { code: "unknown_command", message: "Unknown command." }; };
  await assert.rejects(source.call("haghs/recalculate"), { code: "error", message: null });
});

// --- Review of 1e80e9c --------------------------------------------------------------------------------------------

test("a read that started before {rev: null} answers late: the page stays reloading", async () => {
  let release;
  const { hass, emit } = fakeHass();
  const callWS = hass.callWS.bind(hass);
  hass.callWS = async (message) => {
    const answer = await callWS(message);
    await new Promise((resolve) => { release = resolve; });
    return answer;
  };
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: 4 });
  await tick();
  emit({ rev: null }); // the entry reloads while the read is still out
  release();
  await tick();
  assert.equal(source.state.status, "reloading");
  assert.equal(source.state.snapshot, sample);
  emit({ rev: 1 });
  await tick();
  release();
  await tick();
  assert.equal(source.state.status, "ok");
});

test("retry after a refused subscription subscribes again for the same entry", async () => {
  const refused = { code: "error", message: "Connection lost" };
  const { hass, subscriptions, emit } = fakeHass({ subscribeFail: refused });
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  await tick();
  assert.equal(source.state.status, "error");
  hass.connection.subscribeMessage = (callback, message, options) => { // the server accepts it now
    const sub = { callback, message, options, closed: false };
    subscriptions.push(sub);
    return Promise.resolve(() => { sub.closed = true; });
  };
  source.retry();
  await tick();
  assert.equal(subscriptions.length, 2);
  assert.deepEqual(subscriptions[1].message, { type: SUBSCRIBE, entry_id: "e1" });
  assert.equal(hass.calls.length, 0); // not only a snapshot read
  emit({ rev: 1 });
  await tick();
  assert.equal(source.state.status, "ok");
});

test("retry with a live subscription reads the snapshot again", async () => {
  const { hass, subscriptions, emit } = fakeHass();
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  await tick();
  emit({ rev: 1 });
  await tick();
  source.retry();
  await tick();
  assert.equal(subscriptions.length, 1);
  assert.equal(hass.calls.length, 2);
});

test("after {rev: null} a not_loaded read is reloading whatever the status, also on first open", async () => {
  const { hass, emit } = fakeHass({ fail: { code: "not_loaded", message: "The HAGHS entry is not loaded" } });
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  emit({ rev: null }); // first open during a reload: status "loading", no snapshot yet
  source.refresh();
  await tick();
  assert.equal(source.state.status, "reloading");
  assert.equal(source.state.error, null);
  emit({ rev: 2 }); // a real rev: not_loaded now is an error again
  await tick();
  assert.equal(source.state.status, "error");
});

test("an action's error banner holds until a newer snapshot rev arrives", () => {
  const failed = { error: { code: "busy", message: null }, rev: 5 };
  assert.equal(keepActionError(failed, { rev: 5 }), failed);
  assert.equal(keepActionError(failed, { rev: 6 }), null);
  assert.equal(keepActionError(failed, { rev: 1 }), null); // a reload counts from 1 again
  assert.equal(keepActionError(null, { rev: 5 }), null);
  const beforeAnySnapshot = { ...failed, rev: null };
  assert.equal(keepActionError(beforeAnySnapshot, null), beforeAnySnapshot);
  assert.equal(keepActionError(beforeAnySnapshot, { rev: 1 }), null);
});

test("the shell clears the action error on a newer rev and on dismiss, and Retry re-subscribes", () => {
  const shell = ["haghs-panel.js", "shell-bars.js"]
    .map((name) => readFileSync(new URL(`../../custom_components/haghs/panel/frontend/${name}`, import.meta.url), "utf8")).join("\n");
  assert.match(shell, /\(\{ recalculating: this\._recalculating, actionError: this\._actionError \} = settleActions\(\n\s*\{ recalculating: this\._recalculating, actionError: this\._actionError \}, source,\n\s*\)\);/);
  assert.match(shell, /_actionErrorBanner\(error\) \{[\s\S]*?panel_close[\s\S]*?this\._actionError = null;/);
  assert.match(shell, /retry\.addEventListener\("click", \(\) => this\._source\.retry\(\)\);/);
});

// --- Review of PR #278 at ebbeac9 ----------------------------------------------------------------------------------

test("a reload ({rev: null}) ends a running recalculation and an action's error banner", () => {
  const failed = { error: { code: "busy", message: null }, rev: 5 };
  const reloading = { status: "reloading", snapshot: { rev: 5 } }; // the last snapshot stays on screen
  assert.deepEqual(ws.settleActions({ recalculating: 5, actionError: null }, reloading), {
    recalculating: null, actionError: null,
  });
  assert.deepEqual(ws.settleActions({ recalculating: null, actionError: failed }, reloading), {
    recalculating: null, actionError: null,
  });
  // A real {rev: null} event on the source gives exactly that status.
  const source = new SnapshotSource();
  source.state = { status: "ok", snapshot: { rev: 5 }, error: null, offline: false };
  source._entryId = "e1";
  source._onEvent(source._generation, { rev: null });
  assert.equal(ws.settleActions({ recalculating: 5, actionError: failed }, source.state).actionError, null);
});

test("without a reload both stay until a newer rev", () => {
  const failed = { error: { code: "busy", message: null }, rev: 5 };
  const same = { status: "ok", snapshot: { rev: 5 } };
  assert.deepEqual(ws.settleActions({ recalculating: 5, actionError: failed }, same), {
    recalculating: 5, actionError: failed,
  });
  assert.deepEqual(ws.settleActions({ recalculating: 5, actionError: failed }, { status: "ok", snapshot: { rev: 6 } }), {
    recalculating: null, actionError: null,
  });
  assert.deepEqual(ws.settleActions({ recalculating: null, actionError: null }, { status: "error", snapshot: null }), {
    recalculating: null, actionError: null,
  });
});
