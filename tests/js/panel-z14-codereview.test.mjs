// node --test: Z-20261214-14 (b5), the seven findings of the local code review of 9c779a3. Every Excluded row of one
// entity has the ⋯ menu with "Copy entity ID" (also without an action); 
// another entry closes the Excluded filter list; the Excluded head shows the total; the database tile's
// short line keeps "size not measured" and "recorder not found"; Enable has its own icon; listRow has no inner name
// that shadows its `details`. Modules that may lack an export are imported as a whole, so each test stands alone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as displays from "../../custom_components/haghs/panel/frontend/displays.js";
import * as lists from "../../custom_components/haghs/panel/frontend/overview-lists.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { settle } from "./actions-support.mjs";
import { byClass, byFocus, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));
const STRINGS = read("../../custom_components/haghs/strings.json").common;
const DE = { ...EN, ...LANGUAGES.de };

async function loadHooks() {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
}

const label = (entityId, fields = {}) => ({
  kind: "label", via: "entity", entity_id: entityId, entity_ids: [entityId], name: entityId.split(".")[1],
  label_id: "ignore", label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: false,
  set_by: "home_assistant", undo: { kind: "remove_label", label_id: "ignore" }, device_name: "Plug",
  integration: "zha", ...fields,
});

function excluded(items, { counts = null, enabled = { unignore: true, enable: true }, truncated = false } = {}) {
  const tally = {};
  for (const item of items) tally[item.kind] = (tally[item.kind] ?? 0) + 1;
  return { actions_enabled: enabled, exclusions: { counts: counts ?? tally, items, truncated } };
}

const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;

function expectKeys(keys) {
  for (const [key, [english, german]] of Object.entries(keys)) {
    assert.equal(EN[key], english, key);
    assert.equal(STRINGS[key], english, `strings.json ${key}`);
    assert.equal(LANGUAGES.de[key], german, `de ${key}`);
    assert.notEqual(german, english, `de ${key} differs from English`);
    for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language][key], english, `${language} ${key}`);
  }
}

// --- 1: Copy entity ID on every Excluded row of one entity -----------------------------------------------------------

test("Excluded: every row of one entity has ⋯ with Copy entity ID, also a row without an action; none on a group", async () => {
  await loadHooks();
  const items = [
    label("sensor.quiet"), // Undo switched off below: no action of its own
    { ...label("sensor.off"), kind: "disabled_entity", via: null, label_id: null, undo: { kind: "enable_entity" } },
    label("sensor.attic", { via: "area", undo: { kind: "link", path: "/config/areas/area/attic" } }),
    {
      kind: "disabled_device", via: null, entity_id: null, entity_ids: ["sensor.hub_a", "sensor.hub_b"], name: "Hub",
      label_id: null, label_name: null, pattern: null, helper: null, target_id: "device_hub", would_count: false,
      set_by: "home_assistant", integration: "zha", undo: { kind: "link", path: "/config/devices/device/device_hub" },
    },
  ];
  await withDom(async () => {
    const page = renderExcluded(pageCtx(excluded(items, { enabled: { unignore: false, enable: true } }), {}));
    const rows = byClass(page, "xrow");
    const byName = Object.fromEntries(rows.map((row) => [textOf(row, "nm"), row]));
    const acts = (row) => byClass(row, "acts")[0]?.children.map((node) => node.className) ?? [];
    // Without its Undo the row still has ⋯: on touch the tooltip is out of reach.
    assert.deepEqual(acts(byName.quiet), ["row-menu"]);
    assert.deepEqual(acts(byName.off), ["btn small", "row-menu"]);
    assert.equal(acts(byName.attic).at(-1), "row-menu");
    assert.equal(acts(byName.attic).length, 2);
    // A row of several entities has no single ID to copy: no ⋯.
    assert.equal(byClass(byName.Hub, "row-menu").length, 0);
    assert.equal(byClass(page, "row-menu").length, 3);
    // The same entry as on Zombies and Updates, its keys carry the reason (one entity can have several rows).
    const dots = byFocus(page, "more-label-entity-sensor.quiet-ignore");
    assert.ok(dots, "⋯ of sensor.quiet");
    assert.equal(dots.getAttribute("aria-label"), EN.panel_action_more);
    assert.equal(dots.getAttribute("aria-haspopup"), "menu");
    const copy = byFocus(page, "copy-label-entity-sensor.quiet-ignore");
    assert.ok(copy, "Copy entity ID of sensor.quiet");
    assert.equal(copy.getAttribute("role"), "menuitem");
    assert.equal(textOf(copy, "eid-label"), EN.panel_action_copy_id);
    assert.equal(textOf(copy, "eid"), "sensor.quiet");
    assert.ok(byFocus(page, "copy-label-area-sensor.attic-ignore"));
    assert.ok(byFocus(page, "copy-disabled_entity--sensor.off-"));
    // The tooltip stays.
    assert.equal(byName.quiet.title, "sensor.quiet");
  });
  resetRowHooks();
});

// --- 3: another entry closes the Excluded filter list ---------------------------------------------------------------

test("Excluded: the filter list open for one entry starts closed for another", async () => {
  const snapshot = excluded([label("sensor.a"), label("sensor.b")]);
  const state = {};
  await withDom(async () => {
    const ctx = pageCtx(snapshot, state);
    renderExcluded(ctx);
    state.filterOpen = true;
    const open = renderExcluded(ctx);
    assert.equal(byClass(open, "filter-list")[0].hidden, false, "open while the entry stays");
    ctx.entry = { entry_id: "e2" };
    const other = renderExcluded(ctx);
    assert.equal(state.filterOpen, false);
    assert.equal(byClass(other, "filter-list")[0].hidden, true);
    assert.equal(byClass(other, "filter-toggle")[0].getAttribute("aria-expanded"), "false");
  });
});

// --- 4: the Excluded head shows the total ---------------------------------------------------------------------------

test("Excluded head: the total of all the snapshot's counts before the line, one entry in the singular", async () => {
  expectKeys({
    panel_excluded_total: ["{count} entries do not count in the score", "{count} Einträge zählen nicht im Score"],
    panel_excluded_total_one: ["1 entry does not count in the score", "1 Eintrag zählt nicht im Score"],
  });
  await loadHooks();
  await withDom(async () => {
    // The counts are complete, the items may be cut off: the total follows the counts.
    const many = excluded([label("sensor.a"), label("sensor.b")], { counts: { label: 240, disabled_entity: 10 }, truncated: true });
    assert.equal(textOf(renderExcluded(pageCtx(many, {})), "page-sub"), "250 entries do not count in the score");
    const one = excluded([label("sensor.a")]);
    assert.equal(textOf(renderExcluded(pageCtx(one, {})), "page-sub"), "1 entry does not count in the score");
  });
  assert.equal(format(DE, "panel_excluded_total", { count: 250 }), "250 Einträge zählen nicht im Score");
  resetRowHooks();
});

// --- 5: the database tile's short line drops no fact ----------------------------------------------------------------

test("recorderShort: 'size not measured' and 'recorder not found' stay; never the audit alone", () => {
  expectKeys({ panel_db_size_none: ["size not measured", "Größe nicht gemessen"] });
  const short = (attributes, texts = EN) => lists.recorderShort(attributes, texts);
  assert.equal(short({ db_size_mb: null, recorder_keep_days: null, config_audit_bonus: 5 }), "recorder not found · audit 5/10");
  assert.equal(short({ db_size_mb: 0, recorder_keep_days: 10, recorder_filter_active: true, config_audit_bonus: 5 }),
    "size not measured · 10 days · filter on · audit 5/10");
  assert.equal(short({ db_size_mb: 0, recorder_keep_days: null }, DE), "Größe nicht gemessen · Recorder nicht gefunden");
  // A filter is only spoken of with a recorder.
  assert.equal(short({ db_size_mb: 12, recorder_keep_days: null, recorder_filter_active: true }), "12.0 MB · recorder not found");
  // Without the sensor's database values: no line.
  assert.equal(short({ config_audit_bonus: 5 }), null);
});

// --- 7: listRow has no inner name that shadows its details ----------------------------------------------------------

test("listRow: no variable inside it shadows its `details` parameter", () => {
  const source = readFileSync(new URL("../../custom_components/haghs/panel/frontend/list-pages.js", import.meta.url), "utf8");
  const start = source.indexOf("export function listRow(");
  assert.ok(start >= 0);
  const end = source.indexOf("\nexport ", start + 1);
  const body = source.slice(start, end > 0 ? end : undefined);
  assert.match(body, /\bdetails = \[\]/, "the parameter");
  assert.doesNotMatch(body, /\b(?:const|let|var)\s+details\b/);
});
