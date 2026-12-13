// node --test: Q8 bulk actions, review round 1. Home Assistant's connection never subscribes a run anew and the run's
// subscription ends with `done`; after Stop the element in hand ends as the action log says (or "unknown" when the
// panel cannot find out in time), never as "not run" while it ran; Ignore always sends the previewed label and an
// undo of a run names that run; a skip without a server message has no "Detail" line; "First 100 of N" only for a
// full selection; the running title has a singular.
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { mock, test } from "node:test";

import * as Bulk from "../../custom_components/haghs/panel/frontend/row-actions-bulk.js";
import { createSelection, setMode, toggle } from "../../custom_components/haghs/panel/frontend/selection.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import {
  bulkPreview, buttonOf, byClass, byTag, eligible, fakeSubscription, find, openDialogRoot, t, withDom,
} from "./panel-q8-fixtures.mjs";

const RUN = "a".repeat(32);

// A ctx whose `call` answers per command: the preview, the snapshot (its rev), the history list (the run's log).
function routedCtx(preview, { rev = 5, afterRev = 6, log = [], extra = {} } = {}) {
  const answers = {
    "haghs/action/bulk_preview": () => preview,
    "haghs/panel/snapshot": () => ({ rev: afterRev, scores: { global: 82, application: 71 } }),
    "haghs/history/list": () => ({ actions: log }),
  };
  const call = mock.fn(async (type) => answers[type]?.());
  return { t, call, snapshot: { rev, scores: { global: 80 } }, refreshTimeoutMs: 40, stopPollMs: 1, ...extra };
}

function disablePreview(ids = ["sensor.one", "sensor.two", "sensor.three"]) {
  return bulkPreview("disable", { eligible: ids.map((id) => eligible(id)) });
}

async function startRun(doc, ctx, action = "disable", count = 3) {
  const running = Bulk.runBulk(ctx, { action, targets: ["sensor.one", "sensor.two", "sensor.three"].slice(0, count) });
  await settle();
  const root = openDialogRoot(doc);
  await byTag(root, "button").find((node) => node.className === "primary").click();
  await settle();
  return { running, root };
}

test("Home Assistant's connection: the run is never subscribed anew, and its subscription ends with done", async () => {
  await withDom(async (doc) => {
    const seen = { options: null, message: null, listener: null, unsubscribed: 0 };
    const hass = {
      connection: {
        subscribeMessage: async (listener, message, options) => {
          Object.assign(seen, { listener, message, options });
          return async () => {
            seen.unsubscribed += 1;
          };
        },
      },
    };
    const ctx = { ...routedCtx(disablePreview(["sensor.one"])), hass, entry: { entry_id: "e1" } };
    const { running, root } = await startRun(doc, ctx, "disable", 1);
    assert.deepEqual(seen.options, { resubscribe: false });
    assert.equal(seen.message.entry_id, "e1");
    seen.listener({ type: "started", bulk_id: RUN, total: 1 });
    seen.listener({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "1" });
    seen.listener({ type: "done", bulk_id: RUN, ok: 1, skipped: 0, not_run: 0, stopped: null, rev: 6 });
    await settle();
    assert.equal(seen.unsubscribed, 1);
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

test("Stop: the element in hand ends as the action log says and counts for Undo these", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const log = [{ id: "1", ts: "2026-12-13T10:00:00+00:00", action: "disable", target: "sensor.one", result: "ok",
      bulk_id: RUN }];
    const ctx = { ...routedCtx(disablePreview(), { log, afterRev: 5 }), subscribe: feed.subscribe };
    const { running, root } = await startRun(doc, ctx);
    feed.emit({ type: "started", bulk_id: RUN, total: 3 }); // sensor.one in hand, its item never reaches the panel
    await buttonOf(root, EN.panel_bulk_stop).click();
    await settle();
    assert.equal(feed.unsubscribed, 1);
    const statuses = byClass(root, "st").map((node) => node.textContent);
    assert.deepEqual(statuses, [EN.panel_bulk_status_ok, EN.panel_bulk_status_not_run, EN.panel_bulk_status_not_run]);
    assert.equal(byTag(root, "h2")[0].textContent, "1 of 3 disabled");
    assert.ok(buttonOf(root, "Undo these 1"));
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

test("Stop: a newer result without a log entry means the element in hand did not run", async () => {
  const settled = await Bulk.settleInHand(routedCtx(null, { rev: 5, afterRev: 6 }), RUN, ["sensor.two"], 5);
  assert.deepEqual(settled, { settled: {}, final: true });
  const state = Bulk.reduceProgress(
    Bulk.reduceProgress(Bulk.progressState([eligible("sensor.one"), eligible("sensor.two")]),
      { type: "started", bulk_id: RUN, total: 2 }),
    { type: "cancelled", ...settled },
  );
  assert.deepEqual(state.rows.map((row) => row.status), ["not_run", "not_run"]);
});

test("Stop: when the panel cannot find out in time, the element in hand is unknown, not 'not run'", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const ctx = { ...routedCtx(disablePreview(), { afterRev: 5 }), subscribe: feed.subscribe };
    const { running, root } = await startRun(doc, ctx);
    feed.emit({ type: "started", bulk_id: RUN, total: 3 });
    feed.emit({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "1" });
    await buttonOf(root, EN.panel_bulk_stop).click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    await settle();
    const statuses = byClass(root, "st").map((node) => node.textContent);
    assert.deepEqual(statuses,
      [EN.panel_bulk_status_ok, EN.panel_bulk_status_unknown, EN.panel_bulk_status_not_run]);
    assert.deepEqual(Bulk.remainingTargets({ rows: [{ target: "x", status: "unknown" }] }), ["x"]);
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

test("Ignore sends the label the preview showed, also without a choice; an undo names its run", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const label = { label_id: "haghs_ignore", name: "HAGHS ignore" };
    const preview = bulkPreview("ignore", {
      eligible: [eligible("sensor.one", { action: "ignore", label_id: "haghs_ignore" })], label, labels: [label],
    });
    const ctx = { ...routedCtx(preview), subscribe: feed.subscribe };
    const { running, root } = await startRun(doc, ctx, "ignore", 1);
    assert.equal(feed.messages[0].label_id, "haghs_ignore");
    feed.emit({ type: "done", bulk_id: RUN, ok: 0, skipped: 0, not_run: 1, stopped: null, rev: 6 });
    await settle();
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const preview = bulkPreview("undo", {
      eligible: [eligible("sensor.one", { action: "unignore", label_id: "run_b" })], undo_of_bulk: RUN,
    });
    const ctx = { ...routedCtx(preview), subscribe: feed.subscribe };
    const running = Bulk.runBulk(ctx, { action: "undo", undoOfBulk: RUN });
    await settle();
    const root = openDialogRoot(doc);
    await buttonOf(root, "Undo 1").click();
    await settle();
    assert.equal(feed.messages[0].undo_of_bulk, RUN);
    assert.equal(feed.messages[0].label_id, undefined);
    feed.emit({ type: "done", bulk_id: RUN, ok: 1, skipped: 0, not_run: 0, stopped: null, rev: 6 });
    await settle();
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

test("a skip without a server message has no Detail line", () => {
  assert.equal(Bulk.skipText({ code: "ha_refused", reason: null }, t), EN.panel_error_ha_refused);
  assert.equal(Bulk.skipText({ code: "changed", reason: null }, t), EN.panel_error_changed);
  assert.match(Bulk.skipText({ code: "ha_refused", reason: "Entity is locked" }, t), /Entity is locked/);
});

test("'First 100 of N' only while the selection is full and more rows match", async () => {
  const keys = Array.from({ length: 140 }, (_, index) => `sensor.z${String(index).padStart(3, "0")}`);
  const note = (selection) => withDom(() => {
    const bar = Bulk.selectionBar({ t }, {
      selection, keys, query: "", offered: ["ignore", "disable"], announce: null,
      onChange() {}, onLeave() {}, onRun() {},
    });
    return byClass(bar, "bulk-note")[0].textContent;
  });
  const selection = createSelection();
  setMode(selection, true);
  assert.equal(await note(selection), "");
  for (const key of keys.slice(0, 99)) toggle(selection, key);
  assert.equal(await note(selection), "");
  toggle(selection, keys[99]);
  assert.equal(await note(selection), "First 100 of 140 matching selected; the rest after this run");
});

test("the running title has a singular", async () => {
  assert.equal(EN.panel_bulk_running_disable_one, "Disabling 1 zombie");
  for (const action of ["ignore", "disable", "undo", "delete_entity"]) {
    assert.ok(EN[`panel_bulk_running_${action}_one`] && EN[`panel_bulk_running_${action}_other`], action);
    assert.equal(EN[`panel_bulk_running_${action}`], undefined);
  }
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const ctx = { ...routedCtx(disablePreview(["sensor.one"])), subscribe: feed.subscribe };
    const { running, root } = await startRun(doc, ctx, "disable", 1);
    assert.equal(byTag(root, "h2")[0].textContent, "Disabling 1 zombie");
    feed.emit({ type: "done", bulk_id: RUN, ok: 0, skipped: 0, not_run: 1, stopped: null, rev: 6 });
    await settle();
    assert.equal(find(root, (node) => node.tagName === "H2")[0].textContent, "0 of 1 disabled");
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

test("each confirmation sends its own run_id: 32 lowercase hex, two confirmations two ids", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const ctx = { ...routedCtx(disablePreview(["sensor.one"])), subscribe: feed.subscribe };
    for (let round = 0; round < 2; round += 1) {
      const { running, root } = await startRun(doc, ctx, "disable", 1);
      feed.emit({ type: "done", bulk_id: RUN, ok: 1, skipped: 0, not_run: 0, stopped: null, rev: 6 });
      await settle();
      await buttonOf(root, EN.panel_close).click();
      await running;
    }
    assert.equal(feed.messages.length, 2);
    const [first, second] = feed.messages.map((message) => message.run_id);
    assert.match(first ?? "", /^[0-9a-f]{32}$/);
    assert.match(second ?? "", /^[0-9a-f]{32}$/);
    assert.notEqual(first, second);
  });
  assert.match(Bulk.newRunId({ getRandomValues: (bytes) => bytes.fill(171) }), /^(ab){16}$/);
  assert.throws(() => Bulk.newRunId({}), /getRandomValues/);
  assert.match(Bulk.newRunId(webcrypto), /^[0-9a-f]{32}$/);
});
