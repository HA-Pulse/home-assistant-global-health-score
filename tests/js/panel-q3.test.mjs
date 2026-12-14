// node --test: package Q3 (4-5): after an action the panel waits for the snapshot read (SnapshotSource.refresh
// resolves once its read has ended), so the dialog and the row button never race the new result, and a failed read
// is said in the dialog with the panel's error text.
import assert from "node:assert/strict";
import { test } from "node:test";

import { COMMANDS, runAction, zombieActions } from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { openDeleteDialog } from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { SNAPSHOT, SnapshotSource } from "../../custom_components/haghs/panel/frontend/ws.js";
import { all, button, byTag, fakeDocument, preview, settle } from "./actions-support.mjs";

const ITEM = { entity_id: "sensor.garage_door_battery", name: "Garage door battery" };
const ON = { ignore: true, disable: true, delete_entity: true };
const asked = (action) => ({ ok: false, code: "confirm_required", preview: preview(action) });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

// A ctx as the shell builds it; `refresh` is what the test hands in (a pending read, a failure).
function context(answers, refresh) {
  const calls = [];
  return {
    calls,
    hass: { themes: { darkMode: false } },
    snapshot: { actions_enabled: ON },
    t: (key, values) => format(EN, key, values),
    refresh,
    call: async (type, params) => {
      calls.push({ type, params });
      return answers[`${type} ${params.confirm}`];
    },
  };
}

const DISABLE_ANSWERS = {
  [`${COMMANDS.disable} false`]: asked("disable"),
  [`${COMMANDS.disable} true`]: { ok: true, log_id: "q1", rev: 9 },
};

// --- SnapshotSource.refresh ------------------------------------------------------------------------------------

function fakeHass(answer) {
  const calls = [];
  const hass = {
    connection: {
      subscribeMessage: () => Promise.resolve(() => {}),
      addEventListener() {},
      removeEventListener() {},
    },
    calls,
    callWS(message) {
      calls.push(message);
      return answer(calls.length);
    },
  };
  return hass;
}

test("refresh resolves once its read has ended: null with the new snapshot, the error when the read failed",
  async () => {
    const reads = [deferred(), deferred()];
    const hass = fakeHass((number) => reads[number - 1].promise);
    const source = new SnapshotSource();
    source.connect(hass, "e1");
    let done = false;
    const refreshed = source.refresh().then((value) => {
      done = true;
      return value;
    });
    assert.ok(refreshed instanceof Promise);
    await settle();
    assert.equal(done, false); // the read still runs
    reads[0].resolve({ rev: 4 });
    assert.equal(await refreshed, null);
    assert.deepEqual(source.state.snapshot, { rev: 4 });
    assert.deepEqual(hass.calls, [{ type: SNAPSHOT, entry_id: "e1" }]);

    const failing = source.refresh();
    reads[1].reject({ code: "busy", message: "x" });
    assert.deepEqual(await failing, { code: "busy", message: null });
    assert.equal(source.state.status, "error");
  });

test("refresh while a read runs waits for the one more read after it (the running one may be older)", async () => {
  const reads = [deferred(), deferred()];
  const hass = fakeHass((number) => reads[number - 1].promise);
  const source = new SnapshotSource();
  source.connect(hass, "e1");
  void source.refresh(); // a read already runs (e.g. after an event)
  let done = false;
  const waiting = source.refresh().then((value) => {
    done = true;
    return value;
  });
  reads[0].resolve({ rev: 1 });
  await settle();
  assert.equal(done, false);
  assert.equal(hass.calls.length, 2);
  reads[1].resolve({ rev: 2 });
  assert.equal(await waiting, null);
  assert.deepEqual(source.state.snapshot, { rev: 2 });
});

// --- The reversible actions (row-actions.js) -------------------------------------------------------------------

test("the dialog stays on 'working' and the row button off until the snapshot after the action is read", async () => {
  const doc = fakeDocument();
  const read = deferred();
  let refreshed = 0;
  // b4: the row's one button is Ignore (Disable sits in the ⋯ menu).
  const ctx = context({
    [`${COMMANDS.ignore} false`]: asked("ignore"),
    [`${COMMANDS.ignore} true`]: { ok: true, log_id: "q1", rev: 9 },
  }, () => {
    refreshed += 1;
    return read.promise;
  });
  const [ignore] = zombieActions(ITEM, ctx, { doc });
  await ignore.click();
  await settle();
  const confirm = button(doc.body, "Ignore");
  void confirm.click();
  await settle();
  assert.equal(refreshed, 1);
  assert.equal(doc.body.children.length, 1); // still open while the read runs
  assert.equal(confirm.textContent, EN.panel_dialog_working);
  assert.equal(ignore.disabled, true);
  read.resolve(null);
  await settle();
  assert.equal(doc.body.children.length, 0);
  assert.equal(ignore.disabled, false);
});

test("runAction resolves only after the refresh", async () => {
  const doc = fakeDocument();
  const read = deferred();
  const ctx = context(DISABLE_ANSWERS, () => read.promise);
  let result;
  const running = runAction(ctx, "disable", { entity_id: ITEM.entity_id }, { doc }).then((value) => {
    result = value;
  });
  await settle();
  void button(doc.body, "Disable").click();
  await settle();
  assert.equal(result, undefined);
  read.resolve(null);
  await running;
  assert.deepEqual(result, { ok: true, log_id: "q1", rev: 9 });
});

for (const [name, refresh, detail] of [
  ["resolves with the error", () => Promise.resolve({ code: "not_loaded", message: null }), EN.panel_error_not_loaded],
  ["throws", () => Promise.reject(new Error("socket closed")), EN.panel_error_error],
]) {
  test(`a refresh that ${name} after a done action is said in the dialog, with Close`, async () => {
    const doc = fakeDocument();
    const ctx = context(DISABLE_ANSWERS, refresh);
    const running = runAction(ctx, "disable", { entity_id: ITEM.entity_id }, { doc });
    await settle();
    await button(doc.body, "Disable").click();
    await settle();
    const texts = byTag(doc.body, "p").filter((item) => item.className !== "error").map((item) => item.textContent);
    assert.deepEqual(texts, [`${EN.panel_action_refresh_failed} ${detail}`]);
    await button(doc.body, "Close").click();
    assert.deepEqual(await running, { ok: true, log_id: "q1", rev: 9 });
  });
}

test("an Enable whose refresh failed keeps its reload note first", async () => {
  const doc = fakeDocument();
  const ctx = context({
    [`${COMMANDS.enable} false`]: asked("enable"),
    [`${COMMANDS.enable} true`]: { ok: true, log_id: "q2", rev: 3, reload_after_s: 30 },
  }, () => Promise.resolve({ code: "busy", message: null }));
  const running = runAction(ctx, "enable", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  await button(doc.body, "Enable").click();
  await settle();
  const texts = byTag(doc.body, "p").filter((item) => item.className !== "error").map((item) => item.textContent);
  assert.deepEqual(texts, [[
    format(EN, "panel_enable_done_reload", { seconds: 30 }), EN.panel_action_refresh_failed, EN.panel_error_busy,
  ].join(" ")]);
  await button(doc.body, "Close").click();
  await running;
});

// --- Delete (row-actions-irreversible.js) ----------------------------------------------------------------------

const DELETE_PREVIEW = {
  action: "delete_entity", target: "sensor.old_plug_power", count: 1, expected: "e".repeat(64), confirm: "delete",
  items: [{ kind: "entity", entity_id: "sensor.old_plug_power", disabled: false, zombie: true, reason: null }],
  unlinked: [],
};

// P7's dialog uses replaceChildren, which the shared tiny DOM lacks: added here for this file only.
function withReplaceChildren(doc) {
  const proto = Object.getPrototypeOf(doc.createElement("div"));
  proto.replaceChildren ??= function replaceChildren(...nodes) {
    this.children = [];
    this._text = "";
    this.append(...nodes);
  };
  return doc;
}

async function openDelete(refresh) {
  const doc = withReplaceChildren(fakeDocument());
  globalThis.document = doc;
  const ctx = {
    texts: EN,
    calls: [],
    refresh,
    call: async (type, params) => {
      ctx.calls.push({ type, params });
      return params.confirm ? { ok: true, log_id: "q3", rev: 5 } : { ok: false, confirm_required: true, preview: DELETE_PREVIEW };
    },
  };
  const handle = await openDeleteDialog({ entity_id: "sensor.old_plug_power", name: "Old plug" }, ctx, "delete_entity");
  const [box] = all(doc.body, (node) => node.tagName === "INPUT");
  box.checked = true;
  await box.dispatch("change");
  return { doc, ctx, handle };
}

test("Delete closes its dialog only once the snapshot after the delete is read", async () => {
  const original = globalThis.document;
  try {
    const read = deferred();
    const { doc, ctx, handle } = await openDelete(() => read.promise);
    void button(doc.body, EN.panel_dialog_delete_entity_button).click();
    await settle();
    assert.equal(ctx.calls.at(-1).params.confirm, "delete");
    assert.equal(handle.closed, false);
    assert.equal(doc.body.children.length, 1);
    read.resolve(null);
    await settle();
    assert.equal(handle.closed, true);
    assert.equal(doc.body.children.length, 0);
  } finally {
    globalThis.document = original;
  }
});

test("Delete whose refresh failed says so with Close instead of closing", async () => {
  const original = globalThis.document;
  try {
    const { doc, handle } = await openDelete(() => Promise.resolve({ code: "not_loaded", message: null }));
    await button(doc.body, EN.panel_dialog_delete_entity_button).click();
    await settle();
    assert.equal(handle.closed, false);
    const errors = all(doc.body, (node) => node.tagName === "P" && node.className === "error");
    assert.deepEqual(errors.map((node) => node.textContent),
      [`${EN.panel_action_refresh_failed} ${EN.panel_error_not_loaded}`]);
    await button(doc.body, EN.panel_close).click();
    assert.equal(handle.closed, true);
  } finally {
    globalThis.document = original;
  }
});

test("a backup whose outcome arrived refreshes, and a failed read is said after the outcome", async () => {
  const original = globalThis.document;
  try {
    globalThis.document = withReplaceChildren(fakeDocument());
    let push = null;
    const ctx = {
      texts: EN,
      refresh: () => Promise.resolve({ code: "busy", message: null }),
      call: async () => ({ ok: true, log_id: "q4", rev: null }),
      hass: {
        entities: { "event.backup_automatic_backup": { platform: "backup" } },
        states: { "event.backup_automatic_backup": { state: "2026-12-10T10:00:00+00:00", attributes: {} } },
        connection: {
          subscribeMessage: (callback) => {
            push = callback;
            return Promise.resolve(() => {});
          },
        },
      },
    };
    const { openBackupDialog } = await import("../../custom_components/haghs/panel/frontend/row-actions-irreversible.js");
    const handle = openBackupDialog(ctx);
    await button(globalThis.document.body, EN.panel_action_backup).click();
    await settle();
    push({ a: { "event.backup_automatic_backup": { s: "2026-12-10T11:00:00+00:00", a: { event_type: "completed" } } } });
    await settle();
    const [result] = all(handle.body, (node) => node.tagName === "P" && node.className === "sub");
    assert.equal(result.textContent,
      `${EN.panel_backup_ok} ${EN.panel_action_refresh_failed} ${EN.panel_error_busy}`);
    handle.close();
  } finally {
    globalThis.document = original;
  }
});
