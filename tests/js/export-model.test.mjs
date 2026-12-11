// node --test: the export page's logic (P6, SPEC item 9) without DOM: what each card loads and when, stale answers,
// errors per code, the preview, Copy with its fallback, Download with the server's file name.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  COPIED_MS, KINDS, PREVIEW_LINES, copyText, csvEmpty, csvRecords, cycleOf, downloadFile, errorText, exportState,
  isLoading, load,
  markCopied, needsLoad, preview, ready, retry, waitForSnapshot, wantedKey,
} from "../../custom_components/haghs/panel/frontend/pages/export-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const t = (key, values) => format(EN, key, values);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test("the commands are the ones export.py registers", () => {
  const python = readFileSync(new URL("../../custom_components/haghs/panel/export.py", import.meta.url), "utf8");
  for (const kind of Object.values(KINDS)) assert.match(python, new RegExp(`"type"\\): "${kind.command}"`));
  assert.equal(KINDS.report.field, "markdown");
  assert.equal(KINDS.csv.field, "csv");
});

test("every text key of the cards exists in English", () => {
  for (const kind of Object.values(KINDS)) {
    for (const key of [kind.title, kind.cap, kind.anonymize, kind.download]) assert.ok(key in EN, key);
  }
  for (const key of ["panel_export_copy", "panel_export_copied", "panel_export_copy_failed", "panel_export_note",
    "panel_export_csv_empty", "panel_export_preview_cut"]) assert.ok(key in EN, key);
});

test("both cards start anonymized and empty; another entry starts over, the same entry keeps its state", () => {
  const state = {};
  const home = exportState(state, "home");
  assert.equal(home.slots.report.anonymize, true);
  assert.equal(home.slots.csv.anonymize, true);
  assert.equal(home.slots.report.text, null);
  home.slots.report.anonymize = false;
  assert.equal(exportState(state, "home").slots.report.anonymize, false);
  assert.equal(exportState(state, "cabin").slots.report.anonymize, true);
});

test("a card loads once per variant and snapshot rev", () => {
  const slot = exportState({}, "home").slots.report;
  assert.equal(needsLoad(slot, 4), true);
  slot.key = wantedKey(slot, 4);
  assert.equal(needsLoad(slot, 4), false);
  assert.equal(needsLoad(slot, 5), true, "a new cycle reads the file again");
  slot.anonymize = false;
  assert.equal(needsLoad(slot, 4), true, "the switch reads the other variant");
  assert.notEqual(wantedKey(slot, undefined), wantedKey({ anonymize: true }, undefined));
});

test("the cards wait for the first snapshot's rev, not for a snapshot that failed", () => {
  assert.equal(waitForSnapshot("loading", null), true);
  assert.equal(waitForSnapshot("loading", { rev: 1 }), false);
  assert.equal(waitForSnapshot("ok", { rev: 1 }), false);
  assert.equal(waitForSnapshot("error", null), false);
  assert.equal(waitForSnapshot("reloading", { rev: 1 }), false);
});

test("a loaded file: text and the server's file name; the command gets the switch", async () => {
  const slot = exportState({}, "home").slots.csv;
  const calls = [];
  const call = async (type, params) => {
    calls.push([type, params]);
    return { csv: "entity_id,name\r\nsensor.entity_001,Entity 001\r\n", filename: "haghs-zombies-2026-12-10.csv" };
  };
  const pending = load(slot, "csv", call, 7);
  assert.equal(isLoading(slot), true);
  assert.equal(ready(slot), false, "no Copy or Download while it loads");
  assert.equal(await pending, true);
  assert.deepEqual(calls, [["haghs/export/zombies_csv", { anonymize: true }]]);
  assert.equal(slot.filename, "haghs-zombies-2026-12-10.csv");
  assert.equal(isLoading(slot), false);
  assert.equal(ready(slot), true);
  assert.equal(needsLoad(slot, 7), false);
});

test("a new cycle keeps the last file shown and usable; the other variant or an error shows Loading", async () => {
  const slot = exportState({}, "home").slots.report;
  await load(slot, "report", async () => ({ markdown: "cycle 1\n", filename: "a.md" }), 1);
  const next = deferred();
  const pending = load(slot, "report", () => next.promise, 2);
  assert.equal(isLoading(slot), false, "the file of the last cycle stays");
  assert.equal(ready(slot), true, "Copy and Download stay on");
  assert.equal(slot.text, "cycle 1\n");
  next.resolve({ markdown: "cycle 2\n", filename: "b.md" });
  assert.equal(await pending, true);
  assert.equal(slot.text, "cycle 2\n");
  slot.anonymize = false; // the shown file is the other variant now
  const named = deferred();
  const plain = load(slot, "report", () => named.promise, 2);
  assert.equal(isLoading(slot), true);
  assert.equal(ready(slot), false);
  named.resolve({ markdown: "names\n", filename: "c.md" });
  await plain;
  const failed = exportState({}, "home").slots.csv;
  await load(failed, "csv", async () => {
    throw { code: "incomplete", message: null };
  }, 1);
  const again = deferred();
  const retried = load(failed, "csv", () => again.promise, 2);
  assert.equal(isLoading(failed), true, "after an error there is no file to keep");
  again.resolve({ csv: "entity_id\r\n", filename: "z.csv" });
  await retried;
  assert.equal(ready(failed), true);
});

test("without a file name the page uses a fixed one; an answer without the file is an error", async () => {
  const slot = exportState({}, "home").slots.report;
  await load(slot, "report", async () => ({ markdown: "# HAGHS report\n" }), 1);
  assert.equal(slot.filename, "haghs-report.md");
  const other = exportState({}, "home").slots.report;
  await load(other, "report", async () => ({ csv: "x" }), 1);
  assert.deepEqual(other.error, { code: "error", message: null });
  assert.equal(ready(other), false);
});

test("errors keep their fixed code; Retry asks again", async () => {
  const slot = exportState({}, "home").slots.report;
  await load(slot, "report", async () => {
    throw { code: "incomplete", message: "No complete HAGHS cycle yet" };
  }, 3);
  assert.deepEqual(slot.error, { code: "incomplete", message: null });
  assert.equal(errorText(t, slot.error), EN.panel_error_incomplete);
  assert.equal(needsLoad(slot, 3), false, "no endless retries");
  retry(slot);
  assert.equal(needsLoad(slot, 3), true);
  await load(slot, "report", async () => ({ markdown: "ok\n", filename: "a.md" }), 3);
  assert.equal(slot.error, null);
  assert.equal(slot.text, "ok\n");
  const unknown = exportState({}, "home").slots.csv;
  await load(unknown, "csv", async () => {
    throw new Error("socket closed");
  }, 3);
  assert.equal(unknown.error.code, "error");
  assert.equal(
    errorText(t, { code: "ha_refused", message: "nope" }),
    `${EN.panel_error_ha_refused} ${format(EN, "panel_error_detail", { message: "nope" })}`,
  );
  assert.equal(errorText(t, { code: "unauthorized", message: null }), EN.panel_error_unauthorized);
});

test("an answer to an older request is dropped: the switch moved meanwhile", async () => {
  const slot = exportState({}, "home").slots.report;
  const first = deferred();
  const second = deferred();
  const answers = [first, second];
  const call = () => answers.shift().promise;
  const named = load(slot, "report", call, 1); // anonymized
  slot.anonymize = false;
  const plain = load(slot, "report", call, 1); // with names
  second.resolve({ markdown: "names\n", filename: "b.md" });
  assert.equal(await plain, true);
  first.resolve({ markdown: "anonymized\n", filename: "a.md" });
  assert.equal(await named, false);
  assert.equal(slot.text, "names\n");
  assert.equal(slot.filename, "b.md");
  assert.equal(isLoading(slot), false);
});

test("the preview shows the first lines and says when there is more", () => {
  const text = Array.from({ length: PREVIEW_LINES + 5 }, (_, n) => `line ${n}`).join("\r\n") + "\r\n";
  const shown = preview(text);
  assert.equal(shown.cut, true);
  assert.equal(shown.lines, PREVIEW_LINES + 5);
  assert.equal(shown.text.split("\n").length, PREVIEW_LINES);
  assert.equal(shown.text.includes("\r"), false);
  assert.deepEqual(preview("a\nb\n"), { text: "a\nb", cut: false, lines: 2 });
  assert.equal(csvEmpty("entity_id,name,domain\r\n"), true);
  assert.equal(csvEmpty("entity_id\r\nsensor.a\r\n"), false);
});

test("the CSV preview counts records, not lines, and never cuts inside a record", () => {
  const rows = Array.from({ length: PREVIEW_LINES }, (_, n) => `sensor.entity_${n},"Name ${n}"`);
  rows[PREVIEW_LINES - 1] = `sensor.last,"Bob's ""heater"", hall\r\nline two"`;
  const text = ["entity_id,name", ...rows].join("\r\n") + "\r\n";
  assert.equal(csvRecords(text).length, PREVIEW_LINES + 1);
  const shown = preview(text, { csv: true });
  assert.equal(shown.lines, PREVIEW_LINES + 1, "the header and 40 records, although 42 physical lines");
  assert.equal(shown.cut, true);
  assert.ok(shown.text.endsWith(`sensor.entity_${PREVIEW_LINES - 2},"Name ${PREVIEW_LINES - 2}"`));
  const whole = preview(text, { csv: true, limit: PREVIEW_LINES + 1 });
  assert.equal(whole.cut, false);
  assert.ok(whole.text.endsWith(`sensor.last,"Bob's ""heater"", hall\nline two"`), "the record stays whole");
  assert.equal(csvEmpty(`entity_id,name\r\n`), true);
  assert.equal(csvEmpty(`entity_id,name\r\n"a\r\nb",c\r\n`), false);
  assert.equal(preview(text).lines, PREVIEW_LINES + 2, "the report preview still counts lines");
});

test("a reloaded coordinator with the same rev reads again: the cycle carries the calculation time", () => {
  const slot = exportState({}, "home").slots.report;
  const before = cycleOf({ rev: 1, computed_at: "2026-12-10T10:00:00+00:00" });
  const after = cycleOf({ rev: 1, computed_at: "2026-12-10T10:05:00+00:00" });
  assert.notEqual(before, after);
  slot.key = wantedKey(slot, before);
  assert.equal(needsLoad(slot, before), false);
  assert.equal(needsLoad(slot, after), true);
  assert.equal(cycleOf(null), undefined);
  assert.equal(cycleOf({ rev: 2 }), "2@-");
});

test("Copy uses the clipboard API where it exists", async () => {
  const written = [];
  const clipboard = { writeText: async (text) => written.push(text) };
  assert.equal(await copyText("report", { clipboard }), true);
  assert.deepEqual(written, ["report"]);
});

function fakeDocument(copyResult) {
  const body = { children: [], append(node) { this.children.push(node); node.parent = this; } };
  const created = [];
  return {
    body,
    created,
    commands: [],
    createElement(tag) {
      const node = {
        tag, style: {}, attributes: {}, selected: false, clicked: 0,
        setAttribute(name, value) { this.attributes[name] = value; },
        select() { this.selected = true; },
        click() { this.clicked += 1; },
        remove() { body.children.splice(body.children.indexOf(this), 1); },
      };
      created.push(node);
      return node;
    },
    execCommand(name) {
      this.commands.push(name);
      if (copyResult instanceof Error) throw copyResult;
      return copyResult;
    },
  };
}

test("Copy falls back to a selected text field where the clipboard API is missing or refuses", async () => {
  const doc = fakeDocument(true);
  assert.equal(await copyText("csv text", { clipboard: undefined, doc }), true);
  assert.deepEqual(doc.commands, ["copy"]);
  assert.equal(doc.created[0].value, "csv text");
  assert.equal(doc.created[0].selected, true);
  assert.deepEqual(doc.body.children, [], "the helper field is removed again");
  const refusing = { writeText: async () => { throw new Error("NotAllowedError"); } };
  const fallback = fakeDocument(true);
  assert.equal(await copyText("x", { clipboard: refusing, doc: fallback }), true);
  assert.equal(await copyText("x", { clipboard: refusing, doc: fakeDocument(false) }), false);
  assert.equal(await copyText("x", { clipboard: undefined, doc: fakeDocument(new Error("blocked")) }), false);
  assert.equal(await copyText("x", {}), false);
});

test("Download saves a Blob under the server's file name and releases it", async () => {
  const doc = fakeDocument(true);
  const urls = [];
  const revoked = [];
  const url = {
    createObjectURL(blob) { urls.push(blob); return `blob:${urls.length}`; },
    revokeObjectURL(href) { revoked.push(href); },
  };
  const later = (fn) => fn();
  const blob = downloadFile("report", "# HAGHS report\n", "haghs-report-2026-12-10.md", { doc, url, later });
  assert.equal(blob.type, "text/markdown;charset=utf-8");
  assert.equal(await blob.text(), "# HAGHS report\n");
  const link = doc.created[0];
  assert.equal(link.download, "haghs-report-2026-12-10.md");
  assert.equal(link.href, "blob:1");
  assert.equal(link.clicked, 1);
  assert.deepEqual(doc.body.children, []);
  assert.deepEqual(revoked, ["blob:1"]);

  const csv = downloadFile("csv", "entity_id\r\n", "haghs-zombies-2026-12-10.csv", { doc, url, later });
  assert.equal(csv.type, "text/csv;charset=utf-8");
  const bytes = new Uint8Array(await csv.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 byte order mark for spreadsheets");
  assert.equal(doc.created[1].download, "haghs-zombies-2026-12-10.csv");
  downloadFile("csv", "x", null, { doc, url, later });
  assert.equal(doc.created[2].download, "haghs-zombies.csv");
});

test("Copied shows for a moment; a failed copy keeps its hint until the next file", async () => {
  const slot = exportState({}, "home").slots.report;
  const timers = [];
  let redraws = 0;
  const later = (fn, ms) => {
    timers.push([fn, ms]);
    return timers.length;
  };
  markCopied(slot, true, () => { redraws += 1; }, later);
  assert.equal(slot.copied, "ok");
  assert.equal(timers[0][1], COPIED_MS);
  timers[0][0]();
  assert.equal(slot.copied, null);
  assert.equal(redraws, 1);
  markCopied(slot, false, () => { redraws += 1; }, later);
  assert.equal(slot.copied, "failed");
  assert.equal(timers.length, 1, "no timer for the failure");
  await load(slot, "report", async () => ({ markdown: "new\n", filename: "a.md" }), 9);
  assert.equal(slot.copied, null);
});
