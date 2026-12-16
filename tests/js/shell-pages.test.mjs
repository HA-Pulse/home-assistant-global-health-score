// node --test: the shell's page modules and texts (P2): one module per route with `available` and `render`, the
// stubs hidden, every text key the shell and the pages use, one text per error code, the status word colour.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { PAGES, availablePages } from "../../custom_components/haghs/panel/frontend/router.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { statusColor, statusWordColor } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { ERROR_CODES } from "../../custom_components/haghs/panel/frontend/ws.js";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const pageModule = (id) => import(new URL(`pages/${id}.js`, FRONTEND));

test("every route has its page module with available and render(ctx)", async () => {
  for (const page of PAGES) {
    const module = await pageModule(page.id);
    assert.equal(typeof module.render, "function", page.id);
    assert.equal(typeof module.available, "boolean", page.id);
  }
});

test("with P3 every page ships (P3: zombies, excluded, history; P5: settings; P6: export)", async () => {
  const modules = {};
  for (const page of PAGES) modules[page.id] = await pageModule(page.id);
  // b6 (owner decision B-20261216-104400): PAGES is in tab order, the three list pages tabs after Zombies.
  assert.deepEqual(availablePages(modules), [
    "overview", "zombies", "updates", "repairs", "devices", "excluded", "history", "settings", "export",
  ]);
});

test("no page is a stub any more: every page module ships its content", () => {
  for (const { id } of PAGES) {
    const source = readFileSync(new URL(`pages/${id}.js`, FRONTEND), "utf8");
    assert.match(source, /export const available = true;/, id);
    assert.doesNotMatch(source, /pendingPage\(ctx, "panel_tab_/, id);
  }
});

test("every panel_* key named in the shell and the pages exists in English", () => {
  const files = [
    "haghs-panel.js", "router.js", "ws.js", "dom.js",
    ...readdirSync(new URL("pages/", FRONTEND)).map((name) => `pages/${name}`),
  ];
  const used = new Set();
  for (const file of files) {
    const source = readFileSync(new URL(file, FRONTEND), "utf8");
    for (const [key] of source.matchAll(/(?<=["`])panel_[a-z0-9_]+(?=["`])/g)) used.add(key);
  }
  const missing = [...used].filter((key) => !key.endsWith("_") && !(key in EN));
  assert.deepEqual(missing, []);
  for (const page of PAGES) assert.ok(page.label in EN, page.label);
});

test("one translated text per error code", () => {
  for (const code of ERROR_CODES) assert.ok(`panel_error_${code}` in EN, code);
  assert.ok("panel_error_detail" in EN);
});

test("the keys of the later pages are in place (SPEC: P2 lays out every shared text)", () => {
  for (const key of [
    "panel_help_title", "panel_score_reachable", "panel_coverage_title", "panel_zombies_title", "panel_group_device",
    "panel_excluded_title", "panel_kind_pattern", "panel_history_title", "panel_range_30d",
    "panel_settings_section_ignore", "panel_export_report_title", "panel_dialog_disable_title",
    "panel_dialog_delete_ack", "panel_dialog_update_core", "panel_dialog_backup_title", "panel_chip_removable",
  ]) {
    assert.ok(key in EN, key);
  }
  for (const reason of ["config_entry_missing", "integration_not_loaded", "not_provided", "unavailable"]) {
    assert.ok(`panel_reason_${reason}` in EN, reason);
  }
  for (const blocked of ["cap_99", "cap_100", "floor_0", "penalty_cap", "rounding"]) {
    assert.ok(`panel_blocked_${blocked}` in EN, blocked);
  }
});

test("the status word: warning colour in the attention band (SPEC r3), the #270 helper unchanged", () => {
  assert.equal(statusWordColor("healthy"), "var(--hg-accent-fg)");
  assert.equal(statusWordColor("attention"), "var(--hg-warn-fg)");
  assert.equal(statusWordColor("critical"), "var(--primary-text-color)");
  assert.equal(statusWordColor(undefined), "var(--primary-text-color)");
  assert.equal(statusColor("attention"), "var(--primary-text-color)");
});

test("the overview draws the status word with statusWordColor and keeps /100 on one line", () => {
  const overview = readFileSync(new URL("pages/overview.js", FRONTEND), "utf8");
  assert.match(overview, /statusWordColor\(model\.band\)/);
  assert.doesNotMatch(overview, /statusColor\(/);
  const styles = readFileSync(new URL("styles.js", FRONTEND), "utf8");
  assert.match(styles, /\.tile \.v \{[^}]*white-space: nowrap/);
  assert.match(styles, /\.tile \.k \{ display: block;/);
});

test("the bottom bar keeps clear of the home indicator", () => {
  const styles = readFileSync(new URL("styles.js", FRONTEND), "utf8");
  assert.match(styles, /\.bottom \{[^}]*padding-bottom: env\(safe-area-inset-bottom, 0px\)/);
  assert.match(styles, /main\.above-bar \{ padding-bottom: calc\(64px \+ env\(safe-area-inset-bottom, 0px\)/);
});

test("the shell keeps one state per page, so the overview's per-entry reset works and the map stays small", () => {
  const shell = readFileSync(new URL("haghs-panel.js", FRONTEND), "utf8");
  assert.match(shell, /state: this\._pageState\(view\.page\),/);
  const method = shell.match(/\n {2}_pageState\(([^)]*)\) \{\n([\s\S]*?)\n {2}\}/);
  assert.ok(method, "_pageState is there");
  assert.equal(method[1], "page");
  assert.doesNotMatch(method[2], /entry/);
});

test("another entry: the overview's tiles and Sensor text start closed; the same entry keeps them", async () => {
  const { pageState } = await pageModule("overview");
  const state = {}; // what the shell keeps for the overview page
  const home = { entry: { entry_id: "home" }, state };
  pageState(home).expanded.add("hardware");
  pageState(home).sensorTextOpen = true;
  assert.deepEqual([...pageState(home).expanded], ["hardware"]);
  assert.equal(pageState(home).sensorTextOpen, true);
  const cabin = pageState({ entry: { entry_id: "cabin" }, state });
  assert.deepEqual([...cabin.expanded], []);
  assert.equal(cabin.sensorTextOpen, false);
  assert.deepEqual([...pageState(home).expanded], []); // back again: closed, as on dev
});
