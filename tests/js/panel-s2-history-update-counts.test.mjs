// node --test: b6 finding 2. An update enters the history when it starts to count, which is after its grace period, so
// the line says that it counts now ("Update counts now: …"), not that it became available (it was available for days).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { moveRows } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";

const read = (path) => JSON.parse(readFileSync(new URL(`../../custom_components/haghs/${path}`, import.meta.url)));
const common = (name) => read(`translations/${name}.json`).common;
const DE = common("de");

const at = Date.parse("2026-12-10T10:00:00Z");
const updatesMove = (names) => ({
  t: new Date(at).toISOString(), kind: "move", from: 90, to: 85,
  reasons: [{ source: "updates", before: 0, after: -5, count_before: 0, count_after: names.length,
    added: names, added_count: names.length }],
});
const title = (texts, names) => moveRows({ moves: [updatesMove(names)] }, texts, "en", "UTC")[0].title;

test("an update that starts to count says so, in the singular and the plural", () => {
  assert.equal(title(EN, ["Mosquitto 2.0.20"]), "Update counts now: Mosquitto 2.0.20");
  assert.equal(title(EN, ["Core 2026.12.3", "Mosquitto 2.0.20"]), "2 updates count now: Core 2026.12.3, Mosquitto 2.0.20");
  assert.equal(title(DE, ["Mosquitto 2.0.20"]), "Update zählt jetzt: Mosquitto 2.0.20");
  assert.equal(title(DE, ["Core 2026.12.3", "Mosquitto 2.0.20"]), "2 Updates zählen jetzt: Core 2026.12.3, Mosquitto 2.0.20");
});

test("no language file says 'available' for an update that starts to count", () => {
  const files = {
    strings: read("strings.json").common, en: common("en"), "pt-BR": common("pt-BR"), ja: common("ja"), texts: EN,
  };
  for (const [name, texts] of Object.entries(files)) {
    assert.equal(texts.panel_event_updates_added_one, "Update counts now: {names}", name);
    assert.equal(texts.panel_event_updates_added_other, "{count} updates count now: {names}", name);
  }
  assert.equal(DE.panel_event_updates_added_one, "Update zählt jetzt: {names}");
  assert.equal(DE.panel_event_updates_added_other, "{count} Updates zählen jetzt: {names}");
});
