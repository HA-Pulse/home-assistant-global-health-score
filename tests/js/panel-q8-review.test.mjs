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

// A ctx whose `call` answers from queues per command (the last answer repeats), for runs with several previews or
// snapshots.
function queuedCtx(queues, extra = {}) {
  const next = (type) => {
    const queue = queues[type] ?? [];
    return queue.length > 1 ? queue.shift() : queue[0];
  };
  const call = mock.fn(async (type) => {
    const answer = next(type);
    return typeof answer === "function" ? answer() : answer;
  });
  return { t, call, snapshot: { rev: 5, scores: { global: 80, application: 70 } }, refreshTimeoutMs: 40,
    stopPollMs: 1, ...extra };
}

test("Ignore with another label: a fresh preview with that label, the run sends its label and its hashes", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const first = { label_id: "haghs_ignore", name: "HAGHS ignore" };
    const second = { label_id: "second", name: "Second" };
    const ids = ["sensor.one", "sensor.two"];
    const previewOf = (label, prefix) => bulkPreview("ignore", {
      eligible: ids.map((id) => eligible(id, { action: "ignore", label_id: label.label_id,
        expected: `${prefix}${"0".repeat(63)}` })),
      label, labels: [first, second],
    });
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const answers = [previewOf(first, "a"), pending.then(() => previewOf(second, "b"))];
    const call = mock.fn(async (type) => (type === "haghs/action/bulk_preview" ? answers.shift() : { rev: 6 }));
    const ctx = { t, call, subscribe: feed.subscribe, snapshot: { rev: 5, scores: { global: 80 } } };
    const running = Bulk.runBulk(ctx, { action: "ignore", targets: ids });
    await settle();
    const root = openDialogRoot(doc);
    const select = byTag(root, "select")[0];
    select.value = "second";
    await select.dispatch("change");
    await settle();
    assert.deepEqual(call.mock.calls[1].arguments,
      ["haghs/action/bulk_preview", { action: "ignore", targets: ids, label_id: "second" }]);
    const go = buttonOf(root, "Ignore 2");
    assert.equal(go.disabled, true, "no run while the preview of the new label loads");
    await go.click();
    assert.equal(feed.messages.length, 0);
    release();
    await settle();
    assert.equal(go.disabled, false);
    assert.match(root.textContent, /adds the label Second/);
    await go.click();
    await settle();
    assert.equal(feed.messages.length, 1);
    assert.equal(feed.messages[0].label_id, "second");
    assert.deepEqual(feed.messages[0].items.map((item) => item.expected), [`b${"0".repeat(63)}`, `b${"0".repeat(63)}`]);
    feed.emit({ type: "done", bulk_id: RUN, ok: 2, skipped: 0, not_run: 0, stopped: null, rev: 6 });
    await settle();
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

async function disableThenUndo(doc, snapshots, feed) {
  const ctx = queuedCtx({
    "haghs/action/bulk_preview": [disablePreview(["sensor.one"]),
      bulkPreview("undo", { eligible: [eligible("sensor.one", { action: "enable" })], undo_of_bulk: RUN })],
    "haghs/panel/snapshot": snapshots,
    "haghs/history/list": [{ actions: [] }],
  }, { subscribe: feed.subscribe });
  const first = await startRun(doc, ctx, "disable", 1);
  feed.emit({ type: "started", bulk_id: RUN, total: 1 });
  feed.emit({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "1" });
  feed.emit({ type: "done", bulk_id: RUN, ok: 1, skipped: 0, not_run: 0, stopped: null, rev: 6 });
  await settle();
  await buttonOf(first.root, "Undo these 1").click();
  await settle();
  const root = openDialogRoot(doc);
  assert.equal(byTag(root, "h2")[0].textContent, "Undo 1 exclusion?");
  await byTag(root, "button").find((node) => node.className === "primary").click();
  await settle();
  return { root, first };
}

test("Undo these: its result starts from the score after the first run", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const { root, first } = await disableThenUndo(doc, [
      { rev: 6, scores: { global: 82, application: 71 } },
      { rev: 7, scores: { global: 80, application: 70 } },
    ], feed);
    assert.equal(feed.messages[1].action, "undo");
    feed.emit({ type: "started", bulk_id: "c".repeat(32), total: 1 });
    feed.emit({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "2" });
    feed.emit({ type: "done", bulk_id: "c".repeat(32), ok: 1, skipped: 0, not_run: 0, stopped: null, rev: 7 });
    await settle();
    assert.match(root.textContent, /Score now 80 \(was 82\) · application 70/);
    await buttonOf(root, EN.panel_close).click();
    await first.running;
  });
});

test("Undo these: Stop during the undo settles from the rev after the first run", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    // The rev stays 6 (the first run's): the undo's element in hand is not in the log and no newer result came.
    const { root, first } = await disableThenUndo(doc, [{ rev: 6, scores: { global: 82, application: 71 } }], feed);
    feed.emit({ type: "started", bulk_id: "c".repeat(32), total: 1 });
    await buttonOf(root, EN.panel_bulk_stop).click();
    await new Promise((resolve) => setTimeout(resolve, 80));
    await settle();
    assert.deepEqual(byClass(root, "st").map((node) => node.textContent), [EN.panel_bulk_status_unknown]);
    await buttonOf(root, EN.panel_close).click();
    await first.running;
  });
});

test("Stop before the run reported its start: the first element is unknown and stays selected", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const finished = mock.fn();
    const ctx = { ...routedCtx(disablePreview()), subscribe: feed.subscribe };
    const running = Bulk.runBulk(ctx, { action: "disable", targets: ["sensor.one", "sensor.two", "sensor.three"],
      onFinished: finished });
    await settle();
    const root = openDialogRoot(doc);
    await byTag(root, "button").find((node) => node.className === "primary").click();
    await settle();
    await buttonOf(root, EN.panel_bulk_stop).click(); // no `started` reached the panel
    await settle();
    assert.equal(feed.unsubscribed, 1);
    assert.deepEqual(byClass(root, "st").map((node) => node.textContent),
      [EN.panel_bulk_status_unknown, EN.panel_bulk_status_not_run, EN.panel_bulk_status_not_run]);
    assert.match(root.textContent, /Stopped: 2 not run, nothing changed for them\./);
    assert.deepEqual(Bulk.remainingTargets(finished.mock.calls[0].arguments[0]),
      ["sensor.one", "sensor.two", "sensor.three"]);
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

test("a refusal with a code without its own text reads as the general error, never a raw key", async () => {
  await withDom(async (doc) => {
    for (const [code, text] of [["unknown_error", EN.panel_error_error], ["busy", EN.panel_error_busy]]) {
      const ctx = { ...routedCtx(disablePreview(["sensor.one"])),
        subscribe: mock.fn(async () => Promise.reject(Object.assign(new Error("refused"), { code }))) };
      const { running, root } = await startRun(doc, ctx, "disable", 1);
      await settle();
      assert.ok(root.textContent.includes(text), root.textContent);
      assert.doesNotMatch(root.textContent, /panel_error_/);
      await buttonOf(root, EN.panel_close).click();
      await running;
    }
  });
});

test("a bulk Delete with nothing eligible shows the nothing text and the skipped rows, and closes", async () => {
  await withDom(async (doc) => {
    const ids = ["sensor.one", "sensor.two", "sensor.three"];
    const preview = bulkPreview("delete_entity", {
      skipped: ids.map((id) => ({ entity_id: id, name: id, code: "not_removable", reason: null })),
    });
    const ctx = { ...routedCtx(preview), subscribe: mock.fn() };
    const running = Bulk.runBulk(ctx, { action: "delete_entity", targets: ids });
    await settle();
    const root = openDialogRoot(doc);
    assert.equal(byTag(root, "h2")[0].textContent, EN.panel_bulk_action_delete);
    assert.match(root.textContent, /Nothing in the selection can be changed right now\./);
    assert.match(root.textContent, /Skipped \(3\)/);
    const rows = byTag(root, "li");
    assert.equal(rows.length, 3);
    for (const row of rows) assert.ok(row.textContent.includes(EN.panel_error_not_removable), row.textContent);
    await buttonOf(root, EN.panel_close).click();
    assert.equal(await running, null);
    assert.equal(openDialogRoot(doc), null);
    assert.equal(ctx.subscribe.mock.callCount(), 0);
  });
});
