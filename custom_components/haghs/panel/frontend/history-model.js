// HAGHS panel history (P3, SPEC item 5): the moves list and the chart geometry from `haghs/history/list`
// (`haghs-history/1`). Pure functions, no DOM, so `node --test` covers them. The kinds, reasons and points come from
// Python; this module only words them and places them on the chart (a step line: the score holds until it moves).
import { format, pointsLabel } from "./view-model.js";
import { shortDate } from "./displays.js";
import { ERROR_CODES } from "./ws.js";

export const LIST = "haghs/history/list";
export const RANGES = Object.freeze([
  { days: 7, label: "panel_range_7d" },
  { days: 30, label: "panel_range_30d" },
  { days: 365, label: "panel_range_1y" },
]);
const DAY = 86_400_000;
const FORMULA = new Set(["cap_100", "cap_99", "floor_0"]);
// The panel's own words for the actions of the log (markers on the chart).
const ACTION_LABELS = {
  recalculate: "panel_recalculate",
  ignore: "panel_action_ignore",
  unignore: "panel_action_unignore",
  disable: "panel_action_disable",
  enable: "panel_action_enable",
  delete_entity: "panel_action_delete",
  delete_device: "panel_action_delete",
  install_update: "panel_action_install",
  start_backup: "panel_action_backup",
  options: "panel_tab_settings",
};

function time(value) {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

function points(value) {
  return value === 0 ? "0" : pointsLabel(value);
}

// One reason: "Zombies −20 → −16 (4 → 1)" (the counts when both are known and differ).
export function reasonText(reason, texts) {
  const source = format(texts, `panel_source_${reason.source}`);
  let text = format(texts, "panel_move_reason", { source, before: points(reason.before), after: points(reason.after) });
  if (typeof reason.count_before === "number" || typeof reason.count_after === "number") {
    if (reason.count_before !== reason.count_after) {
      text += ` (${format(texts, "panel_move_count", { before: reason.count_before ?? 0, after: reason.count_after ?? 0 })})`;
    }
  }
  return text;
}

// The moves, newest first: when, title by kind (a plain move names its sources), the reasons, from → to.
// The panel's actions in the range whose outcome nobody could follow and HA did not report (`unknown`: a backup
// or an update install, P7), newest first; the page draws each with P7's `resultNode` (link to HA's page).
export function unknownRows(payload, days, now, texts, locale = "en", timeZone = undefined) {
  const start = now - days * DAY;
  return (Array.isArray(payload?.actions) ? payload.actions : [])
    .filter((action) => action?.result === "unknown" && time(action.ts) !== null && time(action.ts) >= start)
    .sort((a, b) => time(b.ts) - time(a.ts))
    .map((action) => ({
      record: action,
      when: shortDate(action.ts, locale, timeZone) ?? "",
      label: format(texts, ACTION_LABELS[action.action] ?? String(action.action)),
    }));
}

export function moveRows(payload, texts, locale = "en", timeZone = undefined) {
  const moves = Array.isArray(payload?.moves) ? [...payload.moves] : [];
  moves.sort((a, b) => (time(b.t) ?? 0) - (time(a.t) ?? 0));
  return moves.map((move) => {
    const reasons = Array.isArray(move.reasons) ? move.reasons : [];
    const named = reasons.filter((reason) => !FORMULA.has(reason.source));
    const details = reasons.map((reason) => reasonText(reason, texts));
    let title;
    let note = null;
    if (move.kind === "exclusion") {
      title = format(texts, "panel_move_exclusion");
      note = format(texts, "panel_move_exclusion_note");
    } else if (move.kind === "setting") {
      title = format(texts, "panel_move_setting");
    } else if (move.kind === "restart") {
      title = format(texts, "panel_move_restart");
      note = format(texts, "panel_move_restart_note");
    } else {
      title = (named.length ? named : reasons).map((reason) => format(texts, `panel_source_${reason.source}`)).join(", ");
    }
    const restart = move.kind === "restart";
    return {
      t: move.t,
      when: shortDate(move.t, locale, timeZone) ?? "",
      kind: move.kind,
      title,
      detail: [...details, ...(note ? [note] : [])].join(" · "),
      delta: restart ? `${move.from} = ${move.to}` : `${move.from} → ${move.to}`,
      dir: move.to > move.from ? "up" : move.to < move.from ? "down" : "equal",
      faded: restart,
    };
  });
}

// The chart of one range: a step line through the points (holding each value until the next), filled below,
// markers at the moves (dashed for a rise by excluding), a dotted line per restart, ticks for the panel's actions.
// Coordinates in a viewBox of `width` × `height` (labels included).
export function chartModel(payload, days, now, texts, { width = 700, height = 170, locale = "en", timeZone } = {}) {
  const left = 30;
  const right = width - 20;
  const top = 14;
  const bottom = height - 20;
  const end = now;
  const start = now - days * DAY;
  const x = (t) => left + ((Math.min(Math.max(t, start), end) - start) / (end - start)) * (right - left);
  const pts = (Array.isArray(payload?.points) ? payload.points : [])
    .map((point) => ({ t: time(point.t), v: point.global }))
    .filter((point) => point.t !== null && typeof point.v === "number")
    .sort((a, b) => a.t - b.t);
  const moves = (Array.isArray(payload?.moves) ? payload.moves : []).filter((move) => time(move.t) !== null);
  if (pts.length === 0) return { empty: true, width, height };
  const values = [...pts.map((p) => p.v), ...moves.filter((m) => m.kind !== "restart").map((m) => m.to)];
  const low = Math.max(0, Math.floor((Math.min(...values) - 2) / 10) * 10);
  const high = 100;
  const step = high - low > 50 ? 20 : 10;
  const y = (v) => bottom - ((v - low) / (high - low)) * (bottom - top);
  let path = `M${x(pts[0].t).toFixed(1)} ${y(pts[0].v).toFixed(1)}`;
  for (const point of pts.slice(1)) path += ` H${x(point.t).toFixed(1)} V${y(point.v).toFixed(1)}`;
  path += ` H${x(end).toFixed(1)}`;
  const area = `${path} V${bottom} H${x(pts[0].t).toFixed(1)} Z`;
  const yTicks = [];
  for (let v = low; v <= high; v += step) yTicks.push({ v, y: y(v) });
  const markers = moves.filter((move) => move.kind !== "restart" && time(move.t) >= start).map((move) => ({
    x: x(time(move.t)), y: y(move.to), kind: move.kind, exclusion: move.kind === "exclusion",
  }));
  const restarts = moves.filter((move) => move.kind === "restart" && time(move.t) >= start)
    .map((move) => ({ x: x(time(move.t)), label: format(texts, "panel_history_restart") }));
  const actions = (Array.isArray(payload?.actions) ? payload.actions : [])
    .filter((action) => action.result === "ok" && time(action.ts) !== null && time(action.ts) >= start)
    .map((action) => ({
      x: x(time(action.ts)),
      label: format(texts, "panel_history_marker", {
        action: format(texts, ACTION_LABELS[action.action] ?? String(action.action)),
      }),
    }));
  const xLabels = [
    { x: left, text: shortDate(new Date(start).toISOString(), locale, timeZone, false) ?? "", anchor: "start" },
    { x: right, text: format(texts, "panel_history_today"), anchor: "end" },
  ];
  if (width > 400) {
    xLabels.splice(1, 0, {
      x: (left + right) / 2,
      text: shortDate(new Date((start + end) / 2).toISOString(), locale, timeZone, false) ?? "",
      anchor: "middle",
    });
  }
  return {
    empty: false, width, height, left, right, top, bottom, path, area, yTicks, markers, restarts, actions, xLabels,
  };
}

// What the page keeps per entry and range: the answer, the result it was read at (readKey), a running read, an
// error. Another entry starts over (30 days); the chosen range stays across redraws (`state.days`).
// While the entry reloads (or is not loaded) every range is marked: the new coordinator counts its results from 1
// again, so an equal rev afterwards is no proof that nothing moved (a reload with other options records a move).
export function historyState(state, entryId, status = "ok", error = null) {
  if (state.entryId !== entryId) {
    state.entryId = entryId;
    state.data = {};
    state.days = 30;
  }
  if (!RANGES.some((range) => range.days === state.days)) state.days = 30;
  state.data ??= {};
  if (restarting(status, error)) {
    for (const slot of Object.values(state.data)) slot.restarted = true;
  }
  return state.data[state.days] ??= { payload: null, rev: undefined, loading: false, error: null };
}

// Which result a read belongs to: the rev and the time it was computed. A new coordinator (an entry reload) counts
// its revs from 1 again, but its results have new times, so a reload is noticed even when the History page was not
// drawn during it.
export function readKey(snapshot) {
  const rev = snapshot?.rev;
  if (rev === undefined || rev === null) return undefined;
  return `${rev}@${snapshot.computed_at ?? ""}`;
}

function restarting(status, error) {
  return status === "reloading" || status === "loading" || (status === "error" && error?.code === "not_loaded");
}

// Whether to read again: never read yet, or a newer result came in since (a move may have been recorded), or the
// first result after a reload (marked by historyState; not while the entry is still reloading).
export function needsRead(slot, rev, status = "ok", error = null) {
  if (slot.loading) return false;
  if (slot.payload === null && slot.error === null) return true;
  if (rev === undefined || rev === null || restarting(status, error)) return false;
  return slot.rev !== rev || slot.restarted === true;
}

// The text key of a failed read: unknown codes (an unregistered command, a lost connection) show the general text.
export function errorKey(error) {
  const code = error?.code;
  return ERROR_CODES.includes(code) ? `panel_error_${code}` : "panel_error_error";
}
