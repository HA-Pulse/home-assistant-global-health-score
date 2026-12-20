// HAGHS panel, Q8: bulk actions on the Zombies and Excluded pages, an optional module like the row hooks (a module
// that is not shipped means no Select button and no bar). The pages keep the selection (selection.js) and draw the
// checkboxes and the bar from here; a run goes: `haghs/action/bulk_preview` (the server checks every element and
// computes the gain of the whole selection) -> one dialog (the bulk delete with the single delete's message) ->
// `haghs/action/bulk` as a subscription with its progress -> the result with the real new score. "Stop after this
// one" unsubscribes: the server finishes the element in hand and runs nothing more.
//
// ctx: the page's context {hass, entry, snapshot, call(type, params), t(key, values)}; `ctx.subscribe(message,
// onEvent)` may stand in for Home Assistant's connection (the tests).
import { dialogButton, openBulkDialog } from "./bulk-dialog.js";
import { openErrorDialog } from "./dialogs.js";
import { el, icon } from "./dom.js";
import { errorText as irreversibleError, removedList, whyLines } from "./row-actions-irreversible.js";
import { gainLine } from "./row-actions.js";
import {
  DELETE_LIMIT, groupState, limitOf, offeredActions, selectRange, selectedInOrder, toggle, toggleAll, toggleGroup,
} from "./selection.js";
import { EN } from "./texts.js";
import { format, isDarkColor } from "./view-model.js";
import { SNAPSHOT, refreshTimeout } from "./ws.js";

export { offeredActions };
export const COMMANDS = Object.freeze({ preview: "haghs/action/bulk_preview", run: "haghs/action/bulk" });
// The zombie reasons in the fixed ranking order (const.ZOMBIE_REASONS).
export const REASON_ORDER = Object.freeze(["config_entry_missing", "integration_not_loaded", "not_provided", "unavailable"]);
const CONFIRM_KEYS = { ignore: "panel_bulk_confirm_ignore", disable: "panel_bulk_confirm_disable", undo: "panel_bulk_confirm_undo" };
const ACTION_LABEL = {
  ignore: "panel_action_ignore", disable: "panel_action_disable", delete_entity: "panel_bulk_action_delete",
  undo: "panel_bulk_action_undo",
};

function textOf(ctx) {
  if (typeof ctx?.t === "function") return ctx.t;
  if (typeof ctx?.texts === "function") return ctx.texts;
  return (key, values) => format(EN, key, values);
}

function plural(t, base, count, values = {}) {
  return t(`${base}_${count === 1 ? "one" : "other"}`, { count, ...values });
}

// --- Pure parts (node --test) ---------------------------------------------------------------------------------

// Why an element was skipped, in the panel's words (Home Assistant's reason for not_removable and ha_refused).
export function skipText(row, t) {
  return irreversibleError({ t }, { code: row.code, message: row.reason ?? undefined });
}

// What the preview dialog of Ignore, Disable and Undo shows (no DOM). The gain is the server's for the whole
// selection (the score formula itself), never a sum of single gains. `again`: the undo was started from the
// selection on Excluded, whose button reads "Count again" (b6), so the dialog uses the same words; "Undo these" after
// a run keeps "Undo".
export function previewContent(preview, t, { again = false } = {}) {
  const action = preview.action;
  const count = preview.eligible.length;
  const rows = preview.eligible.map((row) => ({ name: row.name ?? row.entity_id, id: row.entity_id }));
  const skipped = preview.skipped.map((row) => ({ name: row.name ?? row.entity_id, id: row.entity_id, why: skipText(row, t) }));
  const content = {
    action, count, rows, skipped, choice: null, notes: [],
    skippedTitle: t("panel_bulk_skipped", { count: skipped.length }),
    confirm: t(CONFIRM_KEYS[action], { count }),
  };
  if (action === "undo") {
    const notes = [];
    if (preview.reload_integrations > 0) {
      notes.push(plural(t, "panel_bulk_reload", preview.reload_integrations, { seconds: 30 }));
    }
    if (preview.restart_needed) notes.push(t("panel_bulk_restart"));
    return {
      ...content, notes,
      title: plural(t, again ? "panel_bulk_count_title" : "panel_bulk_undo_title", count),
      confirm: again ? t("panel_bulk_confirm_count", { count }) : content.confirm,
      lines: [t("panel_bulk_undo_body")],
      main: preview.would_count ? t("panel_bulk_would_count", { count: preview.would_count, total: count }) : null,
    };
  }
  const labels = preview.labels ?? [];
  return {
    ...content,
    title: plural(t, `panel_bulk_${action}_title`, count),
    lines: [action === "ignore"
      ? t("panel_bulk_ignore_body", { label: preview.label?.name ?? "" }) : t("panel_bulk_disable_body")],
    main: gainLine(preview.gain, t),
    choice: action === "ignore" && labels.length > 1 ? {
      label: t("panel_dialog_ignore_label"),
      options: labels.map((label) => ({ value: label.label_id, label: label.name })),
      value: preview.label?.label_id ?? labels[0].label_id,
    } : null,
    notes: action === "disable" ? [t("panel_bulk_undo_note"), t("panel_bulk_disable_hides")] : [t("panel_bulk_undo_note")],
  };
}

// "Why HAGHS reports them": with one reason the single dialog's sentence, with several each reason once with its
// count in the fixed order of the zombie reasons (Deniz r2, a).
export function reasonText(ctx, items) {
  const t = textOf(ctx);
  const rows = items.filter((row) => row.kind === "entity" && row.zombie && row.reason);
  const reasons = REASON_ORDER.filter((reason) => rows.some((row) => row.reason === reason));
  if (reasons.length <= 1) return whyLines(ctx, { items }).join("; ");
  return reasons
    .map((reason) => t("panel_bulk_reason_count", {
      reason: t(`panel_reason_${reason}`), count: rows.filter((row) => row.reason === reason).length,
    }))
    .join("; ");
}

// What the bulk delete dialog shows: the single delete's sentences; only title, softer line and button are plural.
export function deleteContent(ctx, preview) {
  const t = textOf(ctx);
  const count = preview.delete.count;
  const why = reasonText(ctx, preview.delete.items);
  return {
    title: plural(t, "panel_bulk_delete_title", count),
    softer: t("panel_bulk_delete_softer"),
    instead: t("panel_action_disable_instead"),
    list: t("panel_dialog_delete_list"),
    why: why ? `${t("panel_dialog_delete_why")} ${why}.` : null,
    warning: t("panel_dialog_delete_warning"),
    ack: t("panel_dialog_delete_ack"),
    button: plural(t, "panel_bulk_delete_button", count),
  };
}

// The progress of a run from its events: started, item (per element), done, and the panel's own "cancelled" after
// Stop. `cancelled` carries what the action log says about the element that was in hand (`settled`: target ->
// result) and whether the run is known to be over (`final`): an element in hand that the log does not name is
// "not run" once the run is over, else "unknown" (the panel could not find out in time).
export function progressState(eligible) {
  return {
    bulkId: null, total: eligible.length, ok: 0, skipped: 0, done: false, stopped: null, rev: null,
    rows: eligible.map((row) => ({ target: row.entity_id, name: row.name ?? row.entity_id, status: "waiting", code: null })),
  };
}

export function reduceProgress(state, event) {
  const rows = state.rows.map((row) => ({ ...row }));
  const next = { ...state, rows };
  if (event?.type === "started") {
    next.bulkId = event.bulk_id;
    if (rows[0]) rows[0].status = "working";
  } else if (event?.type === "item" && rows[event.index]) {
    const ok = event.result === "ok";
    rows[event.index].status = ok ? "ok" : "skipped";
    rows[event.index].code = event.code ?? null;
    next.ok += ok ? 1 : 0;
    next.skipped += ok ? 0 : 1;
    if (rows[event.index + 1]?.status === "waiting") rows[event.index + 1].status = "working";
  } else if (event?.type === "done" || event?.type === "cancelled") {
    next.done = true;
    next.stopped = event.type === "cancelled" ? "cancelled" : event.stopped ?? null;
    next.rev = event.rev ?? null;
    if (event.bulk_id) next.bulkId = event.bulk_id;
    const settled = event.settled ?? {};
    for (const row of rows) {
      if (row.status === "working" && event.type === "cancelled" && settled[row.target]) {
        const ok = settled[row.target] === "ok";
        row.status = ok ? "ok" : "skipped";
        next.ok += ok ? 1 : 0;
        next.skipped += ok ? 0 : 1;
      } else if (row.status === "working" && event.type === "cancelled" && event.final === false) {
        row.status = "unknown";
      } else if (row.status === "waiting" || row.status === "working") {
        row.status = "not_run";
      }
    }
  }
  return next;
}

// "Undo these": only after an Ignore or Disable run with at least one element done (an undo is not undone again,
// a delete cannot be undone).
export function undoOffered(action, state) {
  return (action === "ignore" || action === "disable") && state.ok > 0 && Boolean(state.bulkId);
}

// What stays selected after a run: the skipped and not-run elements.
export function remainingTargets(state) {
  return state.rows.filter((row) => row.status !== "ok").map((row) => row.target);
}

export function progressText(state, t) {
  return t("panel_bulk_progress", { done: state.ok + state.skipped, total: state.total });
}

// The result: "4 of 5 disabled", the score of the snapshot read after the run, the rows, why it stopped. `again`: the
// run was "Count again" from the selection on Excluded ("3 of 3 counted again").
export function resultContent(action, state, t, before = null, after = null, { again = false } = {}) {
  const notRun = state.rows.filter((row) => row.status === "not_run").length;
  let stopped = null;
  if (state.stopped === "cancelled") stopped = t("panel_bulk_stopped_cancelled", { count: notRun });
  else if (state.stopped) {
    stopped = t("panel_bulk_stopped_error", { reason: t(`panel_error_${state.stopped}`), count: notRun });
  }
  return {
    title: t(`panel_bulk_result_${again && action === "undo" ? "count" : action}`, { ok: state.ok, total: state.total }),
    score: after && before ? t("panel_bulk_score_now", {
      score: after.global, before: before.global, application: after.application,
    }) : null,
    stopped,
    note: t("panel_bulk_result_note"),
    undo: undoOffered(action, state) ? t("panel_bulk_undo_these", { count: state.ok }) : null,
  };
}

// The bar's words: "6 selected", "all 6 matching "hue"" / "of 9 matching", the cap and the delete limit.
export function barText(t, { selected, total, query, capped, limit, offered }) {
  const text = String(query ?? "").trim();
  let scope;
  if (selected > 0 && selected === total) {
    scope = text ? t("panel_bulk_all_matching_query", { total, query: text }) : t("panel_bulk_all_matching", { total });
  } else {
    scope = t("panel_bulk_of_matching", { total });
  }
  const notes = [];
  if (capped) notes.push(t("panel_bulk_capped", { limit, total }));
  if (offered.includes("delete_entity") && selected > DELETE_LIMIT) {
    notes.push(t("panel_bulk_delete_limit", { limit: DELETE_LIMIT }));
  }
  return { count: t("panel_bulk_selected", { count: selected }), scope, notes };
}

// --- DOM ---------------------------------------------------------------------------------------------------------

// Styles of the page parts (the bar, the checkboxes); the page's shadow root gets them with the bar.
export const BULK_PAGE_STYLES = `
.card.selecting, .xlist.selecting { overflow: visible; }
/* Excluded (b5, owner design): the bar stands above the cards per reason, framed like them. */
.xlist > .bulk-bar { border: 1px solid var(--hg-line); border-radius: 12px; }
/* b6 (Z-20261216-03): the bar above the list selects all; the action bar (dock) sits at the bottom of the list and
   stays in view while it scrolls: "N selected", the actions, Cancel. One look on every page and every width. */
.bulk-bar { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center;
  padding: 8px 20px; border-bottom: 1px solid var(--hg-line);
  /* The tint over the card colour: opaque, so rows scrolling under the sticky bar do not show through. */
  background: linear-gradient(var(--hg-accent-soft), var(--hg-accent-soft)), var(--hg-card); }
.bulk-bar .bulk-all-label { font-size: 14px; cursor: pointer; }
.bulk-note { flex-basis: 100%; margin: 0; font-size: 12px; color: var(--hg-fg-2); }
.bulk-note:empty { display: none; }
.bulk-dock { position: sticky; bottom: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center;
  padding: 10px 20px; background: var(--hg-card); border-top: 2px solid var(--hg-accent-line);
  box-shadow: 0 -4px 14px rgba(0, 0, 0, .12); }
.xlist > .bulk-dock { border: 1px solid var(--hg-line); border-top: 2px solid var(--hg-accent-line); border-radius: 12px; }
.bulk-dock .bulk-count { font-size: 15px; font-weight: 600; }
.bulk-dock .bulk-count:focus-visible { outline: 2px solid var(--hg-accent-line); }
.bulk-dock .bulk-scope { color: var(--hg-fg-2); font-size: 13px; }
.bulk-acts { margin-left: auto; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.bulk-acts .btn { min-height: 44px; background: var(--hg-card); }
.bulk-acts .btn.danger { color: var(--hg-crit); }
/* White on emerald 700 in both themes (5.5:1, as the dialogs' primary button); Delete keeps the outlined button. */
.bulk-acts .btn.act { background: #047857; color: #fff; border-color: transparent; font-weight: 600; }
.bulk-acts .btn.act:not(:disabled):hover, .bulk-acts .btn.act:not(:disabled):focus-visible { background: #065f46; }
.bulk-acts .btn:disabled { opacity: .5; cursor: default; }
.bulk-acts .leave { min-height: 44px; padding: 0 14px; border: 0; background: none; color: inherit; font: inherit;
  font-size: 14px; cursor: pointer; border-radius: 22px; }
.bulk-acts .leave:hover, .bulk-acts .leave:focus-visible { background: var(--hg-bg-2); outline: none; }
.bulk-check { display: inline-grid; place-items: center; width: 44px; height: 44px; flex: none; cursor: pointer;
  margin: -10px 0; }
.bulk-check input { width: 20px; height: 20px; margin: 0; accent-color: var(--hg-accent); cursor: pointer; }
.bulk-check.off { cursor: not-allowed; }
.bulk-check.off input { cursor: not-allowed; opacity: .45; }
/* The 44 px hit area reaches 12 px into the 20 px edge, so the visible box stays in the rows' 20 px column. */
.sel .bulk-check, .ghead-sel .bulk-check { margin-left: -12px; margin-right: -4px; }
.select-toggle[aria-pressed="true"] { background: var(--hg-accent-soft); color: var(--hg-accent-fg);
  border-color: var(--hg-accent-line); }
/* The row keeps its columns: the checkbox in the lead (on Zombies in the dot's place), text, the row's own buttons. */
.zrow.sel, .xrow.sel { grid-template-columns: auto minmax(0, 1fr) auto; }
.zrow.sel { padding-left: 20px; }
.xrow.sel { padding-left: 12px; }
.zrow.sel.on, .xrow.sel.on { background: var(--hg-accent-soft); box-shadow: inset 4px 0 0 var(--hg-accent); }
/* The rows keep their buttons while selecting: a control reached with Tab scrolls clear of the sticky bar above and
   the dock below (the dock may wrap to two lines), so the focus is never hidden under them. */
.sel :is(a, button, input, select) { scroll-margin-top: 96px; scroll-margin-bottom: 128px; }
.ghead-sel { display: flex; align-items: center; padding-left: 20px; }
.ghead-sel .ghead { padding-left: 0; flex: 1; width: auto; }
.ghead-sel .of { font-size: 12px; color: var(--hg-fg-2); white-space: nowrap; }
.bulk-hidden { padding: 10px 20px 12px; font-size: 12.5px; color: var(--hg-fg-2); }
/* Phones: the dock stands above the bottom tab bar, over the full width of the list. */
:host(.narrow) .bulk-dock { bottom: calc(64px + env(safe-area-inset-bottom, 0px)); padding: 8px 12px; }
:host(.narrow) .sel :is(a, button, input, select) { scroll-margin-bottom: calc(192px + env(safe-area-inset-bottom, 0px)); }
:host(.narrow) .bulk-acts { margin-left: 0; flex: 1 1 100%; justify-content: flex-end; }
/* Selecting rows keep the card's 20 px: Zombies rows sit at the card edge, Excluded rows inside the 8 px list gutter. */
:host(.narrow) .zrow.sel, :host(.narrow) .xrow.sel { grid-template-columns: auto minmax(0, 1fr) auto; }
:host(.narrow) .zrow.sel { padding-left: 20px; }
:host(.narrow) .xrow.sel { padding-left: 12px; }
`;

function checkbox(label, state, onClick) {
  const wrap = el("label", "bulk-check");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = state === "all";
  input.indeterminate = state === "some";
  input.setAttribute("aria-label", label);
  input.addEventListener("click", (event) => onClick(event, input));
  wrap.append(input);
  return wrap;
}

// The Select toggle of the filter row (as Home Assistant's own data tables).
export function selectButton(ctx, selection, onToggle) {
  // b5 (owner design): a pill with a checkbox icon in the toolbar.
  const button = el("button", "btn select-toggle");
  button.append(icon("checkbox"), document.createTextNode(textOf(ctx)("panel_bulk_select")));
  button.type = "button";
  button.dataset.focusKey = "bulk-select";
  button.setAttribute("aria-pressed", String(selection.on));
  button.addEventListener("click", () => onToggle(!selection.on));
  return button;
}

// A row's checkbox (Space toggles, Shift+click selects the range from the last click). `keys`: the matching keys in
// display order.
export function rowCheck(ctx, { selection, key, name, keys, limit, onChange }) {
  const state = selection.ids.has(key) ? "all" : "none";
  const box = checkbox(textOf(ctx)("panel_bulk_select_row", { name }), state, (event) => {
    if (event.shiftKey) selectRange(selection, keys, key, limit);
    else toggle(selection, key, limit);
    onChange();
  });
  box.firstChild.dataset.focusKey = `bulk-row-${key}`;
  return box;
}

// The checkbox of a row that cannot be selected (an Excluded row of a device or area label, a pattern, or with a
// link): shown greyed out so every row keeps its layout; decorative, so screen readers skip it (the row keeps its
// own link or buttons).
export function disabledCheck() {
  const box = el("span", "bulk-check off");
  box.setAttribute("aria-hidden", "true");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = false;
  input.disabled = true;
  input.tabIndex = -1;
  box.append(input);
  return box;
}

// A group's tri-state checkbox (its matching rows, also while it is closed) and "3 of 7 selected" when it is closed.
export function groupCheck(ctx, { selection, keys, name, id = name, open, limit, onChange }) {
  const t = textOf(ctx);
  const state = groupState(selection, keys);
  const box = checkbox(t("panel_bulk_select_group", { group: name }), state, () => {
    toggleGroup(selection, keys, limit);
    onChange();
  });
  box.firstChild.dataset.focusKey = `bulk-group-${id}`;
  const nodes = [box];
  const selected = keys.filter((key) => selection.ids.has(key)).length;
  if (!open && selected > 0) nodes.push(el("span", "of", t("panel_bulk_group_selected", { selected, count: keys.length })));
  return nodes;
}

// The selection bars: above the list the tri-state "select all N matching" (with its visible label) and the notes; at
// the bottom of the list the dock with "N selected" (live), the scope, the page's bulk actions and Cancel. `keys`: the
// matching selectable keys in display order; `announce`: a text for the live region (rows a filter unselected). The
// dock is returned as `bar.dock`; the page puts it after its rows.
export function selectionBar(ctx, { selection, keys, query, offered, announce, onChange, onLeave, onRun }) {
  const t = textOf(ctx);
  const selected = keys.filter((key) => selection.ids.has(key)).length;
  const words = barText(t, {
    selected, total: keys.length, query, limit: limitOf("ignore"), offered,
    // "First 100 of N": only while the selection is full and more rows match.
    capped: selected >= limitOf("ignore") && keys.length > limitOf("ignore"),
  });
  const bar = el("div", "bulk-bar");
  bar.append(el("style", null, BULK_PAGE_STYLES));
  const allText = t("panel_bulk_select_all", { count: keys.length });
  const all = checkbox(allText, groupState(selection, keys), () => {
    toggleAll(selection, keys, limitOf("ignore"));
    onChange();
  });
  all.firstChild.dataset.focusKey = "bulk-all";
  // The label is visible text; the checkbox keeps its own aria-label, so the text is hidden from screen readers.
  const allLabel = el("span", "bulk-all-label", allText);
  allLabel.setAttribute("aria-hidden", "true");
  allLabel.addEventListener("click", () => all.firstChild.click());
  const note = el("p", "bulk-note", [...words.notes, announce].filter(Boolean).join(" "));
  note.setAttribute("aria-live", "polite");
  bar.append(all, allLabel, note);

  const dock = el("div", "bulk-dock");
  dock.setAttribute("role", "toolbar");
  dock.setAttribute("aria-label", t("panel_bulk_toolbar"));
  const count = el("span", "bulk-count", words.count);
  count.setAttribute("aria-live", "polite");
  count.tabIndex = -1;
  count.dataset.focusKey = "bulk-count";
  const acts = el("span", "bulk-acts");
  const targets = selectedInOrder(selection, keys);
  for (const action of offered) {
    const button = el("button", action === "delete_entity" ? "btn danger" : "btn act", t(ACTION_LABEL[action]));
    button.type = "button";
    button.dataset.focusKey = `bulk-${action}`;
    button.disabled = targets.length === 0 || targets.length > limitOf(action);
    button.addEventListener("click", () => onRun(action, selectedInOrder(selection, keys)));
    acts.append(button);
  }
  const leave = el("button", "leave", t("panel_cancel"));
  leave.type = "button";
  leave.dataset.focusKey = "bulk-leave";
  // The accessible name starts with the visible text (WCAG 2.5.3), then says what it does.
  leave.setAttribute("aria-label", `${t("panel_cancel")}: ${t("panel_bulk_leave")}`);
  leave.addEventListener("click", onLeave);
  acts.append(leave);
  dock.append(count, el("span", "bulk-scope", `· ${words.scope}`), acts);
  bar.dock = dock;
  return bar;
}

// --- The run -------------------------------------------------------------------------------------------------------

function darkOf(ctx) {
  if (ctx?.hass?.themes?.darkMode === true) return true;
  try {
    return isDarkColor(globalThis.getComputedStyle?.(document.documentElement)
      ?.getPropertyValue("--primary-background-color") ?? "");
  } catch {
    return false;
  }
}

function subscribeOf(ctx) {
  if (typeof ctx?.subscribe === "function") return ctx.subscribe;
  // Never subscribed again after a reconnect: that would send the confirmed run once more.
  return (message, onEvent) => ctx.hass.connection.subscribeMessage(onEvent, {
    ...message, entry_id: ctx.entry?.entry_id ?? ctx.entryId,
  }, { resubscribe: false });
}

function errorOf(error, t) {
  if (error?.code === "no_ignore_label") return t("panel_bulk_no_ignore_label");
  return irreversibleError({ t }, error);
}

function listNode(handle, rows, statusOf = null) {
  const list = handle.node("ul", "list");
  for (const row of rows) {
    const item = handle.node("li");
    // Z-20261220-01: the name (the ID where the entity has none) and the ID on its own line below break only after
    // "." and "_" (id-text.js).
    const text = handle.idText(handle.node("div", "n"), row.name);
    if (row.id && row.id !== row.name) text.append(handle.idText(handle.node("span", "id"), row.id));
    // Z-20261220-01: Home Assistant's reason can name an entity ID.
    if (row.why) text.append(handle.idText(handle.node("span", "why"), row.why));
    item.append(text);
    const status = statusOf?.(row);
    if (status) item.append(handle.node("span", status.className, status.text));
    list.append(item);
  }
  return list;
}

function skippedNode(handle, content) {
  if (!content.skipped.length) return null;
  const details = handle.node("details");
  details.open = true;
  details.append(handle.node("summary", null, content.skippedTitle), listNode(handle, content.skipped));
  return details;
}

// Runs one bulk action from the bar: preview, confirmation, progress, result. Resolves with the progress state
// (null when nothing ran). `onFinished(state)` gets the state once the run ended (the page keeps the skipped and
// not-run rows selected).
export async function runBulk(ctx, { action, targets = null, undoOfBulk = null, onFinished = () => {} }) {
  const t = textOf(ctx);
  const options = { dark: darkOf(ctx) };
  const before = ctx.snapshot?.scores ? { ...ctx.snapshot.scores } : null; // the score the run starts from
  // "Undo these" after a run keeps "Undo" in every dialog; "Count again" is the selection's button on Excluded, and
  // its dialog keeps those words through the confirm step, the progress and the result.
  const label = t(undoOfBulk ? "panel_action_undo" : ACTION_LABEL[action]);
  const wording = { again: action === "undo" && undoOfBulk === null };
  let preview;
  try {
    preview = await ctx.call(COMMANDS.preview, undoOfBulk ? { action, undo_of_bulk: undoOfBulk } : { action, targets });
  } catch (error) {
    await openErrorDialog(label, errorOf(error, t), t("panel_close"), options).done;
    return null;
  }
  const handle = openBulkDialog("", options);
  if (preview.eligible.length === 0) {
    // Only the skipped rows are shown; the delete has no confirm text of its own here (as confirmDelete).
    const content = previewContent(action === "delete_entity" ? { ...preview, action: "disable" } : preview, t);
    handle.heading.textContent = label;
    handle.body.replaceChildren(...[handle.node("p", null, t("panel_bulk_nothing")), skippedNode(handle, content)]
      .filter(Boolean));
    handle.buttons.replaceChildren(dialogButton(handle, t("panel_close"), "primary", () => handle.close()));
    await handle.done;
    return null;
  }
  const confirmed = action === "delete_entity"
    ? await confirmDelete(ctx, handle, preview, targets, onFinished)
    : await confirmPreview(ctx, handle, preview, targets, wording);
  if (!confirmed) return null;
  const state = await follow(ctx, handle, confirmed.preview, confirmed.extra, wording);
  onFinished(state);
  await showResult(ctx, handle, action, state, before, wording);
  return state;
}

// The preview of Ignore, Disable or Undo; resolves with {preview, extra} (the preview the run follows and its extra
// parameters), or null (cancelled). Another ignore label asks for a fresh preview with that label: the elements'
// hashes include it, so the run always sends the label and the hashes of one preview.
function confirmPreview(ctx, handle, preview, targets, wording) {
  const t = textOf(ctx);
  let current = preview;
  let asked = 0;
  let select = null;
  let error = null;
  const go = dialogButton(handle, "", "primary", () => {});
  const draw = () => {
    const content = previewContent(current, t, wording);
    handle.heading.textContent = content.title;
    const nodes = content.lines.map((line) => handle.node("p", null, line));
    if (content.main) {
      const box = handle.node("div", "box");
      box.append(handle.node("p", "main", content.main));
      nodes.push(box);
    }
    nodes.push(listNode(handle, content.rows));
    if (content.choice) {
      if (!select) {
        select = handle.node("select");
        for (const option of content.choice.options) {
          const item = handle.node("option", null, option.label);
          item.value = option.value;
          item.selected = option.value === content.choice.value;
          select.append(item);
        }
        select.addEventListener("change", () => void choose(select.value));
      }
      const label = handle.node("label", null, content.choice.label);
      label.append(select);
      nodes.push(label);
    }
    if (error) nodes.push(handle.node("p", "note", error));
    const skipped = skippedNode(handle, content);
    if (skipped) nodes.push(skipped);
    for (const note of content.notes) nodes.push(handle.node("p", "note", note));
    handle.body.replaceChildren(...nodes);
    go.textContent = content.confirm;
  };
  const choose = async (labelId) => {
    if (labelId === current.label?.label_id && !error) return;
    asked += 1;
    const mine = asked;
    go.disabled = true; // never a run with the hashes of another label
    let fresh = null;
    try {
      fresh = await ctx.call(COMMANDS.preview, { action: current.action, targets, label_id: labelId });
    } catch (failure) {
      if (mine !== asked) return;
      error = errorOf(failure, t);
      draw();
      return;
    }
    if (mine !== asked || handle.closed) return;
    current = fresh;
    error = null;
    draw();
    go.disabled = current.eligible.length === 0;
  };
  draw();
  return new Promise((resolve) => {
    handle.done.then(() => resolve(null));
    go.addEventListener("click", () => {
      if (go.disabled) return;
      // Ignore always names the label of the preview it shows: the run never takes another one.
      resolve({ preview: current, extra: current.label?.label_id ? { label_id: current.label.label_id } : {} });
    });
    handle.buttons.replaceChildren(dialogButton(handle, t("panel_cancel"), null, () => handle.close()), go);
  });
}

// The bulk delete: the single delete's message for several entities. "Disable instead" opens the bulk Disable
// preview for the same selection.
function confirmDelete(ctx, handle, preview, targets, onFinished) {
  const t = textOf(ctx);
  const content = deleteContent(ctx, preview);
  handle.heading.textContent = content.title;
  const softer = handle.node("p", "softer", content.softer);
  const instead = dialogButton(handle, content.instead, "chip", () => {
    handle.close();
    void runBulk(ctx, { action: "disable", targets, onFinished });
  });
  softer.append(instead);
  const removed = handle.node("div", "box remove");
  removed.append(handle.node("div", null, content.list), removedList(ctx, preview.delete));
  if (content.why) removed.append(handle.node("div", null, content.why));
  const ack = handle.node("label", "ack");
  const tick = handle.node("input");
  tick.type = "checkbox";
  ack.append(tick, handle.node("span", null, content.ack));
  const skipped = skippedNode(handle, previewContent({ ...preview, action: "disable" }, t));
  handle.body.replaceChildren(...[softer, removed, handle.node("div", "box warn", content.warning), ack, skipped]
    .filter(Boolean));
  return new Promise((resolve) => {
    handle.done.then(() => resolve(null));
    const go = dialogButton(handle, content.button, "danger", () => resolve({ preview, extra: {} }));
    go.disabled = true; // only after the tick; never the first focus
    tick.addEventListener("change", () => {
      go.disabled = !tick.checked;
    });
    handle.buttons.replaceChildren(dialogButton(handle, t("panel_cancel"), null, () => handle.close()), go);
  });
}

const LIST = "haghs/history/list";

// A fresh id per confirmed run (32 lowercase hex): a resend of the same message carries it and the server refuses
// it, a new confirmation gets a new one. getRandomValues also works over plain HTTP (randomUUID does not) and is in
// every browser the panel supports; without it no run starts.
export function newRunId(cryptoImpl = globalThis.crypto) {
  if (typeof cryptoImpl?.getRandomValues !== "function") throw new Error("crypto.getRandomValues is missing");
  const bytes = new Uint8Array(16);
  cryptoImpl.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// After Stop: how the elements in hand ended, from the action log (`haghs/history/list`, the run's `bulk_id`).
// Waits until the log names them or a newer result than `startRev` shows the run is over (its one refresh), at
// most `refreshTimeout(ctx)`; then {settled, final: false}. Without a known rev it reads the log once.
export async function settleInHand(ctx, bulkId, targets, startRev, ended = () => false) {
  const settled = {};
  if (!bulkId || targets.length === 0) return { settled, final: true };
  const deadline = Date.now() + refreshTimeout(ctx);
  const pause = typeof ctx?.stopPollMs === "number" ? ctx.stopPollMs : 500;
  for (;;) {
    let rev = null;
    if (startRev !== null) {
      try {
        rev = (await ctx.call(SNAPSHOT))?.rev ?? null;
      } catch {
        rev = null;
      }
    }
    try {
      const actions = (await ctx.call(LIST, { days: 7 }))?.actions;
      for (const record of Array.isArray(actions) ? actions : []) {
        if (record?.bulk_id === bulkId && targets.includes(record.target) && record.result !== "pending") {
          settled[record.target] = record.result;
        }
      }
    } catch {
      // the log could not be read this time
    }
    if (targets.every((target) => settled[target]) || startRev === null) return { settled, final: true };
    if (typeof rev === "number" && rev > startRev) return { settled, final: true };
    if (ended() || Date.now() >= deadline) return { settled, final: false };
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}

// Subscribes to the run and shows its progress until `done` (or the panel's own Stop). Resolves with the state.
function follow(ctx, handle, preview, extra, { again = false } = {}) {
  const t = textOf(ctx);
  const action = preview.action;
  let state = progressState(preview.eligible);
  handle.busy = true;
  handle.heading.textContent = plural(t, `panel_bulk_running_${again && action === "undo" ? "count" : action}`,
    state.total);
  const counts = handle.node("div", "counts");
  const done = handle.node("span", null, "");
  done.setAttribute("aria-live", "polite");
  const skipped = handle.node("span", null, "");
  counts.append(done, skipped);
  const track = handle.node("div", "bar");
  track.setAttribute("role", "progressbar");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", String(state.total));
  const fill = handle.node("div");
  track.append(fill);
  const list = handle.node("div");
  handle.body.replaceChildren(counts, track, list, handle.node("p", "note", t("panel_bulk_stop_note")));
  const draw = () => {
    const finished = state.ok + state.skipped;
    done.textContent = progressText(state, t);
    skipped.textContent = t("panel_bulk_progress_skipped", { count: state.skipped });
    track.setAttribute("aria-valuenow", String(finished));
    if (fill.style) fill.style.width = `${state.total ? (100 * finished) / state.total : 0}%`;
    list.replaceChildren(listNode(handle, state.rows.map((row) => ({ name: row.name, id: row.target, status: row.status })),
      (row) => ({ className: row.status === "ok" ? "st ok" : "st", text: t(`panel_bulk_status_${row.status}`) })));
  };
  draw();
  return new Promise((resolve) => {
    let unsubscribe = null;
    let ended = false;
    const end = (event) => {
      if (ended) return;
      state = reduceProgress(state, event);
      ended = true;
      draw();
      resolve(state);
    };
    const startRev = typeof ctx.snapshot?.rev === "number" ? ctx.snapshot.rev : null;
    const stop = dialogButton(handle, t("panel_bulk_stop"), null, async () => {
      stop.disabled = true;
      try {
        await (await unsubscribe)?.();
      } catch {
        // a closed connection ends the run on the server the same way
      }
      if (ended) return;
      if (state.bulkId === null) {
        // Accepted, but its `started` never reached the panel: the first element may have run. It is "unknown" (and
        // stays selected); the others did not run.
        state = { ...state, rows: state.rows.map((row, index) => (index === 0 ? { ...row, status: "working" } : row)) };
        end({ type: "cancelled", settled: {}, final: false });
        return;
      }
      // The server finishes the element in hand; its events after the unsubscribe do not reach the panel, so the
      // action log says how it ended.
      const inHand = state.rows.filter((row) => row.status === "working").map((row) => row.target);
      const found = await settleInHand(ctx, state.bulkId, inHand, startRev, () => ended);
      end({ type: "cancelled", ...found });
    });
    handle.buttons.replaceChildren(stop);
    const message = {
      type: COMMANDS.run,
      action,
      items: preview.eligible.map((row) => ({ target: row.entity_id, expected: row.expected })),
      confirm: preview.confirm,
      run_id: newRunId(),
      ...(preview.undo_of_bulk ? { undo_of_bulk: preview.undo_of_bulk } : {}),
      ...extra,
    };
    unsubscribe = Promise.resolve(subscribeOf(ctx)(message, (event) => {
      if (ended) return;
      if (event?.type === "done") {
        end(event);
        // The run is over: end the subscription too (the server already ended its side).
        Promise.resolve(unsubscribe).then((unsub) => unsub?.()).catch(() => {});
        return;
      }
      state = reduceProgress(state, event);
      draw();
    })).catch((failure) => {
      // Refused before it started (busy, a changed log, the limit): nothing ran; the result says why. A code
      // without a text of its own (Home Assistant's unknown_error, for example) reads as the general error.
      const code = typeof failure?.code === "string" ? failure.code : "error";
      end({ type: "done", stopped: Object.hasOwn(EN, `panel_error_${code}`) ? code : "error" });
      return null;
    });
  });
}

// The result in the same dialog: the real new score from a snapshot read after the run, every element's status,
// "Undo these" (Ignore and Disable) and Close.
async function showResult(ctx, handle, action, state, before, wording = {}) {
  const t = textOf(ctx);
  let fresh = null; // the snapshot after the run: its score for the result, its rev and score for "Undo these"
  try {
    fresh = (await ctx.call(SNAPSHOT)) ?? null;
  } catch {
    fresh = null; // the score line is left out; the page reads the snapshot itself
  }
  const after = fresh?.scores ?? null;
  handle.busy = false;
  if (handle.closed) return;
  const content = resultContent(action, state, t, before, after, wording);
  handle.heading.textContent = content.title;
  const nodes = [];
  if (content.score) nodes.push(handle.node("p", "score", content.score));
  nodes.push(listNode(handle, state.rows.map((row) => ({
    name: row.name, id: row.target, status: row.status,
    why: row.code ? skipText({ code: row.code }, t) : null,
  })), (row) => ({ className: row.status === "ok" ? "st ok" : "st", text: t(`panel_bulk_status_${row.status}`) })));
  if (content.stopped) nodes.push(handle.node("p", null, content.stopped));
  nodes.push(handle.node("p", "note", content.note));
  handle.body.replaceChildren(...nodes);
  const buttons = [];
  if (content.undo) {
    buttons.push(dialogButton(handle, content.undo, null, async () => {
      handle.close();
      // The undo starts from now, never from the snapshot before the first run (its score line, its Stop).
      let snapshot = fresh;
      if (!snapshot) {
        try {
          snapshot = (await ctx.call(SNAPSHOT)) ?? null;
        } catch {
          snapshot = null;
        }
      }
      void runBulk({ ...ctx, snapshot }, { action: "undo", undoOfBulk: state.bulkId });
    }));
  }
  const close = dialogButton(handle, t("panel_close"), "primary", () => handle.close());
  buttons.push(close);
  handle.buttons.replaceChildren(...buttons);
  close.focus?.();
  await handle.done;
}
