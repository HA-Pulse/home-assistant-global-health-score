// node --test: b4 U1, D2 and D3 on the overview (plan HAGHS-20261214-001). The score card says "reachable: N"
// (Python's gains.together.score_after) only when N is above the score; "What helps most" becomes "Best next step":
// the row with the largest gain with one button to its panel list (or its place in Home Assistant), the other rows
// folded under "N more improvements"; the "together" box and "already earned" are gone. D2: an overview row with a
// list behind it pairs its panel list page (where there is one) with the expander and never links into Home Assistant
// itself, the items inside the list keep their links. D3: the updates list without counted updates says so.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { listCtx, loadP7, q4cSnapshot } from "./panel-q4c-fixtures.mjs";
import { withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const STRINGS = read("../../custom_components/haghs/strings.json").common;
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));

// --- D3: the updates list -------------------------------------------------------------------------------------------

// b6 (owner decision B-20261216-104400): what was checked and that nothing was found, without an absolute claim (the
// page lists counted and waiting updates, so "counted" left the text).
test("D3: the updates list without pending updates says 'Everything is up to date.'", async () => {
  assert.equal(EN.panel_updates_empty, "Everything is up to date.");
  assert.equal(STRINGS.panel_updates_empty, EN.panel_updates_empty);
  assert.equal(LANGUAGES.de.panel_updates_empty, "Alles ist aktuell.");
  for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language].panel_updates_empty, EN.panel_updates_empty);
  await loadP7(null);
  await withDom(async () => {
    const page = renderUpdates(listCtx(q4cSnapshot({ updates: [] })));
    assert.ok(page.textContent.includes("Everything is up to date."));
  });
});
