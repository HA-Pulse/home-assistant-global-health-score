// node --test: b6 (Z-20261216-03) Zombies, display and texts only. (1) A zombie that is the only one of its
// integration (or device, or area) gets its own group: a header with the group's name, count and gain chip, like every
// other group, open at first, so it never reads as a row of the group above it (b4/b5 drew it as a plain row without a
// header). (2) On a phone a row's details wrap instead of being cut with an ellipsis, so the time at their end stays in
// sight (Zombies and Excluded). (3) The note under the list: the title "How the actions work" with three short lines
// in sight, the rest behind its (i). (4) The page head names the points it gives as the global score's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { bulkReady, group, zombie } from "./panel-q4b-fixtures.mjs";
import { byClass, byFocus, byTag, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const SINCE = "2026-12-10T08:00:00+00:00";

// Two zombies of one integration (two phones, each its own device) and one zombie that is the only one of its own
// integration, as on the owner's phone (neutral names).
function snapshot() {
  const value = snapshotOf("snapshot-sample", { bulk: true });
  const items = [
    zombie("sensor.phone_a_battery", "Phone A battery", SINCE,
      { integration: "mobile_app", device_id: "dev_a", device_name: "Phone A" }),
    zombie("sensor.phone_b_battery", "Phone B battery", SINCE,
      { integration: "mobile_app", device_id: "dev_b", device_name: "Phone B" }),
    zombie("switch.speaker_loudness", "Speaker loudness", SINCE,
      { integration: "acme_audio", device_id: "dev_s", device_name: "Speaker" }),
  ];
  value.zombies = {
    total: 3, denominator: 100, items,
    groups: {
      integration: [{ ...group("mobile_app", 2), gain: 2 }, group("acme_audio", 1)],
      device: [group("dev_a", 1, "Phone A"), group("dev_b", 1, "Phone B"), group("dev_s", 1, "Speaker")],
      area: [group(null, 3)],
    },
  };
  value.causes.items = [{ ...value.causes.items[0], cost: 1, entity_ids: items.map((item) => item.entity_id) }];
  return value;
}

const headOf = (box) => byClass(box, "ghead")[0] ?? null;
const nameOf = (box) => byTag(headOf(box), "b")[0]?.textContent ?? null;
const rowIds = (box) => byClass(box, "zrow").map((row) => row.dataset.entityId);

test("the group of one closes and opens with its header like the other groups", async () => {
  const state = { mode: "integration" };
  const ctx = pageCtx(snapshot(), state);
  const page = await withDom(() => renderZombies(ctx));
  const head = headOf(byClass(page, "group")[1]);
  await head.click({});
  assert.equal(state.open["integration:acme_audio"], false);
  const closed = await withDom(() => renderZombies(ctx));
  const box = byClass(closed, "group")[1];
  assert.equal(headOf(box).getAttribute("aria-expanded"), "false");
  assert.deepEqual(rowIds(box), []);
  assert.equal(nameOf(box), "acme_audio", "closed, the group still shows its name");
});

test("selecting: the group of one has its group checkbox, which selects its zombie", async () => {
  await bulkReady(); // the bulk module, loaded and settled (one settle after loadBulk alone can be too few)
  const state = { mode: "integration" };
  const ctx = pageCtx(snapshot(), state);
  await withDom(() => renderZombies(ctx));
  state.selection.on = true;
  let page = await withDom(() => renderZombies(ctx));
  const box = byClass(page, "group")[1];
  assert.equal(box.children[0].className, "ghead-sel", "checkbox and header on one line, as in every group");
  const check = byFocus(page, "bulk-group-integration:acme_audio");
  assert.ok(check, "the group of one has a group checkbox");
  assert.equal(check.getAttribute("aria-label"), "Select all in acme_audio");
  await check.click({});
  assert.deepEqual([...state.selection.ids], ["switch.speaker_loudness"]);
  page = await withDom(() => renderZombies(ctx));
  assert.equal(byFocus(page, "bulk-count").textContent, "1 selected");
  assert.deepEqual(byClass(page, "zrow").filter((row) => row.classList.contains("on")).map((row) => row.dataset.entityId),
    ["switch.speaker_loudness"]);
});

test("no zombie entities is said only after a complete calculation", async () => {
  const empty = (complete) => ({ ...snapshot(), complete, zombies: { total: 0, denominator: 100, items: [], groups: {} } });
  const said = async (complete) => byClass(await withDom(() => renderZombies(pageCtx(empty(complete), {}))), "empty-list")
    .map((node) => node.textContent);
  assert.deepEqual(await said(true), ["No zombie entities."]);
  assert.deepEqual(await said(false), []);
});

test("the page head says what the missing values cost the score", async () => {
  const page = await withDom(() => renderZombies(pageCtx(snapshot(), {})));
  // The first line says what a zombie entity is.
  assert.equal(byClass(page, "page-sub")[0].textContent, "Entities that have not answered for a while.");
  assert.equal(byClass(page, "page-sub")[1].textContent, "3 of 100 entries · that costs 1 point");
  assert.equal(EN.panel_zombies_cost, "that costs {points} points");
});
