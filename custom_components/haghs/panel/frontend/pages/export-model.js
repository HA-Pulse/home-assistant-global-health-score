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
    previewCut: "panel_export_preview_cut_report", // the report counts lines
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
    previewCut: "panel_export_preview_cut", // the CSV counts rows (records): a name with a line break is one row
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
  // `manual`: the text area to copy by hand after a failed copy (manualText).
  return {
    anonymize: true, key: null, shownKey: null, text: null, filename: null, error: null, copied: null, timer: null,
    manual: null,
  };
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
  if (text !== null) followFile(slot);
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

// Copy: the clipboard API where the browser offers it (a secure context: HTTPS or localhost), else the browser's copy
// command on a selection (Home Assistant over plain HTTP, the companion app's web view). Returns whether it worked.
// Without the clipboard API the fallback runs before anything is awaited, so it stays inside the tap or click that
// asked for it (Safari copies only there). After a rejected writeText the fallback runs after that await, outside
// the tap: Safari may refuse it, and then the card shows the text area to copy by hand (manualText).
export async function copyText(text, { clipboard, doc, secure = true } = {}) {
  if (secure !== false && typeof clipboard?.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // not allowed here (permissions, no user gesture): try the fallback
    }
  }
  return copyBySelection(text, doc);
}

// Where the helper of the fallback sits: in the viewport (nothing scrolls), outside what is shown, 16px text so iOS
// does not zoom in when it gets focus (the same as clipboard.js).
const HELPER_STYLE = Object.freeze({
  position: "fixed", top: "0", left: "-9999px", margin: "0", padding: "0", border: "0", fontSize: "16px",
});

// The fallback: first a read-only textarea that gets focus and a selection of its whole text (select() alone selects
// nothing in iOS WebKit), then, if the browser refuses that, the text in a span selected through a Range. Focus and
// scroll position come back afterwards, so the Copy button keeps its focus.
export function copyBySelection(text, doc) {
  if (!doc?.body || typeof doc.execCommand !== "function") return false;
  const restore = keepPlace(doc);
  try {
    return copyFromField(String(text ?? ""), doc) || copyFromRange(String(text ?? ""), doc);
  } finally {
    restore();
  }
}

function runCopy(doc) {
  try {
    return doc.execCommand("copy") === true;
  } catch {
    return false;
  }
}

function copyFromField(text, doc) {
  const area = doc.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", ""); // no on-screen keyboard
  area.tabIndex = -1; // off-screen and focused for a moment only: no aria-hidden on a focused element
  Object.assign(area.style, HELPER_STYLE);
  doc.body.append(area);
  try {
    area.focus?.({ preventScroll: true });
    area.select?.();
    area.setSelectionRange?.(0, text.length);
    return runCopy(doc);
  } finally {
    area.remove();
  }
}

function copyFromRange(text, doc) {
  if (typeof doc.createRange !== "function" || typeof doc.getSelection !== "function") return false;
  const selection = doc.getSelection();
  if (!selection) return false;
  const span = doc.createElement("span");
  span.textContent = text;
  span.setAttribute("aria-hidden", "true");
  Object.assign(span.style, HELPER_STYLE, { whiteSpace: "pre", userSelect: "text", webkitUserSelect: "text" });
  doc.body.append(span);
  try {
    const range = doc.createRange();
    range.selectNodeContents(span);
    selection.removeAllRanges();
    selection.addRange(range);
    return runCopy(doc);
  } finally {
    selection.removeAllRanges();
    span.remove();
  }
}

// The focused element (inside the panel's shadow roots), the user's text selection and the scroll position, to put
// back after the fallback (its helpers select their own text).
function keepPlace(doc) {
  let focused = doc.activeElement ?? null;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  const view = doc.defaultView ?? null;
  const scroll = view ? [view.scrollX, view.scrollY] : null;
  const selection = typeof doc.getSelection === "function" ? doc.getSelection() : null;
  const ranges = typeof selection?.getRangeAt === "function"
    ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index))
    : null;
  return () => {
    if (ranges) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
    if (focused && focused !== doc.body && typeof focused.focus === "function") focused.focus({ preventScroll: true });
    if (scroll && (view.scrollX !== scroll[0] || view.scrollY !== scroll[1])) view.scrollTo?.(scroll[0], scroll[1]);
  };
}

// After a failed copy the card shows the whole file in a visible text area to copy by hand (`manual`). It always holds
// the file Copy and Download take (followFile), and closes when a copy works or the switch shows the other variant
// (never the names of the other variant). Returns the text or null.
export function manualText(slot) {
  if (!slot.manual) return null;
  if (variant(slot.manual.key) !== variant(slot.key)) {
    slot.manual = null;
    return null;
  }
  return slot.manual.text;
}

// A new file of the same variant arrived while the text area is open: the area takes it, so Copy, Download and the
// area hold the same file. The same node stays (no flash); a whole-text selection stays whole, a partial one ends
// where the browser puts it after a new value.
function followFile(slot) {
  const manual = slot.manual;
  if (!manual || variant(manual.key) !== variant(slot.shownKey) || manual.text === slot.text) return;
  manual.key = slot.shownKey;
  manual.text = slot.text;
  const area = manual.area;
  if (!area) return;
  const whole = area.selectionStart === 0 && area.selectionEnd === area.value.length && area.value.length > 0;
  area.value = slot.text;
  if (whole) area.setSelectionRange?.(0, slot.text.length);
}

// "Select all" in the text area: focus and the whole text selected, so the user only has to copy. Returns whether
// the whole text is selected.
export function selectAll(area) {
  area.focus?.({ preventScroll: true });
  area.select?.();
  area.setSelectionRange?.(0, area.value.length);
  return area.selectionStart === 0 && area.selectionEnd === area.value.length;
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
// the next file, and opens the text area to copy by hand (manualText).
export function markCopied(slot, copied, redraw, later = setTimeout) {
  clearTimeout(slot.timer);
  slot.timer = null;
  slot.copied = copied ? "ok" : "failed";
  // Another failed copy of the file the open text area shows keeps that area (its scroll position and selection).
  const same = Boolean(slot.manual) && slot.manual.key === slot.shownKey && slot.manual.text === slot.text;
  if (copied) slot.manual = null;
  else if (!same) slot.manual = { key: slot.shownKey, text: slot.text, area: null };
  if (!copied) return;
  slot.timer = later(() => {
    slot.copied = null;
    slot.timer = null;
    redraw();
  }, COPIED_MS);
}
