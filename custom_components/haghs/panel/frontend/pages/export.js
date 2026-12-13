// Export page (/haghs/export, from the toolbar's download icon): the report for an AI assistant and the zombie CSV
// (SPEC item 9). Both files are built in Home Assistant (`haghs/export/report`, `haghs/export/zombies_csv`) and stay
// on this device: Copy puts them on the clipboard, Download saves them. Names are anonymized unless the switch of
// the card is off. Back (top left) leads to the page the export page was opened from. The logic lives in
// export-model.js; this module only draws.
import { el, icon, patchChildren } from "../dom.js";
import {
  KINDS, copyText, csvEmpty, cycleOf, downloadFile, errorText, exportState, isLoading, load, manualText, markCopied,
  needsLoad, preview, ready, retry, selectAll, waitForSnapshot,
} from "./export-model.js";

export const available = true;

const STYLE = `
.export-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
:host(.narrow) .export-grid { grid-template-columns: 1fr; }
@media (max-width: 640px) { .export-grid { grid-template-columns: 1fr; } }
.export-card { display: grid; min-width: 0; }
.export-card .switch-row { display: flex; align-items: center; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--hg-line);
                           font-size: 13.5px; cursor: pointer; }
.export-card .switch-row input { appearance: none; -webkit-appearance: none; flex: none; width: 36px; height: 20px; margin: 0;
  border-radius: 999px; background: var(--hg-track); position: relative; cursor: pointer; transition: background .15s; }
.export-card .switch-row input::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
  border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .3); transition: transform .15s; }
.export-card .switch-row input:checked { background: var(--hg-accent); }
.export-card .switch-row input:checked::after { transform: translateX(16px); }
.export-card .switch-row input:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: 2px; }
.export-card pre { margin: 0; padding: 14px 20px; max-height: 360px; overflow: auto; background: var(--hg-bg-2);
  font-family: var(--hg-mono); font-size: 12px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere;
  color: var(--primary-text-color); }
.export-card pre:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
.export-card .state { padding: 20px; font-size: 13px; color: var(--hg-fg-2); background: var(--hg-bg-2); }
.export-card .state .btn { margin-left: 8px; }
.export-card .cut { padding: 6px 20px 10px; font-size: 11.5px; color: var(--hg-fg-3); background: var(--hg-bg-2); }
.export-card .actions { display: flex; justify-content: flex-end; align-items: center; gap: 10px; padding: 14px 20px;
                        border-top: 1px solid var(--hg-line); flex-wrap: wrap; }
.export-card .actions .hint { margin-right: auto; font-size: 12px; color: var(--primary-text-color); }
.export-card .btn.primary { background: #047857; border-color: #047857; color: #fff; }
.export-card .btn.primary:hover:not(:disabled), .export-card .btn.primary:focus-visible { background: #065f46; }
.export-card .btn:disabled { opacity: .45; cursor: default; }
.export-back { justify-self: start; display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px 6px 10px;
               text-decoration: none; }
.export-back svg { width: 18px; height: 18px; }
.export-card textarea.manual { display: block; box-sizing: border-box; width: 100%; height: 240px; margin: 0; padding: 14px 20px;
  border: 0; resize: vertical; background: var(--hg-bg-2); color: var(--primary-text-color); font-family: var(--hg-mono);
  font-size: 12px; line-height: 1.5; white-space: pre; overflow: auto; }
.export-card textarea.manual:focus-visible { outline: 2px solid var(--hg-accent-line); outline-offset: -2px; }
@media (pointer: coarse) { .export-card textarea.manual { font-size: 16px; } }
.export-card .manual-row { display: flex; align-items: center; gap: 10px; padding: 6px 20px 10px; font-size: 12px;
  color: var(--primary-text-color); background: var(--hg-bg-2); }
.export-card .manual-row .btn { margin-left: auto; flex: none; }
.export-note { padding: 14px 20px; font-size: 12.5px; line-height: 1.5; color: var(--hg-fg-2); border-top: 1px solid var(--hg-line); }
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
  const top = [el("style", null, STYLE), ...(ctx.back ? [backLink(ctx)] : [])];
  const cards = [card(ctx, "report", state.slots.report), card(ctx, "csv", state.slots.csv)];
  if (!Object.values(state.slots).some(showsArea)) {
    state.kept = null;
    const page = el("div", "page");
    const grid = el("div", "export-grid");
    grid.append(...cards);
    page.append(...top, grid);
    return page;
  }
  // A text area to copy by hand is open: the page, the grid and that card stay the same nodes and only their other
  // children change, so the area is never moved (its scroll position, selection and a touch in progress stay).
  state.kept ??= { page: el("div", "page"), grid: el("div", "export-grid") };
  patchChildren(state.kept.grid, cards);
  patchChildren(state.kept.page, [...top, state.kept.grid]);
  return state.kept.page;
}

// Whether the card shows its text area to copy by hand (a file is there, no error, the area is open).
function showsArea(slot) {
  return !isLoading(slot) && slot.error === null && typeof slot.text === "string" && manualText(slot) !== null;
}

// Back to the page the export page was opened from (the shell decides how: router.js, backTarget).
function backLink(ctx) {
  const link = el("a", "btn export-back");
  link.href = ctx.back.href;
  link.dataset.focusKey = "export-back";
  link.append(icon("back"), el("span", null, ctx.t("panel_back")));
  link.addEventListener("click", (event) => ctx.back.follow(event));
  return link;
}

function card(ctx, kind, slot) {
  const spec = KINDS[kind];
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t(spec.title)), el("span", "cap", ctx.t(spec.cap)));
  const parts = [head, switchRow(ctx, kind, slot), body(ctx, kind, slot), actions(ctx, kind, slot)];
  if (kind === "csv") parts.push(el("div", "export-note", ctx.t("panel_export_note")));
  if (showsArea(slot)) {
    const kept = (slot.manual.box ??= el("section", "card export-card"));
    patchChildren(kept, parts);
    return kept;
  }
  const box = el("section", "card export-card");
  box.append(...parts);
  return box;
}

function switchRow(ctx, kind, slot) {
  const label = el("label", "switch-row");
  const input = el("input");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.checked = slot.anonymize;
  input.dataset.focusKey = `anonymize-${kind}`;
  input.addEventListener("change", () => {
    slot.anonymize = input.checked;
    ctx.redraw(); // the card reads the other variant
  });
  label.append(input, el("span", null, ctx.t(KINDS[kind].anonymize)));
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
  const copy = el("button", "btn", ctx.t(slot.copied === "ok" ? "panel_export_copied" : "panel_export_copy"));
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
  const download = el("button", "btn primary", ctx.t(KINDS[kind].download));
  download.type = "button";
  download.disabled = !usable;
  download.dataset.focusKey = `download-${kind}`;
  download.addEventListener("click", () => {
    downloadFile(kind, slot.text, slot.filename, { doc: globalThis.document, url: globalThis.URL });
  });
  row.append(copy, download);
  return row;
}
