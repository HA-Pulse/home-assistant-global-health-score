// node --test: Q4c list pages (repairs, updates, dead and empty devices): their routes (b6: tabs too), what each row
// shows and where it links (a repair always to Home Assistant's repairs page, a device to its device page), the capped
// and empty lists, Back, and (b6) Install… on every row Home Assistant can install.
import assert from "node:assert/strict";
import { test } from "node:test";

import { resetIntegrationTitles } from "../../custom_components/haghs/panel/frontend/integration-names.js";
import { repairTitle, resetIssueTexts } from "../../custom_components/haghs/panel/frontend/issue-titles.js";
import {
  REPAIRS_PATH, devicePath, devicesModel, repairsModel, updatesModel,
} from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import {
  PAGES, backState, backTarget, pageForPath, pageHref, resolveRoute, tabs,
} from "../../custom_components/haghs/panel/frontend/router.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { DEVICES, REPAIRS, listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byFocus, byTag, find, t, withDom } from "./panel-q8-fixtures.mjs";

const ALL = PAGES.map((page) => page.id);
const rowsOf = (page) => byClass(page, "lrow");
// b5 (Z-20261214-14): every update row has a ⋯ menu with "Copy entity ID". Where no row has Install…, these are the
// page's only buttons: every one inside a row's `.row-menu`, per row (`keys`, in order) exactly its ⋯ and its copy
// entry, and no Install… by focus key or by name.
function assertOnlyMenuButtons(root, keys, message = undefined) {
  const buttons = byTag(root, "button");
  const inMenus = new Set(byClass(root, "row-menu").flatMap((menu) => byTag(menu, "button")));
  assert.ok(buttons.every((button) => inMenus.has(button)), message ?? "every button sits in a row's ⋯ menu");
  assert.deepEqual(buttons.map((button) => [button.className, button.textContent, button.dataset.focusKey]),
    keys.flatMap((key) => [["dots", "", `more-${key}`], ["eid-item", `${EN.panel_action_copy_id}${key}`, `copy-${key}`]]),
    message);
  assert.equal(buttons.length, keys.length * 2, message);
  for (const key of keys) assert.equal(byFocus(root, `install-${key}`), null, message);
  assert.ok(!buttons.some((button) => button.textContent === EN.panel_action_install), message);
}
const linksOf = (node) => byTag(node, "a").filter((link) => !link.classList.contains("page-back"));

// b6 (owner decision B-20261216-104400): the three list pages are tabs too, always there (before: no tab).
test("the list pages have their own URL and a tab, wait for the snapshot, and Back returns to the overview", () => {
  for (const id of ["repairs", "updates", "devices"]) {
    const page = PAGES.find((item) => item.id === id);
    assert.ok(page, `the router knows the page ${id}`);
    assert.deepEqual([page.path, page.tab, page.snapshot], [id, true, true], id);
    assert.equal(pageForPath(`/${id}`, ALL), id);
    assert.equal(pageHref("/haghs", id, "?config_entry=e1&x=1"), `/haghs/${id}?entry=e1`);
    assert.deepEqual(resolveRoute("/haghs", `/${id}`, "?entry=e1", ALL), { page: id, replace: null, notLoaded: false });
    assert.ok(page.label in EN, page.label);
  }
  assert.deepEqual(tabs(ALL, "repairs", null).map((tab) => tab.id),
    ["overview", "zombies", "updates", "repairs", "devices", "excluded", "history", "settings"]);
  // Back on a list page opened from the overview steps back; opened by URL it leads to the overview.
  assert.deepEqual(backTarget(backState("overview", "?entry=e1"), "/haghs", "?entry=e1", ALL),
    { href: "/haghs?entry=e1", pop: true });
  assert.deepEqual(backTarget(null, "/haghs", "?entry=e1", ALL), { href: "/haghs?entry=e1", pop: false });
});

test("repairs: HA's title, integration and severity; every row links to the repairs page (HA has no URL for one)", () => {
  assert.equal(REPAIRS_PATH, "/config/repairs");
  const model = repairsModel(q4cSnapshot(), EN, { hue: "Philips Hue" }, {});
  assert.deepEqual(model.rows.map((row) => [row.key, row.href, row.integration, row.severity]), [
    ["hue/bridge_offline", "/config/repairs", "Philips Hue", "Critical"],
    ["zha/old_firmware/1", "/config/repairs", "zha", "Error"],
    ["met/gone", "/config/repairs", "met", null],
  ]);
  assert.deepEqual([model.total, model.more, model.empty], [3, 0, null]);
  // A repair's title is Home Assistant's: its translation with placeholders, else "<domain>: <key>".
  const texts = { "component.hue.issues.bridge_offline.title": "Bridge {name} is offline ({missing})" };
  assert.equal(repairTitle(texts, REPAIRS.items[0]), "Bridge Living room is offline ({missing})");
  assert.equal(repairTitle(texts, REPAIRS.items[1]), "zha: old_firmware/1");
  assert.equal(repairTitle({}, { domain: "met", issue_id: "x", translation_key: "y" }), "met: y");
});

test("the repairs page draws title, integration and severity per counted repair and asks HA for the words",
  async () => {
    resetIntegrationTitles();
    resetIssueTexts();
    const calls = [];
    const callWS = async (message) => {
      calls.push(message);
      if (message.category === "title") return { resources: { "component.hue.title": "Philips Hue" } };
      return { resources: { "component.hue.issues.bridge_offline.title": "Bridge {name} is offline" } };
    };
    await withDom(async () => {
      const ctx = listCtx(q4cSnapshot(), { callWS });
      renderRepairs(ctx);
      await settle();
      const page = renderRepairs(ctx);
      assert.deepEqual(calls.map((call) => [call.category, call.integration]).sort(), [
        ["issues", ["hue", "met", "zha"]], ["title", ["hue", "zha", "met"]],
      ]);
      const rows = rowsOf(page);
      // b4 (U2): the row's one action, "Open in Home Assistant", after its text.
      assert.deepEqual(rows.map((row) => row.textContent), [
        `Bridge Living room is offlinePhilips Hue · Critical${EN.panel_fix_open}`,
        `zha: old_firmware/1zha · Error${EN.panel_fix_open}`,
        `met: gonemet${EN.panel_fix_open}`,
      ]);
      assert.deepEqual(linksOf(page).map((link) => link.href), ["/config/repairs", "/config/repairs", "/config/repairs"]);
      const back = byClass(page, "page-back")[0];
      assert.equal(back.href, "/haghs?entry=e1");
      assert.equal(back.textContent, EN.panel_back);
      await back.dispatch("click", { button: 0 });
      assert.equal(ctx.back.follow.mock.callCount(), 1);
      assert.ok(page.textContent.includes(EN.panel_repairs_note));
      // b5 (owner design): the count in the page head's line, outside the card ("3 · …", no "// …" caption).
      assert.equal(byClass(page, "page-sub")[0].textContent, `3 · ${EN.panel_cap_repairs.replace(/^\/\/\s*/, "")}`);
    });
    resetIntegrationTitles();
    resetIssueTexts();
  });

test("repairs: a capped list says how many more; none counted and a check that did not run say so", async () => {
  await withDom(async () => {
    const capped = q4cSnapshot({ repairs: { ...REPAIRS, total: 60, truncated: true } });
    const page = renderRepairs(listCtx(capped));
    assert.ok(page.textContent.includes(t("panel_list_more", { count: 57 })));
    const none = renderRepairs(listCtx(q4cSnapshot({ repairs: { total: 0, truncated: false, items: [] } })));
    assert.equal(rowsOf(none).length, 0);
    assert.ok(none.textContent.includes(EN.panel_repairs_empty));
    const failed = q4cSnapshot({ repairs: { total: 0, truncated: false, items: [] } });
    failed.coverage.find((tile) => tile.check === "repairs").status = "failed";
    assert.ok(renderRepairs(listCtx(failed)).textContent.includes(EN.panel_list_not_checked));
  });
});

test("devices: dead and empty devices in two cards, each with its area and a link to its device page", async () => {
  assert.equal(devicePath("abc123"), "/config/devices/device/abc123");
  const model = devicesModel(q4cSnapshot());
  assert.deepEqual(model.dead.rows.map((row) => [row.name, row.href, row.area]), [
    ["Smart Plug", "/config/devices/device/dev_plug", "Kitchen"],
    ["Desk Lamp", "/config/devices/device/dev_lamp", null],
  ]);
  await withDom(async () => {
    const page = renderDevices(listCtx(q4cSnapshot()));
    const cards = find(page, (node) => node.dataset?.list !== undefined);
    assert.deepEqual(cards.map((card) => card.dataset.list), ["dead", "empty"]);
    // b4 (U2): the name plain, "Open in Home Assistant" as the row's one action links to the device page.
    assert.deepEqual(rowsOf(cards[0]).map((row) => row.textContent),
      [`Smart PlugKitchen${EN.panel_fix_open}`, `Desk Lamp${EN.panel_fix_open}`]);
    assert.deepEqual(linksOf(cards[1]).map((link) => [link.textContent, link.href]), [
      [EN.panel_fix_open, "/config/devices/device/dev_bridge"],
    ]);
    assert.deepEqual(byClass(cards[1], "name").map((node) => node.textContent), ["Old Bridge"]);
    // b5 (owner design): each list's heading stands above its card, outside it.
    const headings = byClass(page, "list-heading").map((node) => node.children[0].textContent);
    assert.ok(headings[0].startsWith(EN.panel_devices_dead) && headings[1].startsWith(EN.panel_devices_empty));
    assert.ok(page.textContent.includes(EN.panel_devices_note));
    assert.equal(byClass(page, "page-back").length, 1);
  });
});

test("devices: a capped list says how many more; an empty one says none; a failed check says not checked", async () => {
  const devices = structuredClone(DEVICES);
  devices.dead.total = 130;
  devices.dead.truncated = true;
  devices.empty = { total: 0, truncated: false, items: [] };
  await withDom(async () => {
    const snapshot = q4cSnapshot({ devices });
    let page = renderDevices(listCtx(snapshot));
    assert.ok(page.textContent.includes(t("panel_list_more", { count: 128 })));
    assert.ok(page.textContent.includes(EN.panel_devices_empty_none));
    snapshot.coverage.find((tile) => tile.check === "empty_devices").status = "failed";
    page = renderDevices(listCtx(snapshot));
    assert.ok(page.textContent.includes(EN.panel_list_not_checked));
    assert.ok(!page.textContent.includes(EN.panel_devices_empty_none));
  });
});

// b6 (owner decision B-20261216-104400, question 2): Install… on every row Home Assistant can install, also with one
// counted update (before b6: only with more than one; the overview's own Install is unchanged).
test("updates: the counted updates with their versions; Install per row, also with a single one", async () => {
  await loadP7();
  await withDom(async () => {
    // update.b does not count and has no counts_from: not listed (panel-b6-need-updates.test.mjs).
    const one = q4cSnapshot({ updates: [update("update.a"), update("update.b", { counted: false })] });
    assert.deepEqual(updatesModel(one, {}).rows.map((row) => row.key), ["update.a"]);
    let page = renderUpdates(listCtx(one));
    // b4 (U2): Install… as the row's one main action, "Open in Home Assistant" in its ⋯ menu. b5 (Z-20261214-14): no
    // entity ID line under the name (two lines at most); the ID is the row's ⋯ menu ("Copy entity ID").
    assert.deepEqual(rowsOf(page).map((row) => row.textContent),
      [`a1.0 → 1.1${EN.panel_action_install}${EN.panel_fix_open}${EN.panel_action_copy_id}update.a`]);
    assert.deepEqual(byTag(page, "button").map((button) => [button.textContent, button.dataset.focusKey, button.disabled]), [
      [EN.panel_action_install, "install-update.a", false],
      ["", "more-update.a", false],
      [`${EN.panel_action_copy_id}update.a`, "copy-update.a", false],
    ]);
    const menu = byClass(page, "row-menu")[0];
    assert.ok(byTag(menu, "a").some((link) => link.dataset.focusKey === "open-update.a"), "Open in Home Assistant in ⋯");

    const two = q4cSnapshot({ updates: [update("update.a"), update("update.b"), update("update.c", { installable: false })] });
    page = renderUpdates(listCtx(two));
    // b4 (U2): next to Install… the row's ⋯ menu (with Open in Home Assistant).
    assert.deepEqual(byTag(page, "button").map((button) => [button.textContent, button.dataset.focusKey, button.disabled]), [
      [EN.panel_action_install, "install-update.a", false],
      ["", "more-update.a", false],
      [`${EN.panel_action_copy_id}update.a`, "copy-update.a", false], // b5: the entity ID in the ⋯ menu
      [EN.panel_action_install, "install-update.b", false],
      ["", "more-update.b", false],
      [`${EN.panel_action_copy_id}update.b`, "copy-update.b", false],
      ["", "more-update.c", false], // b5: a row without Install… has ⋯ with the entity ID too
      [`${EN.panel_action_copy_id}update.c`, "copy-update.c", false],
    ]);
    assert.ok(rowsOf(page)[2].textContent.includes(EN.panel_dialog_update_not_installable));
    assert.equal(byFocus(page, "install-update.c"), null);
    assert.ok(linksOf(page).some((link) => link.href === "/config/updates"));

    const off = q4cSnapshot({ updates: [update("update.a"), update("update.b")], enabled: { install_update: false } });
    assertOnlyMenuButtons(renderUpdates(listCtx(off)), ["update.a", "update.b"], "no Install while the snapshot does not allow it");
    const none = q4cSnapshot({ updates: [] });
    assert.ok(renderUpdates(listCtx(none)).textContent.includes(EN.panel_updates_empty));
  });
});

test("updates without P7's module show the list without buttons", async () => {
  await loadP7(null);
  await withDom(async () => {
    const page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.a"), update("update.b")] })));
    assert.equal(rowsOf(page).length, 2);
    assertOnlyMenuButtons(page, ["update.a", "update.b"]);
  });
  await loadP7();
});
