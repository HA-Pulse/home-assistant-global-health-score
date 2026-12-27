// node --test: review round of the q6 settings fixes. A field whose newer typed text is kept after a save does not
// say "saved" (that text is not saved yet), and a save that did not come from a field's text (a chip's ×) leaves the
// text typed in that field alone (shared stand-ins in settings-support.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseNumber } from "../../custom_components/haghs/panel/frontend/pages/settings-model.js";
import { change } from "../../custom_components/haghs/panel/frontend/pages/settings-state.js";
import { commitDraft, render } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { fixture, loaded, server, tick } from "./settings-support.mjs";

const field = (page, key) => page.all((node) => node.dataset.key === key)[0];
const input = { isConnected: true };

test("newer text typed during a save stays without \"saved\"; \"saved\" once that text is saved", async () => {
  const fake = server();
  fake.hold = true;
  const { ctx, state } = await loaded(fake, { section: "measurement" });
  state.drafts.update_interval = "30";
  commitDraft(state, "update_interval", input, parseNumber);
  await tick();
  state.drafts.update_interval = "300"; // typed while 30 is being saved
  fake.release();
  await tick();
  assert.equal(fake.stored.update_interval, 30);
  assert.equal(state.drafts.update_interval, "300");
  assert.equal(state.status.update_interval, undefined);
  assert.doesNotMatch(field(render(ctx), "update_interval").text, new RegExp(EN.panel_settings_saved));
  await tick(); // the drawing has ended
  commitDraft(state, "update_interval", input, parseNumber);
  await tick();
  fake.release();
  await tick();
  assert.equal(fake.stored.update_interval, 300);
  assert.equal(Object.hasOwn(state.drafts, "update_interval"), false);
  assert.deepEqual(state.status.update_interval, { kind: "saved" });
});

test("the newer text already on its way keeps \"saving\" when the answer to the older one comes", async () => {
  const fake = server();
  fake.hold = true;
  const { state } = await loaded(fake, { section: "measurement" });
  state.drafts.update_interval = "30";
  commitDraft(state, "update_interval", input, parseNumber);
  state.drafts.update_interval = "300";
  commitDraft(state, "update_interval", input, parseNumber); // queued behind 30
  await tick();
  fake.release();
  await tick();
  assert.deepEqual(state.status.update_interval, { kind: "saving" });
  assert.equal(state.drafts.update_interval, "300");
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [{ update_interval: 30 }, { update_interval: 300 }]);
  assert.deepEqual(state.status.update_interval, { kind: "saved" });
  assert.equal(Object.hasOwn(state.drafts, "update_interval"), false);
});

test("removing a chip keeps the text typed in that list's field; it is not sent", async () => {
  const fake = server({ ...fixture("options-default").values, ignore_patterns: ["a*", "b*"] });
  const { state } = await loaded(fake, { section: "ignore" });
  state.drafts.ignore_patterns = "c*"; // typed, not added yet
  change(state, "ignore_patterns", "a*", "remove"); // the chip's ×
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_patterns: ["b*"] }]);
  assert.equal(state.drafts.ignore_patterns, "c*");
  assert.deepEqual(state.status.ignore_patterns, { kind: "saved" });
});
