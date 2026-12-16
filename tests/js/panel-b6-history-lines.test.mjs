// node --test: b6 history lines (Z-20261216-03, points 4 and 5). An entry's line wraps over as many lines as it needs
// instead of being cut with "…", and the count words are shorter ("Integration failed", not "1 more integration
// failed"). "Details" names what happened (names, direction words, notes, times) without points; the calculation per
// source (points, counts, caps, floor) sits behind a nested "How was it calculated?" button in it. The points of the
// entry stay its from → to. Neutral names only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { historyState, moveKey, moveRows } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, fakeDocument } from "./actions-support.mjs";
import { pageCtx } from "./panel-q8-fixtures.mjs";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-10T12:00:00+00:00");
const at = (hhmm) => Date.parse(`2026-12-10T${hhmm}:00Z`);
const iso = (t) => new Date(t).toISOString();
const reason = (source, before, after, extra = {}) => ({
  source, before, after, count_before: null, count_after: null, ...extra,
});
const added = (names, count = names.length) => ({ added: names, added_count: count });
const removed = (names, count = names.length) => ({ removed: names, removed_count: count });
const counted = (source, before, after) => reason(source, -5 * before, -5 * after, { count_before: before, count_after: after });
const move = (t, from, to, reasons, kind = "move") => ({ t: iso(t), kind, from, to, reasons });
const failed = (t, from = 90, to = 85) => move(t, from, to, [reason("integrations", 0, -5, added(["Tuya"]))]);
const back = (t, from = 85, to = 90) => move(t, from, to, [reason("integrations", -5, 0, removed(["Tuya"]))]);
const rows = (moves, texts = EN) => moveRows({ moves }, texts, "en", "UTC");
const file = (path) => readFileSync(new URL(`../../custom_components/haghs/${path}`, import.meta.url), "utf8");
const json = (path) => JSON.parse(file(path));
const DE = json("translations/de.json").common;
// No point calculation in the details' words: no arrow and no "count a → b".
const POINTS = /→|count \d|Anzahl \d/;

// --- Point 4: the line wraps, shorter words ---------------------------------------------------------------------------

test("an entry's line wraps instead of being cut with an ellipsis, open or not", () => {
  const styles = file("panel/frontend/displays-styles.js");
  const lines = styles.split("\n");
  const start = lines.findIndex((row) => row.startsWith(".mv .line {"));
  const rule = lines.slice(start, start + 2).join(" ");
  assert.match(rule, /white-space: normal;/);
  assert.match(rule, /overflow-wrap: anywhere;/);
  assert.doesNotMatch(rule, /nowrap|text-overflow|overflow: hidden/);
  // No rule that cuts or unwraps a line of a closed entry (the old `.mv.open .line` was the only way to wrap).
  assert.doesNotMatch(styles, /\.mv\.open \.line/);
  assert.doesNotMatch(styles, /\.mv[^{]*\.line[^{]*\{[^}]*(nowrap|ellipsis)/);
});

test("the count words are shorter: no \"1 more\" or \"1 …\", no \"more\" / \"weitere\"", () => {
  const title = (texts, ...reasons) => rows([move(at("10:00"), 90, 85, reasons)], texts)[0].title;
  // The owner's two examples, in German and English.
  assert.equal(title(DE, counted("integrations", 1, 2)), "Integration ausgefallen");
  assert.equal(title(DE, counted("integrations", 2, 1)), "Integration wieder da");
  assert.equal(title(EN, counted("integrations", 1, 2)), "Integration failed");
  assert.equal(title(EN, counted("integrations", 2, 1)), "Integration back");
  assert.equal(title(DE, counted("integrations", 0, 3)), "3 Integrationen ausgefallen");
  assert.equal(title(EN, counted("integrations", 0, 3)), "3 integrations failed");
  // The same pattern for the other counted sources.
  assert.equal(title(EN, counted("zombies", 0, 1), counted("updates", 0, 1), counted("repairs", 0, 1), counted("stale", 0, 1)),
    "New zombie · Update counted · New repair · Stopped reporting");
  assert.equal(title(EN, counted("zombies", 1, 0), counted("updates", 1, 0), counted("repairs", 1, 0), counted("stale", 1, 0)),
    "One zombie fewer · Update no longer counted · Repair solved · Reporting again");
  assert.equal(title(DE, counted("zombies", 0, 2), counted("updates", 0, 2), counted("stale", 0, 2)),
    "2 neue Zombies · 2 Updates zählen · 2 melden nicht mehr");
  assert.equal(title(DE, counted("zombies", 1, 0), counted("updates", 1, 0), counted("repairs", 1, 0), counted("stale", 1, 0)),
    "Ein Zombie weniger · Update zählt nicht mehr · Reparatur erledigt · Meldet wieder");
  // Every language file: no count key starts with "1 " or says "more" / "weitere".
  const files = { EN, strings: json("strings.json").common, en: json("translations/en.json").common, DE,
    ja: json("translations/ja.json").common, "pt-BR": json("translations/pt-BR.json").common };
  for (const [name, texts] of Object.entries(files)) {
    for (const source of ["zombies", "integrations", "updates", "repairs", "stale"]) {
      for (const way of ["more", "fewer"]) {
        for (const form of ["one", "other"]) {
          const text = texts[`panel_event_${source}_${way}_${form}`];
          assert.equal(typeof text, "string", `${name} ${source} ${way} ${form}`);
          assert.doesNotMatch(text, /^1 |\bmore\b|weitere/, `${name} ${source} ${way} ${form}: ${text}`);
        }
      }
    }
  }
});

// --- Point 5: names in the details, the calculation behind "How was it calculated?" ----------------------------------

test("the details name what happened, without points; the calculation is apart", () => {
  const [row] = rows([move(at("10:00"), 92, 95, [
    reason("zombies", -3, -2, { count_before: 3, count_after: 2, ...added(["Kitchen light"]), ...removed(["Hall lamp", "Porch"]) }),
    reason("repairs", -5, 0, { count_before: 1, count_after: 0, ...removed(["zha/old_firmware"]) }),
    reason("cap_100", 0, -1),
  ])]);
  assert.equal(row.title, "New zombie: Kitchen light · 2 no longer zombies: Hall lamp, Porch · Repair solved: zha: old_firmware");
  assert.equal(row.detail, "New zombie: Kitchen light · 2 no longer zombies: Hall lamp, Porch · Repair solved: zha: old_firmware");
  assert.doesNotMatch(row.detail, POINTS);
  assert.equal(row.calc, "Zombies −3 → −2 (count 3 → 2) · Repairs −5 → 0 (count 1 → 0) · Cap at 100 0 → −1");
  // The points of the entry are its from → to.
  assert.equal(row.delta, "92 → 95");
  // German: the owner's example of a name, no "Anzahl" in the details.
  const [de] = rows([move(at("10:00"), 92, 90, [reason("zombies", -2, -3, { count_before: 2, count_after: 3,
    ...added(["Kitchen light"]) })])], DE);
  assert.equal(de.detail, "Neuer Zombie: Kitchen light");
  assert.equal(de.calc, "Zombie-Entitäten: −2 → −3 (Anzahl 2 → 3)");
});

test("an entry without names shows its direction words; the calculation stays behind the button", () => {
  // A move recorded before b5: counts only.
  const [old] = rows([move(at("10:00"), 90, 85, [counted("integrations", 1, 2)])]);
  assert.equal(old.title, "Integration failed");
  assert.equal(old.detail, "Integration failed");
  assert.equal(old.calc, "Integrations −5 → −10 (count 1 → 2)");
  // A source without names (CPU load), German.
  const [cpu] = rows([move(at("10:00"), 90, 84, [reason("cpu", 0, -6)])], DE);
  assert.doesNotMatch(cpu.detail, POINTS);
  assert.equal(cpu.detail, DE.panel_event_cpu_start);
  assert.match(cpu.calc, /: 0 → −6$/);
  // A rise by excluding keeps its note in the words; a move only the formula explains has words only in the calculation.
  const [excl] = rows([move(at("10:00"), 80, 85, [counted("zombies", 2, 1)], "exclusion")]);
  assert.equal(excl.detail, "One zombie fewer · not a repair: the devices are still offline");
  assert.equal(excl.calc, "Zombies −10 → −5 (count 2 → 1)");
  const [caps] = rows([move(at("10:00"), 99, 98, [reason("cap_99", -1, 0)])]);
  assert.equal(caps.title, "Score changed");
  assert.equal(caps.detail, "");
  assert.equal(caps.calc, "Cap at 99 −1 → 0");
});

test("a short outage and a fluctuation stay one entry; their details in words", () => {
  const [brief, ...rest] = rows([back(at("10:04")), failed(at("10:00"))]);
  assert.deepEqual(rest, []);
  assert.equal(brief.title, "Tuya briefly failed (4 min)");
  assert.equal(brief.detail, "10:00 Tuya failed · 10:04 Tuya back");
  assert.equal(brief.calc, "10:00 Integrations 0 → −5 · 10:04 Integrations −5 → 0");
  assert.equal(brief.delta, "90 → 90");
  const flapping = [failed(at("10:00")), back(at("10:04")), failed(at("10:09")), back(at("10:13"))].reverse();
  const [fluct, ...more] = rows(flapping);
  assert.deepEqual(more, []);
  assert.equal(fluct.title, "Tuya fluctuating, 4× in 13 min");
  assert.equal(fluct.detail, "between 10:00 and 10:13");
  assert.equal(fluct.calc, "");
  assert.equal(fluct.delta, "90 → 90");
});

// --- The page ----------------------------------------------------------------------------------------------------------

const BaseNode = fakeDocument().createElement("div").constructor;

class Node extends BaseNode {
  fire(type, event = {}) {
    for (const listener of this.listeners[type] ?? []) listener({ type, preventDefault() {}, ...event });
  }

  focus() {}

  getRootNode() {
    let node = this;
    while (node.parent) node = node.parent;
    return node;
  }
}

async function renderPage(payload, state) {
  const make = (tag) => new Node(tag);
  global.document = {
    createElement: make, createElementNS: (_ns, tag) => make(tag), createTextNode: (text) => Object.assign(make("#text"), { _text: text }),
  };
  const page = await import("../../custom_components/haghs/panel/frontend/pages/history.js");
  const ctx = Object.assign(pageCtx({ rev: 1, computed_at: "x" }, state), { status: "ok", error: null, narrow: true });
  const real = Date.now;
  Date.now = () => NOW;
  try {
    const root = make("#root");
    root.append(page.render(ctx));
    return root;
  } finally {
    Date.now = real;
  }
}

const payloadOf = (moves) => ({ format: "haghs-history/1", days: 7, actions: [], moves,
  points: [{ t: iso(NOW - 3 * DAY), global: 90, hardware: 100, application: 90 },
    ...moves.map((m) => ({ t: m.t, global: m.to, hardware: 100, application: m.to }))] });
const stateOf = (payload) => ({ entryId: "e1", days: 1, data: { 7: { payload, rev: "1@x", loading: false, error: null } } });
const itemOf = (root, key) => all(root, (node) => node.tagName === "LI" && node.dataset.moveKey === key)[0];
const buttonOf = (item, className) => all(item, (node) => node.tagName === "BUTTON" && node.className === className)[0];

test("\"How was it calculated?\" is a button inside the details that opens the calculation and stays open", async () => {
  const drop = move(at("09:00"), 90, 85, [reason("zombies", 0, -5, { count_before: 0, count_after: 1, ...added(["Kitchen light"]) })]);
  const payload = payloadOf([drop]);
  const state = stateOf(payload);
  const item = itemOf(await renderPage(payload, state), moveKey(drop));
  const [detail] = all(item, (node) => node.className === "detail");
  const [words] = all(detail, (node) => node.className === "words");
  const [calc] = all(detail, (node) => node.className === "calc");
  const how = buttonOf(detail, "calc-btn");
  assert.equal(words.textContent, "New zombie: Kitchen light");
  assert.equal(how.textContent, "How was it calculated?");
  assert.equal(how.type, "button");
  assert.equal(how.dataset.focusKey, `calc-${moveKey(drop)}`);
  assert.equal(how.attributes["aria-expanded"], "false");
  assert.equal(how.attributes["aria-controls"], calc.id);
  assert.notEqual(calc.id, detail.id);
  assert.equal(calc.hidden, true);
  assert.equal(calc.textContent, "Zombies 0 → −5 (count 0 → 1)");
  // Opening the details does not open the calculation.
  buttonOf(item, "more-btn").fire("click");
  assert.equal(detail.hidden, false);
  assert.equal(calc.hidden, true);
  how.fire("click");
  assert.equal(how.attributes["aria-expanded"], "true");
  assert.equal(calc.hidden, false);
  assert.ok(state.openCalc.has(moveKey(drop)));
  // Drawn again (a new result): details and calculation still open; closed again with the button.
  const again = itemOf(await renderPage(payload, state), moveKey(drop));
  const how2 = buttonOf(again, "calc-btn");
  assert.equal(how2.attributes["aria-expanded"], "true");
  assert.equal(all(again, (node) => node.className === "calc")[0].hidden, false);
  assert.equal(buttonOf(again, "more-btn").attributes["aria-expanded"], "true");
  how2.fire("click");
  assert.equal(state.openCalc.has(moveKey(drop)), false);
  assert.ok(state.openDetails.has(moveKey(drop)));
  // Another entry starts with everything folded.
  state.openCalc.add(moveKey(drop));
  historyState(state, "e2");
  assert.equal(state.openCalc.size, 0);
  // A control of its own: 44 px to tap.
  const styles = file("panel/frontend/displays-styles.js");
  assert.match(styles, /\.mv \.calc-btn \{[^}]*min-height: 44px;/);
  assert.match(styles, /\.mv \.calc-btn:focus-visible \{ outline: 2px solid/);
  assert.match(styles, /\.mv \.calc\[hidden\] \{ display: none; \}/);
});

test("a fluctuation has no calculation button; a move only the formula explains has the button only", async () => {
  const flapping = [failed(at("09:00")), back(at("09:04")), failed(at("09:09"))].reverse();
  const caps = move(at("10:00"), 99, 98, [reason("cap_99", -1, 0)]);
  const payload = payloadOf([...flapping, caps]);
  const root = await renderPage(payload, stateOf(payload));
  const fluct = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey?.startsWith("fluct:"))[0];
  assert.equal(all(fluct, (node) => node.className === "words")[0].textContent, "between 09:00 and 09:09");
  assert.equal(buttonOf(fluct, "calc-btn"), undefined);
  assert.equal(all(fluct, (node) => node.className === "calc").length, 0);
  const capped = itemOf(root, moveKey(caps));
  assert.equal(all(capped, (node) => node.className === "words").length, 0);
  assert.equal(buttonOf(capped, "calc-btn").textContent, "How was it calculated?");
  assert.equal(all(capped, (node) => node.className === "calc")[0].textContent, "Cap at 99 −1 → 0");
  // The open calculations keep only moves of the payload drawn.
  const state = stateOf(payload);
  state.openCalc = new Set([moveKey(caps), "gone|move|90|80"]);
  state.openDetails = new Set();
  await renderPage(payload, state);
  assert.deepEqual([...state.openCalc], [moveKey(caps)]);
});

test("the new text exists in every language file, German translated, the others in English", () => {
  assert.equal(EN.panel_history_calc, "How was it calculated?");
  assert.equal(json("strings.json").common.panel_history_calc, EN.panel_history_calc);
  for (const name of ["en", "ja", "pt-BR"]) {
    assert.equal(json(`translations/${name}.json`).common.panel_history_calc, EN.panel_history_calc, name);
  }
  assert.equal(DE.panel_history_calc, "Wie gerechnet?");
});
