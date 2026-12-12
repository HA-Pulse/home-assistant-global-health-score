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
  conditionalNote, entryHref, failedEntries, incompleteText, listDomains, listFor, recorderLine, repairList,
  splitEntryLabel, updateList,
} from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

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

test("repairs, updates and the entity and device lists", () => {
  assert.deepEqual(repairList({ repair_count: 2, repairs: ["hassio/unhealthy", "zha"] }, { hassio: "Supervisor" }).items, [
    { key: "hassio/unhealthy", name: "Supervisor", code: "unhealthy", parts: [], href: null },
    { key: "zha", name: "zha", code: null, parts: [], href: null },
  ]);
  const snapshot = {
    updates: [
      { entity_id: "update.a", title: "Add-on A", installed: "1.0", latest: "1.1", counted: true },
      { entity_id: "update.b", title: "B", installed: "2", latest: "3", counted: false },
    ],
  };
  assert.deepEqual(updateList(snapshot).items, [{ key: "update.a", name: "Add-on A", code: null, parts: ["1.0 → 1.1"], href: null }]);
  const states = { "sensor.t": { attributes: { friendly_name: "Temperature" } } };
  const attributes = {
    stale_watch_count: 3, stale_watch_entities: ["sensor.t"],
    stale_candidate_count: 4, stale_candidates: ["sensor.t", "sensor.u"],
    unregistered_count: 1, unregistered_entities: "sensor.x",
    dead_device_count: 2, dead_devices: ["Hub", "Plug"], dead_device_ids: ["d1"],
    empty_device_count: 0, empty_devices: [],
  };
  const lists = { attributes, states, snapshot, configEntries: null, titles: {}, texts: EN };
  assert.deepEqual(listFor("stale", lists), {
    items: [{ key: "sensor.t", name: "Temperature", code: "sensor.t", parts: [], href: "/config/entities?more-info-entity-id=sensor.t" }],
    more: 2,
  });
  // The note counts the unwatched ones: 4 overdue, one of them watched.
  assert.deepEqual(listFor("stale_candidates", lists), {
    items: [{ key: "sensor.u", name: "sensor.u", code: null, parts: [], href: "/config/entities?more-info-entity-id=sensor.u" }],
    more: 2,
  });
  assert.deepEqual(listFor("unregistered", lists).items.map((item) => item.key), ["sensor.x"]);
  assert.deepEqual(listFor("dead_devices", lists).items, [
    { key: "d1", name: "Hub", code: null, parts: [], href: "/config/devices/device/d1" },
    { key: "1:Plug", name: "Plug", code: null, parts: [], href: null },
  ]);
  assert.equal(listFor("empty_devices", lists), null);
  assert.equal(listFor("zombies", lists), null); // the zombie row opens the Zombies page instead
  assert.deepEqual(listDomains({ integration_unhealthy_entries: ["hue: A", "met"], repairs: ["hue/x", "zha/y"] }), ["hue", "met", "zha"]);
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
  assert.deepEqual(integrationTitles(hass, "de", ["mobile_app", "gone", "mobile_app"], () => redraw.push(1)), {});
  assert.deepEqual(integrationTitles(hass, "de", ["mobile_app", "gone"], () => redraw.push(1)), {}); // no second request
  await settle();
  assert.deepEqual(calls, [{ type: "frontend/get_translations", language: "de", category: "title", integration: ["mobile_app", "gone"] }]);
  assert.equal(redraw.length, 1);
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

test("value lines: the pillars of an incomplete calculation, the recorder line, the conditional label note", () => {
  assert.equal(incompleteText({ pillar_fallbacks: [] }, EN), EN.panel_incomplete);
  assert.equal(incompleteText({ pillar_fallbacks: ["hardware", "application"] }, EN),
    format(EN, "panel_incomplete_pillars", { pillars: "Hardware, Application" }));
  assert.equal(recorderLine({ db_size_mb: 412.34, recorder_keep_days: 10, recorder_filter_active: true, config_audit_bonus: 5 }, EN),
    "Database 412.3 MB · recorder keeps 10 days · entity filter on · Config-Audit bonus 5/10");
  assert.equal(recorderLine({ db_size_mb: 0, recorder_keep_days: null, recorder_filter_active: false, config_audit_bonus: 0 }, EN),
    "Database size not measured · recorder not found · Config-Audit bonus 0/10");
  assert.equal(recorderLine({}, EN), null);
  assert.equal(conditionalNote({ conditional_ignore_active: false }, EN), null);
  assert.equal(conditionalNote({ conditional_ignore_active: true }, EN).text, EN.panel_note_conditional_ignore);
});

// --- The overview drawing them ------------------------------------------------------------------------------------

class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty() {} };
    this.listeners = {};
    this.className = "";
    this.open = false;
    this._text = "";
    // The (i) note of #295 on the overview and the Zombies page toggles classes.
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, on = !classes.has(name)) => (on ? classes.add(name) : classes.delete(name), on),
    };
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  get lastChild() {
    return this.children.at(-1);
  }

  append(...nodes) {
    this.children.push(...nodes.map((node) => (typeof node === "string" ? Object.assign(new FakeNode("#text"), { _text: node }) : node)));
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  addEventListener(name, fn) {
    this.listeners[name] = fn;
  }

  find(predicate) {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap((child) => child.find(predicate))];
  }
}

function withDocument(fn) {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (ns, tag) => new FakeNode(tag),
    createTextNode: (text) => Object.assign(new FakeNode("#text"), { _text: text }),
  };
  try {
    return fn();
  } finally {
    globalThis.document = previous;
  }
}

function overviewContext(calls) {
  const attributes = {
    hardware_score: 100, application_score: 95,
    score_deductions: [{ source: "integrations", pillar: "application", points: -5, count: 1 }],
    integration_unhealthy_count: 1, integration_unhealthy_entries: ["hue: Living room"],
    dead_device_count: 1, dead_devices: ["Hub"], dead_device_ids: ["d1"],
    conditional_ignore_active: true,
    db_size_mb: 12.5, recorder_keep_days: 10, recorder_filter_active: true, config_audit_bonus: 10,
    pillar_fallback_count: 0, pillar_fallbacks: [],
  };
  return {
    hass: {
      locale: { language: "en" },
      states: {},
      async callWS(message) {
        calls.push(message);
        if (message.type === "config_entries/get") return [configEntry({ entry_id: "h1", reason: "Bridge offline" })];
        return { resources: { "component.hue.title": "Philips Hue" } };
      },
    },
    texts: EN,
    t: (key, values) => format(EN, key, values),
    state: {},
    entry: { entry_id: "entry" },
    stateObj: { entity_id: "sensor.system_ha_global_health_score", state: "97", attributes },
    snapshot: {
      rev: 4, complete: true, scores: { global: 97 }, coverage: [], updates: [], zombies: { groups: { integration: [] } },
      gains: {
        rows: [{ source: "integrations", pillar: "application", points: -5, count: 1, gain: 3, fix: "/config/integrations/dashboard", blocked_by: null, blockers: [] }],
        together: null,
        held: [],
      },
    },
    link: (className, href, text) => Object.assign(new FakeNode("a"), { className: className ?? "", href, _text: text ?? "" }),
    href: (page) => `/haghs/${page}?entry=entry`,
    redraw: () => {},
  };
}

test("the overview: the failed integration row opens its entries with reason and entry link; notes and lines", async () => {
  resetIntegrationTitles();
  const calls = [];
  const ctx = overviewContext(calls);
  withDocument(() => render(ctx));
  await settle();
  const page = withDocument(() => render(ctx));
  assert.deepEqual(calls.map((call) => call.type).sort(), ["config_entries/get", "frontend/get_translations"]);
  const lists = page.find((node) => node.tag === "details" && node.className === "list");
  assert.deepEqual(lists.map((node) => node.dataset.source), ["integrations", "dead_devices"]);
  const [failed] = lists;
  assert.equal(failed.open, false);
  const link = failed.find((node) => node.tag === "a")[0];
  assert.equal(link.href, "/config/integrations/integration/hue#config_entry=h1");
  assert.equal(link.textContent, "Living room");
  assert.match(failed.textContent, /Philips Hue · Retrying setup · Bridge offline/);
  // Opened, the list stays open on the next drawing.
  failed.open = true;
  failed.listeners.toggle();
  const again = withDocument(() => render(ctx));
  assert.equal(again.find((node) => node.tag === "details" && node.dataset.source === "integrations")[0].open, true);
  const text = again.textContent;
  assert.ok(text.includes(EN.panel_note_conditional_ignore));
  assert.ok(text.includes("Database 12.5 MB · recorder keeps 10 days · entity filter on · Config-Audit bonus 10/10"));
  const note = again.find((node) => node.tag === "a" && node.href === "/haghs/excluded?entry=entry");
  assert.equal(note.length, 1);
  resetIntegrationTitles();
});

test("the overview: the incomplete banner names the pillar that fell back", () => {
  const ctx = overviewContext([]);
  ctx.stateObj.attributes.pillar_fallback_count = 1;
  ctx.stateObj.attributes.pillar_fallbacks = ["hardware"];
  ctx.snapshot = null;
  const page = withDocument(() => render(ctx));
  const banner = page.find((node) => node.className === "banner")[0];
  assert.equal(banner.textContent, format(EN, "panel_incomplete_pillars", { pillars: "Hardware" }));
  // Without a snapshot the advisor's own integration row opens the list too.
  assert.ok(page.find((node) => node.tag === "details" && node.dataset.source === "integrations").length === 1);
});

test("the Zombies page asks HA for the names of its integration groups and heads the groups with them", async () => {
  resetIntegrationTitles();
  const calls = [];
  const ctx = overviewContext(calls);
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
  withDocument(() => renderZombies(ctx));
  await settle();
  assert.deepEqual(calls, [{ type: "frontend/get_translations", language: "en", category: "title", integration: ["mobile_app"] }]);
  const page = withDocument(() => renderZombies(ctx));
  const head = page.find((node) => node.tag === "button" && node.className === "ghead")[0];
  assert.equal(head.find((node) => node.tag === "b")[0].textContent, "Mobile App");
  resetIntegrationTitles();
});
