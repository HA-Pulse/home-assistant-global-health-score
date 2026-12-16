// node --test: b4 U1, D2 and D3 on the overview (plan HAGHS-20261214-001). The score card says "reachable: N"
// (Python's gains.together.score_after) only when N is above the score; "What helps most" becomes "Best next step":
// the row with the largest gain with one button to its panel list (or its place in Home Assistant), the other rows
// folded under "N more improvements"; the "together" box and "already earned" are gone. D2: an overview row with a
// list behind it pairs its panel list page (where there is one) with the expander and never links into Home Assistant
// itself, the items inside the list keep their links. D3: the updates list without counted updates says so.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { helpModel, reachableScore } from "../../custom_components/haghs/panel/frontend/displays.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { listCtx, loadP7, q4cSnapshot } from "./panel-q4c-fixtures.mjs";
import { withDom } from "./panel-q8-fixtures.mjs";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const sample = read("../fixtures/panel/snapshot-sample.json");
const STRINGS = read("../../custom_components/haghs/strings.json").common;
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));

// The sample snapshot (score 81, rows zombies +12, repairs +3, updates +3, cpu +1, together 100) with `gains` changed.
function snapshotWith(gains = {}) {
  const snapshot = structuredClone(sample);
  snapshot.gains = { ...snapshot.gains, ...gains };
  return snapshot;
}

function overview(snapshot, score = 81, attributes = {}) {
  const ctx = overviewContext({
    state: String(score),
    attributes: {
      hardware_score: 97, application_score: 70, score_deductions: [], pillar_fallback_count: 0, pillar_fallbacks: [],
      ...attributes,
    },
    snapshot,
  });
  return { ctx, page: withDocument(() => render(ctx)) };
}

const byClass = (page, className) => page.find((node) => node.className === className);
const helpCardOf = (page) => page.find((node) => node.tag === "section"
  && node.find((child) => child.className === "t" && child.textContent === EN.panel_help_title).length > 0)[0];
const sourceOf = (item) => item.find((node) => node.className?.startsWith("row help"))[0]?.dataset.source;

// --- reachable ------------------------------------------------------------------------------------------------------

test("reachable: Python's together.score_after above the score, else nothing (equal, 100, no gains, incomplete)", () => {
  assert.equal(reachableScore(snapshotWith(), 81), 100);
  assert.equal(reachableScore(snapshotWith({ together: { ...sample.gains.together, score_after: 94 } }), 81), 94);
  assert.equal(reachableScore(snapshotWith({ together: { ...sample.gains.together, score_after: 81 } }), 81), null);
  assert.equal(reachableScore(snapshotWith({ together: { ...sample.gains.together, score_after: 100 } }), 100), null);
  assert.equal(reachableScore(snapshotWith({ rows: [], together: null }), 81), null);
  assert.equal(reachableScore({ ...snapshotWith(), complete: false }, 81), null);
  assert.equal(reachableScore(null, 81), null);
});

test("reachable: the score card shows 'reachable: N' under the gauge only when N is above the score", () => {
  const above = overview(snapshotWith({ together: { ...sample.gains.together, score_after: 94 } })).page;
  const lines = byClass(above, "reach");
  assert.deepEqual(lines.map((node) => node.textContent), ["reachable: 94"]);
  const gauge = byClass(above, "gauge")[0];
  assert.equal(gauge.children.at(-1), lines[0], "the line sits under the gauge");

  const equal = overview(snapshotWith({ together: { ...sample.gains.together, score_after: 81 } })).page;
  assert.deepEqual(byClass(equal, "reach"), []);
  const full = overview(snapshotWith({ together: { ...sample.gains.together, score_after: 100 } }), 100).page;
  assert.deepEqual(byClass(full, "reach"), []);
  const clean = overview(snapshotWith({ rows: [], together: null })).page;
  assert.deepEqual(byClass(clean, "reach"), []);
  const none = overview(null).page;
  assert.deepEqual(byClass(none, "reach"), []);
  assert.equal(EN.panel_score_reachable, "reachable: {score}");
  assert.equal(LANGUAGES.de.panel_score_reachable, "erreichbar: {score}");
});

// --- Best next step -------------------------------------------------------------------------------------------------

test("best next step: the row with the largest gain, one button to its panel list, no other link to HA", () => {
  const { page } = overview(snapshotWith());
  const card = helpCardOf(page);
  assert.equal(EN.panel_help_title, "Best next step");
  assert.equal(LANGUAGES.de.panel_help_title, "Bester nächster Schritt");
  const lists = card.children.filter((node) => node.tag === "ul");
  assert.equal(lists.length, 1);
  assert.deepEqual(lists[0].children.map(sourceOf), ["zombies"]);
  const links = lists[0].find((node) => node.tag === "a");
  assert.deepEqual(links.map((link) => [link.className, link.href, link.textContent, link.dataset.focusKey]), [
    ["btn small", "/haghs/zombies?entry=entry", EN.panel_help_open_zombies, "help-step-zombies"],
  ]);
  assert.equal(lists[0].children[0].textContent.includes("+12"), true);
});

test("best next step: a row without a panel list gets its place in Home Assistant as the button", () => {
  const row = { ...sample.gains.rows[3], gain: 4 }; // cpu, now the largest gain
  const { page } = overview(snapshotWith({ rows: [row, sample.gains.rows[1]] }));
  const best = helpCardOf(page).children.find((node) => node.tag === "ul");
  assert.deepEqual(best.children.map(sourceOf), ["cpu"]);
  assert.deepEqual(best.find((node) => node.tag === "a").map((link) => [link.className, link.href, link.dataset.focusKey]), [
    ["btn small", "/config/hardware", "help-step-cpu"],
  ]);
});

test("best next step: when no row gains a point the first row shows with its reason", () => {
  const zero = (row) => ({ ...row, gain: 0, blocked_by: "rounding", blockers: [] });
  const { page } = overview(snapshotWith({ rows: [zero(sample.gains.rows[1]), zero(sample.gains.rows[2])] }));
  const best = helpCardOf(page).children.find((node) => node.tag === "ul");
  assert.deepEqual(best.children.map(sourceOf), ["repairs"]);
  assert.ok(best.textContent.includes(EN.panel_blocked_rounding));
  assert.ok(best.textContent.includes("+0"));
});

test("best next step: the other rows fold under 'N more improvements', closed until opened, open across redraws", () => {
  const { ctx, page } = overview(snapshotWith());
  const card = helpCardOf(page);
  const [more] = card.children.filter((node) => node.tag === "details");
  assert.equal(more.className, "more-help");
  assert.equal(more.open, false);
  const summary = more.children[0];
  assert.deepEqual([summary.tag, summary.textContent, summary.dataset.focusKey], ["summary", "3 more improvements", "help-more"]);
  const rows = more.children.find((node) => node.tag === "ul");
  assert.deepEqual(rows.children.map(sourceOf), ["repairs", "updates", "cpu"]);
  // The folded rows stay as before: their list link and their place in Home Assistant.
  const repairLinks = rows.children[0].find((node) => node.tag === "a").map((link) => link.href);
  assert.deepEqual(repairLinks, ["/haghs/repairs?entry=entry", "/config/repairs"]);
  // The note on how the gains are computed stays, after the folded rows.
  assert.ok(card.textContent.includes(EN.panel_help_note_short));
  more.open = true;
  more.listeners.toggle();
  const again = helpCardOf(withDocument(() => render(ctx)));
  assert.equal(again.children.find((node) => node.tag === "details").open, true);

  const two = helpCardOf(overview(snapshotWith({ rows: sample.gains.rows.slice(0, 2) })).page);
  assert.equal(two.children.find((node) => node.tag === "details").children[0].textContent, "1 more improvement");
  const one = helpCardOf(overview(snapshotWith({ rows: sample.gains.rows.slice(0, 1) })).page);
  assert.equal(one.children.filter((node) => node.tag === "details").length, 0);
  assert.equal(LANGUAGES.de.panel_help_more_other, "{count} weitere Verbesserungen");
});

test("no 'together' box and no 'already earned' section, their texts gone from every language", () => {
  const held = [{ source: "config_bonus", pillar: "application", points: 10 }];
  const { page } = overview(snapshotWith({ held }));
  assert.deepEqual(byClass(page, "total"), []);
  assert.ok(!page.textContent.includes("Everything above together"));
  assert.ok(!page.textContent.includes("already earned"));
  assert.deepEqual(Object.keys(helpModel(snapshotWith({ held }), EN)), ["state", "rows"]);
  assert.deepEqual(helpModel(snapshotWith({ rows: [], held }), EN), { state: "empty" });
  for (const key of ["panel_help_together", "panel_cap_held", "panel_help_kept"]) {
    assert.equal(key in EN, false, key);
    assert.equal(key in STRINGS, false, key);
    for (const [language, texts] of Object.entries(LANGUAGES)) assert.equal(key in texts, false, `${language} ${key}`);
  }
});

// --- Desktop layout ------------------------------------------------------------------------------------------------

const cardTitle = (node) => node.find((child) => child.className === "t")[0]?.textContent;

test("desktop: score and best next step share one wrapper (two columns off narrow), order score, step, coverage (b5: no advisor)",
  () => {
    const { page } = overview(snapshotWith());
    const blocks = page.children.filter((node) => node.tag !== "style");
    // b5 (Z-20261214-14): the advisor card is dissolved (its notes under the best next step, the database line at
    // Coverage, the sensor's ID in Settings).
    // b5 (owner design): Coverage's heading "What HAGHS measures" stands above its card, outside it.
    assert.deepEqual(blocks.map((node) => node.className), ["overview-top", "section-heading", "card cov-card"]);
    const [top, heading, coverage] = blocks;
    assert.deepEqual(top.children.map(cardTitle), [EN.panel_score_title, EN.panel_help_title]);
    assert.equal(heading.textContent, EN.panel_coverage_heading);
    assert.equal(coverage.attributes["aria-label"], EN.panel_coverage_heading);
    assert.ok(!page.find((node) => node.className === "t").some((node) => node.textContent === EN.panel_advisor));
    // Without a complete snapshot there is no best next step: the score card stands alone, no wrapper.
    const alone = overview({ ...snapshotWith(), complete: false }).page.children.filter((node) => node.tag !== "style");
    assert.deepEqual(alone.map(cardTitle), [EN.panel_score_title, EN.panel_advisor]);
    assert.equal(alone[0].className, "card");
    // The CSS: stacked by default, two equal columns and a wider page only where HA's narrow is off (the breakpoint
    // that switches tabs and bottom bar).
    assert.match(DISPLAY_STYLES, /\n\.overview-top \{ display: grid; gap: 16px; min-width: 0; \}/);
    assert.match(DISPLAY_STYLES,
      /:host\(:not\(\.narrow\)\) \.overview-top \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); align-items: start; \}/);
    assert.match(DISPLAY_STYLES, /:host\(:not\(\.narrow\)\) main:has\(\.overview-top\) \{ max-width: 1040px; \}/);
    assert.doesNotMatch(DISPLAY_STYLES, /:host\(\.narrow\) \.overview-top/);
  });

// --- D2: overview rows ----------------------------------------------------------------------------------------------

const LISTED = {
  score_deductions: [
    { source: "zombies", pillar: "application", points: -6, count: 2 },
    { source: "integrations", pillar: "application", points: -5, count: 1 },
    { source: "updates", pillar: "application", points: -4, count: 1 },
    { source: "repairs", pillar: "application", points: -5, count: 1 },
    { source: "stale", pillar: "application", points: -3, count: 1 },
    { source: "backup", pillar: "application", points: -10 },
  ],
  zombie_count: 2, zombie_entities: ["sensor.z1", "sensor.z2"],
  integration_unhealthy_count: 1, integration_unhealthy_entries: ["hue: Living room"],
  repair_count: 1, repairs: ["hue/a"],
  stale_watch_count: 1, stale_watch_entities: ["sensor.s1"],
  unregistered_count: 1, unregistered_entities: ["light.u1"],
  dead_device_count: 1, dead_devices: ["Plug"], dead_device_ids: ["p"],
  empty_device_count: 1, empty_devices: ["Bridge"], empty_device_ids: ["b"],
};

// Every advisor row and note: [source, row element, row link, source of its list]. b5 (owner design): the row's
// "// source" line is gone, its source stays on the row (data-source).
function advisorRows(page) {
  return page.find((node) => node.tag === "li" && node.children[0]?.className?.startsWith("row"))
    .map((item) => {
      const row = item.children[0];
      const list = item.children.find((node) => node.tag === "details");
      return [row.dataset.source, row.tag, row.href ?? null, list?.dataset.source ?? null];
    })
    .sort((a, b) => a[0].localeCompare(b[0]));
}

test("D2: rows with a panel list page link to it and open their list; rows without one only open their list", () => {
  // An incomplete snapshot: the advisor draws the deductions, the list pages draw from the snapshot.
  const snapshot = { rev: 1, complete: false, updates: [{ entity_id: "update.a", title: "A", installed: "1.0", latest: "1.1", counted: true }] };
  const { page } = overview(snapshot, 60, LISTED);
  assert.deepEqual(advisorRows(page), [
    ["backup", "a", "/config/backup", null], // no list behind it: its own link as before
    ["dead_devices", "a", "/haghs/devices?entry=entry", "dead_devices"],
    ["empty_devices", "a", "/haghs/devices?entry=entry", "empty_devices"],
    ["integrations", "div", null, "integrations"],
    ["repairs", "a", "/haghs/repairs?entry=entry", "repairs"],
    ["stale", "div", null, "stale"],
    ["unregistered", "div", null, "unregistered"],
    ["updates", "a", "/haghs/updates?entry=entry", "updates"],
    ["zombies", "a", "/haghs/zombies?entry=entry", "zombies"],
  ]);
  // No row links into Home Assistant itself (backup has no list); the items inside the lists keep their links.
  const inLists = new Set(page.find((node) => node.tag === "details" && node.className === "list")
    .flatMap((list) => list.find((node) => node.tag === "a")));
  const outside = page.find((node) => node.tag === "a" && node.href.startsWith("/config/") && !inLists.has(node));
  assert.deepEqual(outside.map((link) => link.href), ["/config/backup"]);
  assert.deepEqual([...inLists].map((link) => link.href).sort(), [
    "/config/devices/device/b",
    "/config/devices/device/p",
    "/config/entities?more-info-entity-id=light.u1",
    "/config/entities?more-info-entity-id=sensor.s1",
    "/config/entities?more-info-entity-id=sensor.z1",
    "/config/entities?more-info-entity-id=sensor.z2",
    "/config/integrations/integration/hue",
  ]);
});

test("D2: without a snapshot there is no list page, so the rows with a list keep the expander alone", () => {
  const { page } = overview(null, 60, LISTED);
  assert.deepEqual(advisorRows(page), [
    ["backup", "a", "/config/backup", null],
    ["dead_devices", "div", null, "dead_devices"],
    ["empty_devices", "div", null, "empty_devices"],
    ["integrations", "div", null, "integrations"],
    ["repairs", "div", null, "repairs"],
    ["stale", "div", null, "stale"],
    ["unregistered", "div", null, "unregistered"],
    ["updates", "a", "/config/updates", null], // the updates list draws from the snapshot: no list, its own link
    ["zombies", "div", null, "zombies"],
  ]);
});

// --- D3: the updates list -------------------------------------------------------------------------------------------

// b6 (owner decision B-20261216-104400): what was checked and that nothing was found, without an absolute claim (the
// page lists counted and waiting updates, so "counted" left the text).
test("D3: the updates list without pending updates says 'No pending updates found.'", async () => {
  assert.equal(EN.panel_updates_empty, "No pending updates found.");
  assert.equal(STRINGS.panel_updates_empty, EN.panel_updates_empty);
  assert.equal(LANGUAGES.de.panel_updates_empty, "Keine ausstehenden Updates gefunden.");
  for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language].panel_updates_empty, EN.panel_updates_empty);
  await loadP7(null);
  await withDom(async () => {
    const page = renderUpdates(listCtx(q4cSnapshot({ updates: [] })));
    assert.ok(page.textContent.includes("No pending updates found."));
  });
});
