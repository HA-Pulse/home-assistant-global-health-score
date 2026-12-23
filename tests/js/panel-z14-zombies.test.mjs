// node --test: Z-20261214-14 point 3 (b5), the Zombies page: the entity ID sits in the row's ⋯ menu; grouped by device a row does
// not repeat its device.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { settle } from "./actions-support.mjs";
import { withDocument } from "./panel-q2-fixtures.mjs";
import { group, zombie } from "./panel-q4b-fixtures.mjs";
import { byClass, byTag, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

async function loadHooks() {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
}

const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;

// Two integration groups: zha (two zombies, +2) and hue (one, +0 by rounding); by device Hall (+2) and Garage (+0).
function snapshot({ gain = 2 } = {}) {
  const value = snapshotOf("snapshot-sample", { bulk: false });
  const items = [
    zombie("sensor.z1", "Alpha", null, { device_id: "d1", device_name: "Hall" }),
    zombie("sensor.z2", "Bravo", null, { device_id: "d1", device_name: "Hall" }),
    zombie("sensor.h1", "Charlie", null, { integration: "hue", device_id: "d2", device_name: "Garage" }),
  ];
  const rounding = { gain: 0, blocked_by: "rounding", blockers: [] };
  value.zombies = {
    total: 3, denominator: 100, items,
    groups: {
      integration: [{ ...group("zha", 2), gain: 2 }, { ...group("hue", 1), ...rounding }],
      device: [{ ...group("d1", 2, "Hall"), gain: 2 }, { ...group("d2", 1, "Garage"), ...rounding }],
      area: [],
    },
  };
  value.gains.rows = value.gains.rows.map((row) => (row.source === "zombies" ? { ...row, gain } : row));
  return value;
}

test("grouped by device a row leaves its device to the heading, also in a group of one (b6); other groupings keep it", async () => {
  await loadHooks();
  await withDom(async () => {
    const byDevice = renderZombies(pageCtx(snapshot(), { mode: "device" }));
    const [hall, garageGroup] = byClass(byDevice, "group");
    const hallRows = byClass(hall, "zrow");
    assert.deepEqual(hallRows.map((row) => textOf(row, "meta")),
      [null, null]);
    // b6 (Z-20261216-03; b4/b5: no heading, the row kept "Garage"): the group of one is headed by its device, the row
    // leaves it to the heading like the others.
    assert.equal(byTag(byClass(garageGroup, "ghead")[0], "b")[0].textContent, "Garage");
    const garage = byClass(garageGroup, "zrow")[0];
    assert.equal(textOf(garage, "meta"), null);
    const byIntegration = renderZombies(pageCtx(snapshot(), { mode: "integration" }));
    assert.ok(textOf(byClass(byIntegration, "zrow")[0], "meta").startsWith("Hall"));
  });
  resetRowHooks();
});

test("without P7 (not shipped or not loaded yet) the entity ID keeps a ⋯ menu of its own", async () => {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => { throw new TypeError("not shipped"); } });
  await settle();
  await withDom(async () => {
    const page = renderZombies(pageCtx(snapshot(), { mode: "integration" }));
    const [row] = byClass(page, "zrow");
    const acts = byClass(row, "acts")[0];
    assert.deepEqual(acts.children.map((node) => node.className), ["btn small", "row-menu"]);
    assert.equal(acts.children[0].textContent, EN.panel_action_ignore);
    const [menu] = byClass(row, "row-menu");
    assert.equal(byClass(menu, "dots")[0].getAttribute("aria-label"), EN.panel_action_more);
    const [entry] = byClass(menu, "row-menu-list")[0].children;
    assert.equal(entry.className, "eid-item");
    assert.equal(textOf(entry, "eid"), row.dataset.entityId);
  });
  resetRowHooks();
});

test("the P7 menu's Copy entry gives the focus back to ⋯ only while its menu is still open", async () => {
  await withDocument({}, async () => {
    const ctx = { t: (key, values) => format(EN, key, values), snapshot: { actions_enabled: {} } };
    const [wrap] = P7.zombieMoreMenu(zombie("sensor.z1", "Alpha", null), ctx);
    const dots = byTag(wrap, "button")[0];
    dots.focus = mock.fn();
    await dots.click();
    const copy = byClass(wrap, "eid-item")[0];
    await dots.click(); // closed before the copy came back
    copy.closeMenu();
    assert.equal(dots.focus.mock.callCount(), 0);
    await dots.click();
    // Opened anew while the first copy still ran: that copy's late close leaves the new menu open.
    copy.closeMenu();
    assert.equal(byClass(wrap, "hg-irr-menu").length, 1);
    assert.equal(dots.focus.mock.callCount(), 0);
    const again = byClass(wrap, "eid-item")[0];
    again.closeMenu();
    assert.equal(byClass(wrap, "hg-irr-menu").length, 0);
    assert.equal(dots.focus.mock.callCount(), 1);
  });
});
