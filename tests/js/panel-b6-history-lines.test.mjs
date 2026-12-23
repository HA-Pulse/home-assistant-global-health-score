// node --test: b6 history lines (Z-20261216-03, points 4 and 5). An entry's line wraps over as many lines as it needs
// instead of being cut with "…", and the count words are shorter ("Integration failed", not "1 more integration
// failed"). The line names what happened; "Details" shows only what the line does not say (a note, the times of a short
// outage or a fluctuation, a settings change's words), never points and never the same text twice; the calculation
// per source (points, counts, caps, floor) sits behind "How is this calculated?": inside Details, or on the line itself
// when Details would only repeat the line. The points of the entry stay its from → to. Neutral names only.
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
    "1 entry is missing · Update counted · New repair · Stopped reporting");
  assert.equal(title(EN, counted("zombies", 1, 0), counted("updates", 1, 0), counted("repairs", 1, 0), counted("stale", 1, 0)),
    "1 entry is no longer missing · Update no longer counted · Repair solved · Reporting again");
  assert.equal(title(DE, counted("zombies", 0, 2), counted("updates", 0, 2), counted("stale", 0, 2)),
    "2 Einträge fehlen · 2 Updates zählen · 2 melden nicht mehr");
  assert.equal(title(DE, counted("zombies", 1, 0), counted("updates", 1, 0), counted("repairs", 1, 0), counted("stale", 1, 0)),
    "1 Eintrag fehlt nicht mehr · Update zählt nicht mehr · Reparatur erledigt · Meldet wieder");
  // Every language file: no count key starts with "1 " or says "weitere".
  const files = { EN, strings: json("strings.json").common, en: json("translations/en.json").common, DE,
    ja: json("translations/ja.json").common, "pt-BR": json("translations/pt-BR.json").common };
  for (const [name, texts] of Object.entries(files)) {
    for (const source of ["zombies", "integrations", "updates", "repairs", "stale"]) {
      for (const way of ["more", "fewer"]) {
        for (const form of ["one", "other"]) {
          const text = texts[`panel_event_${source}_${way}_${form}`];
          assert.equal(typeof text, "string", `${name} ${source} ${way} ${form}`);
          assert.doesNotMatch(text, /weitere/, `${name} ${source} ${way} ${form}: ${text}`);
        }
      }
    }
  }
});

// --- Point 5: names in the details, the small sum behind "What counted how much?" ----------------------------------

test("the line names what happened; the details never repeat it and hold no points; the calculation is apart", () => {
  const [row] = rows([move(at("10:00"), 92, 95, [
    reason("zombies", -3, -2, { count_before: 3, count_after: 2, ...added(["Kitchen light"]), ...removed(["Hall lamp", "Porch"]) }),
    reason("repairs", -5, 0, { count_before: 1, count_after: 0, ...removed(["zha/old_firmware"]) }),
    reason("cap_100", 0, -1),
  ])]);
  assert.equal(row.title, "Zombie entity: Kitchen light · 2 entries no longer missing: Hall lamp, Porch · Repair solved: zha: old_firmware");
  // Every name is on the line: the details would only repeat it.
  assert.equal(row.detail, "");
  // +1 and +5 in the part are 0.6 and 3 in the score, which rose by 3: whole points that add up to it.
  assert.deepEqual(row.shares, [{ title: "1 entry is no longer missing", points: 0 }, { title: "Repair solved", points: 3 }]);
  // The points of the entry are its from → to.
  assert.equal(row.delta, "+3");
  // German: one cause, so no sum.
  const [de] = rows([move(at("10:00"), 92, 90, [reason("zombies", -2, -3, { count_before: 2, count_after: 3,
    ...added(["Kitchen light"]) })])], DE);
  assert.equal(de.title, "Zombie-Entität: Kitchen light");
  assert.equal(de.detail, "");
  assert.deepEqual(de.shares, []);
  // A settings change: its line does not say what moved, so its details name it (a swap stays on the line only).
  const swap = reason("zombies", -10, -10, { count_before: 1, count_after: 1, ...added(["Hall lamp"]), ...removed(["Porch"]) });
  const [setting] = rows([{ ...move(at("10:00"), 92, 90, [reason("zombies", 0, -5, added(["Kitchen light"]))], "setting"),
    swaps: [swap] }]);
  assert.equal(setting.title, "Settings changed · Zombie entity: Hall lamp · No longer missing: Porch");
  assert.equal(setting.detail, "Zombie entity: Kitchen light");
  assert.doesNotMatch(setting.detail, POINTS);
  assert.deepEqual(setting.shares, []);
});

test("an entry without names: direction words on the line, the details only what the line does not say", () => {
  // A move recorded before b5: counts only.
  const [old] = rows([move(at("10:00"), 90, 85, [counted("integrations", 1, 2)])]);
  assert.equal(old.title, "Integration failed");
  assert.equal(old.detail, "");
  assert.deepEqual(old.shares, []);
  // A source without names (CPU load), German.
  const [cpu] = rows([move(at("10:00"), 90, 84, [reason("cpu", 0, -6)])], DE);
  assert.equal(cpu.title, DE.panel_event_cpu_start);
  assert.equal(cpu.detail, "");
  // A rise by excluding: its words are on the line, the note in the details.
  const [excl] = rows([move(at("10:00"), 80, 85, [counted("zombies", 2, 1)], "exclusion")]);
  assert.equal(excl.title, "More points by excluding · 1 entry is no longer missing");
  assert.equal(excl.detail, "The problem itself is still there.");
  // A move only the formula explains: no words, nothing to split.
  const [caps] = rows([move(at("10:00"), 99, 98, [reason("cap_99", -1, 0)])]);
  assert.equal(caps.title, "Small change");
  assert.equal(caps.detail, "");
  assert.deepEqual(caps.shares, []);
  // Sources that all stayed within their points: the note, no calculation.
  const [still] = rows([move(at("10:00"), 90, 89, [])]);
  assert.equal(still.detail, "No single cause changed by a whole step.");
  assert.deepEqual(still.shares, []);
});

test("a short outage and a fluctuation stay one entry; their details in words", () => {
  const [brief, ...rest] = rows([back(at("10:04")), failed(at("10:00"))]);
  assert.deepEqual(rest, []);
  assert.equal(brief.title, "Tuya briefly failed (4 min)");
  assert.equal(brief.detail, "10:00 Tuya failed · 10:04 Tuya back");
  assert.deepEqual(brief.shares, []);
  assert.equal(brief.delta, "");
  // A swap one of them carries stays on the line only, never twice.
  const swap = reason("zombies", -10, -10, { count_before: 1, count_after: 1, ...added(["Hall lamp"]), ...removed(["Porch"]) });
  const [swapped] = rows([{ ...back(at("10:04")), swaps: [swap] }, failed(at("10:00"))]);
  assert.equal(swapped.title, "Tuya briefly failed (4 min) · Zombie entity: Hall lamp · No longer missing: Porch");
  assert.equal(swapped.detail, "10:00 Tuya failed · 10:04 Tuya back");
  const flapping = [failed(at("10:00")), back(at("10:04")), failed(at("10:09")), back(at("10:13"))].reverse();
  const [fluct, ...more] = rows(flapping);
  assert.deepEqual(more, []);
  assert.equal(fluct.title, "Up and down: Tuya, 4 times in 13 min");
  assert.equal(fluct.detail, "between 10:00 and 10:13");
  assert.deepEqual(fluct.shares, []);
  assert.equal(fluct.delta, "");
  const [run] = rows([{ ...flapping[0], swaps: [swap] }, ...flapping.slice(1)]);
  assert.equal(run.title, "Up and down: Tuya, 4 times in 13 min · Zombie entity: Hall lamp · No longer missing: Porch");
  assert.equal(run.detail, "between 10:00 and 10:13");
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

const parentClass = (node) => node.parent?.className;

test("a plain move of several causes has no Details: \"What counted how much?\" sits on its line and stays open", async () => {
  const drop = move(at("09:00"), 90, 85, [reason("zombies", 0, -5, { count_before: 0, count_after: 1, ...added(["Kitchen light"]) }),
    reason("backup", 0, -3)]);
  const payload = payloadOf([drop]);
  const state = stateOf(payload);
  const item = itemOf(await renderPage(payload, state), moveKey(drop));
  const [line] = all(item, (node) => node.className === "says");
  assert.equal(line.textContent, "Zombie entity: Kitchen light · Backup overdue");
  // The line wraps in full: no tooltip repeating it, no class needed to wrap it.
  assert.equal(line.title, undefined);
  assert.equal(item.classList.contains("open"), false);
  // No Details (they would only repeat the line), no words anywhere but the line.
  assert.equal(buttonOf(item, "more-btn"), undefined);
  assert.equal(all(item, (node) => node.className === "detail" || node.className === "words").length, 0);
  assert.equal(all(item, (node) => node.textContent === "Zombie entity: Kitchen light · Backup overdue").length, 1);
  const how = buttonOf(item, "calc-btn");
  const [calc] = all(item, (node) => node.className === "calc");
  assert.equal(parentClass(how), "under");
  assert.equal(how.textContent, "What counted how much?");
  assert.equal(how.type, "button");
  assert.equal(how.dataset.focusKey, `calc-${moveKey(drop)}`);
  assert.equal(how.attributes["aria-expanded"], "false");
  assert.equal(how.attributes["aria-controls"], calc.id);
  assert.equal(calc.hidden, true);
  assert.deepEqual(all(calc, (node) => node.tagName === "LI").map((node) => node.textContent),
    ["1 entry is missing−3", "Backup overdue−2", "Together−5"]);
  how.fire("click");
  assert.equal(how.attributes["aria-expanded"], "true");
  assert.equal(calc.hidden, false);
  assert.equal(item.classList.contains("open"), false);
  assert.ok(state.openCalc.has(moveKey(drop)));
  // Drawn again (a new result): still open; closed again with the button.
  const again = itemOf(await renderPage(payload, state), moveKey(drop));
  const how2 = buttonOf(again, "calc-btn");
  assert.equal(how2.attributes["aria-expanded"], "true");
  assert.equal(all(again, (node) => node.className === "calc")[0].hidden, false);
  how2.fire("click");
  assert.equal(state.openCalc.has(moveKey(drop)), false);
  assert.equal(state.openDetails.has(moveKey(drop)), false);
  // 44 px to tap.
  const styles = file("panel/frontend/displays-styles.js");
  assert.match(styles, /\.mv \.under button, \.mv \.detail button \{ display: inline-flex; align-items: center; min-height: 44px;/);
  assert.match(styles, /\.mv \.calc\[hidden\] \{ display: none; \}/);
});

test("Details where the details say more (a settings change, a note), with the calculation button inside", async () => {
  const setting = move(at("09:00"), 90, 85, [reason("zombies", 0, -5, { count_before: 0, count_after: 1, ...added(["Kitchen light"]) }),
    reason("backup", 0, -3)], "setting");
  const excl = move(at("10:00"), 85, 90, [reason("zombies", -5, 0, { count_before: 1, count_after: 0, ...removed(["Kitchen light"]) })],
    "exclusion");
  const payload = payloadOf([setting, excl]);
  const state = stateOf(payload);
  const root = await renderPage(payload, state);
  const item = itemOf(root, moveKey(setting));
  assert.equal(all(item, (node) => node.className === "says")[0].textContent, "Settings changed");
  const [detail] = all(item, (node) => node.className === "detail");
  const more = buttonOf(item, "more-btn");
  const how = buttonOf(detail, "calc-btn");
  const [calc] = all(detail, (node) => node.className === "calc");
  assert.equal(parentClass(more), "under");
  assert.equal(more.attributes["aria-controls"], detail.id);
  assert.equal(all(detail, (node) => node.className === "words")[0].textContent, "Zombie entity: Kitchen light · Backup overdue");
  assert.equal(how.attributes["aria-controls"], calc.id);
  assert.notEqual(calc.id, detail.id);
  assert.equal(detail.hidden, true);
  assert.equal(calc.hidden, true);
  // Opening the details does not open the calculation.
  more.fire("click");
  assert.equal(detail.hidden, false);
  assert.equal(calc.hidden, true);
  assert.equal(item.classList.contains("open"), false);
  how.fire("click");
  assert.equal(calc.hidden, false);
  // Drawn again: both still open.
  const again = itemOf(await renderPage(payload, state), moveKey(setting));
  assert.equal(buttonOf(again, "more-btn").attributes["aria-expanded"], "true");
  assert.equal(buttonOf(again, "calc-btn").attributes["aria-expanded"], "true");
  // A rise by excluding: the names on the line, the note in the details; nothing twice.
  const excluded = itemOf(root, moveKey(excl));
  assert.equal(all(excluded, (node) => node.className === "says")[0].textContent,
    "More points by excluding · No longer missing: Kitchen light");
  assert.equal(all(excluded, (node) => node.className === "words")[0].textContent,
    "The problem itself is still there.");
  // Another entry starts with everything folded.
  historyState(state, "e2");
  assert.equal(state.openCalc.size, 0);
  assert.equal(state.openDetails.size, 0);
});

test("a fluctuation has Details without a calculation; formula only or nothing: no button", async () => {
  const flapping = [failed(at("09:00")), back(at("09:04")), failed(at("09:09"))].reverse();
  const caps = move(at("10:00"), 99, 98, [reason("cap_99", -1, 0)]);
  const bare = move(at("11:00"), 98, 99, [], "setting");
  const payload = payloadOf([...flapping, caps, bare]);
  const root = await renderPage(payload, stateOf(payload));
  const fluct = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey?.startsWith("fluct:"))[0];
  assert.equal(buttonOf(fluct, "more-btn").textContent, "Details");
  assert.equal(all(fluct, (node) => node.className === "words")[0].textContent, "between 09:00 and 09:09");
  assert.equal(buttonOf(fluct, "calc-btn"), undefined);
  assert.equal(all(fluct, (node) => node.className === "calc").length, 0);
  const capped = itemOf(root, moveKey(caps));
  assert.equal(buttonOf(capped, "more-btn"), undefined);
  assert.equal(buttonOf(capped, "calc-btn"), undefined);
  const plain = itemOf(root, moveKey(bare));
  assert.equal(all(plain, (node) => node.tagName === "BUTTON").length, 0);
  // The open calculations keep only moves of the payload drawn.
  const state = stateOf(payload);
  state.openCalc = new Set([moveKey(caps), "gone|move|90|80"]);
  state.openDetails = new Set();
  await renderPage(payload, state);
  assert.deepEqual([...state.openCalc], [moveKey(caps)]);
});

test("the new text exists in every language file, German translated, the others in English", () => {
  assert.equal(EN.panel_history_calc, "What counted how much?");
  assert.equal(json("strings.json").common.panel_history_calc, EN.panel_history_calc);
  for (const name of ["en", "ja", "pt-BR"]) {
    assert.equal(json(`translations/${name}.json`).common.panel_history_calc, EN.panel_history_calc, name);
  }
  assert.equal(DE.panel_history_calc, "Was zählte wie viel?");
});

// --- Round 4 of the PR review: focus and spacing ----------------------------------------------------------------------

test("a calculation focused on its line hands the focus to the Details button when its entry becomes a fluctuation", async () => {
  const { focusTarget } = await import("../../custom_components/haghs/panel/frontend/dom.js");
  const first = failed(at("09:00"));
  // Two more moves within 15 minutes: one fluctuation without a calculation; its Details button takes that focus.
  const flapping = [first, back(at("09:04")), failed(at("09:09"))].reverse();
  const grouped = payloadOf(flapping);
  const after = await renderPage(grouped, stateOf(grouped));
  const fluct = all(after, (node) => node.tagName === "LI" && node.dataset.moveKey?.startsWith("fluct:"))[0];
  const details = buttonOf(fluct, "more-btn");
  assert.deepEqual(details.dataset.focusAlso.split(" ").sort(), flapping.map((m) => `calc-${moveKey(m)}`).sort());
  const focusable = all(after, (node) => node.dataset?.focusKey !== undefined);
  assert.equal(focusTarget(focusable, `calc-${moveKey(first)}`), details);
});

test("focusTarget keeps the exact key first (the last such control, as before b6), then a control naming it", async () => {
  const { focusTarget } = await import("../../custom_components/haghs/panel/frontend/dom.js");
  const node = (focusKey, focusAlso) => ({ dataset: focusAlso === undefined ? { focusKey } : { focusKey, focusAlso } });
  const alias = node("details-a", "calc-a calc-b");
  const exact1 = node("calc-b");
  const exact2 = node("calc-b");
  assert.equal(focusTarget([alias, exact1, exact2], "calc-b"), exact2);
  assert.equal(focusTarget([alias, exact1], "calc-a"), alias);
  assert.equal(focusTarget([alias, exact1], "calc-c"), undefined);
  assert.equal(focusTarget([node("calc-ab")], "calc-a"), undefined);
  // A control inside a hidden panel is skipped: the last shown exact match, else the alias (code review of #335).
  const hiddenPanel = { hidden: true, parentElement: null };
  const inside = { dataset: { focusKey: "calc-b" }, parentElement: hiddenPanel };
  assert.equal(focusTarget([alias, exact1, inside], "calc-b"), exact1);
  assert.equal(focusTarget([alias, inside], "calc-b"), alias);
  assert.equal(focusTarget([{ ...inside, hidden: true, parentElement: null }], "calc-b"), undefined);
});

test("the shell tries the candidates in order and stops at the first that takes the focus", async () => {
  // Code review of #335 (round 2): a disabled or otherwise unfocusable last match must not end the focus, as with the
  // shell's loop before b6, which focused each match in turn.
  const { focusCandidates } = await import("../../custom_components/haghs/panel/frontend/dom.js");
  const node = (focusKey, focusAlso) => ({ dataset: focusAlso === undefined ? { focusKey } : { focusKey, focusAlso } });
  const alias = node("details-a", "calc-b");
  const exact1 = node("calc-b");
  const exact2 = node("calc-b");
  assert.deepEqual(focusCandidates([alias, exact1, exact2, node("other")], "calc-b"), [exact2, exact1, alias]);
  assert.deepEqual(focusCandidates([node("other")], "calc-b"), []);
  const shell = file("panel/frontend/haghs-panel.js");
  assert.match(shell, /for \(const node of focusCandidates\(this\._root\.querySelectorAll\("\[data-focus-key\]"\), focusKey\)\) \{\n\s*node\.focus\(\);\n\s*if \(this\._root\.activeElement === node\) break;\n\s*\}/);
});
