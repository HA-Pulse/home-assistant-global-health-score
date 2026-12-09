// node --test: how the panel shows "no backup detected" (#254). Started by tests/test_panel_js.py.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import {
  advisorRows, BACKUP_MISSING_LEAD_DAYS, backupDates, buildModel, format, noteRows,
} from "../../custom_components/haghs/panel/frontend/view-model.js";

const entry = (source, pillar, points, count = null) => ({ source, pillar, points, count });
const backupNotes = (attributes) => noteRows(attributes, EN).filter((note) => note.source.startsWith("backup_"));
// Noon UTC: the same local day in every time zone from UTC-11 to UTC+11.
const SINCE = "2026-12-09T12:00:00+00:00";
const OPTIONS = "/config/integrations/integration/haghs";

test("the dates are the local day of backup_missing_since and 14 days later", () => {
  assert.deepEqual(backupDates({ backup_missing_since: SINCE }), { date: "2026-12-09", due: "2026-12-23" });
  assert.deepEqual(backupDates({ backup_missing_since: "not a time" }), { date: "—", due: "—" });
  assert.deepEqual(backupDates({}), { date: "—", due: "—" });
});

test("the lead time matches the integration's constant", () => {
  const constants = readFileSync(new URL("../../custom_components/haghs/const.py", import.meta.url), "utf8");
  assert.equal(BACKUP_MISSING_LEAD_DAYS, Number(constants.match(/^BACKUP_MISSING_LEAD_DAYS = (\d+)/m)[1]));
});

test("the dates follow Home Assistant's time zone, not the browser's", () => {
  const attributes = { backup_missing_since: "2026-12-10T02:00:00+00:00" };
  assert.deepEqual(backupDates(attributes, "Europe/Berlin"), { date: "2026-12-10", due: "2026-12-24" });
  assert.deepEqual(backupDates(attributes, "America/New_York"), { date: "2026-12-09", due: "2026-12-23" });
  assert.equal(backupDates(attributes, "Not/AZone").date.length, 10); // falls back to the browser's zone
  const model = buildModel(
    { entity_id: "sensor.haghs", state: "90", attributes: { ...attributes, rec_backup_unverified: true } },
    EN,
    "America/New_York",
  );
  assert.equal(model.notes.find((note) => note.source === "backup_missing").text,
    "Backup source silent since 2026-12-09 · points from 2026-12-23");
});

test("during the 14 days a dated note names the reason and the way to confirm", () => {
  for (const status of ["no_source", "not_configured", "unknown"]) {
    assert.deepEqual(
      backupNotes({ rec_backup_unverified: true, backup_status: status, backup_missing_since: SINCE }),
      [{
        source: "backup_missing",
        tag: "// backup missing",
        text: "Backup source silent since 2026-12-09 · points from 2026-12-23",
        subtitle: "Confirm external backups in the HAGHS options",
        href: OPTIONS,
      }],
    );
  }
});

test("once the points count, the dated row replaces the note", () => {
  const deductions = [entry("backup_missing", "application", -30)];
  const attributes = {
    rec_backup_unverified: true, backup_status: "no_source", backup_missing_since: SINCE,
    score_deductions: deductions,
  };
  assert.deepEqual(backupNotes(attributes), []);
  const [row] = advisorRows(deductions, EN, { backup_missing: backupDates(attributes) });
  assert.equal(row.text, "Backup source silent since 2026-12-09");
  assert.equal(row.subtitle, "Confirm external backups in the HAGHS options");
  assert.equal(row.href, OPTIONS);
  assert.equal(row.chip, format(EN, "panel_points", { points: "−30" }));
  const model = buildModel({ entity_id: "sensor.haghs", state: "70", attributes }, EN);
  assert.equal(model.advisor.find((item) => item.source === "backup_missing").text, row.text);
});

test("without the time the general note stays, a confirmed state shows none", () => {
  assert.deepEqual(
    backupNotes({ rec_backup_unverified: true, backup_status: "unknown", backup_missing_since: null })
      .map((note) => [note.source, note.text, note.href]),
    [["backup_unverified", "Backups cannot be checked", "/config/backup"]],
  );
  assert.deepEqual(backupNotes({ rec_backup_unverified: false, backup_status: "user_confirmed" }), []);
});

test("a stale backup keeps its own row", () => {
  const [row] = advisorRows([entry("backup", "application", -30)], EN);
  assert.equal(row.text, "No recent automatic backup");
  assert.equal(row.href, "/config/backup");
});
