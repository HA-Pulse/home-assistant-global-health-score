// node --test: two fixes on the settings page. An exception while handling the answer to one save never stops the
// saves after it (the page shows the failure on that save's field); a stored value that is not one of a select's
// choices shows as such and stays selected, so picking a real choice sends it (shared stand-ins in
// settings-support.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";

import { ChangeQueue } from "../../custom_components/haghs/panel/frontend/pages/settings-model.js";
import { SAVED_MS, change } from "../../custom_components/haghs/panel/frontend/pages/settings-state.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { stillClock } from "./actions-support.mjs";
import { fixture, loaded, server, tick } from "./settings-support.mjs";

test("a failure while handling one save's answer does not stop the next save; the page shows it on that field", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  // A rejection nobody handles is collected here (and asserted at the end) instead of failing the test on its own,
  // so a queue that stops shows as the missing second save.
  const rejections = [];
  const collect = (reason) => rejections.push(reason);
  const runner = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", collect);
  t.after(() => {
    process.off("unhandledRejection", collect);
    for (const listener of runner) process.on("unhandledRejection", listener);
  });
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
  change(state, "stale_threshold_hours", 48); // queued behind the first save
  await tick();
  assert.deepEqual(fake.sets(), [{ storage_type: "ssd" }]);
  boom = 1; // handling the first answer throws
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [{ storage_type: "ssd" }, { stale_threshold_hours: 48 }]);
  assert.deepEqual(state.status.storage_type, { kind: "error", code: "page" });
  const page = render(ctx);
  const storage = page.all((node) => node.dataset.key === "storage_type")[0];
  assert.match(storage.text, /Something went wrong on this page\. Check the value; the details are in the browser console\./);
  fake.release(); // the next save is handled normally
  await tick();
  assert.deepEqual(state.status.stale_threshold_hours, { kind: "saved" });
  assert.equal(fake.stored.stale_threshold_hours, 48);
  assert.equal(errors.mock.callCount(), 1);
  assert.deepEqual(rejections, []);
});

test("when showing a failed answer fails as well, both are logged and the next save is still sent", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const sent = [];
  const handled = [];
  const queue = new ChangeQueue(
    async (item) => {
      sent.push(item);
      return { ok: true };
    },
    (item) => {
      handled.push(item);
      if (item === "first") throw new Error("handling failed");
    },
    () => {
      throw new Error("showing failed");
    },
  );
  queue.push("first");
  queue.push("second");
  await tick();
  assert.deepEqual(sent, ["first", "second"]);
  assert.deepEqual(handled, ["first", "second"]);
  assert.equal(queue.running, null);
  assert.deepEqual(
    errors.mock.calls.map((call) => [call.arguments[0], call.arguments[1].message]),
    [
      ["HAGHS settings: handling the answer to a save failed", "handling failed"],
      ["HAGHS settings: showing that failure failed as well", "showing failed"],
    ],
  );
});

test("a stored value outside a select's choices is shown as such and selected; picking a real choice sends it", async () => {
  const fake = server({ ...fixture("options-default").values, storage_type: "hdd" });
  const { ctx } = await loaded(fake, { section: "measurement" });
  const page = render(ctx);
  const select = page.all((node) => node.tagName === "SELECT" && node.id === "hg-storage_type")[0];
  const selected = select.children.filter((option) => option.selected);
  assert.deepEqual(selected.map((option) => [option.value, option.textContent]),
    [["hdd", "Current value: hdd (not in the list)"]]);
  assert.deepEqual(select.children.map((option) => option.value), ["hdd", "sd-card", "ssd", "emmc"]);
  select.value = "sd-card"; // the first real choice
  select.listeners.change();
  await tick();
  assert.deepEqual(fake.sets(), [{ storage_type: "sd-card" }]);
});

test("'Saved' stands next to the field for a moment only", async (t) => {
  const { ctx, state } = await loaded(server(), { section: "measurement" });
  state.status.update_interval = { kind: "saved" };
  const clock = stillClock(t);
  ctx.later = t.mock.fn();
  const said = () => render(ctx).text.includes(ctx.t("panel_settings_saved"));
  assert.equal(said(), true);
  assert.equal(ctx.later.mock.calls.at(-1).arguments[0], SAVED_MS);
  clock.tick(SAVED_MS);
  assert.equal(said(), false);
});
