// node --test: Q4c links from the overview to the list pages. "What helps most" gets "Open the repairs list" and
// "Open the updates list" next to Home Assistant's page (like "Open the zombie list"); the advisor's repairs and
// updates rows and the notes on dead and empty devices open their list page while there is a snapshot (the pages
// draw from it), else they keep their link into Home Assistant. Every such link remembers the overview for Back.
import assert from "node:assert/strict";
import { test } from "node:test";

import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { listCtx, loadP7, q4cSnapshot, update, withPageDom } from "./panel-q4c-fixtures.mjs";
import { byTag } from "./panel-q8-fixtures.mjs";

const DEDUCTIONS = [
  { source: "repairs", pillar: "application", points: -5, count: 2 },
  { source: "updates", pillar: "application", points: -4, count: 2 },
];

function gainRow(source, fix) {
  return { source, pillar: "application", points: -5, count: 2, gain: 3, fix, volatile: false, blocked_by: null, blockers: [] };
}

function overviewCtx(snapshot) {
  const ctx = listCtx(snapshot);
  ctx.stateObj = {
    entity_id: "sensor.system_ha_global_health_score", state: "91", last_updated: "x",
    attributes: {
      hardware_score: 100, application_score: 91, score_deductions: DEDUCTIONS,
      repair_count: 2, repairs: ["hue/a", "zha/b"], dead_device_count: 2, dead_devices: ["Plug", "Lamp"],
      dead_device_ids: ["p", "l"], empty_device_count: 1, empty_devices: ["Bridge"], empty_device_ids: ["b"],
      pillar_fallback_count: 0,
    },
  };
  return ctx;
}

function completeSnapshot() {
  const snapshot = q4cSnapshot({ updates: [update("update.a"), update("update.b")] });
  snapshot.complete = true;
  snapshot.gains = { rows: [gainRow("repairs", "/config/repairs"), gainRow("updates", "/config/updates")], together: null, held: [] };
  return snapshot;
}

const linksTo = (page, href) => byTag(page, "a").filter((link) => link.href === href);

test("What helps most: the repairs and updates rows link to their list page before HA's page, Back returns here",
  async () => {
    await loadP7(null);
    await withPageDom(async () => {
      const page = render(overviewCtx(completeSnapshot()));
      const repairs = linksTo(page, "/haghs/repairs?entry=e1");
      const updates = linksTo(page, "/haghs/updates?entry=e1");
      assert.deepEqual(repairs.map((link) => [link.textContent, link.dataset.focusKey]), [
        [EN.panel_help_open_repairs, "help-list-repairs"],
      ]);
      assert.deepEqual(updates.map((link) => [link.textContent, link.dataset.focusKey]), [
        [EN.panel_help_open_updates, "help-list-updates"],
      ]);
      for (const link of [...repairs, ...updates]) assert.deepEqual(link.back, { page: "overview", search: "?entry=e1" });
      // HA's own pages stay as the next link.
      assert.equal(linksTo(page, "/config/repairs").length, 1);
      assert.equal(linksTo(page, "/config/updates").length, 1);
    });
  });

test("the notes on dead devices and devices without entities open the devices page", async () => {
  await loadP7(null);
  await withPageDom(async () => {
    const page = render(overviewCtx(completeSnapshot()));
    const notes = linksTo(page, "/haghs/devices?entry=e1");
    assert.deepEqual(notes.map((link) => link.dataset.focusKey), ["note-dead_devices", "note-empty_devices"]);
    for (const link of notes) assert.deepEqual(link.back, { page: "overview", search: "?entry=e1" });
  });
});

test("without a complete snapshot the advisor's repairs and updates rows open the list pages; without any snapshot "
  + "every row keeps its link into Home Assistant", async () => {
  await loadP7(null);
  await withPageDom(async () => {
    const snapshot = completeSnapshot();
    snapshot.complete = false;
    let page = render(overviewCtx(snapshot));
    assert.deepEqual(linksTo(page, "/haghs/repairs?entry=e1").map((link) => link.dataset.focusKey), ["row-repairs"]);
    assert.deepEqual(linksTo(page, "/haghs/updates?entry=e1").map((link) => link.dataset.focusKey), ["row-updates"]);

    page = render(overviewCtx(null));
    assert.equal(byTag(page, "a").filter((link) => link.href.startsWith("/haghs/")).length, 0);
    assert.deepEqual(linksTo(page, "/config/repairs").map((link) => link.dataset.focusKey), ["row-repairs"]);
    const notes = byTag(page, "a").filter((link) => link.dataset.focusKey?.startsWith("note-"));
    // HA's device list for two dead devices, the device page for the one empty device (view-model deviceLink).
    assert.deepEqual(notes.map((link) => link.href), ["/config/devices/dashboard", "/config/devices/device/b"]);
  });
});
