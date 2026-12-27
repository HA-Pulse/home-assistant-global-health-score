// Export page (/haghs/export, from the toolbar's download icon): the report for an AI assistant and the zombie CSV
// (SPEC item 9). Both files are built in Home Assistant (`haghs/export/report`, `haghs/export/zombies_csv`) and stay
// on this device: Copy puts them on the clipboard, Download saves them. Names are anonymized unless the switch of
// the card is off. Back (top left) leads to the page the export page was opened from. The logic lives in
// export-model.js; this module only draws.
import { el, icon, patchChildren } from "../dom.js";
import { PAGE_STYLES } from "../displays-styles.js";
import { pageHead } from "../list-pages.js";
import {
  KINDS, copyText, csvEmpty, cycleOf, downloadFile, errorText, exportState, isLoading, load, manualText, markCopied,
  needsLoad, preview, ready, retry, selectAll, waitForSnapshot,
} from "./export-model.js";

export const available = true;

// A copy that failed is no news on the way back: its hint and the text to copy by hand go.
export function leave(state) {
  for (const slot of Object.values(state?.slots ?? {})) {
    if (slot.copied === "failed") Object.assign(slot, { copied: null, manual: null });
  }
}

const STYLE = `${PAGE_STYLES}
.export-grid { display: grid; gap: 12px; min-width: 0; }
.export-card { display: grid; gap: 12px; min-width: 0; }
.export-card .part { margin-top: 12px; }
.export-card .part-sub { margin: -10px 0 0; }
.export-card .switch-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 48px;
                           font-size: 14px; line-height: 1.35; cursor: pointer; }
.export-card pre { margin: 0; padding: 14px 16px; max-height: 240px; overflow: auto; border-radius: 14px; background: var(--hg-card);
  font-family: var(--hg-mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere;
  color: var(--hg-fg-2); }
.export-card pre:focus-visible, .export-card textarea.manual:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; }
.export-card .state { padding: 10px 0; color: var(--hg-fg-2); }
.export-card .state .btn { margin-left: 8px; }
.export-card .cut { margin-top: 6px; font-size: 13px; color: var(--hg-fg-2); }
.export-card .actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.export-card .actions .btn { flex: 1 1 140px; min-height: 48px; font-size: 14px; }
.export-card .actions .hint { flex: 1 1 100%; font-size: 13px; }
.export-card textarea.manual { display: block; box-sizing: border-box; width: 100%; height: 240px; margin: 0; padding: 14px 16px;
  border: 1px solid var(--hg-line); border-radius: 14px; resize: vertical; background: var(--hg-card);
  color: var(--primary-text-color); font-family: var(--hg-mono); font-size: 12px; line-height: 1.5; white-space: pre; overflow: auto; }
.export-card .state .btn { display: flex; width: max-content; margin: 10px 0 0; }
@media (pointer: coarse) { .export-card textarea.manual { font-size: 16px; } }
.export-card .manual-row { display: flex; align-items: center; gap: 10px; margin-top: 8px; font-size: 13px; }
.export-card .manual-row .btn { margin-left: auto; flex: none; }
`;

export function render(ctx) {
  const state = exportState(ctx.state, ctx.entry?.entry_id ?? null);
  const cycle = cycleOf(ctx.snapshot);
  const wait = waitForSnapshot(ctx.status, ctx.snapshot);
  for (const [kind, slot] of Object.entries(state.slots)) {
    if (!wait && needsLoad(slot, cycle)) {
      void load(slot, kind, ctx.call, cycle).then((changed) => {
        if (changed) ctx.redraw();
      });
    }
  }
  const top = [el("style", null, STYLE), ...(ctx.back ? [backLink(ctx)] : []), pageHead(ctx.t("panel_all_report"))];
  const cards = [card(ctx, "report", state.slots.report), card(ctx, "csv", state.slots.csv)];
  if (!Object.values(state.slots).some(showsArea)) {
    state.kept = null;
    const page = el("div", "page");
    const grid = el("div", "export-grid");
    grid.append(...cards);
    page.append(...top, grid, el("p", "note", ctx.t("panel_export_note")));
    return page;
  }
  // A text area to copy by hand is open: the page, the grid and that card stay the same nodes and only their other
  // children change, so the area is never moved (its scroll position, selection and a touch in progress stay).
  state.kept ??= { page: el("div", "page"), grid: el("div", "export-grid") };
  patchChildren(state.kept.grid, cards);
  patchChildren(state.kept.page, [...top, state.kept.grid, el("p", "note", ctx.t("panel_export_note"))]);
  return state.kept.page;
}

// Whether the card shows its text area to copy by hand (a file is there, no error, the area is open).
function showsArea(slot) {
  return !isLoading(slot) && slot.error === null && typeof slot.text === "string" && manualText(slot) !== null;
}

// Back to the page the export page was opened from (the shell decides how: router.js, backTarget).
function backLink(ctx) {
  const link = el("a", "back export-back");
  link.href = ctx.back.href;
  link.dataset.focusKey = "export-back";
  link.append(icon("back"), el("span", null, ctx.t("panel_back")));
  link.addEventListener("click", (event) => ctx.back.follow(event));
  return link;
}

function card(ctx, kind, slot) {
  const spec = KINDS[kind];
  const head = el("div", "part");
  head.append(el("h2", null, ctx.t(spec.title)));
  const parts = [head, el("p", "part-sub", ctx.t(spec.cap)), switchRow(ctx, kind, slot), actions(ctx, kind, slot),
    body(ctx, kind, slot)];
  if (showsArea(slot)) {
    const kept = (slot.manual.box ??= el("section", "export-card"));
    patchChildren(kept, parts);
    return kept;
  }
  const box = el("section", "export-card");
  box.append(...parts);
  return box;
}

function switchRow(ctx, kind, slot) {
  const label = el("label", "switch-row");
  const input = el("input", "switch");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.checked = slot.anonymize;
  input.dataset.focusKey = `anonymize-${kind}`;
  input.addEventListener("change", () => {
    slot.anonymize = input.checked;
    ctx.redraw(); // the card reads the other variant
  });
  label.append(el("span", null, ctx.t(KINDS[kind].anonymize)), input);
  return label;
}

function body(ctx, kind, slot) {
  if (isLoading(slot) || (slot.text === null && slot.error === null)) {
    return el("div", "state", ctx.t("panel_loading"));
  }
  if (slot.error) {
    const box = el("div", "state");
    const again = el("button", "btn small", ctx.t("panel_retry"));
    again.type = "button";
    again.dataset.focusKey = `retry-${kind}`;
    again.addEventListener("click", () => {
      retry(slot);
      ctx.redraw();
    });
    box.append(el("span", null, errorText(ctx.t, slot.error)), again);
    return box;
  }
  const manual = manualText(slot);
  if (manual !== null) return manualBox(ctx, kind, slot, manual);
  const shown = preview(slot.text, { csv: kind === "csv" });
  const wrap = el("div");
  const pre = el("pre", null, shown.text);
  pre.tabIndex = 0; // scrollable with the keyboard
  pre.setAttribute("aria-label", ctx.t(KINDS[kind].title));
  wrap.append(pre);
  if (kind === "csv" && csvEmpty(slot.text)) wrap.append(el("div", "cut", ctx.t("panel_export_csv_empty")));
  else if (shown.cut) wrap.append(el("div", "cut", ctx.t(KINDS[kind].previewCut, { count: shown.lines })));
  return wrap;
}

// After a failed copy: the whole file in a read-only text area, "Select all", then the user copies it. The text
// area and its wrapper are the same nodes on every drawing and stay in place (render), so its scroll position and
// selection do too.
function manualBox(ctx, kind, slot, text) {
  if (!slot.manual.area) {
    const area = el("textarea", "manual");
    area.readOnly = true;
    area.spellcheck = false;
    area.value = text;
    area.dataset.focusKey = `manual-${kind}`;
    area.setAttribute("aria-label", ctx.t(KINDS[kind].title));
    slot.manual.area = area;
  }
  const wrap = (slot.manual.wrap ??= el("div"));
  const row = el("div", "manual-row");
  const all = el("button", "btn small", ctx.t("panel_export_select_all"));
  all.type = "button";
  all.dataset.focusKey = `select-all-${kind}`;
  all.addEventListener("click", () => selectAll(slot.manual.area));
  row.append(el("span", null, ctx.t("panel_export_manual")), all);
  patchChildren(wrap, [slot.manual.area, row]);
  return wrap;
}

function actions(ctx, kind, slot) {
  const row = el("div", "actions");
  const usable = ready(slot);
  if (slot.copied === "failed") row.append(el("span", "hint", ctx.t("panel_export_copy_failed")));
  const copy = el("button", "btn go", ctx.t(slot.copied === "ok" ? "panel_export_copied" : "panel_export_copy"));
  copy.type = "button";
  copy.disabled = !usable;
  copy.dataset.focusKey = `copy-${kind}`;
  copy.addEventListener("click", async () => {
    const copied = await copyText(slot.text, {
      clipboard: globalThis.navigator?.clipboard, doc: globalThis.document, secure: globalThis.isSecureContext,
    });
    markCopied(slot, copied, ctx.redraw);
    ctx.redraw();
  });
  const download = el("button", "btn", ctx.t(KINDS[kind].download));
  download.type = "button";
  download.disabled = !usable;
  download.dataset.focusKey = `download-${kind}`;
  download.addEventListener("click", () => {
    downloadFile(kind, slot.text, slot.filename, { doc: globalThis.document, url: globalThis.URL });
  });
  row.append(copy, download);
  return row;
}
