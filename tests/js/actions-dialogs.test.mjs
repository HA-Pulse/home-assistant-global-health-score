// node --test: the shared dialog (dialogs.js) and what each reversible action's dialog says (row-actions.js,
// dialogContent / gainLine / errorText / doneNote). The previews follow the schema Python validates its real
// previews against (tests/fixtures/panel/schema/actions_api/preview.schema.json).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { BULK_DIALOG_STYLES } from "../../custom_components/haghs/panel/frontend/bulk-dialog.js";
import { DIALOG_STYLES, DialogError, openDialog, openErrorDialog } from "../../custom_components/haghs/panel/frontend/dialogs.js";
import {
  dialogContent, doneNote, errorText, gainLine, runAction,
} from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { toError } from "../../custom_components/haghs/panel/frontend/ws.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { all, button, byTag, fakeDocument, preview, settle } from "./actions-support.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const t = (key, values) => format(EN, key, values);

const GAIN = {
  points: 1, score_before: 89, score_after: 90, application_before: 84, application_after: 86, blocked_by: null,
  blockers: [],
};
const HAGHS_IGNORE = { label_id: "haghs_ignore", name: "haghs_ignore" };

test("disable: the sketch's dialog (gain, target, undo, 'hides the problem'), not destructive", () => {
  const content = dialogContent("disable", preview("disable", { gain: GAIN }), t);
  assert.equal(content.title, "Disable \"Garage door battery\"?");
  assert.deepEqual(content.lines, ["Home Assistant switches this entry off. It no longer counts."]);
  assert.deepEqual(content.box, {
    main: "Your score rises from 89 to 90.",
    mono: "sensor.garage_door_battery · zha · Garage",
  });
  assert.deepEqual(content.notes, [EN.panel_dialog_disable_undo, EN.panel_dialog_disable_hides]);
  assert.equal(content.confirm, "Disable");
  assert.equal(content.destructive, false);
});

test("ignore: one label is named; several are a choice; none means the label is created", () => {
  const one = dialogContent("ignore", preview("ignore", { gain: GAIN, label: HAGHS_IGNORE, labels: [HAGHS_IGNORE] }), t);
  assert.deepEqual(one.lines, ["This entry no longer counts. It gets the label haghs_ignore for that."]);
  assert.equal(one.choice, null);
  const second = { label_id: "away", name: "Away" };
  const several = dialogContent("ignore", preview("ignore", { label: HAGHS_IGNORE, labels: [HAGHS_IGNORE, second] }), t);
  assert.deepEqual(several.choice, {
    label: "Label",
    options: [{ value: "haghs_ignore", label: "haghs_ignore" }, { value: "away", label: "Away" }],
    value: "haghs_ignore",
  });
  const create = dialogContent("ignore", preview("ignore", { create_label: "haghs_ignore", adds_ignore_label: true }), t);
  assert.deepEqual(create.lines, [EN.panel_dialog_ignore_create]);
  assert.equal(create.box.main, EN.panel_dialog_gain_unknown); // no complete calculation: no gain
});

test("unignore says when the entity counts again; enable names the reload or the restart", () => {
  const unignore = dialogContent("unignore", preview("unignore", { label: HAGHS_IGNORE, would_count: true }), t);
  assert.equal(unignore.title, "Count “Garage door battery” again?");
  assert.deepEqual(unignore.notes, [EN.panel_dialog_would_count]);
  assert.equal(unignore.confirm, "Count again");
  assert.deepEqual(dialogContent("unignore", preview("unignore", { label: HAGHS_IGNORE, would_count: false }), t).notes,
    []);
  const reload = dialogContent("enable", preview("enable", { reload_after_s: 30 }), t);
  assert.deepEqual(reload.notes, ["Home Assistant reloads the integration for that, which takes about 30 seconds."]);
  assert.equal(reload.confirm, "Enable");
  assert.deepEqual(dialogContent("enable", preview("enable"), t).notes, [EN.panel_dialog_enable_restart]);
  assert.throws(() => dialogContent("delete_entity", preview("enable"), t), /unknown action/);
});

test("a gain of 0 says that the score stays, not that it rises", () => {
  const blocked = { ...GAIN, points: 0, score_after: 89, application_after: 85, blocked_by: "rounding" };
  assert.equal(gainLine(blocked, t), "Your score stays at 89 for now. Other causes hold it there.");
});

test("errors: the panel's text, Home Assistant's message only where it has one", () => {
  assert.equal(errorText({ code: "device_disabled", message: "device_disabled" }, t), EN.panel_error_device_disabled);
  assert.equal(errorText({ code: "ha_refused", message: "Config entry is disabled" }, t),
    `${EN.panel_error_ha_refused} Home Assistant says: Config entry is disabled`);
  assert.equal(errorText({}, t), EN.panel_error_error);
});

test("after enabling the dialog says when Home Assistant reloads; the other actions just close", () => {
  assert.equal(doneNote("enable", { ok: true, reload_after_s: 30 }, t),
    "Enabled. The entry is back in about 30 seconds.");
  assert.equal(doneNote("enable", { ok: true, reload_after_s: null }, t), EN.panel_enable_done_restart);
  assert.equal(doneNote("disable", { ok: true }, t), null);
});

test("the dialog lives on document.body, outside the panel's redrawn page", async () => {
  const doc = fakeDocument();
  const opened = openDialog({ title: "T", lines: ["L"], confirm: "Go", cancel: "Cancel", close: "Close" },
    () => undefined, { doc, dark: false });
  assert.equal(opened.host.parent, doc.body);
  assert.equal(opened.dialog.open, true);
  assert.equal(opened.dialog.getAttribute("aria-labelledby"), "haghs-dialog-title");
  await button(doc.body, "Cancel").click();
  assert.equal(await opened.done, false);
  assert.equal(doc.body.children.length, 0);
});

test("destructive confirmations use the theme's error colour and never take the first focus", () => {
  const doc = fakeDocument();
  const destructive = openDialog({ title: "Delete?", confirm: "Delete", cancel: "Cancel", close: "Close",
    destructive: true }, () => undefined, { doc, dark: true });
  const confirm = button(doc.body, "Delete");
  assert.equal(confirm.className, "danger");
  assert.notEqual(confirm.autofocus, true);
  assert.equal(destructive.host.classList.contains("dark"), true);
  assert.match(DIALOG_STYLES, /button\.danger \{[^}]*background: var\(--error-color/);
  const plain = openDialog({ title: "Disable?", confirm: "Disable", cancel: "Cancel", close: "Close" },
    () => undefined, { doc, dark: false });
  assert.equal(button(plain.host, "Disable").className, "primary");
  assert.equal(button(plain.host, "Disable").autofocus, true);
});

test("a refusal stays in the dialog for another try; a done note replaces the content", async () => {
  const doc = fakeDocument();
  let attempts = 0;
  const opened = openDialog({ title: "Enable?", lines: ["Body"], confirm: "Enable", cancel: "Cancel", close: "Close",
    working: "One moment …" }, async () => {
    attempts += 1;
    if (attempts === 1) throw new DialogError("The device is disabled.");
    return "Enabled. Reload in 30 s.";
  }, { doc, dark: false });
  await button(doc.body, "Enable").click();
  const error = all(doc.body, (item) => item.className === "error")[0];
  assert.equal(error.textContent, "The device is disabled.");
  assert.equal(button(doc.body, "Cancel").disabled, false);
  await button(doc.body, "Enable").click();
  await settle();
  const texts = byTag(opened.dialog, "p").map((item) => item.textContent);
  assert.deepEqual(texts, ["Enabled. Reload in 30 s."]);
  assert.throws(() => button(doc.body, "Cancel"));
  await button(doc.body, "Close").click();
  assert.equal(await opened.done, true);
  assert.equal(doc.body.children.length, 0);
});

test("the error dialog has one Close button", async () => {
  const doc = fakeDocument();
  const opened = openErrorDialog("Ignore", "This entry has a value again.", "Close", { doc, dark: false });
  assert.deepEqual(byTag(doc.body, "button").map((item) => item.textContent), ["Close"]);
  const texts = byTag(doc.body, "p").filter((item) => item.className !== "error").map((item) => item.textContent);
  assert.deepEqual(texts, ["This entry has a value again."]);
  await button(doc.body, "Close").click();
  await opened.done;
  assert.equal(doc.body.children.length, 0);
});

test("Escape closes like Cancel", async () => {
  const doc = fakeDocument();
  let prevented = false;
  const opened = openDialog({ title: "T", confirm: "Go", cancel: "Cancel", close: "Close" }, () => undefined,
    { doc, dark: false });
  await opened.dialog.dispatch("cancel", { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(await opened.done, false);
});

test("every panel_* key named in the action modules exists in English", () => {
  for (const file of ["dialogs.js", "row-actions.js"]) {
    const source = readFileSync(new URL(file, FRONTEND), "utf8");
    for (const [key] of source.matchAll(/(?<=["`])panel_[a-z0-9_]+(?=["`])/g)) {
      if (!key.endsWith("_")) assert.ok(key in EN, `${file}: ${key}`);
    }
  }
});

test("unignore names what still excludes the entity once its label is gone (review round 1, 3b)", () => {
  const away = { label_id: "away", name: "Away" };
  const stays = dialogContent("unignore", preview("unignore", {
    label: HAGHS_IGNORE, would_count: false,
    still_excluded: { kind: "label", via: "device", label: away },
  }), t);
  assert.deepEqual(stays.lines, [
    "The label haghs_ignore is removed. The entry still does not count: Ignore label \"Away\" on the device.",
  ]);
  assert.deepEqual(stays.notes, []);
  const area = dialogContent("unignore", preview("unignore", {
    label: HAGHS_IGNORE, would_count: false,
    still_excluded: { kind: "conditional_label", via: "area", label: away },
  }), t);
  assert.deepEqual(area.lines, [
    "The label haghs_ignore is removed. The entry still does not count: Conditional label \"Away\" on the area.",
  ]);
  // Nothing else excludes it: the text stays as it was.
  assert.deepEqual(dialogContent("unignore", preview("unignore", { label: HAGHS_IGNORE }), t).lines,
    [format(EN, "panel_dialog_unignore_body", { label: "haghs_ignore" })]);
});

test("an ignore that reloads the entry says so; the others add no note (review round 1, 3g)", () => {
  assert.equal(doneNote("ignore", { ok: true, log_id: "a", rev: null, reloading: true }, t),
    EN.panel_ignore_done_reload);
  assert.equal(doneNote("ignore", { ok: true, log_id: "a", rev: 4, reloading: false }, t), null);
  assert.equal(doneNote("disable", { ok: true, log_id: "a", rev: null }, t), null);
});

// --- Review round 2 (PR #281) ---------------------------------------------------------------------------------

test("the reload note follows the server's reloading flag, not a missing rev (round 2, 4a)", () => {
  // The write worked but the recalculation failed: rev is null, nothing reloads.
  assert.equal(doneNote("ignore", { ok: true, log_id: "a", rev: null, reloading: false }, t), null);
});

test("ignore without an ignore label reuses an existing haghs_ignore and says so (round 2, 4c)", () => {
  const reuse = dialogContent("ignore", preview("ignore", { label: HAGHS_IGNORE, adds_ignore_label: true }), t);
  assert.deepEqual(reuse.lines, [
    "This entry no longer counts. It gets the label haghs_ignore for that.",
  ]);
});

test("HAGHS's own refusals show only their translated text (round 2, 4d)", () => {
  assert.equal(errorText({ code: "ha_refused", message: "ha_refused" }, t), EN.panel_error_ha_refused);
  assert.equal(errorText({ code: "changed", message: "changed" }, t), EN.panel_error_changed);
});

// --- Deniz's condition of plan r2 (2026-12-11) ------------------------------------------------------------------

test("an unreadable action log pauses the actions with a clear text", async () => {
  assert.equal(errorText({ code: "log_unreadable", message: "log_unreadable" }, t),
    "The HAGHS action log can't be read right now, so actions are paused. Check the HAGHS repair message or the "
    + "Home Assistant log, then try again.");
  assert.deepEqual(toError({ code: "log_unreadable", message: "log_unreadable" }),
    { code: "log_unreadable", message: null });
  // The dialog of a refused preview says it, with only a Close button.
  const doc = fakeDocument();
  const ctx = {
    hass: { themes: { darkMode: false } },
    snapshot: { actions_enabled: { ignore: true } },
    t,
    call: async () => {
      throw { code: "log_unreadable", message: "log_unreadable" };
    },
  };
  const running = runAction(ctx, "ignore", { entity_id: "sensor.garage_door_battery" }, { doc });
  await settle();
  const texts = byTag(doc.body, "p").map((item) => item.textContent).filter(Boolean);
  assert.deepEqual(texts, [EN.panel_error_log_unreadable]);
  assert.deepEqual(byTag(doc.body, "button").map((item) => item.textContent), ["Close"]);
  await button(doc.body, "Close").click();
  assert.equal(await running, null);
});

test("no list in a dialog is cut: the dialog scrolls and its buttons stay in view", () => {
  // Found on a phone (2026-12-25): a delete of five entries showed three of them and no sign of the others.
  const styles = DIALOG_STYLES + BULK_DIALOG_STYLES;
  const rule = (selector) => styles.split("}").find((part) => part.trimStart().split("\n").at(-1).trimStart().startsWith(`${selector} {`)
    || part.includes(`\n${selector} {`)) ?? "";
  for (const selector of [".box ul", ".list"]) {
    assert.ok(rule(selector).includes(selector), selector);
    assert.ok(!/max-height|overflow:/.test(rule(selector)), `${selector} has no height of its own`);
  }
  assert.match(rule("dialog"), /max-height: calc\(100dvh - 32px\); overflow: auto/);
  assert.match(rule(".buttons"), /position: sticky; bottom: -24px/);
});
