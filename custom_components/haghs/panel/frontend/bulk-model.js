// What a bulk run says before, while and after it runs. Pure functions, no DOM.
import { errorText as irreversibleError } from "./irreversible-model.js";
import { whyLines } from "./row-actions-irreversible.js";
import { gainLine } from "./row-actions.js";
import { DELETE_LIMIT } from "./selection.js";
import { EN } from "./texts.js";
import { format } from "./view-model.js";

// The zombie reasons in the fixed ranking order (const.ZOMBIE_REASONS).
export const REASON_ORDER = Object.freeze(["config_entry_missing", "integration_not_loaded", "not_provided", "unavailable"]);
const CONFIRM_KEYS = { ignore: "panel_bulk_confirm_ignore", disable: "panel_bulk_confirm_disable", undo: "panel_bulk_confirm_undo" };
export const ACTION_LABEL = {
  ignore: "panel_action_ignore", disable: "panel_action_disable", delete_entity: "panel_bulk_action_delete",
  undo: "panel_bulk_action_undo",
};

export function textOf(ctx) {
  if (typeof ctx?.t === "function") return ctx.t;
  if (typeof ctx?.texts === "function") return ctx.texts;
  return (key, values) => format(EN, key, values);
}

export function plural(t, base, count, values = {}) {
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
    score: after && before ? t(after.global === before.global ? "panel_bulk_score_same" : "panel_bulk_score_now", {
      score: after.global, before: before.global,
    }) : null,
    stopped,
    note: remainingTargets(state).length ? t("panel_bulk_result_note") : null,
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
