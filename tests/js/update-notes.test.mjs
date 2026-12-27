// node --test: before and after an update (v2.7, update-notes.js): the sentences of both sections, the links, the line
// on Today, and what the install dialog of Home Assistant says about the check.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import {
  afterLine, changeText, checkLines, checkText, versionsText, wayBack,
} from "../../custom_components/haghs/panel/frontend/update-notes.js";
import { all, byTag, settle } from "./actions-support.mjs";
import { listCtx, withPageDom } from "./panel-q4c-fixtures.mjs";
import { snapshotOf } from "./panel-q8-fixtures.mjs";
import { CORE_UPDATE, answerContext, text as t, updatePreview, withDocument } from "./panel-q2-fixtures.mjs";

const WHEN = "26 December, 09:00";
const row = (check, status, fields) => ({ check, status, ...fields });
const say = (item) => checkText(item, t, WHEN);

test("the versions of the update, three by name and the rest as a number", () => {
  const change = (domain) => ({ domain, before: "1", now: "2", release_url: null });
  assert.equal(versionsText({ versions: [change(null)] }, t), "Home Assistant from 1 to 2");
  const many = [null, "a", "b", "c", "d"].map(change);
  assert.ok(versionsText({ versions: many }, t).endsWith(t("panel_after_more", { count: 2 })));
});

test("the way back says which backup, and whether it brings back the version too", () => {
  const found = { backup_at: "x", backup_with_update: false, restores_version: true };
  assert.equal(wayBack(found, t, WHEN), `${t("panel_after_backup", { when: WHEN })} ${EN.panel_after_restores}`);
  assert.equal(wayBack({ ...found, backup_with_update: true, restores_version: false }, t, WHEN),
    `${EN.panel_after_backup_with} ${EN.panel_after_restores_not}`);
  assert.equal(wayBack({ ...found, backup_at: null }, t, WHEN), EN.panel_after_backup_none);
});

test("one sentence per check, and what to do when it asks for something", () => {
  assert.equal(say(row("backup", "ok", { last: "x", with_update: true })), t("panel_check_backup_from", { when: WHEN }));
  assert.equal(say(row("backup", "attention", { last: null, with_update: true })),
    `${EN.panel_check_backup_none} ${EN.panel_check_backup_with}`);
  assert.equal(say(row("backup", "stop", { last: null, with_update: false })),
    `${EN.panel_check_backup_none} ${EN.panel_check_backup_first}`);
  assert.equal(say(row("backup", "unknown", { last: "x", elsewhere: true, with_update: true })), EN.panel_check_backup_elsewhere);
  assert.equal(say(row("repairs", "ok", { breaks: [], restart: 0, open: 0 })), EN.panel_check_repairs_ok);
  assert.equal(say(row("repairs", "stop", { breaks: [{}], restart: 1, open: 2 })),
    [EN.panel_check_repairs_stop_one, EN.panel_check_repairs_restart, t("panel_check_repairs_open_other", { count: 2 })].join(" "));
  assert.equal(say(row("custom", "ok", { pending: [], count: 0 })), EN.panel_check_custom_ok);
  assert.equal(say(row("custom", "unknown", { pending: [], count: 1 })), EN.panel_check_custom_unknown_one);
  assert.equal(say(row("custom", "attention", { pending: [{}, {}], count: 5 })), t("panel_check_custom_attention_other", { count: 2 }));
  assert.equal(say(row("changes", "ok", { items: [], unchecked: [] })), EN.panel_check_changes_ok);
  assert.equal(say(row("changes", "attention", { items: [{}], unchecked: ["2027.2"] })),
    `${EN.panel_check_changes_attention_one} ${t("panel_check_changes_unknown", { versions: "2027.2" })}`);
});

test("a change in the user's language, else in English", () => {
  const item = { text: { en: "Gone.", de: "Weg." } };
  assert.deepEqual(["de", "de-CH", "en", "ja"].map((locale) => changeText(item, locale)), ["Weg.", "Weg.", "Gone.", "Gone."]);
  assert.equal(changeText({}, "de"), "");
});

test("the line on Today speaks only of a recent update", () => {
  const line = (after_update) => afterLine({ t, snapshot: { after_update } });
  assert.equal(line(null), null);
  assert.deepEqual(line({ status: "checking", causes: [] }),
    { title: EN.panel_today_after_checking, sub: EN.panel_today_after_checking_sub });
  assert.equal(line({ status: "found", causes: ["a"] }).title, EN.panel_today_after_found_one);
  assert.equal(line({ status: "found", causes: ["a", "b"] }).title, t("panel_today_after_found_other", { count: 2 }));
});

test("the page Updates shows what the last update left behind and what speaks against the next one", async () => {
  await withPageDom(async () => {
    const snapshot = snapshotOf("snapshot-update");
    const page = renderUpdates(listCtx(snapshot));
    const links = byTag(page, "a").map((node) => node.href);
    const said = page.textContent;
    assert.ok(said.includes(EN.panel_after_title) && said.includes(EN.panel_after_found), said);
    assert.ok(said.includes(t("panel_check_title", { version: "2027.1.0" })) && said.includes(EN.panel_check_stop), said);
    const [cause] = snapshot.after_update.causes;
    assert.ok(links.some((href) => decodeURIComponent(href).includes(cause)), links.join("\n"));
    assert.ok(links.includes("/config/repairs") && links.includes("/config/backup"), links.join("\n"));
    const marks = all(page, (node) => node.className?.startsWith("mark ")).map((node) => node.textContent);
    assert.deepEqual(marks, snapshot.update_check.rows.map((item) => EN[`panel_check_mark_${item.status}`]));
  });
});

test("without an update there is neither section", async () => {
  await withPageDom(async () => {
    const said = renderUpdates(listCtx({ ...snapshotOf("snapshot-update"), after_update: null, update_check: null })).textContent;
    assert.ok(!said.includes(EN.panel_after_title) && !said.includes(EN.panel_check_backup));
  });
});

// --- The install dialog -----------------------------------------------------------------------------------------------

const CHECK = {
  entity_id: CORE_UPDATE.entity_id, latest: "2026.12.1", status: "attention",
  rows: [row("backup", "attention", { last: null, with_update: true }), row("custom", "unknown", { pending: [], count: 1 })],
};

test("the dialog of Home Assistant names only what asks for something; other updates say nothing", () => {
  const ctx = { snapshot: { update_check: CHECK } };
  assert.deepEqual(checkLines(ctx, t, CORE_UPDATE), [
    EN.panel_check_attention, `${EN.panel_check_backup}: ${EN.panel_check_backup_none} ${EN.panel_check_backup_with}`,
  ]);
  assert.deepEqual(checkLines(ctx, t, { entity_id: "update.other" }), []);
  assert.deepEqual(checkLines({ snapshot: null }, t, CORE_UPDATE), []);
});

const boxOf = (handle) => byTag(handle.host, "input")[0];
const installButton = (handle) => byTag(handle.host, "button").find((node) => node.textContent === EN.panel_dialog_update_button);
const wordsOf = (handle) => all(handle.host, () => true).map((node) => node._text).filter(Boolean).join("|");

test("a newer version while the dialog is open: it starts over with that one and asks for the tick again", async () => {
  await withDocument(async () => {
    let latest = "2026.12.1";
    const ctx = answerContext({}, { install_update: true }, { texts: EN, snapshot: { update_check: CHECK } });
    ctx.call = async (type, params) => {
      ctx.calls.push(params);
      if (params.confirm) throw { code: "changed" };
      return { ok: false, preview: updatePreview({ latest }) };
    };
    const handle = await P7.openUpdateDialog(CORE_UPDATE, ctx);
    assert.ok(wordsOf(handle).includes(EN.panel_check_attention));
    assert.ok(!wordsOf(handle).includes(EN.panel_dialog_update_changed));
    latest = "2026.12.2";
    boxOf(handle).checked = true;
    await boxOf(handle).dispatch("change");
    await installButton(handle).click();
    await settle();
    assert.equal(ctx.calls.length, 3);
    assert.ok(handle.heading.textContent.includes("2026.12.2"), handle.heading.textContent);
    assert.ok(wordsOf(handle).includes(EN.panel_dialog_update_changed));
    assert.equal(boxOf(handle).checked, false);
    assert.equal(installButton(handle).disabled, true);
    boxOf(handle).checked = true;
    await boxOf(handle).dispatch("change");
    await installButton(handle).click();
    assert.equal(ctx.calls[3].version, "2026.12.2", "the second tap installs what the dialog names");
    handle.close();
  });
});

test("an error after the start says what Home Assistant said", () => {
  const ctx = { t, texts: EN };
  assert.equal(P7.errorText(ctx, { code: "error", message: "No space left" }),
    `${EN.panel_error_error} ${t("panel_error_detail", { message: "No space left" })}`);
  assert.equal(P7.errorText(ctx, { code: "error", message: "error" }), EN.panel_error_error);
});
