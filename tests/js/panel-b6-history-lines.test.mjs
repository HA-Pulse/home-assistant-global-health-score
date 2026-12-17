// node --test: b6 history lines (Z-20261216-03, points 4 and 5). An entry's line wraps over as many lines as it needs
// instead of being cut with "…", and the count words are shorter ("Integration failed", not "1 more integration
// failed"). The line names what happened; "Details" shows only what the line does not say (a note, the times of a short
// outage or a fluctuation, a settings change's words), never points and never the same text twice; the calculation
// per source (points, counts, caps, floor) sits behind "How was it calculated?": inside Details, or on the line itself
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

test("the line names what happened; the details never repeat it and hold no points; the calculation is apart", () => {
  const [row] = rows([move(at("10:00"), 92, 95, [
    reason("zombies", -3, -2, { count_before: 3, count_after: 2, ...added(["Kitchen light"]), ...removed(["Hall lamp", "Porch"]) }),
    reason("repairs", -5, 0, { count_before: 1, count_after: 0, ...removed(["zha/old_firmware"]) }),
    reason("cap_100", 0, -1),
  ])]);
  assert.equal(row.title, "New zombie: Kitchen light · 2 no longer zombies: Hall lamp, Porch · Repair solved: zha: old_firmware");
  // Every name is on the line: the details would only repeat it.
  assert.equal(row.detail, "");
  assert.equal(row.calc, "Zombies −3 → −2 (count 3 → 2) · Repairs −5 → 0 (count 1 → 0) · Cap at 100 0 → −1");
  // The points of the entry are its from → to.
  assert.equal(row.delta, "92 → 95");
  // German: the owner's example, the calculation with "Anzahl" only behind the button.
  const [de] = rows([move(at("10:00"), 92, 90, [reason("zombies", -2, -3, { count_before: 2, count_after: 3,
    ...added(["Kitchen light"]) })])], DE);
  assert.equal(de.title, "Neuer Zombie: Kitchen light");
  assert.equal(de.detail, "");
  assert.equal(de.calc, "Zombie-Entitäten: −2 → −3 (Anzahl 2 → 3)");
  // A settings change: its line does not say what moved, so its details name it (a swap stays on the line only).
  const swap = reason("zombies", -10, -10, { count_before: 1, count_after: 1, ...added(["Hall lamp"]), ...removed(["Porch"]) });
  const [setting] = rows([{ ...move(at("10:00"), 92, 90, [reason("zombies", 0, -5, added(["Kitchen light"]))], "setting"),
    swaps: [swap] }]);
  assert.equal(setting.title, "Settings changed · New zombie: Hall lamp · No longer a zombie: Porch");
  assert.equal(setting.detail, "New zombie: Kitchen light");
  assert.doesNotMatch(setting.detail, POINTS);
  assert.equal(setting.calc, "Zombies 0 → −5");
});

test("an entry without names: direction words on the line, the details only what the line does not say", () => {
  // A move recorded before b5: counts only.
  const [old] = rows([move(at("10:00"), 90, 85, [counted("integrations", 1, 2)])]);
  assert.equal(old.title, "Integration failed");
  assert.equal(old.detail, "");
  assert.equal(old.calc, "Integrations −5 → −10 (count 1 → 2)");
  // A source without names (CPU load), German.
  const [cpu] = rows([move(at("10:00"), 90, 84, [reason("cpu", 0, -6)])], DE);
  assert.equal(cpu.title, DE.panel_event_cpu_start);
  assert.equal(cpu.detail, "");
  assert.match(cpu.calc, /: 0 → −6$/);
  // A rise by excluding: its words are on the line, the note in the details.
  const [excl] = rows([move(at("10:00"), 80, 85, [counted("zombies", 2, 1)], "exclusion")]);
  assert.equal(excl.title, "Rise by excluding · One zombie fewer");
  assert.equal(excl.detail, "not a repair: the devices are still offline");
  assert.equal(excl.calc, "Zombies −10 → −5 (count 2 → 1)");
  // A move only the formula explains: no words, the calculation only.
  const [caps] = rows([move(at("10:00"), 99, 98, [reason("cap_99", -1, 0)])]);
  assert.equal(caps.title, "Score changed");
  assert.equal(caps.detail, "");
  assert.equal(caps.calc, "Cap at 99 −1 → 0");
  // Sources that all stayed within their points: the note, no calculation.
  const [still] = rows([move(at("10:00"), 90, 89, [])]);
  assert.equal(still.detail, "every source shows the same points as before (the change is below their rounding)");
  assert.equal(still.calc, "");
});

test("a short outage and a fluctuation stay one entry; their details in words", () => {
  const [brief, ...rest] = rows([back(at("10:04")), failed(at("10:00"))]);
  assert.deepEqual(rest, []);
  assert.equal(brief.title, "Tuya briefly failed (4 min)");
  assert.equal(brief.detail, "10:00 Tuya failed · 10:04 Tuya back");
  assert.equal(brief.calc, "10:00 Integrations 0 → −5 · 10:04 Integrations −5 → 0");
  assert.equal(brief.delta, "90 → 90");
  // A swap one of them carries stays on the line only, never twice.
  const swap = reason("zombies", -10, -10, { count_before: 1, count_after: 1, ...added(["Hall lamp"]), ...removed(["Porch"]) });
  const [swapped] = rows([{ ...back(at("10:04")), swaps: [swap] }, failed(at("10:00"))]);
  assert.equal(swapped.title, "Tuya briefly failed (4 min) · New zombie: Hall lamp · No longer a zombie: Porch");
  assert.equal(swapped.detail, "10:00 Tuya failed · 10:04 Tuya back");
  const flapping = [failed(at("10:00")), back(at("10:04")), failed(at("10:09")), back(at("10:13"))].reverse();
  const [fluct, ...more] = rows(flapping);
  assert.deepEqual(more, []);
  assert.equal(fluct.title, "Tuya fluctuating, 4× in 13 min");
  assert.equal(fluct.detail, "between 10:00 and 10:13");
  assert.equal(fluct.calc, "");
  assert.equal(fluct.delta, "90 → 90");
  const [run] = rows([{ ...flapping[0], swaps: [swap] }, ...flapping.slice(1)]);
  assert.equal(run.title, "Tuya fluctuating, 4× in 13 min · New zombie: Hall lamp · No longer a zombie: Porch");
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

test("a plain move has no Details: \"How was it calculated?\" sits on its line, opens the calculation, stays open", async () => {
  const drop = move(at("09:00"), 90, 85, [reason("zombies", 0, -5, { count_before: 0, count_after: 1, ...added(["Kitchen light"]) })]);
  const payload = payloadOf([drop]);
  const state = stateOf(payload);
  const item = itemOf(await renderPage(payload, state), moveKey(drop));
  const [line] = all(item, (node) => node.className === "line");
  assert.equal(line.textContent, "New zombie: Kitchen light");
  // The line wraps in full: no tooltip repeating it, no class needed to wrap it.
  assert.equal(line.title, undefined);
  assert.equal(item.classList.contains("open"), false);
  // No Details (they would only repeat the line), no words anywhere but the line.
  assert.equal(buttonOf(item, "more-btn"), undefined);
  assert.equal(all(item, (node) => node.className === "detail" || node.className === "words").length, 0);
  assert.equal(all(item, (node) => node.textContent === "New zombie: Kitchen light").length, 1);
  const how = buttonOf(item, "calc-btn");
  const [calc] = all(item, (node) => node.className === "calc");
  assert.equal(parentClass(how), "head");
  assert.equal(parentClass(calc), "txt");
  assert.equal(how.textContent, "How was it calculated?");
  assert.equal(how.type, "button");
  assert.equal(how.dataset.focusKey, `calc-${moveKey(drop)}`);
  assert.equal(how.attributes["aria-expanded"], "false");
  assert.equal(how.attributes["aria-controls"], calc.id);
  assert.equal(calc.hidden, true);
  assert.equal(calc.textContent, "Zombies 0 → −5 (count 0 → 1)");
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
  // A control of its own: 44 px to tap; on the line it reaches into the row's padding but never past the row's edge
  // (its negative margin is at most the row's vertical padding).
  const styles = file("panel/frontend/displays-styles.js");
  assert.match(styles, /\.mv \.calc-btn \{[^}]*min-height: 44px;/);
  const rowPadding = Number(styles.match(/\n\.mv \{[^}]*padding: (\d+)px \d+px;/)[1]);
  const lineMargin = Number(styles.match(/\.mv \.head > \.calc-btn \{ flex: none; margin: -(\d+)px -8px; \}/)[1]);
  assert.equal(rowPadding, 9);
  assert.ok(lineMargin <= rowPadding, `margin ${lineMargin}px reaches past the row's ${rowPadding}px padding`);
  // A button never squeezes the text: on a narrow screen it moves below the line, which keeps its full width.
  assert.match(styles, /\.mv \.head \{[^}]*flex-wrap: wrap;/);
  const rowGap = Number(styles.match(/\.mv \.head \{[^}]*gap: (\d+)px 8px;/)[1]);
  assert.equal(rowGap, lineMargin, "a button below the text never covers it");
  assert.match(styles, /\.mv \.line \{ flex: 1 1 auto; min-width: 0;/);
  assert.match(styles, /\.mv \.head > \.calc-btn \{ flex: none;/);
  assert.match(styles, /\.mv \.calc-btn:focus-visible \{ outline: 2px solid/);
  assert.match(styles, /\.mv \.calc\[hidden\] \{ display: none; \}/);
  assert.match(styles, /\.mv \.txt > \.calc \{[^}]*color: var\(--secondary-text-color\)/);
});

test("Details where the details say more (a settings change, a note), with the calculation button inside", async () => {
  const setting = move(at("09:00"), 90, 85, [reason("zombies", 0, -5, { count_before: 0, count_after: 1, ...added(["Kitchen light"]) })],
    "setting");
  const excl = move(at("10:00"), 85, 90, [reason("zombies", -5, 0, { count_before: 1, count_after: 0, ...removed(["Kitchen light"]) })],
    "exclusion");
  const payload = payloadOf([setting, excl]);
  const state = stateOf(payload);
  const root = await renderPage(payload, state);
  const item = itemOf(root, moveKey(setting));
  assert.equal(all(item, (node) => node.className === "line")[0].textContent, "Settings changed");
  const [detail] = all(item, (node) => node.className === "detail");
  const more = buttonOf(item, "more-btn");
  const how = buttonOf(detail, "calc-btn");
  const [calc] = all(detail, (node) => node.className === "calc");
  assert.equal(parentClass(more), "head");
  assert.equal(more.attributes["aria-controls"], detail.id);
  assert.equal(all(detail, (node) => node.className === "words")[0].textContent, "New zombie: Kitchen light");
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
  assert.equal(all(excluded, (node) => node.className === "line")[0].textContent,
    "Rise by excluding · No longer a zombie: Kitchen light");
  assert.equal(all(excluded, (node) => node.className === "words")[0].textContent,
    "not a repair: the devices are still offline");
  // Another entry starts with everything folded.
  historyState(state, "e2");
  assert.equal(state.openCalc.size, 0);
  assert.equal(state.openDetails.size, 0);
});

test("a fluctuation has Details without a calculation; formula only: the line's button; neither: no button", async () => {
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
  assert.equal(parentClass(buttonOf(capped, "calc-btn")), "head");
  assert.equal(all(capped, (node) => node.className === "calc")[0].textContent, "Cap at 99 −1 → 0");
  const plain = itemOf(root, moveKey(bare));
  assert.equal(all(plain, (node) => node.tagName === "BUTTON").length, 0);
  // The open calculations keep only moves of the payload drawn.
  const state = stateOf(payload);
  state.openCalc = new Set([moveKey(caps), "gone|move|90|80"]);
  state.openDetails = new Set();
  await renderPage(payload, state);
  assert.deepEqual([...state.openCalc], [moveKey(caps)]);
});

test("a calculation opened on the line stays open when the entry becomes a short outage with Details", async () => {
  const drop = failed(at("09:00"));
  const one = payloadOf([drop]);
  const state = stateOf(one);
  const first = itemOf(await renderPage(one, state), moveKey(drop));
  assert.equal(buttonOf(first, "more-btn"), undefined);
  buttonOf(first, "calc-btn").fire("click");
  const two = payloadOf([drop, back(at("09:04"))]);
  state.data[7] = { payload: two, rev: "1@x", loading: false, error: null };
  const item = itemOf(await renderPage(two, state), `brief:${moveKey(drop)}`);
  assert.equal(all(item, (node) => node.className === "line")[0].textContent, "Tuya briefly failed (4 min)");
  const more = buttonOf(item, "more-btn");
  const how = buttonOf(item, "calc-btn");
  assert.equal(more.attributes["aria-expanded"], "true");
  assert.equal(parentClass(how), "detail");
  assert.equal(how.attributes["aria-expanded"], "true");
  assert.equal(all(item, (node) => node.className === "words")[0].textContent, "09:00 Tuya failed · 09:04 Tuya back");
  assert.equal(all(item, (node) => node.className === "calc")[0].textContent,
    "09:00 Integrations 0 → −5 · 09:04 Integrations −5 → 0");
});

test("the new text exists in every language file, German translated, the others in English", () => {
  assert.equal(EN.panel_history_calc, "How was it calculated?");
  assert.equal(json("strings.json").common.panel_history_calc, EN.panel_history_calc);
  for (const name of ["en", "ja", "pt-BR"]) {
    assert.equal(json(`translations/${name}.json`).common.panel_history_calc, EN.panel_history_calc, name);
  }
  assert.equal(DE.panel_history_calc, "Wie gerechnet?");
});

// --- Round 4 of the PR review: focus and spacing ----------------------------------------------------------------------

test("a calculation focused on its line hands the focus to the Details button when its entry becomes a fluctuation", async () => {
  const { focusTarget } = await import("../../custom_components/haghs/panel/frontend/dom.js");
  const first = failed(at("09:00"));
  const alone = payloadOf([first]);
  const before = await renderPage(alone, stateOf(alone));
  const how = buttonOf(itemOf(before, moveKey(first)), "calc-btn");
  assert.equal(how.dataset.focusKey, `calc-${moveKey(first)}`);
  // Two more moves within 15 minutes: one fluctuation without a calculation; its Details button takes that focus.
  const flapping = [first, back(at("09:04")), failed(at("09:09"))].reverse();
  const grouped = payloadOf(flapping);
  const after = await renderPage(grouped, stateOf(grouped));
  const fluct = all(after, (node) => node.tagName === "LI" && node.dataset.moveKey?.startsWith("fluct:"))[0];
  const details = buttonOf(fluct, "more-btn");
  assert.deepEqual(details.dataset.focusAlso.split(" ").sort(), flapping.map((m) => `calc-${moveKey(m)}`).sort());
  const focusable = all(after, (node) => node.dataset?.focusKey !== undefined);
  assert.equal(focusTarget(focusable, how.dataset.focusKey), details);
});

test("a calculation focused on its line hands the focus to the Details button while it is hidden in a short outage's closed Details", async () => {
  // Code review of #335: the short outage keeps the calculation button with the same key, but inside closed Details,
  // where it cannot take the focus.
  const { focusTarget } = await import("../../custom_components/haghs/panel/frontend/dom.js");
  const first = failed(at("09:00"));
  const key = `calc-${moveKey(first)}`;
  const outage = payloadOf([back(at("09:04")), first]);
  const after = await renderPage(outage, stateOf(outage));
  const brief = all(after, (node) => node.tagName === "LI").find((node) => node.dataset.moveKey?.startsWith("brief:"));
  const more = buttonOf(brief, "more-btn");
  const how = buttonOf(brief, "calc-btn");
  assert.equal(how.dataset.focusKey, key);
  assert.equal(more.attributes["aria-expanded"], "false");
  assert.ok(more.dataset.focusAlso.split(" ").includes(key));
  const focusable = () => all(after, (node) => node.dataset?.focusKey !== undefined);
  assert.equal(focusTarget(focusable(), key), more);
  // Details opened: the calculation button is shown again and keeps its own focus.
  more.fire("click");
  assert.equal(more.attributes["aria-expanded"], "true");
  assert.equal(focusTarget(focusable(), key), how);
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

test("an opened calculation on the line starts below the reach of the line's button", () => {
  const styles = file("panel/frontend/displays-styles.js");
  const lineMargin = Number(styles.match(/\.mv \.head > \.calc-btn \{ flex: none; margin: -(\d+)px -8px; \}/)[1]);
  const calcTop = Number(styles.match(/\.mv \.txt > \.calc \{ margin: (\d+)px 0 0;/)[1]);
  assert.ok(calcTop >= lineMargin, `calculation ${calcTop}px below the line, the button reaches ${lineMargin}px`);
});
