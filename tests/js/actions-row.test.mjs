// node --test: the row hooks the zombie and Excluded pages call (row-actions.js): which buttons a row gets, and one
// action from click to result (preview without confirm, dialog, confirmed call, refresh), with a fake connection.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  COMMANDS, exclusionActions, runAction, zombieActions,
} from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { all, button, byTag, fakeDocument, preview, settle } from "./actions-support.mjs";

const ALL_ON = {
  recalculate: true, ignore: true, unignore: true, disable: true, enable: true, delete_entity: false,
  delete_device: false, install_update: false, start_backup: false,
};
const ITEM = { entity_id: "sensor.garage_door_battery", name: "Garage door battery" };
const HAGHS_IGNORE = { label_id: "haghs_ignore", name: "haghs_ignore" };

// A ctx as the shell builds it; `answers` maps "type confirm" to a result or an error ({error}).
function context(answers = {}, enabled = ALL_ON) {
  const calls = [];
  let refreshed = 0;
  return {
    calls,
    get refreshed() {
      return refreshed;
    },
    hass: { themes: { darkMode: false } },
    snapshot: { actions_enabled: enabled },
    t: (key, values) => format(EN, key, values),
    refresh: () => {
      refreshed += 1;
    },
    call: async (type, params) => {
      calls.push({ type, params });
      const answer = answers[`${type} ${params.confirm}`];
      if (answer?.error) throw answer.error;
      return answer;
    },
  };
}

const asked = (action, fields) => ({ ok: false, code: "confirm_required", preview: preview(action, fields) });

test("a zombie row gets Ignore as its one button while Python offers it (b4: Disable sits in the row's ⋯ menu)", () => {
  const doc = fakeDocument();
  const nodes = zombieActions(ITEM, context(), { doc });
  assert.deepEqual(nodes.map((item) => item.textContent), ["Ignore"]);
  assert.deepEqual(nodes.map((item) => item.className), ["btn small"]);
  assert.deepEqual(zombieActions(ITEM, context({}, { ...ALL_ON, disable: false }), { doc })
    .map((item) => item.textContent), ["Ignore"]);
  assert.deepEqual(zombieActions(ITEM, context({}, { ...ALL_ON, ignore: false }), { doc }), []);
  assert.deepEqual(zombieActions(ITEM, context({}, {}), { doc }), []);
  assert.deepEqual(zombieActions(ITEM, { snapshot: null }, { doc }), []);
  assert.deepEqual(zombieActions({}, context(), { doc }), []);
});

test("an Excluded row gets its undo only for exactly one entity", () => {
  const doc = fakeDocument();
  const row = (undo, more = {}) => ({ entity_id: ITEM.entity_id, entity_ids: [ITEM.entity_id], undo, ...more });
  const labels = exclusionActions(row({ kind: "remove_label", label_id: "haghs_ignore" }), context(), { doc });
  assert.deepEqual(labels.map((item) => item.textContent), ["Count again"]);
  const disabled = exclusionActions(row({ kind: "enable_entity" }), context(), { doc });
  assert.deepEqual(disabled.map((item) => item.textContent), ["Enable"]);
  for (const undo of [
    { kind: "link", path: "/config/devices/device/x" },
    { kind: "options", key: "ignore_patterns" },
    { kind: "none", reason: "core" },
    { kind: "remove_label", label_id: null },
  ]) {
    assert.deepEqual(exclusionActions(row(undo), context(), { doc }), [], undo.kind);
  }
  const device = row({ kind: "enable_entity" }, { entity_id: null, entity_ids: ["a.b", "a.c"] });
  assert.deepEqual(exclusionActions(device, context(), { doc }), []);
  assert.deepEqual(exclusionActions(row({ kind: "enable_entity" }), context({}, { ...ALL_ON, enable: false }),
    { doc }), []);
});

test("disable: preview without confirm, the dialog, then one confirmed call and a refresh", async () => {
  const doc = fakeDocument();
  const ctx = context({
    [`${COMMANDS.disable} false`]: asked("disable"),
    [`${COMMANDS.disable} true`]: { ok: true, log_id: "a1", rev: 8 },
  });
  const running = runAction(ctx, "disable", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  assert.deepEqual(ctx.calls, [{ type: "haghs/action/disable", params: { entity_id: ITEM.entity_id, confirm: false } }]);
  assert.equal(byTag(doc.body, "h2")[0].textContent, "Disable \"Garage door battery\"?");
  await button(doc.body, "Disable").click();
  assert.deepEqual(await running, { ok: true, log_id: "a1", rev: 8 });
  assert.deepEqual(ctx.calls[1], { type: "haghs/action/disable", params: { entity_id: ITEM.entity_id, confirm: true } });
  assert.equal(ctx.refreshed, 1);
  assert.equal(doc.body.children.length, 0);
});

test("cancel writes nothing", async () => {
  const doc = fakeDocument();
  const ctx = context({ [`${COMMANDS.ignore} false`]: asked("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }) });
  const running = runAction(ctx, "ignore", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  await button(doc.body, "Cancel").click();
  assert.equal(await running, null);
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.refreshed, 0);
});

test("ignore with several ignore labels sends the label the admin picked", async () => {
  const doc = fakeDocument();
  const away = { label_id: "away", name: "Away" };
  const ctx = context({
    [`${COMMANDS.ignore} false`]: asked("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE, away] }),
    [`${COMMANDS.ignore} true`]: { ok: true, log_id: "a2", rev: 9 },
  });
  const running = runAction(ctx, "ignore", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  const [select] = byTag(doc.body, "select");
  assert.equal(select.value, "haghs_ignore");
  select.value = "away";
  await button(doc.body, "Ignore").click();
  await running;
  assert.deepEqual(ctx.calls[1].params, { entity_id: ITEM.entity_id, label_id: "away", confirm: true });
});

test("enable ends with the reload hint (30 s) and a Close button", async () => {
  const doc = fakeDocument();
  const ctx = context({
    [`${COMMANDS.enable} false`]: asked("enable", { reload_after_s: 30 }),
    [`${COMMANDS.enable} true`]: { ok: true, log_id: "a3", rev: 10, reload_after_s: 30 },
  });
  const running = runAction(ctx, "enable", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  await button(doc.body, "Enable").click();
  await settle();
  const texts = byTag(doc.body, "p").filter((item) => item.className !== "error").map((item) => item.textContent);
  assert.deepEqual(texts, ["Enabled. The entry is back in about 30 seconds."]);
  await button(doc.body, "Close").click();
  assert.equal((await running).reload_after_s, 30);
  assert.equal(doc.body.children.length, 0);
});

test("a refused confirmation shows the reason in the dialog and keeps it open", async () => {
  const doc = fakeDocument();
  const ctx = context({
    [`${COMMANDS.enable} false`]: asked("enable", { reload_after_s: 30 }),
    [`${COMMANDS.enable} true`]: { error: { code: "device_disabled", message: "device_disabled" } },
  });
  const running = runAction(ctx, "enable", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  await button(doc.body, "Enable").click();
  const [error] = all(doc.body, (item) => item.className === "error");
  assert.equal(error.textContent, EN.panel_error_device_disabled);
  assert.equal(ctx.refreshed, 0);
  await button(doc.body, "Cancel").click();
  assert.equal(await running, null);
});

test("a refused preview opens no confirmation, only the reason", async () => {
  const doc = fakeDocument();
  const ctx = context({ [`${COMMANDS.ignore} false`]: { error: { code: "not_a_zombie", message: "not_a_zombie" } } });
  const running = runAction(ctx, "ignore", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  assert.deepEqual(byTag(doc.body, "button").map((item) => item.textContent), ["Close"]);
  assert.equal(all(doc.body, (item) => item.className === "error").length, 1);
  await button(doc.body, "Close").click();
  assert.equal(await running, null);
  assert.equal(ctx.calls.length, 1);
});

test("an answer without a preview never writes blind", async () => {
  const doc = fakeDocument();
  const ctx = context({ [`${COMMANDS.disable} false`]: { ok: true } });
  assert.equal(await runAction(ctx, "disable", { entity_id: ITEM.entity_id }, { doc }), null);
  assert.equal(ctx.calls.length, 1);
  assert.equal(doc.body.children.length, 0);
});

test("a row button runs its action (Undo removes exactly the row's label)", async () => {
  const doc = fakeDocument();
  const ctx = context({
    [`${COMMANDS.unignore} false`]: asked("unignore", { label: HAGHS_IGNORE, would_count: true }),
    [`${COMMANDS.unignore} true`]: { ok: true, log_id: "a4", rev: 11 },
  });
  const [undo] = exclusionActions({
    entity_id: ITEM.entity_id, entity_ids: [ITEM.entity_id], undo: { kind: "remove_label", label_id: "haghs_ignore" },
  }, ctx, { doc });
  await undo.click();
  await settle();
  assert.deepEqual(ctx.calls[0].params, { entity_id: ITEM.entity_id, label_id: "haghs_ignore", confirm: false });
  await button(doc.body, "Count again").click();
  await settle();
  assert.deepEqual(ctx.calls[1].params, { entity_id: ITEM.entity_id, label_id: "haghs_ignore", confirm: true });
  assert.equal(ctx.refreshed, 1);
});

test("an ignore that reloads the entry shows the reload note and leaves the refresh to the reload (review round 1, 3g)",
  async () => {
    const doc = fakeDocument();
    const ctx = context({
      [`${COMMANDS.ignore} false`]: asked("ignore", { create_label: "haghs_ignore", adds_ignore_label: true }),
      [`${COMMANDS.ignore} true`]: { ok: true, log_id: "a5", rev: null, reloading: true },
    });
    const running = runAction(ctx, "ignore", { entity_id: ITEM.entity_id }, { doc });
    await settle();
    await button(doc.body, "Ignore").click();
    await settle();
    const texts = byTag(doc.body, "p").filter((item) => item.className !== "error").map((item) => item.textContent);
    assert.deepEqual(texts, [EN.panel_ignore_done_reload]);
    assert.equal(ctx.refreshed, 0);
    await button(doc.body, "Close").click();
    assert.deepEqual(await running, { ok: true, log_id: "a5", rev: null, reloading: true });
    assert.equal(doc.body.children.length, 0);
  });

// --- Review round 2 (PR #281) ---------------------------------------------------------------------------------

test("an ignore whose recalculation failed (rev null, no reload) refreshes and closes (round 2, 4a)", async () => {
  const doc = fakeDocument();
  const ctx = context({
    [`${COMMANDS.ignore} false`]: asked("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }),
    [`${COMMANDS.ignore} true`]: { ok: true, log_id: "a6", rev: null, reloading: false },
  });
  const running = runAction(ctx, "ignore", { entity_id: ITEM.entity_id }, { doc });
  await settle();
  await button(doc.body, "Ignore").click();
  assert.deepEqual(await running, { ok: true, log_id: "a6", rev: null, reloading: false });
  assert.equal(ctx.refreshed, 1);
  assert.equal(doc.body.children.length, 0);
});

test("a row button stays disabled while its preview or dialog runs: no stacked dialogs (round 2, 4f)", async () => {
  const doc = fakeDocument();
  const ctx = context({ [`${COMMANDS.ignore} false`]: asked("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }) });
  const [ignore] = zombieActions(ITEM, ctx, { doc }); // b4: Ignore, the row's one button
  await ignore.click();
  await settle();
  assert.equal(ignore.disabled, true);
  await ignore.click(); // a disabled button: nothing happens
  await ignore.dispatch("click"); // even a click event that gets through opens nothing
  await settle();
  assert.equal(ctx.calls.length, 1);
  assert.equal(byTag(doc.body, "dialog").length, 1);
  await button(doc.body, "Cancel").click();
  await settle();
  assert.equal(ignore.disabled, false);
  await ignore.click();
  await settle();
  assert.equal(ctx.calls.length, 2);
});

test("two taps while a preview is on its way give one dialog, the one tapped last", async () => {
  for (const other of [ITEM.entity_id, "sensor.other"]) {
    const doc = fakeDocument();
    const answers = [];
    const ctx = {
      call: (_type, params) => new Promise((resolve) => { answers.push([params.entity_id, resolve]); }),
      texts: EN, hass: {}, refresh: async () => {},
    };
    const first = runAction(ctx, "ignore", { entity_id: ITEM.entity_id }, { doc });
    const last = runAction(ctx, "ignore", { entity_id: other }, { doc });
    assert.deepEqual(answers.map(([entity]) => entity), [ITEM.entity_id, other]);
    answers[0][1](asked("ignore"));
    assert.equal(await first, null);
    assert.equal(doc.body.children.length, 0);
    answers[1][1]({ code: "nothing" });
    assert.equal(await last, null);
  }
});
