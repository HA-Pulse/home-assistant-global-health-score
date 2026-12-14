// node --test: Q4 rebased onto #290. The Excluded search also looks at the integration titles the Zombies page
// heads its groups with (integration-names.js, `frontend/get_translations`), besides the domain and the frontend's
// own `component.<domain>.title`; the page asks for the titles once and draws again when they are there.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { integrationTitles, resetIntegrationTitles } from "../../custom_components/haghs/panel/frontend/integration-names.js";
import { pageContext, walk, withDocument } from "./panel-290-fixtures.mjs";

const TITLES = { "component.zha.title": "Zigbee Home Automation", "component.hue.title": "Philips Hue" };

function row(name, integration) {
  const id = `sensor.${name.toLowerCase().replaceAll(" ", "_")}`;
  return {
    kind: "label", via: "entity", entity_id: id, entity_ids: [id], name, label_id: "ignore", label_name: "Ignore",
    pattern: null, helper: null, target_id: null, would_count: false, set_by: "home_assistant",
    undo: { kind: "remove_label", label_id: "ignore" }, device_name: null, integration,
  };
}

const SNAPSHOT = { exclusions: { counts: { label: 2 }, items: [row("Fridge plug", "zha"), row("Desk lamp", "hue")] } };

// A hass whose frontend has no localize title for zha and an older one for hue; get_translations answers TITLES.
function fakeHass() {
  const localize = mock.fn((key) => (key === "component.hue.title" ? "Hue Bridge" : ""));
  const callWS = mock.fn(async (message) => ({
    resources: Object.fromEntries(message.integration.map((domain) => [`component.${domain}.title`, TITLES[`component.${domain}.title`]])),
  }));
  return { localize, callWS, locale: { language: "en" } };
}

async function excludedPage(ctx) {
  const { render } = await import("../../custom_components/haghs/panel/frontend/pages/excluded.js");
  const page = render(ctx);
  // b4 (U2): the row's name has its own node; the details and the entity ID follow it.
  return walk(page, (node) => node.tagName === "LI")
    .map((item) => walk(item, (node) => node.className === "name")[0].textContent);
}

test("a row whose integration has a title from get_translations but none from localize is found by that title", () =>
  withDocument(async () => {
    resetIntegrationTitles();
    const hass = fakeHass();
    integrationTitles(hass, "en", ["zha", "hue"], () => {}); // the Zombies page loaded the titles already
    await new Promise((resolve) => setImmediate(resolve));
    const find = (query) => {
      const ctx = pageContext(SNAPSHOT, { entryId: "e1", filter: "all", shown: 100, query });
      ctx.hass = hass;
      return excludedPage(ctx);
    };
    assert.deepEqual(await find("zigbee"), ["Fridge plug"]);
    assert.deepEqual(await find("philips"), ["Desk lamp"]);
    // What it found before stays: the domain and the frontend's own title.
    assert.deepEqual(await find("zha"), ["Fridge plug"]);
    assert.deepEqual(await find("hue bridge"), ["Desk lamp"]);
    assert.equal(hass.callWS.mock.callCount(), 1); // cached: the page asks for nothing again
    resetIntegrationTitles();
  }));

test("the page asks for the titles of its rows once and draws again when they are there", () =>
  withDocument(async () => {
    resetIntegrationTitles();
    const ctx = pageContext(SNAPSHOT, { entryId: "e1", filter: "all", shown: 100, query: "zigbee" });
    ctx.hass = fakeHass();
    assert.deepEqual(await excludedPage(ctx), []); // before the answer: domain and localize title only
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(ctx.hass.callWS.mock.calls.map((call) => call.arguments[0]), [
      { type: "frontend/get_translations", language: "en", category: "title", integration: ["zha", "hue"] },
    ]);
    assert.equal(ctx.redraw.mock.callCount(), 1);
    assert.deepEqual(await excludedPage(ctx), ["Fridge plug"]);
    assert.equal(ctx.hass.callWS.mock.callCount(), 1);
    resetIntegrationTitles();
  }));
