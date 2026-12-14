// node --test: Q4 round 3: the overview's biggest zombie group is the Zombies page's first group, named by its
// integration title, when several groups share the largest count, also in a language whose order differs.
import assert from "node:assert/strict";
import { test } from "node:test";

import { helpModel, zombieView } from "../../custom_components/haghs/panel/frontend/displays.js";
import { resetIntegrationTitles } from "../../custom_components/haghs/panel/frontend/integration-names.js";
import { helpFor } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

const settle = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

function group(key, count) {
  return { key, name: key, count, gain: 3, blocked_by: null, blockers: [] };
}

// Python's order: count, then the domain. Two groups tie at the largest count.
function snapshot(first, second) {
  const zombie = (entityId, integration) => ({ entity_id: entityId, name: entityId, integration, reason: "unavailable" });
  return {
    complete: true,
    scores: { global: 80 },
    gains: {
      rows: [{ source: "zombies", pillar: "application", points: -6, count: 5, gain: 4, fix: "/config/entities", blocked_by: null, blockers: [] }],
      together: null,
      held: [],
    },
    zombies: {
      total: 5,
      denominator: 100,
      items: [zombie("sensor.a", first), zombie("sensor.b", second), zombie("sensor.c", "zha")],
      groups: { integration: [group(first, 2), group(second, 2), group("zha", 1)], device: [], area: [] },
    },
  };
}

function context(snap, language, resources) {
  const calls = [];
  return {
    calls,
    hass: {
      locale: { language },
      config: {},
      states: {},
      async callWS(message) {
        calls.push(message);
        return { resources };
      },
    },
    texts: EN,
    t: (key) => EN[key],
    state: {},
    entry: { entry_id: "entry" },
    stateObj: { attributes: {} },
    snapshot: snap,
    redraw: () => {},
  };
}

// The name of the Zombies page's first group as its page draws it.
function zombiesFirst(ctx) {
  const previous = globalThis.document;
  const node = (tag) => ({
    tag, children: [], dataset: {}, className: "", _text: "", listeners: {},
    // The (i) note of #295 on the Zombies page toggles classes; nothing here reads them.
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    append(...items) { this.children.push(...items); },
    setAttribute() {}, addEventListener() {},
    set textContent(value) { this._text = String(value); },
    get textContent() { return this._text + this.children.map((child) => child.textContent ?? "").join(""); },
  });
  globalThis.document = {
    createElement: node, createElementNS: (_ns, tag) => node(tag), createTextNode: (text) => ({ textContent: text }),
  };
  try {
    const page = renderZombies(ctx);
    const find = (item) => (item.className === "ghead" ? item : (item.children ?? []).map(find).find(Boolean));
    return find(page).children.find((child) => child.tag === "b").textContent;
  } finally {
    globalThis.document = previous;
  }
}

test("tied largest groups: the overview asks HA for every tied title and names the Zombies page's first group", async () => {
  resetIntegrationTitles();
  const snap = snapshot("hue", "met");
  const resources = { "component.hue.title": "Philips Hue", "component.met.title": "Meteorologisk institutt (Met.no)" };
  const ctx = context(snap, "en", resources);
  helpFor(ctx); // the first drawing asks HA
  await settle();
  assert.deepEqual(ctx.calls, [{ type: "frontend/get_translations", language: "en", category: "title", integration: ["hue", "met"] }]);
  const overview = helpFor(ctx).rows[0].group;
  assert.equal(overview, "biggest group: Meteorologisk institutt (Met.no) (2) +3");
  assert.equal(zombiesFirst(ctx), "Meteorologisk institutt (Met.no)");
  resetIntegrationTitles();
});

test("tied largest groups sort by the panel's language on the overview as on the Zombies page", async () => {
  resetIntegrationTitles();
  // Swedish puts Ö after Z; English puts it with O, before Z.
  const titles = { a_dom: "Zeta", b_dom: "Öresund" };
  const snap = snapshot("a_dom", "b_dom");
  assert.equal(helpModel(snap, EN, {}, titles, "sv").rows[0].group, "biggest group: Zeta (2) +3");
  assert.equal(zombieView(snap, EN, { mode: "integration", titles }, "sv").groups[0].name, "Zeta");
  assert.equal(helpModel(snap, EN, {}, titles, "en").rows[0].group, "biggest group: Öresund (2) +3");
  const ctx = context(snap, "sv", { "component.a_dom.title": "Zeta", "component.b_dom.title": "Öresund" });
  helpFor(ctx);
  await settle();
  assert.equal(helpFor(ctx).rows[0].group, "biggest group: Zeta (2) +3");
  assert.equal(zombiesFirst(ctx), "Zeta");
  resetIntegrationTitles();
});
