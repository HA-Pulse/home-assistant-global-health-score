// node --test: the note on the devices page (H-20261214-21). It names the row's action ("Open in Home Assistant",
// since b4 the name is no link) and stands only under a list that shows a device: not when both lists are empty or
// not checked.
import assert from "node:assert/strict";
import { test } from "node:test";

import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { DEVICES, listCtx, q4cSnapshot } from "./panel-q4c-fixtures.mjs";
import { byClass, withDom } from "./panel-q8-fixtures.mjs";

const NONE = { total: 0, truncated: false, items: [] };
// Only the devices note: the "N more" line of a capped list shares the `note` class.
const notesOf = (page) => byClass(page, "note").map((node) => node.textContent).filter((text) => text === EN.panel_devices_note);

test("devices note: names the row's action, not a link on the name", () => {
  assert.ok(EN.panel_devices_note.includes(`"${EN.panel_fix_open}"`));
  assert.ok(!EN.panel_devices_note.includes("Each name"));
});

test("devices note: under the last card while a list shows a device", async () => {
  await withDom(async () => {
    const page = renderDevices(listCtx(q4cSnapshot()));
    assert.deepEqual(notesOf(page), [EN.panel_devices_note]);
    const cards = byClass(page, "card");
    assert.deepEqual(notesOf(cards.at(-1)), [EN.panel_devices_note]);
    const onlyEmpty = structuredClone(DEVICES);
    onlyEmpty.dead = structuredClone(NONE);
    assert.deepEqual(notesOf(renderDevices(listCtx(q4cSnapshot({ devices: onlyEmpty })))), [EN.panel_devices_note]);
    // Only dead devices: the second list empty, then not checked; the note stays, under the last card as before.
    const onlyDead = structuredClone(DEVICES);
    onlyDead.empty = structuredClone(NONE);
    const snapshot = q4cSnapshot({ devices: onlyDead });
    for (const status of [null, "failed"]) {
      if (status) snapshot.coverage.find((tile) => tile.check === "empty_devices").status = status;
      const deadOnly = renderDevices(listCtx(snapshot));
      assert.deepEqual(notesOf(deadOnly), [EN.panel_devices_note], `empty list ${status ?? "none"}`);
      assert.deepEqual(notesOf(byClass(deadOnly, "card").at(-1)), [EN.panel_devices_note]);
    }
  });
});

test("devices note: none when both lists are empty or not checked", async () => {
  await withDom(async () => {
    const empty = q4cSnapshot({ devices: { dead: structuredClone(NONE), empty: structuredClone(NONE) } });
    let page = renderDevices(listCtx(empty));
    assert.ok(page.textContent.includes(EN.panel_devices_dead_none) && page.textContent.includes(EN.panel_devices_empty_none));
    assert.deepEqual(notesOf(page), []);
    for (const check of ["dead_devices", "empty_devices"]) {
      empty.coverage.find((tile) => tile.check === check).status = "failed";
    }
    page = renderDevices(listCtx(empty));
    assert.ok(page.textContent.includes(EN.panel_list_not_checked));
    assert.deepEqual(notesOf(page), []);
  });
});
