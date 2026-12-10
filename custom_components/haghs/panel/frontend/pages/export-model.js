// Export page logic (SPEC item 9), without DOM so `node --test` covers it: what each card loads, when it loads
// again, the preview, Copy (clipboard API, with a fallback where Home Assistant runs without HTTPS) and Download
// (Blob with the file name from the server). Python builds both files; the page only fetches, shows and hands over.
import { toError } from "../ws.js";

export const KINDS = Object.freeze({
  report: Object.freeze({
    command: "haghs/export/report",
    field: "markdown",
    mime: "text/markdown;charset=utf-8",
    title: "panel_export_report_title",
    cap: "panel_export_cap_report",
    anonymize: "panel_export_anonymize",
    download: "panel_export_download_md",
    fallbackName: "haghs-report.md",
  }),
  csv: Object.freeze({
    command: "haghs/export/zombies_csv",
    field: "csv",
    mime: "text/csv;charset=utf-8",
    title: "panel_export_csv_title",
    cap: "panel_export_cap_csv",
    anonymize: "panel_export_anonymize_csv",
    download: "panel_export_download_csv",
    fallbackName: "haghs-zombies.csv",
  }),
});
// Lines the preview shows; Copy and Download always take the whole file.
export const PREVIEW_LINES = 40;
// How long "Copied" (or the copy error) stays on the button.
export const COPIED_MS = 2000;
// Spreadsheets read a UTF-8 CSV without byte order mark in the system code page (umlauts break); the download
// carries one, the copied text does not.
const BOM = "﻿";

function newSlot() {
  // `key`: what was asked for last (anonymize + snapshot cycle); `shownKey`: what `text`/`error` belong to.
  return { anonymize: true, key: null, shownKey: null, text: null, filename: null, error: null, copied: null, timer: null };
}

// The page's state for one entry: both cards start anonymized and empty when another entry shows.
export function exportState(state, entryId) {
  if (state.entryId !== entryId || !state.slots) {
    for (const slot of Object.values(state.slots ?? {})) clearTimeout(slot.timer);
    state.entryId = entryId;
    state.slots = { report: newSlot(), csv: newSlot() };
  }
  return state;
}

// The file to show: anonymized or not, from the result of this snapshot cycle (`cycleOf`; a new one reads it again).
export function wantedKey(slot, rev) {
  return `${slot.anonymize ? "anon" : "names"}:${rev ?? "-"}`;
}

// What a card's file belongs to: the snapshot's rev and its calculation time. A reloaded coordinator counts its
// revs from 1 again, so the rev alone could match a file of the coordinator before.
export function cycleOf(snapshot) {
  return snapshot ? `${snapshot.rev ?? "-"}@${snapshot.computed_at ?? "-"}` : undefined;
}

export function needsLoad(slot, rev) {
  return slot.key !== wantedKey(slot, rev);
}

// While the shell still reads the first snapshot, the cards wait for its rev (else each file would be read twice:
// once without a rev, once with it). A snapshot error does not hold them up.
export function waitForSnapshot(status, snapshot) {
  return !snapshot && status === "loading";
}

function variant(key) {
  return key === null ? null : key.split(":")[0];
}

// "Loading" only while nothing that matches the switch has loaded yet. When only the cycle moved on, the last file
// of the same variant stays on screen (and usable) until the new one arrives: no flash, no lost selection.
export function isLoading(slot) {
  if (slot.key === null || slot.key === slot.shownKey) return false;
  const stillValid =
    slot.error === null && typeof slot.text === "string" && variant(slot.shownKey) === variant(slot.key);
  return !stillValid;
}

// Copy and Download only for a whole file that matches the switch (never the other variant while it loads).
export function ready(slot) {
  return !isLoading(slot) && slot.error === null && typeof slot.text === "string";
}

// Reads the file of one card; an answer to an older request (the switch moved, a newer cycle) is dropped.
// Returns whether the slot changed.
export async function load(slot, kind, call, rev) {
  const key = wantedKey(slot, rev);
  slot.key = key;
  let text = null;
  let filename = null;
  let error = null;
  try {
    const result = await call(KINDS[kind].command, { anonymize: slot.anonymize });
    const value = result?.[KINDS[kind].field];
    if (typeof value === "string") {
      text = value;
      filename = typeof result.filename === "string" && result.filename ? result.filename : KINDS[kind].fallbackName;
    } else {
      error = toError(null); // an answer without the file: "Something went wrong"
    }
  } catch (failure) {
    error = toError(failure);
  }
  if (slot.key !== key) return false;
  if (slot.copied === "failed") slot.copied = null;
  Object.assign(slot, { shownKey: key, text, filename, error });
  return true;
}

// Ask again after an error (Retry).
export function retry(slot) {
  slot.key = null;
}

// The records of a CSV (RFC 4180): a line break inside a quoted field belongs to its record. Line ends become "\n".
export function csvRecords(text) {
  const records = [];
  let current = "";
  let quoted = false;
  const body = String(text ?? "").replace(/\r\n/g, "\n");
  for (const char of body) {
    if (char === '"') quoted = !quoted; // a doubled quote inside a field toggles twice
    if (char === "\n" && !quoted) {
      records.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current !== "") records.push(current);
  return records;
}

// The first lines of the file (records of a CSV, never cut inside one) and whether there is more; `lines` counts
// what the preview counts.
export function preview(text, { csv = false, limit = PREVIEW_LINES } = {}) {
  const all = csv ? csvRecords(text) : String(text ?? "").replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  return { text: all.slice(0, limit).join("\n"), cut: all.length > limit, lines: all.length };
}

// A CSV with only its header record: no zombies.
export function csvEmpty(text) {
  return preview(text, { csv: true }).lines <= 1;
}

export function errorText(t, error) {
  const text = t(`panel_error_${error?.code ?? "error"}`);
  return error?.message ? `${text} ${t("panel_error_detail", { message: error.message })}` : text;
}

// Copy: the clipboard API where the browser offers it (HTTPS or localhost), else a selected textarea and
// execCommand("copy") (Home Assistant over plain HTTP, some companion app views). Returns whether it worked.
export async function copyText(text, { clipboard, doc } = {}) {
  if (typeof clipboard?.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // not allowed here (permissions, no user gesture): try the fallback
    }
  }
  if (!doc?.body || typeof doc.execCommand !== "function") return false;
  const area = doc.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.opacity = "0";
  doc.body.append(area);
  area.select();
  let copied = false;
  try {
    copied = doc.execCommand("copy") === true;
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

// Download: a Blob under the server's file name, through a temporary link; the object URL is released after the
// click. Returns the Blob (for the tests).
export function downloadFile(kind, text, filename, { doc, url, later = setTimeout } = {}) {
  const spec = KINDS[kind];
  const blob = new Blob([kind === "csv" ? BOM + text : text], { type: spec.mime });
  const href = url.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = href;
  link.download = filename || spec.fallbackName;
  link.rel = "noopener";
  link.style.display = "none";
  doc.body.append(link);
  link.click();
  link.remove();
  later(() => url.revokeObjectURL(href), 1000);
  return blob;
}

// After Copy: "Copied" on the button for COPIED_MS, then back; a failed copy keeps its hint until the next copy or
// the next file.
export function markCopied(slot, copied, redraw, later = setTimeout) {
  clearTimeout(slot.timer);
  slot.timer = null;
  slot.copied = copied ? "ok" : "failed";
  if (!copied) return;
  slot.timer = later(() => {
    slot.copied = null;
    slot.timer = null;
    redraw();
  }, COPIED_MS);
}
