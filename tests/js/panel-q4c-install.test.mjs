// node --test: Q4c installs from the updates page. Each Install opens P7's own dialog (its preview from
// `haghs/action/install_update`, the backup choice, the follow) and only one install runs at a time: while the dialog
// is open, or Home Assistant reports an install running, every Install button waits and says why.
import assert from "node:assert/strict";
import { test } from "node:test";

import { installKey, runningInstall, updatesModel } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { openInstall, redrawKey, render } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byTag, find, withDom } from "./panel-q8-fixtures.mjs";
import { updatePreview } from "./panel-q2-fixtures.mjs";

const UPDATES = [update("update.a"), update("update.b"), update("update.c")];
// The Install buttons (b4, U2: each row also has its ⋯ menu button).
const buttons = (page) => byTag(page, "button").filter((button) => button.dataset.focusKey?.startsWith("install-"));

function answering(ctx) {
  ctx.call.mock.mockImplementation(async (type, params) => {
    assert.equal(type, "haghs/action/install_update");
    return {
      ok: false, confirm_required: true,
      preview: updatePreview({ target: params.entity_id, core: false, confirm: true, installed: "1.0", latest: "1.1" }),
    };
  });
}

test("Install opens P7's dialog with its preview; meanwhile the other buttons wait and say why", async () => {
  await loadP7();
  await withDom(async (doc) => {
    const ctx = listCtx(q4cSnapshot({ updates: UPDATES }));
    answering(ctx);
    let page = render(ctx);
    await buttons(page)[1].click();
    await settle();
    // P7's dialog: the preview call without confirm (nothing installs yet), drawn in its own shadow root.
    assert.deepEqual(ctx.call.mock.calls.map((call) => call.arguments), [
      ["haghs/action/install_update", { entity_id: "update.b", version: "1.1" }],
    ]);
    const host = find(doc.body, (node) => node.className === "haghs-irreversible-dialog")[0];
    assert.ok(host, "P7's install dialog is open");
    assert.ok(find(host, (node) => node.tagName === "BUTTON" && node.textContent === EN.panel_dialog_update_button).length);
    assert.equal(ctx.state.open, "update.b");
    page = render(ctx);
    assert.deepEqual(buttons(page).map((button) => [button.disabled, button.title]), [
      [true, EN.panel_updates_busy], [true, EN.panel_updates_busy], [true, EN.panel_updates_busy],
    ]);
    // The dialog itself shows what runs; the page does not say it as well.
    assert.ok(!page.textContent.includes(EN.panel_updates_busy));
    // A second open while one is open does nothing.
    assert.equal(openInstall(ctx, ctx.state, null, UPDATES[0]), null);
    // Closing the dialog frees the buttons again (the page draws anew).
    const redraws = ctx.redraw.mock.callCount();
    const dialog = find(host, (node) => node.tagName === "DIALOG")[0];
    await dialog.dispatch("close");
    assert.equal(ctx.state.open, null);
    assert.ok(ctx.redraw.mock.callCount() > redraws);
    page = render(ctx);
    assert.deepEqual(buttons(page).map((button) => button.disabled), [false, false, false]);
    assert.ok(!page.textContent.includes(EN.panel_updates_busy));
  });
});

test("an install Home Assistant reports running keeps every Install waiting, also after the dialog closed", async () => {
  await loadP7();
  await withDom(async () => {
    const snapshot = q4cSnapshot({ updates: UPDATES });
    const running = { "update.c": { state: "on", attributes: { in_progress: true } } };
    assert.equal(runningInstall(snapshot, running), "update.c");
    assert.equal(runningInstall(snapshot, { "update.c": { attributes: { in_progress: 40 } } }), "update.c");
    assert.equal(runningInstall(snapshot, { "update.c": { attributes: { in_progress: false } } }), null);
    assert.equal(updatesModel(snapshot, running, null).busy, "update.c");
    assert.equal(updatesModel(snapshot, {}, "update.a").busy, "update.a");
    const page = render(listCtx(snapshot, { states: running }));
    assert.deepEqual(buttons(page).map((button) => button.disabled), [true, true, true]);
  });
});

test("the shell redraws the updates page when an update entity starts or stops installing", () => {
  const snapshot = q4cSnapshot({ updates: UPDATES });
  const idle = redrawKey({ states: {} }, snapshot);
  const busy = redrawKey({ states: { "update.a": { attributes: { in_progress: true } } } }, snapshot);
  assert.notEqual(idle, busy);
  assert.equal(idle, installKey(snapshot, { "update.a": { attributes: { in_progress: false } } }));
  assert.equal(redrawKey(undefined, null), "");
});

test("a dialog that fails to open frees the buttons again", async () => {
  await withDom(async () => {
    const ctx = listCtx(q4cSnapshot({ updates: UPDATES }));
    const broken = { openUpdateDialog: () => Promise.reject(new Error("no dialog")) };
    await openInstall(ctx, ctx.state, broken, UPDATES[0]);
    assert.equal(ctx.state.open, null);
    const closed = { openUpdateDialog: async () => ({ closed: true, onClose: [] }) };
    await openInstall(ctx, ctx.state, closed, UPDATES[0]);
    assert.equal(ctx.state.open, null);
  });
});
