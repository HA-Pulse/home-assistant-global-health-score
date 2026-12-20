// Z-20261220-01: technical IDs in the panel break only after an ID-shaped "." or "_" (a <wbr> there), never inside a
// part, through one shared helper (id-text.js); the overview's lists put the ID on its own line under the name. Texts
// without such a place (names, sentences, versions, clock times) stay exactly as before.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { openDialog } from "../../custom_components/haghs/panel/frontend/dialogs.js";
import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { el, entityIdItem } from "../../custom_components/haghs/panel/frontend/dom.js";
import { idParts, idText } from "../../custom_components/haghs/panel/frontend/id-text.js";
import { listRow } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import * as Bulk from "../../custom_components/haghs/panel/frontend/row-actions-bulk.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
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
  // Letters and digits of every script; a domain stays lowercase ASCII.
  assert.deepEqual(idParts("Küchen_Übersicht_Tablet"), ["Küchen_", "Übersicht_", "Tablet"]);
  assert.deepEqual(idParts("Wohnzimmer.Ämter"), ["Wohnzimmer.", "Ämter"]);
  assert.deepEqual(idParts("Kü.5"), ["Kü.5"]);
  // Letters outside the Basic Multilingual Plane are two UTF-16 code units and still count as one letter.
  assert.deepEqual(idParts("𠮷野家_Kitchen"), ["𠮷野家_", "Kitchen"]);
  assert.deepEqual(idParts("Kitchen_𠮷野家"), ["Kitchen_", "𠮷野家"]);
  assert.deepEqual(idParts("𠮷_x"), ["𠮷_", "x"]);
  assert.deepEqual(idParts("𠮷.x"), ["𠮷.x"]);
  assert.deepEqual(idParts("𠮷𠮷.x"), ["𠮷𠮷.", "x"]);
  // A combining mark counts with its letter: a vowel sign, or an accent written apart (decomposed, NFD). The invisible
  // characters are built from their code points, so the source shows which one each case holds.
  const ACUTE = String.fromCodePoint(0x301); // combining acute accent
  const EMOJI_VS = String.fromCodePoint(0xfe0f); // emoji presentation selector
  const KEYCAP = String.fromCodePoint(0x20e3); // combining enclosing keycap
  const IVS = String.fromCodePoint(0xe0100); // ideographic variation selector
  const ZWJ = String.fromCodePoint(0x200d); // zero-width joiner
  const ZWNJ = String.fromCodePoint(0x200c); // zero-width non-joiner
  assert.deepEqual(idParts("कमरे_लाइट"), ["कमरे_", "लाइट"]);
  assert.deepEqual(idParts(`Cafe${ACUTE}_Kitchen`), [`Cafe${ACUTE}_`, "Kitchen"]);
  assert.deepEqual(idParts(`Cafe${ACUTE}.Bar`), [`Cafe${ACUTE}.`, "Bar"]);
  // A variation selector of a kanji and the zero-width joiners count with the letter before them too.
  assert.deepEqual(idParts(`葛${IVS}_Kitchen`), [`葛${IVS}_`, "Kitchen"]);
  assert.deepEqual(idParts(`ab${ZWJ}.cd`), [`ab${ZWJ}.`, "cd"]);
  assert.deepEqual(idParts(`می${ZWNJ}_x`), [`می${ZWNJ}_`, "x"]);
  // ...but none of them is a letter of its own: not after the "_", not as a word's second letter, not without a
  // letter before it; emoji with a presentation selector or a keycap are no letters either.
  for (const text of [`a_${ACUTE}b`, `e${ACUTE}.g.`, "डॉ.शर्मा", `${ACUTE}_x`, `x ${ACUTE}_y`, `⚠${EMOJI_VS}_note`,
    `1${EMOJI_VS}${KEYCAP}_x`, `a${ZWJ}.x`, `${ZWJ}_x`]) {
    assert.deepEqual(idParts(text), [text], text);
  }
  // A "_" still counts toward the word before a ".", as before the mark rule.
  assert.deepEqual(idParts("_x.yaml"), ["_x.", "yaml"]);
  // A long run of marks is skipped in one pass (decorated "zalgo" names must not stall the panel). The scan takes
  // milliseconds; the quadratic one took 13 s, so the generous bound only catches that.
  const zalgo = `a${ACUTE.repeat(20000)}b.c`;
  const started = performance.now();
  assert.deepEqual(idParts(zalgo), [zalgo.slice(0, -1), "c"]);
  assert.ok(performance.now() - started < 5000, "a run of 20000 marks takes less than 5 s");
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

test("idText writes an ID as text parts with a <wbr> between them, in one inline span, and keeps class and text", () => {
  withFakeDocument((doc) => {
    const node = doc.createElement("span");
    node.className = "name";
    assert.equal(idText(node, ID), node);
    assert.equal(node.className, "name");
    assert.equal(node.textContent, ID);
    assert.deepEqual(sequence(node), withBreaks(PARTS));
    // One child: a classless span (one flex or grid item where `node` is a container), holding the parts.
    assert.deepEqual(node.children.map((child) => [child.tagName, child.className]), [["SPAN", ""]]);
    assert.deepEqual(node.children[0].children.map((child) => child.tagName),
      withBreaks(PARTS).map((item) => (item === "<wbr>" ? "WBR" : "#TEXT")));
    // Written again: the old parts go, nothing is appended twice.
    idText(node, "sensor.b");
    assert.equal(node.textContent, "sensor.b");
    assert.deepEqual(sequence(node), ["sensor.", "<wbr>", "b"]);
    assert.equal(node.children.length, 1);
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

test("every text the panel's element helper writes breaks an ID in it after '.' and '_'; style, option, pre stay plain", () => {
  withFakeDocument(() => {
    const reason = "It stays excluded: input_boolean.kiosk_mode_override.";
    const line = el("p", "note", reason);
    assert.equal(line.className, "note");
    assert.equal(line.textContent, reason);
    assert.deepEqual(sequence(line), withBreaks(["It stays excluded: input_", "boolean.", "kiosk_", "mode_",
      "override."]));
    const sentence = el("small", null, "Install Core 2026.12.3 · 17.40");
    assert.equal(sentence.textContent, "Install Core 2026.12.3 · 17.40");
    assert.deepEqual(sentence.children, []);
    for (const tag of ["style", "option", "pre", "textarea"]) {
      const node = el(tag, null, `details.list li { x: 1 } ${ID}`);
      assert.equal(node.textContent, `details.list li { x: 1 } ${ID}`, tag);
      assert.deepEqual(node.children, [], tag);
    }
    assert.equal(el("span").textContent, "");
  });
});

test("only the Settings value chip's own text span ends in '…'; a link chip's title keeps wrapping", () => {
  assert.ok(STYLES.includes("span.vchip > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }"));
  assert.equal(STYLES.includes(".vchip span {"), false);
});

test("a dialog's body lines, notes and its error break an ID in them after '.' and '_'", async () => {
  const doc = fakeDocument();
  const helper = "input_boolean.kiosk_mode_override";
  const line = EN.panel_dialog_unignore_still_excluded.replace("{label}", "haghs_ignore").replace("{reason}", helper);
  const opened = openDialog({ title: "Undo?", lines: [line], notes: [`Note on ${helper}`], confirm: "Go",
    cancel: "Cancel" }, async () => { throw new Error(`Entity ${ID} is read-only`); }, { doc, dark: false });
  const paragraphs = all(opened.dialog, (node) => node.tagName === "P");
  const body = paragraphs.find((node) => node.textContent === line);
  assert.ok(body, "body line drawn");
  assert.deepEqual(sequence(body), withBreaks(idParts(line)));
  assert.ok(sequence(body).includes("kiosk_"));
  const note = paragraphs.find((node) => node.textContent === `Note on ${helper}`);
  assert.deepEqual(sequence(note), withBreaks(["Note on input_", "boolean.", "kiosk_", "mode_", "override"]));
  const [confirm] = all(opened.dialog, (node) => node.tagName === "BUTTON" && node.textContent === "Go");
  await confirm.click();
  await settle();
  const [error] = all(opened.dialog, (node) => node.className === "error");
  assert.equal(error.textContent, `Entity ${ID} is read-only`);
  assert.deepEqual(sequence(error), withBreaks(["Entity binary_", ...PARTS.slice(1, -1), "kioskmodus is read-only"]));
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
