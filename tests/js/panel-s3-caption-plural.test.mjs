// The line under the Updates and Repairs titles reads in the singular for one entry (b6 test, 18.12.: "1 ·
// Aktualisierungen, die zählen").
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { listHead } from "../../custom_components/haghs/panel/frontend/list-pages.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, withDom } from "./panel-q8-fixtures.mjs";

const common = (name) =>
  JSON.parse(readFileSync(new URL(`../../custom_components/haghs/translations/${name}.json`, import.meta.url))).common;
const STRINGS = JSON.parse(readFileSync(new URL("../../custom_components/haghs/strings.json", import.meta.url))).common;

function sub(texts, cap, total) {
  return withDom(() => byClass(listHead({ t: (key, values) => format(texts, key, values) }, "panel_updates_title",
    total, cap), "page-sub")[0].textContent);
}

test("list head: one update or repair in the singular, none and several in the plural (English and German)", async () => {
  const de = common("de");
  assert.equal(await sub(EN, "panel_cap_updates", 1), "1 · update that counts");
  assert.equal(await sub(EN, "panel_cap_updates", 0), "0 · updates that count");
  assert.equal(await sub(EN, "panel_cap_updates", 2), "2 · updates that count");
  assert.equal(await sub(EN, "panel_cap_repairs", 1), "1 · repair that counts");
  assert.equal(await sub(EN, "panel_cap_repairs", 3), "3 · repairs that count");
  assert.equal(await sub(de, "panel_cap_updates", 1), "1 · Aktualisierung, die zählt");
  assert.equal(await sub(de, "panel_cap_updates", 2), "2 · Aktualisierungen, die zählen");
  assert.equal(await sub(de, "panel_cap_repairs", 1), "1 · Reparatur, die zählt");
  assert.equal(await sub(de, "panel_cap_repairs", 0), "0 · Reparaturen, die zählen");
});

test("the singular keys exist in strings.json, every translation and the panel's English copy", () => {
  for (const key of ["panel_cap_updates_one", "panel_cap_repairs_one", "panel_cap_updates_waiting_one"]) {
    assert.equal(STRINGS[key], EN[key], key);
    assert.equal(common("en")[key], EN[key], key);
    for (const name of ["de", "pt-BR", "ja"]) assert.equal(typeof common(name)[key], "string", `${name} ${key}`);
  }
  assert.equal(EN.panel_cap_updates_waiting_one, "pending, waiting to count");
  assert.equal(common("de").panel_cap_updates_waiting_one, "ausstehend, in der Wartezeit");
  for (const name of ["pt-BR", "ja"]) {
    assert.equal(common(name).panel_cap_updates_waiting_one, EN.panel_cap_updates_waiting_one, name);
  }
});

// Review round 1 (/code-review on 66f91b2): with updates in the grace period the Updates page takes another line;
// a single update, then the waiting one, read "1 · pending, 1 of them waiting to count".
test("updates page: one waiting update in the singular, several keep the count of waiting ones", async () => {
  await loadP7(null);
  const head = (updates) => withDom(() =>
    byClass(renderUpdates(listCtx(q4cSnapshot({ updates }))), "page-sub")[0].textContent);
  const waiting = (entityId) => update(entityId, { counted: false, counts_from: "2026-12-23T12:00:00+00:00" });
  assert.equal(await head([waiting("update.a")]), "1 · pending, waiting to count");
  assert.equal(await head([waiting("update.a"), update("update.b")]), "2 · pending, 1 of them waiting to count");
  assert.equal(await head([waiting("update.a"), waiting("update.c")]), "2 · pending, 2 of them waiting to count");
});
