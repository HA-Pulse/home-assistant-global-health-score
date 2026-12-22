// node --test: package Q2 of v2.6.0b3 in the irreversible row hooks (row-actions-irreversible.js): the "More" menu
// without the row's own Disable (S4), the Core update's own tick (7-1), "Disable instead" through P4's Disable dialog
// (7-2), and the install progress that ends once (7-7) and never hangs on "starting" (7-9).
import assert from "node:assert/strict";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { COMMANDS } from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, button, byTag, preview, settle } from "./actions-support.mjs";
import {
  CORE_UPDATE as UPDATE, answerContext, deletePreview as deleteAnswer, entityFeed, manualTimers, updatePreview,
  withDocument, zombie,
} from "./panel-q2-fixtures.mjs";

const ON = { delete_entity: true, delete_device: true, install_update: true, start_backup: true, disable: true };

// A hook ctx with every action on (the table of panel-q2-fixtures.mjs).
const context = (answers, extra = {}) => answerContext(answers, ON, extra);

// --- S4 -----------------------------------------------------------------------------------------------------------

test("S4 (b4): the ⋯ menu lists Disable first, then the deletes, then Open in Home Assistant", async () => {
  await withDocument(async () => {
    const ctx = context({});
    const [wrap] = P7.zombieMoreMenu(zombie(), ctx);
    const more = byTag(wrap, "BUTTON")[0];
    await more.click();
    const items = all(wrap, (node) => node.attributes?.role === "menuitem").map((node) => node.textContent);
    // b5 (Z-20261214-14): then the entity ID ("Copy entity ID"), which left the row.
    assert.deepEqual(items, [EN.panel_action_disable, EN.panel_action_delete_entity, EN.panel_action_delete_device,
      EN.panel_fix_open, `${EN.panel_action_copy_id}${zombie().entity_id}`]);
  });
});

test("S4 (b4): a zombie with nothing to delete still gets ⋯ with Disable and Open in Home Assistant", async () => {
  await withDocument(async () => {
    const ctx = context({});
    const nothing = zombie({ removable: false, removable_reason: "reason_unknown", device_id: null });
    const [plain] = P7.zombieMoreMenu(nothing, ctx);
    await byTag(plain, "BUTTON")[0].click();
    assert.deepEqual(all(plain, (node) => node.attributes?.role === "menuitem").map((node) => node.textContent),
      [EN.panel_action_disable, EN.panel_fix_open, `${EN.panel_action_copy_id}${nothing.entity_id}`]); // b5: + the ID
    // A delete HA does not allow still shows, greyed out with its reason.
    const [wrap] = P7.zombieMoreMenu(zombie({ removable: false, removable_reason: "still_provided", device_id: null }),
      ctx);
    await byTag(wrap, "BUTTON")[0].click();
    const items = all(wrap, (node) => node.attributes?.role === "menuitem");
    assert.equal(items.length, 4); // b5 (Z-20261214-14): Disable, the greyed delete, Open, Copy entity ID
    assert.deepEqual(items.map((node) => node.disabled), [false, true, false, false]);
    assert.ok(items[1].textContent.startsWith(EN.panel_action_delete_entity));
    // Without an entity there is nothing to act on: no ⋯.
    assert.deepEqual(P7.zombieMoreMenu({}, ctx), []);
  });
});

test("S4 (b4): moreEntries is menuEntries and Open in Home Assistant", () => {
  for (const item of [zombie(), zombie({ device_id: null }), zombie({ removable: false, removable_reason: "still_provided" })]) {
    const snapshot = { actions_enabled: ON };
    assert.deepEqual(P7.moreEntries(item, snapshot), [...P7.menuEntries(item, snapshot), { key: "open", enabled: true }]);
  }
});

// --- 7-2 ----------------------------------------------------------------------------------------------------------

test("7-2: Disable instead opens P4's Disable dialog and runs haghs/action/disable (an action-log entry), not HA's settings", async () => {
  await withDocument(async (doc) => {
    const deletePreview = deleteAnswer();
    const ctx = context({
      "haghs/action/delete_entity none": { ok: false, confirm_required: true, preview: deletePreview },
      [`${COMMANDS.disable} false`]: { ok: false, code: "confirm_required", preview: preview("disable", {
        entity_id: "switch.old_plug", name: "Old plug" }) },
      [`${COMMANDS.disable} true`]: { ok: true, log_id: "a1", rev: 9 },
    });
    await P7.openDeleteDialog(zombie(), ctx, "delete_entity", null);
    await button(doc.body, EN.panel_action_disable_instead).click();
    await settle();
    assert.deepEqual(doc.events, [], "no hass-more-info to Home Assistant's entity settings");
    assert.deepEqual(ctx.calls.slice(1), [
      { type: COMMANDS.disable, params: { entity_id: "switch.old_plug", confirm: false } },
    ]);
    // P4's dialog with its confirm button: one confirmed call and a refresh.
    await button(doc.body, EN.panel_action_disable).click();
    await settle();
    assert.deepEqual(ctx.calls.at(-1), { type: COMMANDS.disable, params: { entity_id: "switch.old_plug", confirm: true } });
    assert.equal(ctx.refreshed, 1);
  });
});

// --- 7-1 ----------------------------------------------------------------------------------------------------------

test("7-1: a Core update has its own tick; Install stays off until it is ticked, then sends the Core token", async () => {
  await withDocument(async () => {
    const ctx = context({
      "haghs/action/install_update none": { ok: false, confirm_required: true, preview: updatePreview() },
      "haghs/action/install_update core": { ok: true, log_id: "l1", rev: 3, result: "pending" },
    });
    const handle = await P7.openUpdateDialog(UPDATE, ctx);
    const boxes = byTag(handle.host, "INPUT");
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].parent.textContent, EN.panel_dialog_update_core_ack);
    const install = button(handle.host, EN.panel_dialog_update_button);
    assert.equal(install.disabled, true);
    await install.click(); // off: nothing is sent
    assert.equal(ctx.calls.length, 1);
    boxes[0].checked = true;
    await boxes[0].dispatch("change");
    assert.equal(install.disabled, false);
    await install.click();
    assert.equal(ctx.calls.length, 2);
    assert.equal(ctx.calls[1].params.confirm, "core");
    handle.close();
  });
});

test("7-1: an untick turns Install off again; other updates have no such tick", async () => {
  await withDocument(async () => {
    const core = context({ "haghs/action/install_update none": { ok: false, confirm_required: true, preview: updatePreview() } });
    const handle = await P7.openUpdateDialog(UPDATE, core);
    const [box] = byTag(handle.host, "INPUT");
    const install = button(handle.host, EN.panel_dialog_update_button);
    box.checked = true;
    await box.dispatch("change");
    box.checked = false;
    await box.dispatch("change");
    assert.equal(install.disabled, true);
    handle.close();

    const other = { entity_id: "update.zigbee_firmware", title: "Zigbee", latest: "1.3.0" };
    const plain = context({ "haghs/action/install_update none": { ok: false, confirm_required: true,
      preview: updatePreview({ core: false, confirm: true, target: other.entity_id, latest: "1.3.0" }) } });
    const second = await P7.openUpdateDialog(other, plain);
    assert.deepEqual(byTag(second.host, "INPUT"), []);
    assert.equal(button(second.host, EN.panel_dialog_update_button).disabled, false);
    second.close();
  });
});

test("7-1: installReady: installable, and for Core only with the tick", () => {
  assert.equal(P7.installReady({ installable: true, core: false }, false), true);
  assert.equal(P7.installReady({ installable: true, core: true }, false), false);
  assert.equal(P7.installReady({ installable: true, core: true }, true), true);
  assert.equal(P7.installReady({ installable: false, core: true }, true), false);
  assert.equal(P7.installReady(null, true), false);
});

// --- 7-7 and 7-9 --------------------------------------------------------------------------------------------------

// An install dialog after Install was clicked, with the entity messages the test sends by hand.
async function installing(doc, ctxExtra = {}) {
  const feed = entityFeed();
  const target = "update.zigbee_firmware";
  const ctx = context({
    "haghs/action/install_update none": { ok: false, confirm_required: true,
      preview: updatePreview({ core: false, confirm: true, target, latest: "1.3.0", installed: "1.2.0" }) },
    "haghs/action/install_update true": { ok: true, log_id: "l1", rev: 3, result: "pending" },
  }, {
    hass: { themes: { darkMode: false }, connection: feed.connection },
    ...ctxExtra,
  });
  const handle = await P7.openUpdateDialog({ entity_id: target, title: "Zigbee", latest: "1.3.0" }, ctx);
  await button(handle.host, EN.panel_dialog_update_button).click();
  await settle();
  const line = () => all(handle.host, (node) => node.tagName === "P" && node.className === "sub").at(-1).textContent;
  return {
    ctx, handle, line, target,
    send: async (message) => {
      feed.send(message);
      await settle();
    },
    get unsubscribed() {
      return feed.unsubscribed;
    },
  };
}

test("7-7: after 'done' the dialog refreshes once and stops watching; an ended install before its version is no 'unknown'", async () => {
  await withDocument(async (doc) => {
    const run = await installing(doc);
    const id = run.target;
    await run.send({ a: { [id]: { s: "on", a: { in_progress: true, installed_version: "1.2.0" } } } });
    assert.equal(run.line(), EN.panel_dialog_update_started);
    // HA reports the end of the install first, the new version a moment later.
    await run.send({ c: { [id]: { "+": { a: { in_progress: false } } } } });
    assert.ok(!run.line().includes(EN.panel_result_unknown), run.line());
    await run.send({ c: { [id]: { "+": { s: "off", a: { installed_version: "1.3.0" } } } } });
    assert.equal(run.line(), P7.tr({ texts: EN }, "panel_dialog_update_done", { version: "1.3.0" }));
    await run.send({ c: { [id]: { "+": { a: { skipped_version: null } } } } });
    await run.send({ c: { [id]: { "+": { a: { release_summary: "x" } } } } });
    assert.equal(run.ctx.refreshed, 1);
    assert.equal(run.unsubscribed, 1);
    run.handle.close();
  });
});

test("the install says that it runs from the tap on, not only once Home Assistant confirmed the start", async () => {
  await withDocument(async (doc) => {
    const run = await installing(doc);
    run.handle.close();
    let answer;
    const ctx = { ...run.ctx, call: (type, params) => (params.confirm
      ? new Promise((resolve, reject) => { answer = reject; }) : run.ctx.call(type, params)) };
    const handle = await P7.openUpdateDialog({ entity_id: run.target, title: "Zigbee", latest: "1.3.0" }, ctx);
    void button(handle.host, EN.panel_dialog_update_button).click();
    await settle();
    const text = () => all(handle.host, (node) => node.tagName === "P").map((node) => node.textContent).join("|");
    assert.ok(text().includes(EN.panel_dialog_update_started), text());
    answer({ code: "error" });
    await settle();
    assert.ok(!text().includes(EN.panel_dialog_update_started), text());
    assert.ok(text().includes(EN.panel_error_error), text());
    handle.close();
  });
});

const at = (attributes, state = "on") => ({ state, attributes });

test("7-9: an install that ended before the first message never stays on 'starting': unknown after the grace", () => {
  const timers = manualTimers();
  const shown = [];
  const follower = P7.installFollower("2", {
    show: (phase, percent) => shown.push([phase, percent]), finish: () => shown.push(["finish"]), ...timers,
  });
  // The server answered `pending` (HA started the install); the first state is already the end, without the version.
  follower.update(at({ in_progress: false, installed_version: "1" }));
  assert.deepEqual(shown, []);
  assert.deepEqual([...timers.pending.values()].map((timer) => timer.ms), [P7.UNKNOWN_GRACE_MS]);
  assert.equal(P7.UNKNOWN_GRACE_MS, 60_000);
  follower.update(at({ in_progress: false, installed_version: "1" })); // no second timer
  assert.equal(timers.pending.size, 1);
  timers.fire();
  assert.deepEqual(shown, [["unknown", null]]);
  // The version may still show: then done, once.
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  assert.deepEqual(shown, [["unknown", null], ["done", 100], ["finish"]]);
});

test("7-9: a fast install that is done at the first message is done; gone or unavailable is still running", () => {
  const timers = manualTimers();
  const shown = [];
  const follower = P7.installFollower("2", { show: (phase, percent) => shown.push([phase, percent]), ...timers });
  follower.update(null);
  follower.update(at({}, "unavailable"));
  assert.deepEqual(shown, [["running", null], ["running", null]]);
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  assert.deepEqual(shown.at(-1), ["done", 100]);
  assert.equal(timers.pending.size, 0);
});

test("7-7: the grace ends with the new version or new progress, and a closed dialog shows nothing more", () => {
  const timers = manualTimers();
  const shown = [];
  const follower = P7.installFollower("2", { show: (phase, percent) => shown.push([phase, percent]), ...timers });
  follower.update(at({ in_progress: false, installed_version: "1" }));
  follower.update(at({ in_progress: 40, installed_version: "1" }));
  assert.equal(timers.pending.size, 0);
  assert.deepEqual(shown, [["running", 40]]);
  follower.update(at({ in_progress: false, installed_version: "1" }));
  follower.stop();
  assert.equal(timers.pending.size, 0);
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  assert.deepEqual(shown, [["running", 40]]);
});
