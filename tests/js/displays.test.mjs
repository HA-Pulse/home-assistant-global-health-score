// node --test: the P3 displays (displays.js) from the shared snapshot fixtures: "What helps most", "Coverage", the
// Zombies page and the Excluded page. Python decides every gain, group and status; these tests pin the words, the
// order as sent and the paging.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  BUTTON_UNDO, INTEGRATION_PATH, PAGE_SIZE, SECTIONS, blockedText, coverageModel, excludedView, fixLabel, gainText,
  groupModes, helpModel, settingsLink, shortDate, undoOf, zombieRow, zombieView,
} from "../../custom_components/haghs/panel/frontend/displays.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

const read = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}`, import.meta.url)));
const sample = read("snapshot-sample.json");
const cap99 = read("snapshot-cap99.json");
const incomplete = read("snapshot-incomplete.json");
const many = read("snapshot-many-zombies.json");
const allKinds = read("exclusions-all-kinds.json");

// --- What helps most ---------------------------------------------------------------------------------------------

test("help: the rows in Python's order with text, points, way to fix and gain", () => {
  const model = helpModel(sample, EN);
  assert.equal(model.state, "rows");
  assert.deepEqual(model.rows.map((row) => [row.source, row.chip, row.zero]), [
    ["zombies", "+12", false], ["repairs", "+3", false], ["updates", "+3", false], ["cpu", "+1", false],
  ]);
  const [zombies, repairs, updates, cpu] = model.rows;
  assert.equal(zombies.tag, "// zombies");
  assert.equal(zombies.text, "4 zombie entities");
  assert.equal(zombies.points, "−20 application points");
  assert.deepEqual(zombies.fix, { page: "zombies", label: "Open the zombie list" });
  assert.equal(zombies.group, "biggest group: test_platform (4)");
  assert.equal(zombies.blocked, null);
  assert.deepEqual(repairs.fix, { href: "/config/repairs", label: "Settings › System › Repairs" });
  assert.deepEqual(updates.fix, { href: "/config/updates", label: "Settings › Updates" });
  assert.equal(updates.group, null);
  assert.equal(cpu.points, "−2.5 hardware points");
  assert.equal(cpu.volatile, true);
  assert.deepEqual(cpu.fix, { href: "/config/hardware", label: "Settings › System › Hardware" });
  // b4: no "together" box and no "already earned" rows (the reachable score sits in the score card).
  assert.deepEqual(Object.keys(model), ["state", "rows"]);
});

test("help: one row; the bonus is no row (b4: no 'together' box, no 'already earned' section)", () => {
  const model = helpModel(cap99, EN);
  assert.equal(model.state, "rows");
  assert.equal(model.rows.length, 1);
  assert.equal(model.rows[0].text, "1 zombie entity");
  assert.equal(model.rows[0].group, null); // a group of one is no "biggest group"
  assert.deepEqual(Object.keys(model), ["state", "rows"]);
});

test("help: no snapshot, an incomplete one, and one without deductions", () => {
  assert.deepEqual(helpModel(null, EN), { state: "none" });
  assert.deepEqual(helpModel(incomplete, EN), { state: "incomplete" });
  const clean = { ...sample, gains: { rows: [], together: null, held: [] } };
  assert.deepEqual(helpModel(clean, EN), { state: "empty" });
});

test("help: +0 rows say why, the cap at 99 names what holds it", () => {
  const row = {
    source: "updates", pillar: "application", points: -5, count: 1, volatile: false, fix: "/config/updates",
    gain: 0, score_after: 99, blocked_by: "cap_99", blockers: ["zombies", "repairs"],
  };
  const model = helpModel({ ...sample, gains: { rows: [row, { ...row, source: "repairs", blocked_by: "rounding",
    blockers: [] }], together: { gain: 0, score_after: 99, blocked_by: "cap_99", blockers: ["zombies"] }, held: [] } }, EN);
  assert.equal(model.rows[0].chip, "+0");
  assert.equal(model.rows[0].zero, true);
  assert.equal(model.rows[0].blocked,
    "+0 while zombies, repairs or overdue watched entities hold the cap at 99 · held by Zombies, Repairs");
  assert.equal(model.rows[1].blocked, "+0: less than one point after rounding");
  assert.equal("together" in model, false); // b4: the "together" box and its reason are gone
  assert.equal(blockedText(EN, { gain: 2, blocked_by: "cap_99" }), null);
  assert.equal(gainText(0), "+0");
  assert.equal(fixLabel(EN, "/config/somewhere"), "Open in Home Assistant");
  assert.equal(fixLabel(EN, "/config/system_health"), "Settings › System › Repairs › System information");
});

// --- Coverage ----------------------------------------------------------------------------------------------------

test("coverage: one tile per check with its status and detail, and what is not measured", () => {
  const model = coverageModel(sample, EN);
  assert.deepEqual(model.tiles.map((tile) => [tile.check, tile.dot, tile.label, tile.detail]), [
    ["cpu", "ok", "CPU", "PSI"],
    ["ram", "ok", "RAM", "PSI"],
    ["io", "ok", "I/O", "PSI"],
    ["disk", "ok", "Disk", "SD card"],
    ["power", "no", "Power", "no Raspberry Pi power sensor"],
    ["zombies", "ok", "Zombies", "64 entities"],
    ["integrations", "ok", "Integrations", "measured"],
    ["backup", "ok", "Backup", "no backup found"],
    ["updates", "ok", "Updates", "measured"],
    ["database", "ok", "Database", "found automatically"],
    ["repairs", "ok", "Repairs", "measured"],
    ["stale", "no", "Stale reporting", "no watch label"],
    ["dead_devices", "ok", "Dead devices", "measured"],
    ["empty_devices", "ok", "Empty devices", "measured"],
    ["zombie_reasons", "ok", "Zombie reasons", "measured"],
  ]);
  assert.deepEqual(model.lines, [
    "Not measured: Power (no Raspberry Pi power sensor), Stale reporting (no watch label). "
      + "Under-voltage cannot cost points here. Missing reports cost points only for entities with a watch label.",
  ]);
});

test("coverage: a hardware check not measured explains the average; waiting and failed get their own line", () => {
  const snapshot = { coverage: [
    { check: "cpu", status: "measured", detail: "sensor", reason_key: null },
    { check: "io", status: "not_measured", detail: null, reason_key: "io_not_measured" },
    { check: "disk", status: "measured", detail: "emmc", reason_key: null },
    { check: "zombies", status: "deferred", detail: null, reason_key: "start" },
    { check: "stale", status: "measured", detail: 48, reason_key: null },
    { check: "backup", status: "measured", detail: "both", reason_key: null },
    { check: "database", status: "measured", detail: "sensor", reason_key: null },
    { check: "dead_devices", status: "failed", detail: null, reason_key: null },
    { check: "repairs", status: "failed", detail: null, reason_key: null },
  ] };
  const model = coverageModel(snapshot, EN);
  assert.deepEqual(model.tiles.map((tile) => [tile.check, tile.dot, tile.detail]), [
    ["cpu", "ok", "system sensor"],
    ["io", "no", "this kernel gives no /proc/pressure/io"],
    ["disk", "ok", "eMMC"],
    ["zombies", "no", "waiting for the start of Home Assistant"],
    ["stale", "ok", "48 h"],
    ["backup", "ok", "HA and add-on backups"],
    ["database", "ok", "size sensor"],
    ["dead_devices", "fail", "failed"],
    ["repairs", "fail", "failed"],
  ]);
  assert.deepEqual(model.lines, [
    "Not measured: I/O (this kernel gives no /proc/pressure/io). "
      + "The hardware pillar is the average of the measured components.",
    "Still waiting: Zombies (waiting for the start of Home Assistant).",
    "Failed in the last cycle: Dead devices, Repairs.",
  ]);
  assert.deepEqual(coverageModel({}, EN), { tiles: [], lines: [] });
});

// --- Zombies -----------------------------------------------------------------------------------------------------

test("zombies: grouped by integration by default, the first group open, the head from the snapshot", () => {
  const view = zombieView(sample, EN, {}, "en", "UTC");
  assert.equal(view.mode, "integration");
  // b5 (Z-20261214-14): the gain of all zombies (the zombies row's gain) in the page header.
  // b5 (owner design): the page head reads "4 of 64 entities · cost 12 points" (no "// …" caption, no "+12 together");
  // b6 (Z-20261216-03) names the score these points are of: "… of the global score".
  assert.deepEqual(view.head, { total: 4, chip: "4 of 64 entities", cost: "cost 12 points of the global score" });
  assert.equal(view.groups.length, 1);
  const [group] = view.groups;
  assert.equal(group.name, "test_platform");
  assert.equal(group.sub, "4 entities · 2 devices");
  assert.equal(group.chip, "+12 together");
  assert.equal(group.open, true);
  assert.deepEqual(group.rows.map((row) => row.entityId), [
    "light.desk_lamp", "sensor.smart_plug_energy", "sensor.smart_plug_power", "sensor.smart_plug_voltage",
  ]);
  assert.deepEqual(groupModes(EN).map((mode) => mode.label), ["By device", "By integration", "By area", "No grouping"]);
});

test("zombies: by device and area; a group of one gains alone, a +0 group has no chip and no reason (b5); closed groups draw no rows", () => {
  const device = zombieView(sample, EN, { mode: "device" }, "en", "UTC");
  // b4 (U2): a group of one starts open (b6: with its own header, which can close it).
  assert.deepEqual(device.groups.map((group) => [group.name, group.sub, group.chip, group.open, group.rows.length]), [
    ["Smart Plug", "3 entities", "+5 together", true, 3],
    ["Desk Lamp", "1 entity", null, true, 1], // b5 (Z-20261214-14): a chip only from one point on
  ]);
  assert.deepEqual(device.groups.map((group) => group.single), [false, true]);
  assert.equal(device.groups[1].blocked, null, "b5: no \"+0: …\" reason on the Zombies page");
  const closedPlug = zombieView(sample, EN, { mode: "device", open: { "device:device_smart_plug": false } }, "en", "UTC");
  assert.deepEqual(closedPlug.groups.map((group) => [group.name, group.open, group.rows.length]), [
    ["Smart Plug", false, 0], ["Desk Lamp", true, 1],
  ]);
  const area = zombieView(sample, EN, { mode: "area", open: { "area:": true } }, "en", "UTC");
  assert.deepEqual(area.groups.map((group) => [group.id, group.name, group.sub, group.open]), [
    ["area:kitchen", "Kitchen", "3 entities · 1 device", true],
    ["area:", "No area", "1 entity · 1 device", true],
  ]);
  assert.deepEqual(area.groups[1].rows.map((row) => row.entityId), ["light.desk_lamp"]);
});

test("zombies: search opens the matching groups; nothing found; no grouping", () => {
  const found = zombieView(sample, EN, { mode: "device", query: "LAMP" }, "en", "UTC");
  assert.deepEqual(found.groups.map((group) => [group.name, group.open, group.rows.length]), [["Desk Lamp", true, 1]]);
  const none = zombieView(sample, EN, { query: "nothing like this" }, "en", "UTC");
  assert.equal(none.noMatch, true);
  assert.deepEqual(none.groups, []);
  const flat = zombieView(sample, EN, { mode: "none", query: "plug" }, "en", "UTC");
  assert.deepEqual(flat.groups, []);
  assert.equal(flat.flat.rows.length, 3);
  assert.equal(flat.flat.more, 0);
});

test("zombies: during a search a group can be closed and stays closed (review round 1, 4b)", () => {
  // The plug's three; b6: a group of one (Desk Lamp) has a header too and closes the same way (below).
  const open = zombieView(sample, EN, { mode: "device", query: "PLUG" }, "en", "UTC");
  const [plug] = open.groups;
  assert.equal(plug.open, true);
  const closed = zombieView(sample, EN, { mode: "device", query: "PLUG", open: { [plug.id]: false } }, "en", "UTC");
  assert.deepEqual(closed.groups.map((group) => [group.name, group.open, group.rows.length]), [["Smart Plug", false, 0]]);
  const reopened = zombieView(sample, EN, { mode: "device", query: "PLUG", open: { [plug.id]: true } }, "en", "UTC");
  assert.equal(reopened.groups[0].open, true);
  // b6 (Z-20261216-03): the group of one has a header now; closed during the search it stays closed like the others
  // (b4/b5: always open, as its plain row had nothing to close).
  const lamp = zombieView(sample, EN, { mode: "device", query: "LAMP", open: { "device:device_desk_lamp": false } },
    "en", "UTC");
  assert.deepEqual(lamp.groups.map((group) => [group.name, group.open, group.rows.length]), [["Desk Lamp", false, 0]]);
  const lampOpen = zombieView(sample, EN, { mode: "device", query: "LAMP" }, "en", "UTC");
  assert.deepEqual(lampOpen.groups.map((group) => [group.name, group.open, group.rows.length]), [["Desk Lamp", true, 1]]);
});

test("zombies: one row says why, since when and whether it can be deleted (neutral chip)", () => {
  const [sampleItem] = sample.zombies.items;
  // With P7 the sample's first zombie is still provided (`removable` false): no chip. A removable one gets it.
  assert.equal(zombieRow(sampleItem, EN, "en", "UTC").removable, null);
  const item = { ...sampleItem, removable: true, removable_reason: null };
  assert.deepEqual(zombieRow(item, EN, "en", "UTC"), {
    entityId: "light.desk_lamp", name: "light.desk_lamp", why: "integration entry not loaded",
    since: "since Dec 9, 10:00", removable: "can be deleted", item,
  });
  const other = zombieRow({ ...item, reason: "something_new", removable: false, since: "broken" }, EN, "en", "UTC");
  assert.equal(other.why, "unavailable");
  assert.equal(other.since, null);
  assert.equal(other.removable, null);
  assert.equal(shortDate("2026-12-09T10:00:00+00:00", "en", "Europe/Berlin"), "Dec 9, 11:00");
  assert.equal(shortDate("2026-12-09T10:00:00+00:00", "en", "Not/A_Zone").length > 0, true);
});

test("zombies: long lists page by 100; a zero group of a capped deduction", () => {
  const first = zombieView(many, EN, {}, "en", "UTC");
  assert.equal(first.head.chip, "1200 of 1500 entities");
  assert.equal(first.groups[0].rows.length, PAGE_SIZE);
  assert.equal(first.groups[0].more, 1100);
  const more = zombieView(many, EN, { shown: { "integration:test_platform": 200 } }, "en", "UTC");
  assert.equal(more.groups[0].rows.length, 200);
  const flat = zombieView(many, EN, { mode: "none" }, "en", "UTC");
  assert.equal(flat.flat.rows.length, PAGE_SIZE);
  assert.equal(flat.flat.more, 1100);
  const area = zombieView(many, EN, { mode: "area" }, "en", "UTC");
  assert.deepEqual(area.groups.map((group) => [group.name, group.chip, group.zero]).slice(0, 2), [
    ["Attic", null, true], ["Basement", null, true], // b5 (Z-20261214-14): no "+0 together" chip
  ]);
});

test("zombies: no zombies, and an empty snapshot", () => {
  const view = zombieView({ ...sample, zombies: { total: 0, denominator: 60, items: [], groups: {} } }, EN);
  assert.equal(view.empty, true);
  assert.equal(zombieView(null, EN).empty, true);
});

// --- Excluded ----------------------------------------------------------------------------------------------------

const settings = (key) => `/haghs/settings?section=${key}`;

test("excluded: filters with the full counts, the sections in their order, every row with its origin", () => {
  const view = excludedView(allKinds, EN, {}, settings);
  assert.equal(view.total, 11);
  assert.deepEqual(view.filters.map((filter) => [filter.id, filter.count, filter.on]), [
    ["all", 11, true], ["label", 4, false], ["pattern", 1, false], ["conditional_label", 1, false],
    ["disabled", 3, false], ["integrations", 2, false],
  ]);
  assert.deepEqual(view.sections.map((section) => [section.id, section.tag, section.rows.length]), [
    ["label", "// ignore label", 4], ["pattern", "// pattern", 1], ["conditional_label", "// conditional label", 1],
    ["disabled", "// disabled", 3], ["integrations", "// integrations and core", 2],
  ]);
  const rows = Object.fromEntries(view.sections.flatMap((section) => section.rows)
    .map((row) => [`${row.row.kind}:${row.row.via ?? ""}:${row.row.entity_id ?? row.name}`, row]));
  const byEntity = rows["label:entity:sensor.labelled_entity"];
  assert.equal(byEntity.origin, "label Ignore on the entity · in Home Assistant");
  assert.equal(byEntity.id, "sensor.labelled_entity");
  assert.equal(byEntity.wouldCount, "counts as a zombie otherwise"); // b5 (Z-20261214-14): the shortened note
  assert.deepEqual(byEntity.undo, { kind: "button" });
  const byArea = rows["label:area:sensor.in_garage"];
  assert.equal(byArea.origin, "label Ignore on the area");
  assert.deepEqual(byArea.undo, { kind: "link", href: "/config/areas/area/garage", label: "Open area" });
  assert.deepEqual(rows["label:device:sensor.on_labelled_device"].undo,
    { kind: "link", href: "/config/devices/device/device_labelled_device", label: "Open device" });
  const pattern = rows["pattern::sensor.temp_kitchen"];
  assert.equal(pattern.origin, "pattern sensor.temp_* in the HAGHS settings");
  assert.deepEqual(pattern.undo, { kind: "link", href: "/haghs/settings?section=ignore_patterns", label: "Edit setting" });
  assert.equal(rows["conditional_label:entity:sensor.away_sensor"].origin,
    "label Away while input_boolean.vacation is on · in Home Assistant");
  assert.equal(rows["disabled_entity::sensor.user_disabled"].origin, "disabled by you · in Home Assistant");
  assert.deepEqual(rows["disabled_entity::sensor.user_disabled"].undo, { kind: "button" });
  const device = rows["disabled_device::Old Hub"];
  assert.equal(device.id, "2 entities");
  assert.equal(device.origin, "device disabled by you");
  assert.equal(rows["disabled_config_entry::sensor.on_disabled_entry"].undo.label, "Open integration");
  const entry = rows["ignored_integration_entry::Old cloud"];
  assert.equal(entry.id, "integration entry");
  assert.equal(entry.wouldCount, null);
  assert.equal(entry.undo.href, "/haghs/settings?section=ignored_integration_entries");
  // An update entity would count as a pending update, not as a zombie.
  assert.equal(rows["label:entity:update.ignored_firmware"].wouldCount, "counts as a pending update otherwise"); // b5
  assert.equal(rows["core_lag_ignored:entity:update.home_assistant_core_update"].wouldCount,
    "counts as a pending update otherwise");
  assert.equal(view.more, 0);
  assert.equal(view.truncated, null);
});

test("excluded: a filter shows its section only; an unknown filter falls back to all", () => {
  const view = excludedView(allKinds, EN, { filter: "disabled" }, settings);
  assert.deepEqual(view.sections.map((section) => section.id), ["disabled"]);
  assert.equal(view.filters.find((filter) => filter.on).id, "disabled");
  assert.equal(excludedView(allKinds, EN, { filter: "nonsense" }, settings).filter, "all");
});

test("excluded: pages by 100 across sections; the snapshot's cap is said", () => {
  const item = (n) => ({
    kind: "label", via: "entity", entity_id: `sensor.e${n}`, entity_ids: [`sensor.e${n}`], name: `E${n}`,
    label_id: "ignore", label_name: "Ignore", would_count: false, set_by: "haghs", undo: { kind: "remove_label" },
  });
  const items = Array.from({ length: 250 }, (_, n) => item(n));
  const snapshot = { exclusions: { counts: { label: 600 }, items, truncated: true } };
  const first = excludedView(snapshot, EN, {}, settings);
  assert.equal(first.sections[0].rows.length, PAGE_SIZE);
  assert.equal(first.more, PAGE_SIZE);
  assert.equal(first.sections[0].rows[0].origin, "label Ignore on the entity · in HAGHS");
  assert.equal(first.truncated, "Showing the first 250 of 600.");
  const last = excludedView(snapshot, EN, { shown: 200 }, settings);
  assert.equal(last.sections[0].rows.length, 200);
  assert.equal(last.more, 50);
  assert.equal(excludedView({ exclusions: { counts: {}, items: [] } }, EN).empty, true);
});

test("excluded: a filter whose rows all lie beyond the cap says so (review round 1, 4c)", () => {
  const item = (n) => ({
    kind: "label", via: "entity", entity_id: `sensor.e${n}`, entity_ids: [`sensor.e${n}`], name: `E${n}`,
    label_id: "ignore", label_name: "Ignore", would_count: false, set_by: "haghs", undo: { kind: "remove_label" },
  });
  const items = Array.from({ length: 250 }, (_, n) => item(n));
  const snapshot = { exclusions: { counts: { label: 600, ignored_integration_entry: 3 }, items, truncated: true } };
  const integrations = excludedView(snapshot, EN, { filter: "integrations" }, settings);
  assert.equal(integrations.filter, "integrations");
  assert.deepEqual(integrations.sections, []);
  assert.equal(integrations.empty, false);
  assert.equal(integrations.beyond, "None of these 3 are among the first 250 listed here.");
  assert.equal(integrations.truncated, "Showing the first 250 of 603.");
  assert.equal(excludedView(snapshot, EN, { filter: "label" }, settings).beyond, null);
  assert.equal(excludedView(snapshot, EN, {}, settings).beyond, null);
});

test("excluded: counts without items are not 'nothing is excluded' (review round 2, 6d)", () => {
  const view = excludedView({ exclusions: { counts: { label: 5 }, items: [], truncated: true } }, EN, {}, settings);
  assert.equal(view.empty, false);
  assert.equal(view.total, 5);
  assert.deepEqual(view.sections, []);
  assert.equal(view.truncated, "Showing the first 0 of 5.");
  assert.equal(excludedView({ exclusions: { counts: { label: 0 }, items: [] } }, EN, {}, settings).empty, true);
});

test("excluded: undo kinds and where an option is changed", () => {
  assert.deepEqual([...BUTTON_UNDO].sort(), ["enable_entity", "remove_label"]);
  assert.deepEqual(undoOf({ undo: { kind: "none" } }, EN, settings), { kind: "none" });
  assert.deepEqual(undoOf({}, EN, settings), { kind: "none" });
  assert.equal(settingsLink("/haghs/settings?entry=abc", "ignore_patterns", true),
    "/haghs/settings?entry=abc&section=ignore");
  assert.equal(settingsLink("/haghs/settings?entry=abc&section=panel", "ignored_integration_entries", true),
    "/haghs/settings?entry=abc&section=integrations");
  assert.equal(settingsLink("/haghs/settings", "unknown", true), "/haghs/settings");
  assert.equal(settingsLink("/haghs/settings?entry=abc", "ignore_patterns", false), INTEGRATION_PATH);
  assert.deepEqual(SECTIONS.flatMap((section) => section.kinds).sort(), [
    "conditional_label", "core_lag_ignored", "core_lag_skipped", "disabled_config_entry", "disabled_device",
    "disabled_entity", "ignored_integration_entry", "label", "pattern",
  ]);
});

test("every text key the displays build exists in English", () => {
  const source = readFileSync(new URL("../../custom_components/haghs/panel/frontend/displays.js", import.meta.url), "utf8");
  for (const [key] of source.matchAll(/(?<=["`])panel_[a-z0-9_]+(?=["`])/g)) {
    // A plural base ("panel_entities") has its "_one" and "_other" texts.
    assert.ok(key in EN || (`${key}_one` in EN && `${key}_other` in EN), key);
  }
  for (const reason of ["cpu", "ram", "io", "disk", "power"]) assert.ok(`panel_coverage_reason_${reason}_not_measured` in EN);
  for (const kind of SECTIONS.flatMap((section) => section.kinds)) assert.ok(`panel_origin_${kind}` in EN, kind);
});
