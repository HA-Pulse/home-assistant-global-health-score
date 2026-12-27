// node --test: what a saved answer does at its fields when the user typed meanwhile or a later change of the same
// field is queued (q6, review round 2). The decision per case is in panel-q6-settings-settle-table.test.mjs; these
// tests drive the page as the user does (shared stand-ins in settings-support.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseNumber } from "../../custom_components/haghs/panel/frontend/pages/settings-model.js";
import { change } from "../../custom_components/haghs/panel/frontend/pages/settings-state.js";
import { commitDraft } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { fixture, loaded, server, tick } from "./settings-support.mjs";

const input = { isConnected: true };
const KEY = "update_interval";

async function typedPage(values) {
  const fake = server(values);
  fake.hold = true;
  const { state } = await loaded(fake, { section: "measurement" });
  return { fake, state };
}

function type(state, text, key = KEY) {
  state.drafts[key] = text;
  commitDraft(state, key, input, parseNumber);
}

test("a page error of text typed during a save stays when that save ends, and the text can be sent again", async () => {
  const { fake, state } = await typedPage();
  type(state, "30");
  await tick();
  type(state, "5x"); // typed and committed while 30 is saved: refused on the page
  assert.deepEqual(state.status[KEY], { kind: "error", code: "invalid_format" });
  fake.release();
  await tick();
  assert.equal(fake.stored[KEY], 30);
  assert.equal(state.drafts[KEY], "5x");
  assert.deepEqual(state.status[KEY], { kind: "error", code: "invalid_format" });
  assert.equal(Object.hasOwn(state.tried, KEY), false);
});

test("text typed back to an older save's value while a newer save is queued is not lost", async () => {
  const { fake, state } = await typedPage();
  type(state, "30");
  type(state, "300"); // queued behind 30
  await tick();
  state.drafts[KEY] = "30"; // typed back, not committed yet
  fake.release();
  await tick();
  assert.equal(state.drafts[KEY], "30");
  assert.deepEqual(state.status[KEY], { kind: "saving" });
  fake.release();
  await tick();
  assert.equal(fake.stored[KEY], 300);
  assert.equal(state.drafts[KEY], "30");
  assert.equal(state.status[KEY], undefined);
  commitDraft(state, KEY, input, parseNumber); // leaving the field sends it
  await tick();
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [{ [KEY]: 30 }, { [KEY]: 300 }, { [KEY]: 30 }]);
  assert.deepEqual(state.status[KEY], { kind: "saved" });
});

test("a switch's save keeps \"saving\" while a later change of the switch is queued", async () => {
  const { fake, state } = await typedPage();
  change(state, "show_panel_in_sidebar", false);
  change(state, "show_panel_in_sidebar", true); // queued
  await tick();
  fake.release();
  await tick();
  assert.deepEqual(state.status.show_panel_in_sidebar, { kind: "saving" });
  fake.release();
  await tick();
  assert.deepEqual(state.status.show_panel_in_sidebar, { kind: "saved" });
});

test("a save whose text was removed from the field meanwhile says \"saved\"", async () => {
  const { fake, state } = await typedPage();
  type(state, "30");
  await tick();
  type(state, " 30 "); // the value on its way: the text is dropped
  assert.equal(Object.hasOwn(state.drafts, KEY), false);
  fake.release();
  await tick();
  assert.equal(fake.stored[KEY], 30);
  assert.deepEqual(state.status[KEY], { kind: "saved" });
});

test("after a save, other text typed meanwhile can be edited back to the saved value and is then dropped", async () => {
  const { fake, state } = await typedPage();
  type(state, "30");
  await tick();
  state.drafts[KEY] = "300"; // typed, not committed
  fake.release();
  await tick();
  assert.equal(Object.hasOwn(state.tried, KEY), false);
  type(state, "30"); // edited back and the field is left
  await tick();
  assert.equal(Object.hasOwn(state.drafts, KEY), false);
  assert.deepEqual(fake.sets(), [{ [KEY]: 30 }]);
});

test("a chip added from the text field and a chip removed right after: the text goes, \"saving\" stays", async () => {
  const { fake, state } = await typedPage({ ...fixture("options-default").values, ignore_patterns: ["a*"] });
  state.drafts.ignore_patterns = "c*";
  commitDraft(state, "ignore_patterns", input, (text) => text.trim() || null, "add"); // leaving the field
  change(state, "ignore_patterns", "a*", "remove"); // the click on the chip's ×, queued
  await tick();
  fake.release();
  await tick();
  assert.equal(Object.hasOwn(state.drafts, "ignore_patterns"), false);
  assert.deepEqual(state.status.ignore_patterns, { kind: "saving" });
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_patterns: ["a*", "c*"] }, { ignore_patterns: ["c*"] }]);
  assert.deepEqual(state.status.ignore_patterns, { kind: "saved" });
});
