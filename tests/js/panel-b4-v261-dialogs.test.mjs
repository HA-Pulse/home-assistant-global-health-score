// node --test: v2.6.1 list, the action dialogs (plan HAGHS-20261214-004). 4-7: a row button drawn anew while its
// action runs stays disabled (no second run), and the end of the action enables it. 4-8: with more than one ignore
// label the Ignore dialog says "the chosen label" instead of naming the first. 4-11: when the browser closes the
// dialog during "One moment …" (a second Escape without a click comes without a cancelable `cancel`), it opens again and
// `done` stays open; the same for the bulk dialog. Review of #314, F3: a run for one HAGHS entry leaves the same
// action's button for the same entity in another entry's view enabled. Round 2, R3: every button drawn for a running
// action is enabled at its end, also when one drawing shows the same button twice. Round 3: an Undo of one label
// leaves the Undo of another label of the same entity enabled.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { openBulkDialog } from "../../custom_components/haghs/panel/frontend/bulk-dialog.js";
import { openDialog } from "../../custom_components/haghs/panel/frontend/dialogs.js";
import {
  COMMANDS, dialogContent, exclusionActions, zombieActions,
} from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { button, byTag, fakeDocument, preview, settle } from "./actions-support.mjs";

const t = (key, values) => format(EN, key, values);
const ITEM = { entity_id: "sensor.garage_door_battery", name: "Garage door battery" };
const HAGHS_IGNORE = { label_id: "haghs_ignore", name: "haghs_ignore" };
const AWAY = { label_id: "away", name: "Away" };

// Whether a promise has settled by now.
async function settled(promise) {
  const pending = Symbol("pending");
  return (await Promise.race([promise, settle().then(() => pending)])) !== pending;
}

test("4-7: a row button drawn anew while its action runs stays disabled; the end of the action enables it", async () => {
  const doc = fakeDocument();
  const calls = [];
  const ctx = {
    hass: { themes: { darkMode: false } },
    snapshot: { actions_enabled: { ignore: true } },
    t,
    refresh: () => {},
    call: async (type, params) => {
      calls.push({ type, params });
      if (!params.confirm) {
        return { ok: false, code: "confirm_required", preview: preview("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }) };
      }
      return { ok: true, log_id: "v1", rev: 2 };
    },
  };
  const [first] = zombieActions(ITEM, ctx, { doc });
  void first.click();
  await settle();
  assert.equal(byTag(doc.body, "dialog").length, 1); // the dialog is open
  const [redrawn] = zombieActions(ITEM, ctx, { doc }); // the page draws its rows anew on a new result
  assert.equal(redrawn.disabled, true, "the new button must not start a second run");
  await redrawn.click();
  await settle();
  assert.equal(calls.length, 1);
  await button(doc.body, "Ignore").click();
  await settle();
  assert.equal(doc.body.children.length, 0);
  assert.equal(redrawn.disabled, false);
  const [later] = zombieActions(ITEM, ctx, { doc });
  assert.equal(later.disabled, false);
  assert.deepEqual(calls.map((call) => `${call.type} ${call.params.confirm}`),
    [`${COMMANDS.ignore} false`, `${COMMANDS.ignore} true`]);
});

test("4-8: with more than one ignore label the Ignore dialog says 'the chosen label' and names none", () => {
  const content = dialogContent("ignore", preview("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE, AWAY] }), t);
  assert.deepEqual(content.lines, ["This entry no longer counts. It gets the chosen label for that."]);
  assert.equal(content.choice.value, "haghs_ignore");
  // One ignore label: the dialog names it as before.
  const single = dialogContent("ignore", preview("ignore", { label: AWAY, labels: [AWAY] }), t);
  assert.deepEqual(single.lines, ["This entry no longer counts. It gets the label Away for that."]);
});

test("4-11: closed by the browser during 'Working…', the dialog opens again and done stays open", async () => {
  const doc = fakeDocument();
  let answer;
  const opened = openDialog({
    title: "Enable", lines: ["x"], confirm: "Enable", cancel: "Cancel", close: "Close", working: "One moment …",
  }, () => new Promise((resolve) => {
    answer = resolve;
  }), { doc, dark: false });
  void button(doc.body, "Enable").click();
  await settle();
  assert.equal(button(doc.body, "One moment …").disabled, true);
  opened.dialog.close(); // a second Escape: the browser closes the dialog itself
  await opened.dialog.dispatch("close");
  assert.equal(opened.dialog.open, true, "the dialog opens again while the action runs");
  assert.equal(opened.host.parent, doc.body);
  assert.equal(await settled(opened.done), false, "done stays open");
  answer("Enabled. Home Assistant reloads the integration later.");
  await settle();
  await button(doc.body, "Close").click();
  assert.equal(await opened.done, true);
  assert.equal(doc.body.children.length, 0);
});

test("4-11: closed by the browser while the bulk run works, the bulk dialog opens again and done stays open", async () => {
  const doc = fakeDocument();
  const handle = openBulkDialog("Ignore 3 entries", { doc });
  handle.busy = true;
  handle.dialog.close();
  await handle.dialog.dispatch("close");
  assert.equal(handle.dialog.open, true, "the dialog opens again while the run works");
  assert.equal(handle.closed, false);
  assert.equal(handle.host.parent, doc.body);
  assert.equal(await settled(handle.done), false, "done stays open");
  handle.busy = false;
  handle.close();
  await handle.done;
  assert.equal(doc.body.children.length, 0);
});

test("F3: a run for entry A leaves the same entity's button of entry B enabled; A's redrawn button stays disabled", async () => {
  const doc = fakeDocument();
  const call = mock.fn(async () => ({
    ok: false, code: "confirm_required", preview: preview("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }),
  }));
  const base = { hass: { themes: { darkMode: false } }, snapshot: { actions_enabled: { ignore: true } }, t, call };
  const home = { ...base, entry: { entry_id: "home" } };
  const cabin = { ...base, entry: { entry_id: "cabin" } };
  const [first] = zombieActions(ITEM, home, { doc });
  void first.click();
  await settle();
  assert.equal(byTag(doc.body, "dialog").length, 1); // the dialog of entry A is open
  const [other] = zombieActions(ITEM, cabin, { doc }); // entry B's view draws the same entity
  assert.equal(other.disabled, false, "a run of another entry must not disable this button");
  const [redrawn] = zombieActions(ITEM, home, { doc });
  assert.equal(redrawn.disabled, true, "the same entry stays disabled while its run lasts");
  await button(doc.body, "Cancel").click();
  await settle();
  assert.equal(redrawn.disabled, false);
  assert.equal(call.mock.callCount(), 1);
});

test("R3: every button drawn for a running action is enabled at its end, also two from one drawing", async () => {
  const doc = fakeDocument();
  const call = mock.fn(async () => ({
    ok: false, code: "confirm_required", preview: preview("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }),
  }));
  const ctx = {
    hass: { themes: { darkMode: false } }, snapshot: { actions_enabled: { ignore: true } }, t, call,
    entry: { entry_id: "home" },
  };
  const [first] = zombieActions(ITEM, ctx, { doc });
  void first.click();
  await settle();
  const [one] = zombieActions(ITEM, ctx, { doc }); // one drawing shows the same entity twice
  const [two] = zombieActions(ITEM, ctx, { doc });
  assert.deepEqual([one.disabled, two.disabled], [true, true]);
  await button(doc.body, "Cancel").click();
  await settle();
  assert.deepEqual([first.disabled, one.disabled, two.disabled], [false, false, false]);
});

test("Round 3: an Undo of one label leaves the Undo of another label of the same entity enabled", async () => {
  const doc = fakeDocument();
  const call = mock.fn(async () => ({
    ok: false, code: "confirm_required", preview: preview("unignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }),
  }));
  const ctx = {
    hass: { themes: { darkMode: false } }, snapshot: { actions_enabled: { unignore: true } }, t, call,
    entry: { entry_id: "home" },
  };
  const row = (labelId) => ({ entity_id: ITEM.entity_id, undo: { kind: "remove_label", label_id: labelId } });
  const [ignore] = exclusionActions(row("haghs_ignore"), ctx, { doc });
  void ignore.click();
  await settle();
  assert.equal(byTag(doc.body, "dialog").length, 1);
  const [away] = exclusionActions(row("away"), ctx, { doc }); // the same entity excluded by a second label
  assert.equal(away.disabled, false, "another label's Undo is another action");
  const [redrawn] = exclusionActions(row("haghs_ignore"), ctx, { doc });
  assert.equal(redrawn.disabled, true, "the running Undo drawn anew stays disabled");
  await button(doc.body, "Cancel").click();
  await settle();
  assert.deepEqual([ignore.disabled, redrawn.disabled, away.disabled], [false, false, false]);
  assert.equal(call.mock.callCount(), 1);
});
