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
import {
  ACTION_LABEL, barText, deleteContent, plural, previewContent, progressState, progressText, reduceProgress,
  resultContent, skipText, textOf,
} from "./bulk-model.js";
import { openErrorDialog } from "./dialogs.js";
import { el, icon } from "./dom.js";
import { errorText as irreversibleError } from "./irreversible-model.js";
import { removedList } from "./row-actions-irreversible.js";
import {
  groupState, limitOf, offeredActions, selectRange, selectedInOrder, toggle, toggleAll, toggleGroup,
} from "./selection.js";
import { EN } from "./texts.js";
import { isDarkColor } from "./view-model.js";
import { SNAPSHOT, refreshTimeout } from "./ws.js";

// Loaded on demand as one module: what the pages use of it is here.
export * from "./bulk-model.js";

export { offeredActions };
export const COMMANDS = Object.freeze({ preview: "haghs/action/bulk_preview", run: "haghs/action/bulk" });

// --- DOM ---------------------------------------------------------------------------------------------------------

// Styles of the page parts (the bar, the checkboxes); the page's shadow root gets them with the bar.
export const BULK_PAGE_STYLES = `
/* Above the list: select all, with the notes; at the bottom the dock: "N selected", the actions, Cancel. Both stay in
   view while the list scrolls, on every page and every width. */
.bulk-bar { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 0 12px; align-items: center;
  padding: 4px 0; border-bottom: 1px solid var(--hg-line); background: var(--primary-background-color, #fafafa); }
.bulk-bar .bulk-all-label { font-size: 14px; font-weight: 500; cursor: pointer; }
.bulk-note { flex-basis: 100%; margin: 0 0 6px; font-size: 13px; color: var(--hg-fg-2); }
.bulk-note:empty { display: none; }
.bulk-dock { position: sticky; bottom: 12px; z-index: 2; display: flex; flex-wrap: wrap; gap: 10px; align-items: center;
  margin-top: 12px; padding: 14px 16px; border: 1px solid var(--hg-line); border-radius: 20px; background: var(--hg-card);
  box-shadow: 0 8px 28px rgba(0, 0, 0, .28); }
.bulk-dock .bulk-count { font-size: 14px; font-weight: 500; }
.bulk-dock .bulk-count:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; border-radius: 6px; }
.bulk-dock .bulk-scope { color: var(--hg-fg-2); font-size: 13px; }
.bulk-acts { margin-left: auto; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.bulk-acts .btn:not(.go) { background: var(--hg-bg-2); }
.bulk-acts .btn.danger { color: var(--hg-crit); }
.bulk-acts .leave { min-height: 44px; padding: 0 12px; border: 0; border-radius: 12px; background: none; color: var(--hg-fg-2);
  font: inherit; font-size: 13px; cursor: pointer; }
.bulk-acts .leave:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; }
.bulk-check { display: inline-grid; place-items: center; width: 44px; height: 44px; flex: none; margin: 0 -4px 0 -11px;
  cursor: pointer; }
.bulk-check input { width: 22px; height: 22px; margin: 0; accent-color: var(--hg-accent); cursor: pointer; }
.bulk-check.off { cursor: not-allowed; }
.bulk-check.off input { cursor: not-allowed; opacity: .45; }
.select-toggle[aria-pressed="true"] { background: var(--hg-accent-soft); color: var(--hg-accent-fg); }
.zrow.sel, .xrow.sel { grid-template-columns: auto minmax(0, 1fr) auto; }
.group > .zrow.sel { padding-left: 0; }
.zrow.sel.on, .xrow.sel.on { background: var(--hg-accent-soft); }
/* The rows keep their buttons while selecting: a control reached with Tab scrolls clear of the bar above and the dock
   below (the dock may wrap to two lines), so the focus is never hidden under them. */
.sel :is(a, button, input, select) { scroll-margin-top: 96px; scroll-margin-bottom: 128px; }
.ghead-sel { display: flex; align-items: center; gap: 12px; }
.ghead-sel .ghead { flex: 1; min-width: 0; }
.ghead-sel .of { font-size: 13px; color: var(--hg-fg-2); white-space: nowrap; }
/* Phones: the dock stands above the bottom tab bar. */
:host(.narrow) .bulk-dock { bottom: calc(76px + env(safe-area-inset-bottom, 0px)); }
:host(.narrow) .sel :is(a, button, input, select) { scroll-margin-bottom: calc(192px + env(safe-area-inset-bottom, 0px)); }
:host(.narrow) .bulk-acts { margin-left: 0; flex: 1 1 100%; }
:host(.narrow) .bulk-acts .btn { flex: 1 1 auto; }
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
    const button = el("button", action === "delete_entity" ? "btn danger" : action === offered[0] ? "btn go" : "btn", t(ACTION_LABEL[action]));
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
  return irreversibleError({ t }, error);
}

function listNode(handle, rows, statusOf = null) {
  const list = handle.node("ul", "list");
  for (const row of rows) {
    const item = handle.node("li");
    const text = handle.node("div", "n", row.name);
    if (row.id && row.id !== row.name) text.append(handle.node("span", "id", row.id));
    if (row.why) text.append(handle.node("span", "why", row.why));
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
  // The first ignore label: HAGHS restarts with it, and the score follows then.
  const reloads = confirmed.preview.adds_ignore_label === true && state.ok > 0;
  await showResult(ctx, handle, action, state, before, { ...wording, reloads });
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
  handle.body.replaceChildren(...[removed, handle.node("p", null, content.warning), softer, ack, skipped]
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
    if (!wording.reloads) fresh = (await ctx.call(SNAPSHOT)) ?? null;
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
  if (wording.reloads) nodes.push(handle.node("p", null, t("panel_ignore_done_reload")));
  nodes.push(listNode(handle, state.rows.map((row) => ({
    name: row.name, id: row.target, status: row.status,
    why: row.code ? skipText({ code: row.code }, t) : null,
  })), (row) => ({ className: row.status === "ok" ? "st ok" : "st", text: t(`panel_bulk_status_${row.status}`) })));
  if (content.stopped) nodes.push(handle.node("p", null, content.stopped));
  if (content.note) nodes.push(handle.node("p", "note", content.note));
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
