// node --test: v2.6.1 list, the settings page (plan HAGHS-20261214-004). 5-3: an entry that is setting up or
// unloading is not listed as "Not loaded". 5-4: an entry that is not loaded gets its own note at the top (the change
// takes effect at its next setup) instead of "recalculate the score". 5-8: a failed label read draws the page again.
// 5-11: a new result without a reload reads neither the options nor the entries again. 5-12: one save queue per
// entry, kept when the user leaves the entry and picks it again (never two saves of one entry at a time, none lost or
// sent twice). 5-13: a failed translation load is tried again at the next drawing.
// (shared stand-ins in settings-support.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  change, notLoadedEntries, pageState, render,
} from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { context, loaded, server, tick } from "./settings-support.mjs";

const entry = (entryId, state) => ({ domain: "haghs", entry_id: entryId, title: entryId.toUpperCase(), disabled_by: null, state });

test("5-3: entries in setup_in_progress or unload_in_progress are not counted as Not loaded", () => {
  const entries = [
    entry("a", "setup_in_progress"),
    entry("b", "unload_in_progress"),
    entry("c", "setup_error"),
    entry("d", "loaded"),
    entry("e", "setup_retry"),
  ];
  assert.deepEqual(notLoadedEntries(entries, "home"), [{ entry_id: "c", title: "C" }, { entry_id: "e", title: "E" }]);
});

test("5-4: an entry that is not loaded gets its own note at the top, not 'recalculate the score'", async () => {
  const { ctx } = await loaded(server(), { listed: false });
  const page = render(ctx);
  const [banner] = page.all((node) => String(node.className).includes("settings-banner"));
  assert.equal(banner.text.trim(), "Changes are saved at once and take effect at the entry's next setup.");
  assert.doesNotMatch(page.text, /recalculate the score/);
  // A loaded entry keeps the note with the recalculation and the gear.
  const listed = await loaded(server());
  const [shown] = render(listed.ctx).all((node) => String(node.className).includes("settings-banner"));
  assert.equal(shown.text.trim(),
    "Changes are saved at once and recalculate the score. The gear on the integration opens this page.");
});

test("5-8: a failed label read draws the page again", async () => {
  const fake = server();
  let refuse;
  const callWS = (message) => {
    if (message.type === "config/label_registry/list") {
      fake.sent.push(message);
      return new Promise((_resolve, reject) => {
        refuse = reject;
      });
    }
    return fake.callWS(message);
  };
  let redraws = 0;
  const ctx = context(fake, {
    hass: { language: "en", states: {}, callWS },
    redraw: () => {
      redraws += 1;
    },
  });
  render(ctx);
  await tick();
  const before = redraws;
  refuse({ code: "unknown_command", message: "x" });
  await tick();
  assert.deepEqual(pageState(ctx).labels, []);
  assert.equal(redraws, before + 1);
});

test("5-11: a new result without a reload reads neither options/get nor config_entries/get; a reload reads each once", async () => {
  const fake = server();
  const { ctx } = await loaded(fake);
  const options = fake.reads("haghs/options/get");
  const entries = fake.reads("config_entries/get");
  for (const rev of [2, 3, 4]) {
    render({ ...ctx, snapshot: { rev } });
    await tick();
  }
  assert.equal(fake.reads("haghs/options/get"), options);
  assert.equal(fake.reads("config_entries/get"), entries);
  render({ ...ctx, snapshot: { rev: 4 }, status: "reloading" });
  render({ ...ctx, snapshot: { rev: 1 }, status: "ok" });
  await tick();
  assert.equal(fake.reads("haghs/options/get"), options + 1);
  assert.equal(fake.reads("config_entries/get"), entries + 1);
});

test("5-12: A, B, back to A with a save of A still running: one queue for A, one save at a time, none lost", async () => {
  const fake = server();
  fake.hold = true;
  const home = context(fake);
  render(home);
  await tick();
  const state = pageState(home);
  change(state, "ignore_labels", "a", "add");
  await tick();
  assert.equal(fake.sets().length, 1); // the save of A is on its way
  render({ ...home, entry: { entry_id: "other", title: "Other" } });
  await tick();
  render(home); // back to A while its save still runs
  await tick();
  assert.equal(state.entryId, "home");
  change(state, "ignore_labels", "b", "add");
  await tick();
  assert.equal(fake.sets().length, 1, "at most one save of A in flight");
  fake.release();
  await tick();
  // The second save waits for the first and is built on what the first saved.
  assert.deepEqual(fake.sent.filter((message) => message.type === "haghs/options/set")
    .map((message) => [message.entry_id, message.changes]),
  [["home", { ignore_labels: ["a"] }], ["home", { ignore_labels: ["a", "b"] }]]);
  fake.release();
  await tick();
  assert.deepEqual(fake.stored.ignore_labels, ["a", "b"]);
  assert.equal(fake.sets().length, 2, "each save sent once");
  assert.deepEqual(state.status.ignore_labels, { kind: "saved" });
  assert.equal(state.queues.size, 2);
});

test("5-13: a failed translation load is tried again at the next drawing", async () => {
  const fake = server();
  let fail = true;
  const callWS = async (message) => {
    if (message.type === "frontend/get_translations" && fail) {
      fail = false;
      fake.sent.push(message);
      throw { code: "unknown_error", message: "x" };
    }
    return fake.callWS(message);
  };
  const ctx = context(fake, { hass: { language: "en", states: {}, callWS } });
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 1);
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 2);
  assert.equal(pageState(ctx).texts.labels.stale_threshold_hours, "Stale threshold (hours)");
  render(ctx);
  await tick();
  assert.equal(fake.reads("frontend/get_translations"), 2, "loaded once it worked");
});
