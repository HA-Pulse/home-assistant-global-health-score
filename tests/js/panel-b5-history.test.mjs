// node --test: b5 readable history lines. A move whose reasons carry names says what happened ("Tuya failed", "2 new
// zombies: Kitchen light, Hall lamp"), one line, the score change at its end; the points of every source and the
// formula's caps only under "Details" (a button with aria-expanded, kept open across redraws); a drop and the return of
// the same names within 15 minutes are one entry ("Tuya briefly failed (4 min)"); a fluctuation names what fluctuates;
// a move without names keeps the general text.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { chartView } from "../../custom_components/haghs/panel/frontend/history-chart.js";
import {
  entryKeys, entryTimes, historyState, moveKey, moveRows, moveTitle, nameList, namesOf,
} from "../../custom_components/haghs/panel/frontend/history-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, fakeDocument } from "./actions-support.mjs";
import { pageCtx } from "./panel-q8-fixtures.mjs";

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-10T12:00:00+00:00");
const at = (hhmm) => Date.parse(`2026-12-10T${hhmm}:00Z`);
const iso = (t) => new Date(t).toISOString();
const reason = (source, before, after, extra = {}) => ({
  source, before, after, count_before: null, count_after: null, ...extra,
});
const added = (names, count = names.length) => ({ added: names, added_count: count });
const removed = (names, count = names.length) => ({ removed: names, removed_count: count });
const move = (t, from, to, reasons, kind = "move") => ({ t: iso(t), kind, from, to, reasons });
const failed = (t, from = 90, to = 85, names = ["Tuya"]) =>
  move(t, from, to, [reason("integrations", 0, -5, added(names))]);
const back = (t, from = 85, to = 90, names = ["Tuya"]) =>
  move(t, from, to, [reason("integrations", -5, 0, removed(names))]);
const rows = (moves) => moveRows({ moves }, EN, "en", "UTC");

test("points that move to a failed integration do not say that it failed", () => {
  const same = { count_before: 1, count_after: 1 };
  const [row] = rows([move(at("10:00"), 90, 88, [reason("integrations", 0, -5, same)])]);
  assert.ok(!JSON.stringify(row).includes("ntegration failed"));
  assert.ok(JSON.stringify(row).includes(EN.panel_source_integrations));
});

// --- Wording ----------------------------------------------------------------------------------------------------------

test("a named move says what happened, per source and direction, the count when more than one", () => {
  const cases = [
    ["zombies", added(["Kitchen light"]), "Zombie entity: Kitchen light"],
    ["zombies", added(["Hall lamp", "Kitchen light"]), "2 zombie entities: Hall lamp, Kitchen light"],
    ["zombies", removed(["Kitchen light"]), "No longer missing: Kitchen light"],
    ["integrations", added(["Tuya"]), "Tuya failed"],
    ["integrations", removed(["Hue", "Tuya"]), "2 integrations back: Hue, Tuya"],
    ["updates", added(["Core 2026.12.3"]), "Update counts now: Core 2026.12.3"],
    // Neutral: an update also stops counting when a newer version restarts its grace period (review).
    ["updates", removed(["Core 2026.12.3"]), "Update no longer counted: Core 2026.12.3"],
    ["repairs", added(["zha: old_firmware"]), "New repair: zha: old_firmware"],
    ["repairs", removed(["zha: old_firmware"]), "Repair solved: zha: old_firmware"],
    ["stale", added(["Meter"]), "Stopped reporting: Meter"],
    ["stale", removed(["Meter"]), "Reporting again: Meter"],
  ];
  for (const [source, names, title] of cases) {
    const [row] = rows([move(at("10:00"), 90, 85, [reason(source, 0, -5, names)])]);
    assert.equal(row.title, title, `${source} ${title}`);
  }
});

test("at most three names, then how many more; the points stay in the details", () => {
  const [row] = rows([move(at("10:00"), 90, 80, [
    reason("zombies", -2, -10, { count_before: 1, count_after: 6, ...added(["A", "B", "C"], 5) }),
    reason("cap_99", -1, 0),
  ])]);
  assert.equal(row.title, "5 zombie entities, among them A, B, C");
  // The details would only repeat the line (no words); one cause needs no sum.
  assert.equal(row.detail, "");
  assert.deepEqual(row.shares, []);
  assert.equal(row.delta, "−10");
  assert.equal(nameList(["A", "B", "C", "D"], 4, EN), "A, B, C, +1 more");
});

test("both directions, other sources and the formula: one line joined by a middle dot, caps only in the details", () => {
  const [row] = rows([move(at("10:00"), 90, 82, [
    reason("zombies", -5, -10, { ...added(["Kitchen light"]), ...removed(["Porch"]) }),
    reason("cpu", 0, -3),
    reason("cap_100", 0, -1),
  ])]);
  assert.equal(row.title, "Zombie entity: Kitchen light · No longer missing: Porch · Processor under heavy load");
  assert.doesNotMatch(row.title, /Cap/);
  assert.ok(row.shares.length > 1); // several causes: the small sum says what counted how much
});

test("a move without names says what happened by its counts; malformed names count as none", () => {
  const counted = (source, before, after) => reason(source, -5 * before, -5 * after, { count_before: before, count_after: after });
  assert.equal(rows([move(at("10:00"), 90, 80, [counted("integrations", 1, 2), counted("zombies", 0, 3)])])[0].title,
    "Integration failed · 3 entries are missing"); // b6: no "1 more", no "more"
  const fewer = [counted("integrations", 2, 0), counted("updates", 2, 1), counted("repairs", 3, 1), counted("stale", 1, 0)];
  assert.equal(rows([move(at("10:00"), 70, 90, fewer)])[0].title,
    "2 integrations back · Update no longer counted · 2 repairs solved · Reporting again");
  assert.equal(rows([move(at("10:00"), 70, 90, [counted("updates", 0, 1), counted("repairs", 0, 2), counted("stale", 0, 1)])])[0].title,
    "Update counted · 2 new repairs · Stopped reporting");
  // The zombie share moved with the same count (the denominator changed).
  assert.equal(rows([move(at("10:00"), 90, 88, [reason("zombies", -10, -12, { count_before: 4, count_after: 4 })])])[0].title,
    "Zombie entities weigh more");
  assert.equal(rows([move(at("10:00"), 88, 90, [reason("zombies", -12, -10, { count_before: 4, count_after: 4 })])])[0].title,
    "Zombie entities weigh less");
  // Another counted source whose count stayed (no counts known): its label.
  for (const bad of [{ added: "Tuya", added_count: 1 }, { added: ["Tuya", "Hue"], added_count: 1 }, { added: [1], added_count: 1 },
    { added: ["Tuya"] }, { added: [], added_count: 0 }]) {
    const [row] = rows([move(at("10:00"), 90, 85, [reason("integrations", 0, -5, bad)])]);
    assert.equal(row.title, "Integrations", JSON.stringify(bad));
  }
  // A source without words for names (the backup) ignores them and says which way it went.
  assert.equal(namesOf(reason("backup", 0, -30, added(["x"])), "added"), null);
  assert.equal(moveTitle(move(at("10:00"), 90, 85, [reason("backup", 0, -30, added(["x"]))]), EN).title, "Backup overdue");
});

test("every measured source says which way it went: from 0, worse, better, back to 0", () => {
  const title = (source, before, after) => rows([move(at("10:00"), 90, 85, [reason(source, before, after)])])[0].title;
  assert.deepEqual([title("cpu", 0, -10), title("cpu", -2.5, -6.3), title("cpu", -6.3, -2.5), title("cpu", -2.5, 0)],
    ["Processor under heavy load", "Processor under heavier load", "Processor under less load", "Processor back to normal"]);
  assert.deepEqual([title("ram", 0, -2), title("ram", -2, 0)], ["Memory is short", "Memory back to normal"]);
  assert.deepEqual([title("io", 0, -2), title("io", -2, 0)], ["Storage cannot keep up", "Storage back to normal"]);
  assert.deepEqual([title("disk", 0, -12.5), title("disk", -12.5, 0)], ["Free disk space low", "Free disk space enough again"]);
  assert.deepEqual([title("power", 0, -20), title("power", -20, 0)], ["Under-voltage detected", "Power supply normal again"]);
  assert.deepEqual([title("backup", 0, -30), title("backup", -30, 0)], ["Backup overdue", "Backup up to date again"]);
  assert.deepEqual([title("backup_missing", 0, -30), title("backup_missing", -30, 0)],
    ["No backup detected for 14 days", "Backup found or confirmed again"]);
  assert.deepEqual([title("core_lag", 0, -20), title("core_lag", -20, 0)], ["Core update overdue (3+ months)", "Core lag no longer counts"]);
  assert.deepEqual([title("database", 0, -10), title("database", -10, -30), title("database", -30, -10), title("database", -10, 0)],
    ["Database above its size limit", "Database far above its size limit", "Database less far above its size limit",
      "Database within its size limit again"]);
  // The bonus: higher is better.
  assert.deepEqual([title("config_bonus", 0, 5), title("config_bonus", 5, 10), title("config_bonus", 10, 5), title("config_bonus", 5, 0)],
    ["Config audit bonus earned", "Config audit bonus higher", "Config audit bonus lower", "Config audit bonus lost"]);
  // An unknown source (a future one): its label.
  assert.equal(title("newsource", 0, -5), "panel_source_newsource");
});

test("hardware reasons that moved with the measured components say so once, where the first stood", () => {
  const changed = { components_changed: true };
  const [both] = rows([move(at("10:00"), 88, 90, [
    reason("disk", -3, -2.25, changed), reason("zombies", -10, 0, removed(["Kitchen light"])), reason("cpu", -1, -0.75, changed),
  ])]);
  assert.equal(both.title, "Measured hardware components changed · No longer missing: Kitchen light");
  assert.equal(both.shares.length, 4); // three sources and what the score's limit did with them
  // The mark only counts on an averaged source; a move without it keeps the direction words.
  assert.equal(rows([move(at("10:00"), 90, 88, [reason("backup", 0, -30, changed)])])[0].title, "Backup overdue");
  assert.equal(rows([move(at("10:00"), 90, 88, [reason("disk", -2, -3)])])[0].title, "Free disk space lower");
  // A load that moved too says which way, in the same line.
  const [load] = rows([move(at("10:00"), 90, 86, [
    reason("cpu", -10, -11.25, { ...changed, load: "worse" }), reason("disk", -2, -1.5, changed),
  ])]);
  assert.equal(load.title, "Measured hardware components changed · Processor under heavier load");
  // Known on one side only (right after the update to b5): the source label, neither load nor component words.
  const unknown = { components_unknown: true };
  assert.equal(rows([move(at("10:00"), 90, 88, [reason("io", 0, -3, unknown), reason("cpu", -10, -7.5, unknown)])])[0].title,
    "I/O · CPU");
});

test("a swap of names with the same count (its own field) says both in one line", () => {
  const swap = reason("zombies", -10, -10, { count_before: 1, count_after: 1, ...added(["Hall light"]), ...removed(["Kitchen light"]) });
  const swapped = (m, swaps) => ({ ...m, swaps });
  const [row] = rows([swapped(move(at("10:00"), 90, 88, [reason("disk", -2, -4)]), [swap])]);
  assert.equal(row.title, "Free disk space lower · Zombie entity: Hall light · No longer missing: Kitchen light");
  // Its names are on the line, never "−10 → −10" (b6: the details would only repeat the line; the disk's points in the
  // calculation).
  assert.equal(row.detail, "");
  assert.deepEqual(row.shares, []);
  // A settings change says it too.
  assert.equal(rows([swapped(move(at("10:00"), 90, 92, [], "setting"), [swap])])[0].title,
    "Settings changed · Zombie entity: Hall light · No longer missing: Kitchen light");
  // Entries that are no swap (equal points without names, a source without names) say nothing.
  const bare = reason("zombies", -10, -10, { count_before: 1, count_after: 1 });
  const power = reason("power", -20, -20, added(["x"]));
  assert.equal(rows([swapped(move(at("10:00"), 90, 89, [reason("disk", -2, -4)]), [bare, power])])[0].title,
    "Free disk space lower");
  // It never explains a move: one without any reason still says the score changed, then the swap.
  assert.equal(rows([swapped(move(at("10:00"), 90, 89, []), [swap])])[0].title,
    "Small change · Zombie entity: Hall light · No longer missing: Kitchen light");
  // Nor does it split a fluctuation: a swap riding on one move of six keeps one entry.
  const cpu = (i) => swapped(move(at("10:00") + i * 2 * MINUTE, i % 2 ? 85 : 90, i % 2 ? 90 : 85,
    [reason("cpu", i % 2 ? -5 : 0, i % 2 ? 0 : -5)]), i === 2 ? [swap] : undefined);
  const runRows = rows([0, 1, 2, 3, 4, 5].map(cpu).reverse());
  assert.equal(runRows.length, 1);
  // It is not lost there either: it rides along at the end of the fluctuation's line (b6: only there, not twice).
  assert.equal(runRows[0].title,
    "Up and down: CPU, 6 times in 10 min · Zombie entity: Hall light · No longer missing: Kitchen light");
  assert.equal(runRows[0].detail, "between 10:00 and 10:10");
  // Two moves of one fluctuation carrying the same swap words say them once in the line.
  const twice = rows([0, 1, 2, 3, 4, 5].map((i) => (i === 4 ? swapped(cpu(i), [swap]) : cpu(i))).reverse());
  assert.equal(twice[0].title,
    "Up and down: CPU, 6 times in 10 min · Zombie entity: Hall light · No longer missing: Kitchen light");
  // A short outage keeps it too: at the end of its line (b6: its details give the moves without it, not twice).
  const brief = rows([swapped(back(at("10:04")), [swap]), failed(at("10:00"))]);
  assert.equal(brief.length, 1);
  assert.equal(brief[0].title, "Tuya briefly failed (4 min) · Zombie entity: Hall light · No longer missing: Kitchen light");
  assert.equal(brief[0].detail, "10:00 Tuya failed · 10:04 Tuya back");
});

test("a failed integration that comes along without points of its own is not said a second time", () => {
  const entry = (side) => reason("integrations", 0, 0, { count_before: null, count_after: null, ...side(["Kitchen tablet"]) });
  const tablet = { added_devices: [{ name: "Kitchen tablet", count: 24, whole: true }], added_devices_count: 1 };
  const gone = { ...move(at("10:00"), 89, 79, [reason("zombies", -3, -20, { ...added(["Battery"]), added_count: 24, ...tablet })]),
    swaps: [entry(added)] };
  const [row] = rows([gone]);
  assert.equal(row.title, "Kitchen tablet failed");
  assert.equal(row.detail, "");
  // An integration of another name still is.
  const hub = reason("integrations", 0, 0, { count_before: null, count_after: null, ...added(["Fully Kiosk hub"]) });
  assert.equal(rows([{ ...gone, swaps: [hub] }])[0].title, "Kitchen tablet failed · Fully Kiosk hub failed");
});

test("a fluctuation over 90 minutes counts hours, over 48 hours days", () => {
  const run = (count, gap) => Array.from({ length: count }, (_, i) =>
    move(at("00:00") + i * gap * MINUTE, i % 2 ? 85 : 90, i % 2 ? 90 : 85, [reason("cpu", i % 2 ? -5 : 0, i % 2 ? 0 : -5)]))
    .reverse();
  assert.equal(rows(run(7, 15))[0].title, "Up and down: CPU, 7 times in 90 min");
  assert.equal(rows(run(29, 15))[0].title, "Up and down: CPU, 29 times in 7 h");
  assert.equal(rows(run(193, 15))[0].title, "Up and down: CPU, 193 times in 48 h");
  assert.equal(rows(run(201, 15))[0].title, "Up and down: CPU, 201 times in 2 days");
  const de = JSON.parse(readFileSync(new URL("../../custom_components/haghs/translations/de.json", import.meta.url))).common;
  assert.equal(moveRows({ moves: run(29, 15) }, de, "de", "UTC")[0].title, "Auf und ab: Prozessor, 29-mal in 7 Std.");
  assert.equal(moveRows({ moves: run(201, 15) }, de, "de", "UTC")[0].title, "Auf und ab: Prozessor, 201-mal in 2 Tagen");
  // An older cached text with the b4 placeholders still reads in full: the name or source, the first and last time.
  const old = { ...EN, panel_move_fluctuating: "{sources} fluctuating, {count}× between {first} and {last}" };
  assert.equal(moveRows({ moves: run(7, 15) }, old, "en", "UTC")[0].title, "CPU fluctuating, 7× between 00:00 and 01:30");
  const tuya = [failed(at("09:00")), back(at("09:05")), failed(at("09:10"))].reverse();
  assert.equal(moveRows({ moves: tuya }, old, "en", "UTC")[0].title, "Tuya fluctuating, 3× between 09:00 and 09:10");
});

test("the formula's caps and floor are never a line; the two backup sources that hand over show only the new one", () => {
  const [caps] = rows([move(at("10:00"), 99, 98, [reason("cap_99", -1, 0), reason("floor_0", 0, 2)])]);
  assert.equal(caps.title, "Small change");
  // No words for the caps and floor, and nothing to split.
  assert.equal(caps.detail, "");
  assert.deepEqual(caps.shares, []);
  const handover = [reason("backup", -30, 0), reason("backup_missing", 0, -30)];
  assert.equal(rows([move(at("10:00"), 80, 80, handover)])[0].title, "No backup detected for 14 days");
  const back = [reason("backup_missing", -30, 0), reason("backup", 0, -30)];
  assert.equal(rows([move(at("10:00"), 80, 80, back)])[0].title, "Backup overdue");
  // Both ended: both say so.
  assert.equal(rows([move(at("10:00"), 80, 90, [reason("backup_missing", -30, 0), reason("backup", -30, 0)])])[0].title,
    "Backup found or confirmed again · Backup up to date again");
});

test("a rise by excluding says so, then what came and went in its own words; the note goes to the details", () => {
  // The move cannot tell which zombies were excluded and which came back by themselves (review round 3).
  const [row] = rows([move(at("10:00"), 80, 90, [reason("zombies", -10, 0, removed(["Kitchen light", "Porch"]))],
    "exclusion")]);
  assert.equal(row.title, "More points by excluding · 2 entries no longer missing: Kitchen light, Porch");
  assert.match(row.detail, /The problem itself is still there\.$/);
  // Only zombies and updates can be excluded: an integration back in the same move keeps its own words (review).
  const [mixed] = rows([move(at("10:00"), 80, 95, [reason("zombies", -10, 0, removed(["Hall lamp"])),
    reason("integrations", -5, 0, removed(["Tuya"]))], "exclusion")]);
  assert.equal(mixed.title, "More points by excluding · No longer missing: Hall lamp · Tuya back");
  const [onlyOther] = rows([move(at("10:00"), 80, 85, [reason("integrations", -5, 0, removed(["Tuya"]))], "exclusion")]);
  assert.equal(onlyOther.title, "More points by excluding · Tuya back");
  // A zombie that came in the same move keeps its words (review round 2).
  const [both] = rows([move(at("10:00"), 80, 85, [reason("zombies", -10, -5, { ...removed(["A"]), ...added(["B"]) })],
    "exclusion")]);
  assert.equal(both.title, "More points by excluding · Zombie entity: B · No longer missing: A");
  // Without names: by the counts (review round 3).
  const [counted] = rows([move(at("10:00"), 80, 85, [reason("updates", -5, -15, { count_before: 1, count_after: 3 })],
    "exclusion")]);
  assert.equal(counted.title, "More points by excluding · 2 updates counted"); // b6: no "more"
});

// --- A short outage ----------------------------------------------------------------------------------------------------

test("a drop and the return of the same names within 15 minutes are one entry", () => {
  const drop = failed(at("10:00"));
  const ret = back(at("10:04"));
  const [row, ...rest] = rows([ret, drop]);
  assert.deepEqual(rest, []);
  assert.equal(row.title, "Tuya briefly failed (4 min)");
  assert.equal(row.key, `brief:${moveKey(drop)}`);
  assert.deepEqual(row.keys, [moveKey(ret), moveKey(drop)]);
  assert.equal(row.t, drop.t);
  assert.equal(row.delta, "");
  assert.equal(row.dir, "equal");
  // b6: both moves in words with their times; nothing changed in the end, so there is no sum.
  assert.equal(row.detail, "10:00 Tuya failed · 10:04 Tuya back");
  assert.deepEqual(row.shares, []);
  // The chart's points jump to the one entry.
  assert.deepEqual([...entryKeys([drop, ret]).entries()], [[moveKey(ret), row.key], [moveKey(drop), row.key]]);
  assert.deepEqual(entryTimes([drop, ret]), [{ key: row.key, t: at("10:00") }]);
  // Exactly 15 minutes still pairs; under a minute says 1 min; other sources their own words.
  assert.equal(rows([failed(at("10:00")), back(at("10:15"))])[0].title, "Tuya briefly failed (15 min)");
  assert.equal(rows([failed(at("10:00")), back(at("10:00") + 20_000)])[0].title, "Tuya briefly failed (1 min)");
  const repair = [move(at("10:00"), 90, 85, [reason("repairs", 0, -5, added(["zha: old_firmware"]))]),
    move(at("10:03"), 85, 90, [reason("repairs", -5, 0, removed(["zha: old_firmware"]))])];
  assert.equal(rows(repair)[0].title, "Repair briefly open (3 min): zha: old_firmware");
  // Zombies, stale entities and updates count only after their grace or threshold but stop counting at once: the
  // minutes between their moves would say less than the outage took, so their drop and return stay two lines.
  const pair = (source, name) => [move(at("10:00"), 90, 85, [reason(source, 0, -5, added([name]))]),
    move(at("10:03"), 85, 90, [reason(source, -5, 0, removed([name]))])];
  assert.deepEqual(rows(pair("zombies", "Kitchen light")).map((row) => row.title),
    ["No longer missing: Kitchen light", "Zombie entity: Kitchen light"]);
  assert.equal(rows(pair("stale", "Meter")).length, 2);
  assert.equal(rows(pair("updates", "Core")).length, 2);
  // A pair of an integration and a zombie in the same moves does not pair either.
  const mixed = [move(at("10:00"), 90, 80, [reason("integrations", 0, -5, added(["Tuya"])),
    reason("zombies", 0, -5, added(["Kitchen light"]))]),
  move(at("10:03"), 80, 90, [reason("integrations", -5, 0, removed(["Tuya"])),
    reason("zombies", -5, 0, removed(["Kitchen light"]))])];
  assert.equal(rows(mixed).length, 2);
});

test("no pair over 15 minutes, with other names, another kind, unnamed reasons or a return that adds", () => {
  assert.deepEqual(rows([failed(at("10:00")), back(at("10:16"))]).map((row) => row.title), ["Tuya back", "Tuya failed"]);
  assert.equal(rows([failed(at("10:00")), back(at("10:05"), 85, 90, ["Hue"])]).length, 2);
  const excluded = { ...back(at("10:05")), kind: "exclusion" };
  assert.equal(rows([failed(at("10:00")), excluded]).length, 2);
  const unnamed = move(at("10:05"), 85, 90, [reason("integrations", -5, 0)]);
  assert.equal(rows([failed(at("10:00")), unnamed]).length, 2);
  const partly = move(at("10:05"), 85, 90, [reason("integrations", -5, 0, { ...removed(["Tuya"]), ...added(["Hue"]) })]);
  assert.equal(rows([failed(at("10:00")), partly]).length, 2);
  // A return first, then a drop: no outage.
  assert.equal(rows([back(at("10:00")), failed(at("10:05"))]).length, 2);
  // More than three came and went: the sets may differ behind the first three names, so no pair (review).
  const many = [move(at("10:00"), 90, 80, [reason("zombies", 0, -10, added(["A", "B", "C"], 5))]),
    move(at("10:05"), 80, 90, [reason("zombies", -10, 0, removed(["A", "B", "C"], 5))])];
  assert.equal(rows(many).length, 2);
  // Old moves (no names) never pair.
  const old = [move(at("10:00"), 90, 85, [reason("integrations", 0, -5)]), move(at("10:04"), 85, 90, [reason("integrations", -5, 0)])];
  assert.deepEqual(rows(old).map((row) => row.title), ["Integrations", "Integrations"]);
});

// --- A fluctuation with names ------------------------------------------------------------------------------------------

test("a fluctuation names what fluctuates and how long; without names the words as before", () => {
  const flapping = [failed(at("10:00")), back(at("10:04")), failed(at("10:09")), back(at("10:13")), failed(at("10:17")),
    back(at("10:21"))];
  const [row, ...rest] = rows(flapping);
  assert.deepEqual(rest, []);
  assert.equal(row.title, "Up and down: Tuya, 6 times in 21 min");
  assert.equal(row.key, `fluct:${moveKey(flapping[0])}`);
  // The times behind Details.
  assert.equal(row.detail, "between 10:00 and 10:21");
  // Without names: one format too, named after the source label.
  const old = flapping.map((m) => ({ ...m, reasons: m.reasons.map(({ source, before, after }) => reason(source, before, after)) }));
  assert.equal(rows(old)[0].title, "Up and down: Integrations, 6 times in 21 min");
  assert.equal(rows(old)[0].detail, "between 10:00 and 10:21");
  const cpu = old.map((m) => ({ ...m, reasons: [reason("cpu", 0, -10)] }));
  assert.equal(rows(cpu)[0].title, "Up and down: CPU, 6 times in 21 min");
  // Different names one after another did not fluctuate: named after the source (review round 2).
  const one = (t, name) => move(t, 90, 85, [reason("zombies", 0, -5, added([name]))]);
  assert.equal(rows([one(at("10:00"), "Kitchen light"), one(at("10:05"), "Hall lamp"), one(at("10:10"), "Porch")])[0].title,
    "Up and down: Zombie entities, 3 times in 10 min");
  const mixed = [failed(at("10:00")), back(at("10:04")), failed(at("10:08"), 90, 85, ["Zigbee"])];
  assert.equal(rows(mixed)[0].title, "Up and down: Integrations, 3 times in 8 min");
  // One display name in two sources shows once (review round 3).
  const twice = (t, side) => move(t, 90, 85, [reason("zombies", 0, -5, side(["Kitchen light"])), reason("stale", 0, -5, side(["Kitchen light"]))]);
  assert.equal(rows([twice(at("10:00"), added), twice(at("10:03"), removed), twice(at("10:06"), added)])[0].title,
    "Up and down: Kitchen light, 3 times in 6 min");
  // One move without names (recorded before b5) in the group: no names, never a part named as the whole (review).
  const partly = [old[0], ...flapping.slice(1)];
  assert.equal(rows(partly)[0].title, "Up and down: Integrations, 6 times in 21 min");
});

// --- The chart's point labels ------------------------------------------------------------------------------------------

test("a point of the 24-hour chart says what happened", () => {
  const drop = failed(NOW - 2 * 60 * MINUTE);
  const payload = { points: [{ t: iso(NOW - 3 * DAY), global: 90, hardware: 100, application: 90 },
    { t: drop.t, global: 85, hardware: 100, application: 85 }], moves: [drop], actions: [] };
  const chart = chartView(payload, 1, NOW, EN, { timeZone: "UTC" });
  assert.equal(chart.points.at(-1).label, "Dec 10, 10:00: 90 → 85, Tuya failed");
});

// --- The page: one line, details on demand -----------------------------------------------------------------------------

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

async function renderPage(payload, state, extra = {}) {
  const make = (tag) => new Node(tag);
  global.document = {
    createElement: make, createElementNS: (_ns, tag) => make(tag), createTextNode: (text) => Object.assign(make("#text"), { _text: text }),
  };
  const page = await import("../../custom_components/haghs/panel/frontend/pages/history.js");
  const ctx = Object.assign(pageCtx({ rev: 1, computed_at: "x" }, state), { status: "ok", error: null, narrow: true }, extra);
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

test("an entry whose details say more has a Details button that stays open on a redraw", async () => {
  // b6: a settings change, whose details say what its line does not (a plain move's details would repeat its line).
  const drop = move(at("09:00"), 90, 80, [reason("zombies", 0, -10, added(["Kitchen light"])), reason("backup", 0, -3), reason("cap_99", -1, 0)],
    "setting");
  const payload = { format: "haghs-history/1", days: 7, actions: [], moves: [drop],
    points: [{ t: iso(NOW - 3 * DAY), global: 90, hardware: 100, application: 90 },
      { t: drop.t, global: 80, hardware: 100, application: 80 }] };
  const state = { entryId: "e1", days: 1, data: { 7: { payload, rev: "1@x", loading: false, error: null } } };
  const root = await renderPage(payload, state);
  const [item] = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey === moveKey(drop));
  const [line] = all(item, (node) => node.className === "says");
  assert.equal(line.textContent, "Settings changed");
  assert.equal(line.title, undefined); // b6: the line wraps in full, no tooltip
  const [button] = all(item, (node) => node.tagName === "BUTTON");
  const [detail] = all(item, (node) => node.className === "detail");
  assert.equal(button.type, "button");
  assert.equal(button.textContent, "Details");
  assert.equal(button.attributes["aria-expanded"], "false");
  assert.equal(button.attributes["aria-controls"], detail.id);
  assert.equal(detail.hidden, true);
  // b6: the details name what happened; what counted how much sits behind its button in them.
  assert.equal(all(detail, (node) => node.className === "words")[0].textContent, "Zombie entity: Kitchen light · Backup overdue");
  assert.equal(all(detail, (node) => node.className === "calc")[0].textContent, "Zombie entities weigh more−6Backup overdue−2Limit of the score−2Together−10");
  assert.equal(all(item, (node) => node.className === "delta down")[0].textContent, "−10");
  button.fire("click");
  assert.equal(button.attributes["aria-expanded"], "true");
  assert.equal(detail.hidden, false);
  assert.ok(state.openDetails.has(moveKey(drop)));
  // Drawn again (a new result): still open; closed again with the button.
  const again = await renderPage(payload, state);
  const [button2] = all(again, (node) => node.tagName === "BUTTON" && node.dataset.focusKey === `details-${moveKey(drop)}`);
  const [detail2] = all(again, (node) => node.className === "detail");
  assert.equal(button2.attributes["aria-expanded"], "true");
  assert.equal(detail2.hidden, false);
  button2.fire("click");
  assert.equal(detail2.hidden, true);
  assert.equal(state.openDetails.has(moveKey(drop)), false);
  // Another entry starts with everything folded.
  historyState(state, "e2");
  assert.equal(state.openDetails.size, 0);
});

test("an open entry stays open when a move joins it (a drop that becomes a short outage)", async () => {
  const drop = failed(at("09:00"));
  const points = [{ t: iso(NOW - 3 * DAY), global: 90, hardware: 100, application: 90 },
    { t: drop.t, global: 85, hardware: 100, application: 85 }];
  const one = { format: "haghs-history/1", days: 7, actions: [], moves: [drop], points };
  const state = { entryId: "e1", days: 1, data: { 7: { payload: one, rev: "1@x", loading: false, error: null } } };
  const root = await renderPage(one, state);
  // The drop alone has no button: its line says it all.
  assert.equal(all(root, (node) => node.tagName === "BUTTON" && node.dataset.focusKey?.endsWith(moveKey(drop))).length, 0);
  state.openDetails.add(moveKey(drop));
  const ret = back(at("09:04"));
  const two = { ...one, moves: [drop, ret], points: [...points, { t: ret.t, global: 90, hardware: 100, application: 90 }] };
  state.data[7] = { payload: two, rev: "1@x", loading: false, error: null };
  const again = await renderPage(two, state);
  const [item] = all(again, (node) => node.tagName === "LI" && node.dataset.moveKey === `brief:${moveKey(drop)}`);
  const [line] = all(item, (node) => node.className === "says");
  assert.equal(line.textContent, "Tuya briefly failed (4 min)");
  // The same focus key (its first move) and still open.
  const [button2] = all(item, (node) => node.tagName === "BUTTON");
  assert.equal(button2.dataset.focusKey, `details-${moveKey(drop)}`);
  assert.equal(button2.attributes["aria-expanded"], "true");
  assert.equal(all(item, (node) => node.className === "calc-btn").length, 0, "nothing changed in the end: no sum");
  button2.fire("click");
  assert.equal(state.openDetails.size, 0);
});

test("a repair is stored raw and shown as \"domain: issue_id\"; a name stored in that form shows as it is", () => {
  const cases = [
    [added(["zha/old_firmware"]), "New repair: zha: old_firmware"],
    [added(["zha: old_firmware"]), "New repair: zha: old_firmware"],
    // Only the first slash ends the domain; a stored "domain: issue_id" with a slash in its ID stays as it is.
    [added(["hassio/issue/x"]), "New repair: hassio: issue/x"],
    [removed(["hassio: issue/x"]), "Repair solved: hassio: issue/x"],
    // Only the raw form (a domain slug, then a slash) is converted; an issue ID may itself hold ": ".
    [added(["foo/bar: baz"]), "New repair: foo: bar: baz"],
    [added(["foo: bar"]), "New repair: foo: bar"],
    [added(["Foo/bar"]), "New repair: Foo/bar"],
  ];
  for (const [names, title] of cases) {
    const [row] = rows([move(at("10:00"), 90, 85, [reason("repairs", 0, -5, names)])]);
    assert.equal(row.title, title);
  }
  assert.deepEqual(namesOf(reason("repairs", 0, -5, added(["zha/a", "zha: b"])), "added").names, ["zha: a", "zha: b"]);
  // Other sources keep their names as stored.
  assert.deepEqual(namesOf(reason("zombies", 0, -5, added(["a/b"])), "added").names, ["a/b"]);
  // The raw repair and an older stored one of the same issue are one short outage.
  const [brief] = rows([
    move(at("09:00"), 90, 85, [reason("repairs", 0, -5, added(["zha: old_firmware"]))]),
    move(at("09:04"), 85, 90, [reason("repairs", -5, 0, removed(["zha/old_firmware"]))]),
  ]);
  assert.equal(brief.key.startsWith("brief:"), true);
});

// Names with their item keys (b5, round 11): what a short outage and a fluctuation are matched by.
const keyed = (side, names, keys) => ({ [side]: names, [`${side}_keys`]: keys, [`${side}_count`]: names.length });
const home = (t, from, to, side, keys) => move(t, from, to, [
  reason("integrations", side === "added" ? 0 : -5 * keys.length, side === "added" ? -5 * keys.length : 0,
    keyed(side, keys.map(() => "Home"), keys)),
]);

test("two entries with the same title, one fails and the other recovers within 15 minutes, are two lines", () => {
  const found = rows([home(at("09:00"), 90, 85, "added", ["e_met"]), home(at("09:04"), 85, 90, "removed", ["e_solar"])]);
  assert.deepEqual(found.map((row) => row.title), ["Home back", "Home failed"]);
  assert.equal(found.some((row) => row.key.startsWith("brief:")), false);
});

test("the same entry fails and returns within 15 minutes: one \"briefly failed\" line, matched by its key", () => {
  const [row] = rows([home(at("09:00"), 90, 85, "added", ["e_met"]), home(at("09:04"), 85, 90, "removed", ["e_met"])]);
  assert.equal(row.title, "Home briefly failed (4 min)");
  assert.ok(row.key.startsWith("brief:"));
  // A move recorded before the keys pairs with a keyed one by name, as before.
  const [mixed] = rows([failed(at("09:00")), move(at("09:04"), 85, 90,
    [reason("integrations", -5, 0, keyed("removed", ["Tuya"], ["e_tuya"]))])]);
  assert.equal(mixed.title, "Tuya briefly failed (4 min)");
});

test("a fluctuation of two entries with the same title counts both", () => {
  const both = ["e_met", "e_solar"];
  const moves = [
    home(at("09:00"), 90, 80, "added", both), home(at("09:05"), 80, 90, "removed", both),
    home(at("09:10"), 90, 80, "added", both),
  ].reverse();
  assert.equal(rows(moves)[0].title, "Up and down: Home, Home, 3 times in 10 min");
  // Without keys the same names read once, as before.
  const unkeyed = moves.map((m) => ({ ...m, reasons: m.reasons.map((r) => Object.fromEntries(
    Object.entries(r).filter(([key]) => !key.endsWith("_keys")))) }));
  assert.equal(rows(unkeyed)[0].title, "Up and down: Home, 3 times in 10 min");
  // Different entries in turn (same title) are no named fluctuation.
  const turns = [
    home(at("09:00"), 90, 85, "added", ["e_met"]), home(at("09:05"), 85, 90, "removed", ["e_met"]),
    home(at("09:10"), 90, 85, "added", ["e_solar"]),
  ].reverse();
  assert.equal(rows(turns)[0].title, "Up and down: Integrations, 3 times in 10 min");
});

test("the open details keep only moves of the payload drawn", async () => {
  // b6: a settings change, so the entry has Details (a plain move's would repeat its line).
  const drop = move(at("09:00"), 90, 85, [reason("repairs", 0, -5, added(["zha/old_firmware"]))], "setting");
  const payload = { format: "haghs-history/1", days: 7, actions: [], moves: [drop],
    points: [{ t: iso(NOW - 3 * DAY), global: 90, hardware: 100, application: 90 },
      { t: drop.t, global: 85, hardware: 100, application: 85 }] };
  const state = { entryId: "e1", days: 1, openDetails: new Set([moveKey(drop), "gone|move|90|80"]),
    data: { 7: { payload, rev: "1@x", loading: false, error: null } } };
  const root = await renderPage(payload, state);
  assert.deepEqual([...state.openDetails], [moveKey(drop)]);
  const [button] = all(root, (node) => node.tagName === "BUTTON" && node.dataset.focusKey === `details-${moveKey(drop)}`);
  assert.equal(button.attributes["aria-expanded"], "true");
});

test("an open entry stays open over a range switch: year, then 7 days, then the year again", async () => {
  // b6: a settings change, so the entry has Details (a plain move's would repeat its line).
  const old = move(NOW - 21 * DAY, 90, 85, [reason("zombies", 0, -10, added(["Kitchen light"]))], "setting");
  const recent = move(at("09:00"), 85, 80, [reason("repairs", 0, -5, added(["zha/old_firmware"]))]);
  const start = { t: iso(NOW - 30 * DAY), global: 90, hardware: 100, application: 90 };
  const year = { format: "haghs-history/1", days: 365, actions: [], moves: [old, recent],
    points: [start, { t: old.t, global: 85, hardware: 100, application: 85 }, { t: recent.t, global: 80, hardware: 100, application: 80 }] };
  const week = { format: "haghs-history/1", days: 7, actions: [], moves: [recent],
    points: [{ t: iso(NOW - 3 * DAY), global: 85, hardware: 100, application: 85 }, { t: recent.t, global: 80, hardware: 100, application: 80 }] };
  const state = { entryId: "e1", days: 365, data: {
    365: { payload: year, rev: "1@x", loading: false, error: null },
    7: { payload: week, rev: "1@x", loading: false, error: null },
  } };
  const details = (root) => all(root, (node) => node.tagName === "BUTTON" && node.dataset.focusKey === `details-${moveKey(old)}`);
  const [button] = details(await renderPage(year, state));
  button.fire("click");
  assert.ok(state.openDetails.has(moveKey(old)));
  state.days = 7;
  assert.equal(details(await renderPage(week, state)).length, 0);
  assert.ok(state.openDetails.has(moveKey(old)));
  state.days = 365;
  const [again] = details(await renderPage(year, state));
  assert.equal(again.attributes["aria-expanded"], "true");
});

test("a row with details is drawn with the page context: its texts and its open entries do not count in the score", async () => {
  // b6: a settings change, so the entry has Details (a plain move's would repeat its line).
  const drop = move(at("09:00"), 90, 85, [reason("repairs", 0, -5, added(["zha/old_firmware"]))], "setting");
  const payload = { format: "haghs-history/1", days: 7, actions: [], moves: [drop],
    points: [{ t: iso(NOW - 3 * DAY), global: 90, hardware: 100, application: 90 },
      { t: drop.t, global: 85, hardware: 100, application: 85 }] };
  const state = { entryId: "e1", days: 1, data: { 7: { payload, rev: "1@x", loading: false, error: null } } };
  const t = (key, values) => (key === "panel_history_details" ? "Mehr" : pageCtx({}).t(key, values));
  const root = await renderPage(payload, state, { t });
  const [item] = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey === moveKey(drop));
  assert.equal(all(item, (node) => node.className === "says")[0].textContent, "Settings changed");
  assert.equal(all(item, (node) => node.className === "words")[0].textContent, "New repair: zha"); // no title known: its integration
  const [button] = all(item, (node) => node.tagName === "BUTTON");
  assert.equal(button.textContent, "Mehr");
  button.fire("click");
  assert.ok(state.openDetails.has(moveKey(drop)));
});

test("an entry without details (a settings change without reasons) has no Details button", async () => {
  const moves = [move(at("09:00"), 90, 92, [], "setting")];
  const payload = { format: "haghs-history/1", days: 7, actions: [], moves,
    points: [{ t: iso(NOW - 3 * DAY), global: 90, hardware: 100, application: 90 }] };
  const root = await renderPage(payload, { entryId: "e1", days: 1, data: { 7: { payload, rev: "1@x", loading: false, error: null } } });
  const items = all(root, (node) => node.tagName === "LI" && node.dataset.moveKey);
  assert.equal(items.length, 1);
  assert.equal(all(items[0], (node) => node.tagName === "BUTTON").length, 0);
});

test("the words exist for every source with names, in every language file", () => {
  const keys = ["panel_history_details", "panel_move_fluctuating", "panel_move_fluctuating_times", "panel_event_components_changed",
    "panel_duration_minutes", "panel_duration_hours", "panel_duration_days",
    "panel_event_zombies_worse", "panel_event_zombies_better"];
  for (const source of ["zombies", "integrations", "updates", "repairs", "stale"]) {
    for (const side of ["added", "removed"]) keys.push(`panel_event_${source}_${side}_one`, `panel_event_${source}_${side}_other`);
    for (const side of ["more", "fewer"]) keys.push(`panel_event_${source}_${side}_one`, `panel_event_${source}_${side}_other`);
    keys.push(`panel_event_${source}_brief`);
  }
  for (const source of ["cpu", "ram", "io", "disk", "power", "backup", "backup_missing", "core_lag", "database", "config_bonus"]) {
    for (const step of ["start", "worse", "better", "clear"]) keys.push(`panel_event_${source}_${step}`);
  }
  assert.equal("panel_move_fluctuating_names" in EN, false);
  // Every source of `score_deductions` (const.py) is either the formula's, counted with names, or measured with words.
  const constPy = readFileSync(new URL("../../custom_components/haghs/const.py", import.meta.url), "utf8");
  const sources = new Set([...constPy.matchAll(/SCORE_DEDUCTION_SOURCES_\w+ = \(([^)]*)\)/g)]
    .flatMap((found) => [...found[1].matchAll(/"(\w+)"/g)].map((name) => name[1])));
  for (const source of sources) {
    if (["cap_100", "cap_99", "floor_0"].includes(source)) continue;
    assert.ok(`panel_event_${source}_start` in EN || `panel_event_${source}_more_one` in EN, source);
  }
  assert.equal(sources.size, 18); // floor_0 is in both pillars
  const de = JSON.parse(readFileSync(new URL("../../custom_components/haghs/translations/de.json", import.meta.url))).common;
  for (const key of keys) {
    assert.ok(key in EN, key);
    assert.ok(key in de && (de[key] !== EN[key] || key === "panel_history_details"), key); // "Details" in both
  }
  assert.equal(de.panel_event_integrations_added_one, "{names} ausgefallen");
  assert.equal(de.panel_event_integrations_removed_one, "{names} wieder da");
  assert.equal(de.panel_event_updates_added_one, "Update zählt jetzt: {names}");
  for (const name of ["ja", "pt-BR"]) {
    const other = JSON.parse(readFileSync(new URL(`../../custom_components/haghs/translations/${name}.json`, import.meta.url))).common;
    for (const key of keys) assert.equal(other[key], EN[key], `${name} ${key}`);
  }
});
