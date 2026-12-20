// Z-20261220-01: technical IDs in the panel break only after an ID-shaped "." or "_" (a <wbr> there), never inside a
// part, through one shared helper (id-text.js); the overview's lists put the ID on its own line under the name. Texts
// without such a place (names, sentences, versions, clock times) stay exactly as before.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { openDialog } from "../../custom_components/haghs/panel/frontend/dialogs.js";
import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { entityIdItem } from "../../custom_components/haghs/panel/frontend/dom.js";
import { idParts, idText } from "../../custom_components/haghs/panel/frontend/id-text.js";
import { listRow } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import * as Bulk from "../../custom_components/haghs/panel/frontend/row-actions-bulk.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, fakeDocument, settle } from "./actions-support.mjs";
import {
  bulkPreview, eligible, fakeSubscription, find as findQ8, openDialogRoot, t, withDom,
} from "./panel-q8-fixtures.mjs";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const ID = "binary_sensor.galaxy_tab_a9_kioskmodus";
const PARTS = ["binary_", "sensor.", "galaxy_", "tab_", "a9_", "kioskmodus"];

// The visible sequence inside `node`: each text node's text, "<wbr>" for each break opportunity.
function sequence(node) {
  return all(node, (child) => child.tagName === "#TEXT" || child.tagName === "WBR")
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

test("idParts splits after each ID-shaped '.' and '_' and nowhere else", () => {
  assert.deepEqual(idParts(ID), PARTS);
  assert.equal(PARTS.join(""), ID);
  // An object ID that starts with a digit still breaks after the domain's ".".
  assert.deepEqual(idParts("sensor.0x00158d_battery"), ["sensor.", "0x00158d_", "battery"]);
  assert.deepEqual(idParts("light.2nd_floor"), ["light.", "2nd_", "floor"]);
  assert.deepEqual(idParts("binary_sensor.0x1"), ["binary_", "sensor.", "0x1"]);
  assert.deepEqual(idParts("light.hall_2"), ["light.", "hall_", "2"]);
  assert.deepEqual(idParts("mobile_app · Kitchen"), ["mobile_", "app · Kitchen"]);
  assert.deepEqual(idParts("see configuration.yaml"), ["see configuration.", "yaml"]);
  // Not ID-shaped: versions, decimals, clock times, a sentence's full stops, short abbreviations, "__", a trailing
  // "_" or ".".
  for (const text of ["Install Core 2026.12.3?", "17.40 New zombie", "Home v2.5", "It is not loaded. Its settings.",
    "e.g. a light", "i.e.", "Version 2.5", "Core v2026.12", "a__b", "name_", "end.", "Kitchen light",
    "4f3a2b9c8d7e6f5a4b3c2d1e0f9a8b7c"]) {
    assert.deepEqual(idParts(text), [text], text);
  }
  assert.deepEqual(idParts(""), []);
  assert.deepEqual(idParts(null), []);
  assert.deepEqual(idParts(undefined), []);
});

test("id-text.js uses no regex lookbehind, so Safari and iOS WebViews before 16.4 can load the panel", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../../custom_components/haghs/panel/frontend/id-text.js", import.meta.url), "utf8");
  const code = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  assert.equal(code.includes("(?<=") || code.includes("(?<!"), false);
});

test("idText writes an ID as text parts with a <wbr> between them and keeps the node's class and its text", () => {
  withFakeDocument((doc) => {
    const node = doc.createElement("span");
    node.className = "name";
    assert.equal(idText(node, ID), node);
    assert.equal(node.className, "name");
    assert.equal(node.textContent, ID);
    assert.deepEqual(sequence(node), withBreaks(PARTS));
    assert.deepEqual(node.children.map((child) => child.tagName),
      withBreaks(PARTS).map((item) => (item === "<wbr>" ? "WBR" : "#TEXT")));
    // Written again: the old parts go, nothing is appended twice.
    idText(node, "sensor.b");
    assert.equal(node.textContent, "sensor.b");
    assert.deepEqual(sequence(node), ["sensor.", "<wbr>", "b"]);
  });
});

test("idText leaves a text without an ID-shaped place as plain text, exactly as before (no parts, no <wbr>)", () => {
  withFakeDocument((doc) => {
    for (const text of ["Kitchen light", "Install Core 2026.12.3?", "4f3a2b9c8d7e6f5a4b3c2d1e0f9a8b7c"]) {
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

test("the overview's lists put the ID on its own line under the name", () => {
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
  assert.deepEqual(li.children[0].children, []);
  assert.equal(li.children[1].textContent, ID);
  const parts = li.children[1].find((node) => node.tag === "#text" || node.tag === "wbr")
    .map((node) => (node.tag === "wbr" ? "<wbr>" : node.textContent));
  assert.deepEqual(parts, withBreaks(PARTS));
});

test("list rows: a name that is an ID, the entity ID line and a detail break only after '.' and '_'", () => {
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

test("a dialog's title and its monospace line break only after '.' and '_'; a version stays whole", () => {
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
  const install = openDialog({ title: "Install Home Assistant Core 2026.12.3?", lines: [], confirm: "Go", cancel: "Cancel" },
    () => undefined, { doc, dark: false });
  const [plain] = all(install.dialog, (node) => node.tagName === "H2");
  assert.equal(plain.textContent, "Install Home Assistant Core 2026.12.3?");
  assert.deepEqual(plain.children, []);
});

test("the bulk dialog's skipped list: Home Assistant's reason with an entity ID breaks only after '.' and '_'", async () => {
  await withDom(async (doc) => {
    const reason = `${ID} is read-only`;
    const preview = bulkPreview("disable", {
      eligible: [eligible("sensor.one")],
      skipped: [{ entity_id: ID, name: "Kiosk mode", code: "ha_refused", reason }],
    });
    const ctx = { t, call: mock.fn(async () => preview), subscribe: fakeSubscription().subscribe,
      snapshot: { scores: { global: 80 } } };
    Bulk.runBulk(ctx, { action: "disable", targets: ["sensor.one", ID] });
    await settle();
    const [why] = findQ8(openDialogRoot(doc), (node) => node.className === "why");
    assert.ok(why.textContent.includes(reason), why.textContent);
    const shown = findQ8(why, (node) => node.tagName === "#TEXT" || node.tagName === "WBR")
      .map((node) => (node.tagName === "WBR" ? "<wbr>" : node.textContent));
    assert.deepEqual(shown, withBreaks(idParts(why.textContent)));
    assert.ok(shown.includes("galaxy_") && shown.includes("tab_"), shown.join(""));
  });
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
