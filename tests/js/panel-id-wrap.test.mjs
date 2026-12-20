// Z-20261220-01: technical IDs in the panel break only after "." and "_" (a <wbr> there), never inside a part, through
// one shared helper (id-text.js); the overview's lists put the ID on its own line under the name. Texts without "."
// or "_" stay exactly as before.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DIALOG_STYLES, openDialog } from "../../custom_components/haghs/panel/frontend/dialogs.js";
import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { entityIdItem } from "../../custom_components/haghs/panel/frontend/dom.js";
import { ID_STYLES, idParts, idText } from "../../custom_components/haghs/panel/frontend/id-text.js";
import { listRow } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, fakeDocument } from "./actions-support.mjs";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const ID = "binary_sensor.galaxy_tab_a9_kioskmodus";
const PARTS = ["binary_", "sensor.", "galaxy_", "tab_", "a9_", "kioskmodus"];
const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);

// The visible sequence inside `node`: each part's text, "<wbr>" for each break opportunity.
function sequence(node) {
  return all(node, (child) => child.className === "hg-id" || child.tagName === "WBR")
    .map((child) => (child.tagName === "WBR" ? "<wbr>" : child.textContent));
}

const withBreaks = (parts) => parts.flatMap((part, index) => (index ? ["<wbr>", part] : [part]));

function withFakeDocument(fn) {
  const original = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    return fn(globalThis.document);
  } finally {
    globalThis.document = original;
  }
}

test("idParts splits after every '.' and '_' and nowhere else", () => {
  assert.deepEqual(idParts(ID), PARTS);
  assert.equal(PARTS.join(""), ID);
  assert.deepEqual(idParts("sensor.a__b."), ["sensor.", "a_", "_", "b."]);
  assert.deepEqual(idParts("Kitchen light"), ["Kitchen light"]);
  assert.deepEqual(idParts("4f3a2b9c8d7e6f5a4b3c2d1e0f9a8b7c"), ["4f3a2b9c8d7e6f5a4b3c2d1e0f9a8b7c"]);
  assert.deepEqual(idParts(""), []);
  assert.deepEqual(idParts(null), []);
  assert.deepEqual(idParts(undefined), []);
});

test("idText writes an ID as parts with a <wbr> between them and keeps the node's class and its text", () => {
  withFakeDocument((doc) => {
    const node = doc.createElement("span");
    node.className = "name";
    assert.equal(idText(node, ID), node);
    assert.equal(node.className, "name");
    assert.equal(node.textContent, ID);
    assert.deepEqual(sequence(node), withBreaks(PARTS));
    assert.deepEqual(node.children.map((child) => child.tagName), withBreaks(PARTS).map((item) => (item === "<wbr>" ? "WBR" : "SPAN")));
    // Written again: the old parts go, nothing is appended twice.
    idText(node, "sensor.b");
    assert.equal(node.textContent, "sensor.b");
    assert.deepEqual(sequence(node), ["sensor.", "<wbr>", "b"]);
  });
});

test("idText leaves a text without '.' or '_' as plain text, exactly as before (no parts, no <wbr>)", () => {
  withFakeDocument((doc) => {
    for (const text of ["Kitchen light", "4f3a2b9c8d7e6f5a4b3c2d1e0f9a8b7c"]) {
      const node = idText(doc.createElement("span"), text);
      assert.equal(node.textContent, text);
      assert.deepEqual(node.children, []);
    }
    const empty = idText(doc.createElement("span"), null);
    assert.equal(empty.textContent, "");
    assert.deepEqual(empty.children, []);
  });
});

test("idText uses the document it is given (dialogs pass their own)", () => {
  const doc = fakeDocument();
  const original = globalThis.document;
  globalThis.document = undefined;
  try {
    const node = idText(doc.createElement("p"), ID, { doc });
    assert.deepEqual(sequence(node), withBreaks(PARTS));
  } finally {
    globalThis.document = original;
  }
});

test("the parts take back an inherited overflow-wrap: anywhere in every root that shows IDs", () => {
  assert.equal(ID_STYLES.trim(), ".hg-id { overflow-wrap: break-word; word-break: normal; }");
  assert.ok(STYLES.endsWith(ID_STYLES), "panel styles");
  assert.ok(DIALOG_STYLES.endsWith(ID_STYLES), "dialog styles (P4 and the bulk dialog)");
  const irreversible = readFileSync(new URL("row-actions-irreversible.js", FRONTEND), "utf8");
  // P7's own dialog and menu styles, each closed with the shared rule.
  assert.equal(irreversible.split("\n").filter((line) => line === "` + ID_STYLES;").length, 2);
  assert.match(DISPLAY_STYLES, /details\.list li \.why \{ display: block; margin-left: 0; \}/);
});

test("the overview's zombie list: the name on top, the entity ID on its own line, breaking only after '.' and '_'", () => {
  // Deniz' tablet, 20.12.: the best next step's zombie list, where the "s" of kioskmodus wrapped alone.
  const attributes = {
    hardware_score: 100, application_score: 95,
    score_deductions: [{ source: "zombies", pillar: "application", points: -5, count: 1 }],
    zombie_entities: [ID], zombie_count: 1, pillar_fallback_count: 0, pillar_fallbacks: [],
  };
  const ctx = overviewContext({
    state: "97",
    attributes,
    snapshot: {
      rev: 4, complete: true, scores: { global: 97 }, coverage: [], updates: [], zombies: { groups: { integration: [] } },
      gains: {
        rows: [{ source: "zombies", pillar: "application", points: -5, count: 1, gain: 3, fix: "/haghs/zombies",
                 blocked_by: null, blockers: [] }],
        together: null,
        held: [],
      },
    },
  });
  ctx.hass.states[ID] = { entity_id: ID, state: "unavailable", attributes: { friendly_name: "Galaxy Tab Kioskmodus" } };
  const page = withDocument(() => render(ctx));
  const [details] = page.find((node) => node.tag === "details" && node.dataset.source === "zombies");
  assert.ok(details, "zombie list drawn");
  const [li] = details.find((node) => node.tag === "li");
  assert.deepEqual(li.children.map((child) => [child.tag, child.className]), [["a", ""], ["span", "why"]]);
  assert.equal(li.children[0].textContent, "Galaxy Tab Kioskmodus");
  assert.equal(li.children[1].textContent, ID);
  const parts = li.children[1].find((node) => node.className === "hg-id" || node.tag === "wbr")
    .map((node) => (node.tag === "wbr" ? "<wbr>" : node.textContent));
  assert.deepEqual(parts, withBreaks(PARTS));
});

test("list rows: a name that is an ID and the entity ID line both break only after '.' and '_'", () => {
  withFakeDocument(() => {
    const row = listRow({}, { name: ID, details: ["mobile_app · Kitchen"], entityId: "sensor.tab_battery" });
    const [name] = all(row, (node) => node.className === "name");
    assert.deepEqual(sequence(name), withBreaks(PARTS));
    const [eid] = all(row, (node) => node.className === "eid");
    assert.deepEqual(sequence(eid), ["sensor.", "<wbr>", "tab_", "<wbr>", "battery"]);
    const [meta] = all(row, (node) => node.className === "meta");
    assert.equal(meta.textContent, "mobile_app · Kitchen");
    assert.deepEqual(sequence(meta), ["mobile_", "<wbr>", "app · Kitchen"]);
  });
});

test("the ⋯ menu's 'Copy entity ID' shows the ID in parts and still copies the raw ID", () => {
  withFakeDocument(() => {
    const item = entityIdItem(EN.panel_action_copy_id, ID);
    const [eid] = all(item, (node) => node.className === "eid");
    assert.equal(eid.textContent, ID);
    assert.deepEqual(sequence(eid), withBreaks(PARTS));
    assert.equal(item.dataset.focusKey, `copy-${ID}`);
  });
});

test("a dialog's title and its monospace line break only after '.' and '_'", () => {
  const doc = fakeDocument();
  const title = `Ignore "${ID}"?`;
  const mono = `${ID} · mobile_app · Kitchen`;
  const opened = openDialog({ title, lines: [], box: { main: "+2 points", mono }, confirm: "Go", cancel: "Cancel" },
    () => undefined, { doc, dark: false });
  const [heading] = all(opened.dialog, (node) => node.tagName === "H2");
  assert.equal(heading.textContent, title);
  assert.equal(heading.id, "haghs-dialog-title");
  assert.deepEqual(sequence(heading), withBreaks(['Ignore "binary_', ...PARTS.slice(1, -1), 'kioskmodus"?']));
  const [line] = all(opened.dialog, (node) => node.className === "mono");
  assert.equal(line.textContent, mono);
  assert.deepEqual(sequence(line), withBreaks([...PARTS.slice(0, -1), "kioskmodus · mobile_", "app · Kitchen"]));
  opened.dialog.dispatch?.("cancel");
});

test("the delete preview's entity and device items break only after '.' and '_'", () => {
  withFakeDocument(() => {
    const ctx = { texts: EN };
    const preview = { items: [
      { kind: "entity", entity_id: ID, disabled: false },
      { kind: "device", device_id: "dev1", name: null, integration_title: "", integration: "mobile_app" },
    ] };
    const list = P7.removedList(ctx, preview);
    const [entity, device] = list.children;
    const [code] = all(entity, (node) => node.tagName === "CODE");
    assert.equal(code.textContent, ID);
    assert.deepEqual(sequence(code), withBreaks(PARTS));
    const text = device.textContent;
    assert.equal(text, EN.panel_dialog_delete_device_item.replace("{name}", "dev1 (mobile_app)"));
    const [before, after] = text.split("mobile_");
    assert.deepEqual(sequence(device), [`${before}mobile_`, "<wbr>", after]);
  });
});

test("every page module that shows IDs goes through the one helper", () => {
  const uses = {
    "dom.js": 1, "list-pages.js": 3, "dialogs.js": 2, "bulk-dialog.js": 1, "row-actions-bulk.js": 2,
    "row-actions-irreversible.js": 5, "pages/overview.js": 3, "pages/settings.js": 2, "pages/history.js": 3,
    "pages/excluded.js": 1, "pages/zombies.js": 1,
  };
  for (const [file, count] of Object.entries(uses)) {
    const source = readFileSync(new URL(file, FRONTEND), "utf8");
    const calls = source.match(/\bidText\(/g)?.length ?? 0;
    assert.equal(calls, count, file);
  }
});
