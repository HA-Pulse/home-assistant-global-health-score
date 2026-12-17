// node --test: Z-20261214-14 point 3 (b5), the Zombies page. "+0: less than one point after rounding" and the +0 chip
// are gone: a points chip only from one point on, the sum of all zombies in the page header (Python's gain of the
// zombies row), the group's sum in its header; the entity ID sits in the row's ⋯ menu; grouped by device a row does
// not repeat its device.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { groupChip, zombieView } from "../../custom_components/haghs/panel/frontend/displays.js";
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

test("groupChip: from one point on; +0 (whatever holds it) and a missing gain give no chip", () => {
  assert.equal(groupChip(EN, { count: 3, gain: 5 }), "+5 together");
  assert.equal(groupChip(EN, { count: 1, gain: 1 }), "+1");
  for (const gain of [0, 0.4, null, undefined]) assert.equal(groupChip(EN, { count: 2, gain }), null, String(gain));
});

test("zombieView: no +0 chip and no reason on a group; the head says what they cost from one point on", () => {
  const view = zombieView(snapshot(), EN, { mode: "integration" }, "en", "UTC");
  assert.deepEqual(view.groups.map((item) => [item.name, item.chip, item.blocked]), [
    ["zha", "+2 together", null], ["hue", null, null],
  ]);
  // b5 (owner design): "cost 2 points" in the page's subtitle (one point: "cost 1 point"); b6 (Z-20261216-03) adds
  // whose points they are: "… of the global score".
  assert.equal(view.head.cost, "cost 2 points of the global score");
  assert.equal(zombieView(snapshot({ gain: 1 }), EN, {}, "en", "UTC").head.cost, "cost 1 point of the global score");
  // Below one point the zombies row's own points, as before b5 (code review of 9c779a3, point 2); never "+0".
  assert.equal(zombieView(snapshot({ gain: 0 }), EN, {}, "en", "UTC").head.cost, "−20 application points");
  const none = snapshotOf("snapshot-sample");
  none.gains.rows = none.gains.rows.filter((row) => row.source !== "zombies");
  assert.equal(zombieView(none, EN, {}, "en", "UTC").head.cost, null);
});

test("the page: no '+0' and no rounding text anywhere; the sum in the page header and the group header", async () => {
  await loadHooks();
  await withDom(async () => {
    const page = renderZombies(pageCtx(snapshot(), {}));
    assert.ok(!page.textContent.includes("+0"));
    assert.ok(!page.textContent.includes(EN.panel_blocked_rounding.replace("+0: ", "")));
    assert.equal(byClass(page, "why-zero").length, 0);
    // b5 (owner design): the page head outside the card, "3 of … entities · cost 2 points".
    assert.equal(byClass(page, "card-head").length, 0);
    const head = byClass(page, "page-head")[0];
    assert.equal(textOf(head, "page-title"), EN.panel_zombies_title);
    assert.ok(textOf(head, "page-sub").endsWith(" · cost 2 points of the global score"), textOf(head, "page-sub"));
    const [zha, hue] = byClass(page, "ghead");
    assert.equal(textOf(zha, "gain"), "+2 together");
    // The group of one (hue, +0) has no chip. b6 (Z-20261216-03; b5: a plain row with "hue" on it): its own header.
    assert.equal(byTag(hue, "b")[0].textContent, "hue");
    assert.equal(byClass(byClass(page, "group")[1], "gain").length, 0);
    assert.equal(byClass(page, "grp").length, 0);
  });
  resetRowHooks();
});

test("a row has two lines at most; its entity ID is the ⋯ menu's last entry and copies", async () => {
  await loadHooks();
  await withDom(async () => {
    const page = renderZombies(pageCtx(snapshot(), { mode: "integration" }));
    const rows = byClass(page, "zrow");
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.deepEqual(byClass(row, "txt")[0].children.map((node) => node.className), ["nm", "meta"]);
      assert.ok(!byClass(row, "txt")[0].textContent.includes("sensor."));
    }
  });
  resetRowHooks();
  await withDocument({}, async () => {
    const ctx = { t: (key, values) => format(EN, key, values), snapshot: { actions_enabled: {} } };
    const [wrap] = P7.zombieMoreMenu(zombie("sensor.z1", "Alpha", null), ctx);
    // The ⋯ button is a 44 px target.
    assert.match(byTag(wrap, "style")[0].textContent,
      /\.hg-irr-more > button \{[^}]*width: 44px; height: 44px; padding: 12px;/);
    const dots = byTag(wrap, "button")[0];
    await dots.click();
    const entries = byTag(wrap, "button").filter((node) => node.getAttribute("role") === "menuitem");
    const last = entries.at(-1);
    assert.equal(last.className, "eid-item");
    assert.equal(textOf(last, "eid-label"), EN.panel_action_copy_id);
    assert.equal(textOf(last, "eid"), "sensor.z1");
    const writeText = mock.fn(async () => {});
    const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText } }, configurable: true });
    try {
      await last.click();
      await settle();
      assert.deepEqual(writeText.mock.calls.map((call) => call.arguments), [["sensor.z1"]]);
      assert.equal(byClass(wrap, "hg-irr-menu").length, 0, "the menu closes after copying");
    } finally {
      if (saved) Object.defineProperty(globalThis, "navigator", saved);
      else delete globalThis.navigator;
    }
  });
});

test("grouped by device a row leaves its device to the heading, also in a group of one (b6); other groupings keep it", async () => {
  await loadHooks();
  await withDom(async () => {
    const byDevice = renderZombies(pageCtx(snapshot(), { mode: "device" }));
    const [hall, garageGroup] = byClass(byDevice, "group");
    const hallRows = byClass(hall, "zrow");
    assert.deepEqual(hallRows.map((row) => textOf(row, "meta")),
      [EN.panel_reason_unavailable, EN.panel_reason_unavailable]);
    // b6 (Z-20261216-03; b4/b5: no heading, the row kept "Garage"): the group of one is headed by its device, the row
    // leaves it to the heading like the others.
    assert.equal(byTag(byClass(garageGroup, "ghead")[0], "b")[0].textContent, "Garage");
    const garage = byClass(garageGroup, "zrow")[0];
    assert.equal(textOf(garage, "meta"), EN.panel_reason_unavailable);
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
