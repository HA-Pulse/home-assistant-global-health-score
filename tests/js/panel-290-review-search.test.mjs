// node --test: #290 review of PR #294, the search. The caret moves to the end only when the shell gives focus back
// to a redrawn field, a row naming several integrations matches each, a capped list says that an empty search
// covers only the rows sent, and "All" over a capped list without rows says so instead of a blank card.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { excludedView } from "../../custom_components/haghs/panel/frontend/excluded-model.js";
import { rowMatches, searchField } from "../../custom_components/haghs/panel/frontend/list-filter.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { pageContext, withDocument } from "./panel-290-fixtures.mjs";

const settings = () => "/haghs/settings";

function label(n) {
  const id = `sensor.e${n}`;
  return {
    kind: "label", via: "entity", entity_id: id, entity_ids: [id], name: `E${n}`, label_id: "ignore", label_name: "Ignore",
    pattern: null, helper: null, target_id: null, would_count: false, set_by: "home_assistant",
    undo: { kind: "remove_label", label_id: "ignore" }, device_name: null, integration: "zha",
  };
}

test("review 2: a click into the field keeps the caret; only a focus given back after a redraw moves it to the end", () =>
  withDocument(() => {
    const restored = searchField({ value: "freezer", label: "Search", onInput: mock.fn() });
    restored.setSelectionRange = mock.fn();
    restored.dispatch("focus"); // the shell focuses the new field after a redraw
    assert.deepEqual(restored.setSelectionRange.mock.calls.map((call) => call.arguments), [[7, 7]]);
    restored.dispatch("pointerdown"); // later the user clicks into the middle of the text
    restored.dispatch("focus");
    assert.equal(restored.setSelectionRange.mock.callCount(), 1);

    const clicked = searchField({ value: "freezer", label: "Search", onInput: mock.fn() });
    clicked.setSelectionRange = mock.fn();
    clicked.dispatch("pointerdown");
    clicked.dispatch("focus");
    clicked.dispatch("focus");
    assert.equal(clicked.setSelectionRange.mock.callCount(), 0);
  }));

test("review 3: a row naming several integrations matches each one and each one's name", () => {
  const row = { name: "Mixed hub", entity_ids: ["sensor.a", "sensor.b"], device_name: "Mixed hub", integration: "hue zha" };
  const names = (domain) => ({ hue: "Philips Hue", zha: "Zigbee Home Automation" })[domain] ?? null;
  assert.equal(rowMatches(row, "zigbee", names), true);
  assert.equal(rowMatches(row, "philips", names), true);
  assert.equal(rowMatches(row, "hue", names), true);
  assert.equal(rowMatches(row, "shelly", names), false);
});

test("review 4: a capped list says that an empty search covers only the rows sent", () => {
  const items = Array.from({ length: 250 }, (_, n) => label(n));
  const capped = { exclusions: { counts: { label: 600 }, items, truncated: true } };
  const view = excludedView(capped, EN, { query: "basement" }, settings);
  assert.equal(view.noMatch, true);
  assert.equal(view.noMatchText, format(EN, "panel_no_match_truncated", { shown: 250 }));
  assert.equal(view.noMatchText, "Nothing matches the search. It covers only the first 250 rows listed here.");
  const whole = { exclusions: { counts: { label: 250 }, items, truncated: false } };
  assert.equal(excludedView(whole, EN, { query: "basement" }, settings).noMatchText, EN.panel_no_match);
});

test("review 6: \"All\" over a capped list without rows says so instead of a blank card", () => {
  const empty = { exclusions: { counts: { label: 5 }, items: [], truncated: true } };
  const view = excludedView(empty, EN, {}, settings);
  assert.equal(view.filter, "all");
  assert.equal(view.beyond, "None of these 5 are among the first 0 listed here.");
  assert.equal(excludedView(empty, EN, { query: "x" }, settings).beyond, view.beyond);
});

test("review 4 and 6 on the page: the capped no-match text and the sentence for an empty capped list", () =>
  withDocument(async () => {
    const { render } = await import("../../custom_components/haghs/panel/frontend/pages/excluded.js");
    const page = (snapshot, query = "") => render(pageContext(snapshot, { entryId: "e1", filter: "all", shown: 100, query }));
    const texts = (root) => {
      const found = [];
      const walk = (node) => {
        if (node.className === "empty-list") found.push(node.textContent);
        node.children.forEach(walk);
      };
      walk(root);
      return found;
    };
    const items = Array.from({ length: 250 }, (_, n) => label(n));
    assert.deepEqual(texts(page({ exclusions: { counts: { label: 600 }, items, truncated: true } }, "basement")),
      ["Nothing matches the search. It covers only the first 250 rows listed here."]);
    assert.deepEqual(texts(page({ exclusions: { counts: { label: 5 }, items: [], truncated: true } })),
      ["None of these 5 are among the first 0 listed here."]);
  }));
