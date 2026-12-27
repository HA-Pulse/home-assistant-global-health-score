// node --test: Q4 lists behind the overview's rows and notes (failed integration entries with reason and link,
// repairs, updates, overdue sensors, dead and empty devices, entities without a unique ID), the integration names
// from Home Assistant's "title" translations, the value lines (incomplete pillars, recorder, conditional labels)
// and the overview drawing them. Display only: every list is the attribute behind its row.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  integrationName, integrationTitles, resetIntegrationTitles,
} from "../../custom_components/haghs/panel/frontend/integration-names.js";
import {
  entryHref, failedEntries, splitEntryLabel,
} from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const settle = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

function configEntry(fields) {
  return { entry_id: "e1", domain: "hue", title: "Living room", state: "setup_retry", reason: null, ...fields };
}

test("the link to one entry is HA's own form: the integration page with #config_entry= in the hash", () => {
  assert.equal(entryHref("hue", "01JABC"), "/config/integrations/integration/hue#config_entry=01JABC");
  assert.equal(entryHref("hue", null), "/config/integrations/integration/hue");
  assert.deepEqual(splitEntryLabel("hue: Living room: east"), { domain: "hue", title: "Living room: east" });
  assert.deepEqual(splitEntryLabel("met"), { domain: "met", title: "" });
});

test("failed entries: name, integration, state and reason, linked to the entry; the failed one of two first", () => {
  const attributes = {
    integration_unhealthy_count: 3,
    integration_unhealthy_entries: ["hue: Living room", "met", "zha: Living room"],
  };
  const entries = [
    configEntry({ entry_id: "ok", state: "loaded" }),
    configEntry({ entry_id: "bad", state: "setup_retry", reason: " Unable to connect " }),
    configEntry({ entry_id: "m1", domain: "met", title: "", state: "setup_error", reason: "Invalid API key" }),
    configEntry({ entry_id: "z1", domain: "zha", state: "failed_unload" }),
  ];
  const model = failedEntries(attributes, entries, { hue: "Philips Hue", zha: "Zigbee Home Automation" }, EN);
  assert.deepEqual(model.items, [
    {
      key: "bad", name: "Living room", code: null, href: "/config/integrations/integration/hue#config_entry=bad",
      parts: ["Philips Hue", EN.panel_failed_setup_retry, "Unable to connect"],
    },
    {
      key: "m1", name: "met", code: null, href: "/config/integrations/integration/met#config_entry=m1",
      parts: [EN.panel_failed_setup_error, "Invalid API key"],
    },
    {
      key: "z1", name: "Living room", code: null, href: "/config/integrations/integration/zha#config_entry=z1",
      parts: ["Zigbee Home Automation", EN.panel_failed_failed_unload],
    },
  ]);
  assert.equal(model.more, 0);
});

test("failed entries: two entries with the same title get one config entry each; a capped list says how many more", () => {
  const attributes = { integration_unhealthy_count: 52, integration_unhealthy_entries: ["shelly: Plug", "shelly: Plug"] };
  const entries = [
    configEntry({ entry_id: "p1", domain: "shelly", title: "Plug", state: "setup_error" }),
    configEntry({ entry_id: "p2", domain: "shelly", title: "Plug", state: "setup_retry" }),
  ];
  const model = failedEntries(attributes, entries, {}, EN);
  assert.deepEqual(model.items.map((item) => item.key), ["p1", "p2"]);
  assert.equal(model.more, 50);
});

test("failed entries: without HA's entries the integration page; an entry that works again says so, no old reason", () => {
  const attributes = { integration_unhealthy_count: 1, integration_unhealthy_entries: ["hue: Living room"] };
  assert.deepEqual(failedEntries(attributes, null, {}, EN).items, [
    { key: "hue: Living room", name: "Living room", code: null, parts: ["hue"], href: "/config/integrations/integration/hue" },
  ]);
  const back = failedEntries(attributes, [configEntry({ state: "loaded", reason: "old" })], { hue: "Philips Hue" }, EN);
  assert.deepEqual(back.items[0].parts, ["Philips Hue", EN.panel_failed_recovered]);
  assert.equal(failedEntries({ integration_unhealthy_entries: [] }, [], {}, EN), null);
});

test("integration names: one title request per new domain, the domain until HA answers or when it has none", async () => {
  resetIntegrationTitles();
  const calls = [];
  const redraw = [];
  const hass = {
    async callWS(message) {
      calls.push(message);
      return { resources: { "component.mobile_app.title": "Mobile App" } };
    },
  };
  const page = () => redraw.push("page");
  assert.deepEqual(integrationTitles(hass, "de", ["mobile_app", "gone", "mobile_app"], page), {});
  assert.deepEqual(integrationTitles(hass, "de", ["mobile_app", "gone"], page), {}); // no second request
  assert.deepEqual(integrationTitles(hass, "de", ["gone"], () => redraw.push("other")), {});
  await settle();
  assert.deepEqual(calls, [{ type: "frontend/get_translations", language: "de", category: "title", integration: ["mobile_app", "gone"] }]);
  assert.deepEqual(redraw, ["page", "other"], "everybody who waits, each once");
  const titles = integrationTitles(hass, "de", ["mobile_app", "gone"], () => redraw.push(1));
  assert.deepEqual(titles, { mobile_app: "Mobile App" });
  assert.equal(integrationName(titles, "mobile_app"), "Mobile App");
  assert.equal(integrationName(titles, "gone"), "gone");
  assert.equal(calls.length, 1);
  // A failed request leaves the domain; nothing asks again in a loop.
  const failing = { callWS: async () => { throw new Error("lost"); } };
  integrationTitles(failing, "en", ["zha"], () => redraw.push(1));
  await settle();
  assert.deepEqual(integrationTitles(failing, "en", ["zha"], () => redraw.push(1)), {});
  resetIntegrationTitles();
});

// --- The overview drawing them ------------------------------------------------------------------------------------

function listsContext(calls) {
  const attributes = {
    hardware_score: 100, application_score: 95,
    score_deductions: [{ source: "integrations", pillar: "application", points: -5, count: 1 }],
    integration_unhealthy_count: 1, integration_unhealthy_entries: ["hue: Living room"],
    dead_device_count: 1, dead_devices: ["Hub"], dead_device_ids: ["d1"],
    conditional_ignore_active: true,
    db_size_mb: 12.5, recorder_keep_days: 10, recorder_filter_active: true, config_audit_bonus: 10,
    pillar_fallback_count: 0, pillar_fallbacks: [],
  };
  return overviewContext({
    state: "97",
    attributes,
    snapshot: {
      rev: 4, complete: true, scores: { global: 97 }, coverage: [], updates: [], zombies: { groups: { integration: [] } },
      gains: {
        rows: [{ source: "integrations", pillar: "application", points: -5, count: 1, gain: 3, fix: "/config/integrations/dashboard", blocked_by: null, blockers: [] }],
        together: null,
        held: [],
      },
    },
    async callWS(message) {
      calls.push(message);
      if (message.type === "config_entries/get") return [configEntry({ entry_id: "h1", reason: "Bridge offline" })];
      return { resources: { "component.hue.title": "Philips Hue" } };
    },
  });
}

test("the Zombies page asks HA for the names of its integration groups and heads the groups with them", async () => {
  resetIntegrationTitles();
  const calls = [];
  const ctx = listsContext(calls);
  ctx.hass.callWS = async (message) => {
    calls.push(message);
    return { resources: { "component.mobile_app.title": "Mobile App" } };
  };
  ctx.snapshot = {
    complete: true,
    zombies: {
      total: 1, denominator: 10,
      items: [{ entity_id: "sensor.phone", name: "Phone", integration: "mobile_app", reason: "unavailable" }],
      groups: { integration: [{ key: "mobile_app", name: "mobile_app", count: 1, gain: 1, blocked_by: null, blockers: [] }], device: [], area: [] },
    },
  };
  ctx.state.mode = "integration";
  withDocument(() => renderZombies(ctx));
  await settle();
  assert.deepEqual(calls, [{ type: "frontend/get_translations", language: "en", category: "title", integration: ["mobile_app"] }]);
  const page = withDocument(() => renderZombies(ctx));
  // b6 (Z-20261216-03; b4/b5: a plain row naming its group next to the zombie's name): a group of one is headed by
  // HA's name of its integration like every group, the row no longer names it.
  const [head] = page.find((node) => node.tag === "button" && node.className === "ghead");
  assert.equal(head.find((node) => node.tag === "b")[0].textContent, "Mobile App");
  const row = page.find((node) => node.className === "zrow")[0];
  assert.equal(row.find((node) => node.tag === "span" && node.className === "grp").length, 0);
  resetIntegrationTitles();
});
