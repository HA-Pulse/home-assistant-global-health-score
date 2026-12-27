// node --test: package Q3, review of PR #293 (row-actions-irreversible.js): after a confirmed delete the dialog only
// says it works and never writes into a dialog closed meanwhile; a backup HA reported as failed gets the neutral
// refresh text; the refresh text never shows twice on a progress line.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  openBackupDialog, openDeleteDialog,
} from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, button, fakeDocument, settle } from "./actions-support.mjs";

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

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

async function withDocument(run) {
  const original = globalThis.document;
  globalThis.document = withReplaceChildren(fakeDocument());
  try {
    await run(globalThis.document);
  } finally {
    globalThis.document = original;
  }
}

const DELETE_PREVIEW = {
  action: "delete_entity", target: "sensor.old_plug_power", count: 1, expected: "e".repeat(64), confirm: "delete",
  items: [{ kind: "entity", entity_id: "sensor.old_plug_power", disabled: false, zombie: true, reason: null }],
  unlinked: [],
};

async function openDelete(refresh) {
  const ctx = {
    texts: EN,
    refresh,
    call: async (_type, params) => (params.confirm
      ? { ok: true, log_id: "r1", rev: 5 }
      : { ok: false, confirm_required: true, preview: DELETE_PREVIEW }),
  };
  const handle = await openDeleteDialog({ entity_id: "sensor.old_plug_power", name: "Old plug" }, ctx, "delete_entity");
  const [box] = all(document.body, (node) => node.tagName === "INPUT");
  box.checked = true;
  await box.dispatch("change");
  return handle;
}

test("after a confirmed delete the dialog offers no Cancel, only a disabled 'Working…', until the read ends", async () => {
  await withDocument(async (doc) => {
    const read = deferred();
    const handle = await openDelete(() => read.promise);
    void button(doc.body, EN.panel_dialog_delete_entity_button).click();
    await settle();
    assert.deepEqual(handle.buttons.children.map((node) => [node.textContent, node.disabled]),
      [[EN.panel_dialog_working, true]]);
    read.resolve(null);
    await settle();
    assert.equal(handle.closed, true);
  });
});

test("a delete dialog closed while the read runs is left alone when the read fails", async () => {
  await withDocument(async (doc) => {
    const read = deferred();
    const handle = await openDelete(() => read.promise);
    void button(doc.body, EN.panel_dialog_delete_entity_button).click();
    await settle();
    let closes = 0;
    handle.onClose.push(() => {
      closes += 1;
    });
    handle.close(); // Escape
    const body = handle.body.textContent;
    read.resolve({ code: "busy", message: null });
    await settle();
    assert.equal(closes, 1);
    assert.equal(handle.body.textContent, body);
    assert.ok(!all(handle.body, (node) => node.className === "error").length);
  });
});

function backupContext(refresh) {
  let push = null;
  const ctx = {
    texts: EN,
    refresh,
    call: async () => ({ ok: true, log_id: "r2", rev: null }),
    hass: {
      entities: { "event.backup_automatic_backup": { platform: "backup" } },
      states: { "event.backup_automatic_backup": { state: "2026-12-12T10:00:00+00:00", attributes: {} } },
      connection: {
        subscribeMessage: (callback) => {
          push = callback;
          return Promise.resolve(() => {});
        },
      },
    },
  };
  return { ctx, push: (message) => push(message) };
}

const event = (when, type) => ({ a: { "event.backup_automatic_backup": { s: when, a: { event_type: type } } } });

test("a backup HA reported as failed gets the neutral refresh text, no 'Done'", async () => {
  await withDocument(async (doc) => {
    const { ctx, push } = backupContext(() => Promise.resolve({ code: "busy", message: null }));
    const handle = openBackupDialog(ctx);
    await button(doc.body, EN.panel_action_backup).click();
    await settle();
    push(event("2026-12-12T11:00:00+00:00", "failed"));
    await settle();
    const [result] = all(handle.body, (node) => node.tagName === "P" && node.className === "error");
    assert.equal(result.textContent, `${EN.panel_backup_failed} ${EN.panel_refresh_failed} ${EN.panel_error_busy}`);
    handle.close();
  });
});

test("two state changes while the read runs show the refresh text once", async () => {
  await withDocument(async (doc) => {
    const reads = [];
    const { ctx, push } = backupContext(() => {
      const read = deferred();
      reads.push(read);
      return read.promise;
    });
    const handle = openBackupDialog(ctx);
    await button(doc.body, EN.panel_action_backup).click();
    await settle();
    push(event("2026-12-12T11:00:00+00:00", "completed"));
    push({ c: { "event.backup_automatic_backup": { "+": { a: { friendly_name: "Backup" } } } } });
    await settle();
    for (const read of reads) read.resolve({ code: "busy", message: null });
    await settle();
    const [result] = all(handle.body, (node) => node.tagName === "P" && node.className === "sub");
    assert.equal(result.textContent, `${EN.panel_backup_ok} ${EN.panel_action_refresh_failed} ${EN.panel_error_busy}`);
    handle.close();
  });
});
