// node --test: settings page fixes of v2.6.0b3 (q6). Text typed while a save runs stays in its field; an error from a
// failed command or from the page itself goes away with the next successful save; the banner names the gear only
// where the gear opens this page; the extra "not in the list" option of a select can neither be picked nor sent
// (shared stand-ins in settings-support.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  change, commitDraft, parseNumber, render,
} from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { fixture, loaded, server, tick } from "./settings-support.mjs";

const field = (page, key) => page.all((node) => node.dataset.key === key)[0];
const control = (page, key) => page.all((node) => node.id === `hg-${key}`)[0];
const elsewhere = (page) => page.all((node) => String(node.className).includes("settings-elsewhere"));

test("text typed while its save runs stays in the field after the answer; only the sent text is saved", async () => {
  const fake = server();
  fake.hold = true;
  const { ctx, state } = await loaded(fake, { section: "measurement" });
  const input = { isConnected: true };
  state.drafts.update_interval = "30";
  commitDraft(state, "update_interval", input, parseNumber); // Enter: 30 is sent
  await tick();
  state.drafts.update_interval = "300"; // typed while the save runs
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [{ update_interval: 30 }]);
  assert.equal(fake.stored.update_interval, 30);
  assert.equal(state.drafts.update_interval, "300");
  assert.equal(control(render(ctx), "update_interval").value, "300");
  await tick(); // the drawing has ended
  commitDraft(state, "update_interval", input, parseNumber); // leaving the field sends what was typed
  await tick();
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [{ update_interval: 30 }, { update_interval: 300 }]);
  assert.equal(Object.hasOwn(state.drafts, "update_interval"), false);
  assert.equal(control(render(ctx), "update_interval").value, "300");
});

test("a failed command's error leaves its field and the banner with the next successful save", async () => {
  const fake = server();
  fake.hold = true;
  const { ctx, state } = await loaded(fake, { section: "panel" });
  change(state, "storage_type", "ssd");
  await tick();
  fake.release({ code: "busy", message: "x" });
  await tick();
  assert.equal(state.status.storage_type.kind, "error");
  assert.match(render(ctx).text, new RegExp(EN.panel_error_busy));
  change(state, "show_panel_in_sidebar", false);
  await tick();
  fake.release();
  await tick();
  assert.equal(state.status.storage_type, undefined);
  assert.deepEqual(state.status.show_panel_in_sidebar, { kind: "saved" });
  const page = render(ctx);
  assert.deepEqual(elsewhere(page), []);
  assert.doesNotMatch(page.text, new RegExp(EN.panel_error_busy));
});

test("a page error next to a saved value goes away with the next successful save", async (t) => {
  t.mock.method(console, "error", () => {});
  const fake = server();
  fake.hold = true;
  let boom = 0;
  const { ctx, state } = await loaded(fake, {
    section: "measurement",
    redraw: () => {
      if (boom > 0) {
        boom -= 1;
        throw new Error("redraw failed");
      }
    },
  });
  change(state, "storage_type", "ssd");
  await tick();
  boom = 1; // handling the answer throws after the value was saved
  fake.release();
  await tick();
  assert.equal(fake.stored.storage_type, "ssd");
  assert.deepEqual(state.status.storage_type, { kind: "error", code: "page" });
  change(state, "update_interval", 120);
  await tick();
  fake.release();
  await tick();
  assert.equal(state.status.storage_type, undefined);
  assert.doesNotMatch(field(render(ctx), "storage_type").text, /Something went wrong on this page/);
});

test("the banner names the gear for a loaded entry only (Home Assistant keeps the dialog for the others)", async () => {
  const fake = server();
  const listed = await loaded(fake);
  const shown = render(listed.ctx).all((node) => String(node.className).includes("settings-banner"))[0];
  assert.equal(shown.text.trim(), `${EN.panel_settings_banner} ${EN.panel_settings_gear}`);
  const other = await loaded(server(), { listed: false });
  const page = render(other.ctx);
  const banner = page.all((node) => String(node.className).includes("settings-banner"))[0];
  assert.equal(banner.text.trim(), EN.panel_settings_banner_not_loaded); // its own note (v2.6.1 item 5-4)
  assert.doesNotMatch(page.text, new RegExp(EN.panel_settings_gear));
});

for (const [name, stored, current] of [
  ["a text", "hdd", "hdd"],
  ["a number", 5, "5"],
  ["empty", null, ""],
]) {
  test(`a select's extra option for a stored value outside the list (${name}) is disabled and never sent`, async () => {
    const fake = server({ ...fixture("options-default").values, storage_type: stored });
    const { ctx } = await loaded(fake, { section: "measurement" });
    const select = control(render(ctx), "storage_type");
    const extra = select.children.filter((option) => option.value === current);
    assert.equal(extra.length, 1);
    assert.equal(extra[0].disabled, true);
    assert.equal(extra[0].selected, true);
    assert.ok(select.children.filter((option) => option !== extra[0]).every((option) => !option.disabled));
    select.value = current; // picked again (keyboard, or before the redraw)
    select.listeners.change();
    await tick();
    assert.deepEqual(fake.sets(), []);
    select.value = "ssd"; // a real choice is still sent
    select.listeners.change();
    await tick();
    assert.deepEqual(fake.sets(), [{ storage_type: "ssd" }]);
  });
}
