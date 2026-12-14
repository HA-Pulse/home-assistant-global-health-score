// HAGHS panel history (P3, SPEC item 5): the moves list, the page state and the action marks from
// `haghs/history/list` (`haghs-history/1`). Pure functions, no DOM, so `node --test` covers them. The kinds, reasons and
// points come from Python; this module only words them (the chart geometry is in history-chart.js).
import { format, pointsLabel } from "./view-model.js";
import { shortDate } from "./displays.js";
import { ERROR_CODES } from "./ws.js";

export const LIST = "haghs/history/list";
export const RANGES = Object.freeze([
  { days: 7, label: "panel_range_7d" },
  { days: 30, label: "panel_range_30d" },
  { days: 365, label: "panel_range_1y" },
]);
// The page's views (Q5): 24 hours, 7 days, 30 days and a year. `read` is the range the command answers for (it
// knows 7, 30 and 365 days): the 24-hour view reads the week and shows its last day.
export const VIEWS = Object.freeze([
  { days: 1, read: 7, label: "panel_range_24h" },
  ...RANGES.map((range) => ({ ...range, read: range.days })),
]);

export function readDays(days) {
  return VIEWS.find((view) => view.days === days)?.read ?? 30;
}
const DAY = 86_400_000;
const FORMULA = new Set(["cap_100", "cap_99", "floor_0"]);
// A fluctuation (b4): at least this many plain moves in a row with the same sources, each this close to the next.
const FLUCTUATION_MIN = 3;
const FLUCTUATION_GAP = 15 * 60_000;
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

// Q8: the kind of a bulk run by the actions of its entries (an undo run mixes unignore and enable).
const RUN_KINDS = { ignore: "ignore", disable: "disable", unignore: "undo", enable: "undo", delete_entity: "delete" };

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

// Which list entry a point of the chart jumps to: the same move gives the same key in the list and the chart.
export function moveKey(move) {
  return `${move?.t}|${move?.kind}|${move?.from}|${move?.to}`;
}

// The title of a move by its kind and the note under it; a plain move names its sources, and one whose sources all
// stayed within their shown points (no reasons, 3-4) says that the score changed.
export function moveTitle(move, texts) {
  const reasons = Array.isArray(move?.reasons) ? move.reasons : [];
  const named = reasons.filter((reason) => !FORMULA.has(reason.source));
  if (move?.kind === "exclusion") {
    return { title: format(texts, "panel_move_exclusion"), note: format(texts, "panel_move_exclusion_note") };
  }
  if (move?.kind === "setting") return { title: format(texts, "panel_move_setting"), note: null };
  if (move?.kind === "restart") {
    return { title: format(texts, "panel_move_restart"), note: format(texts, "panel_move_restart_note") };
  }
  if (reasons.length === 0) {
    return { title: format(texts, "panel_move_untitled"), note: format(texts, "panel_move_untitled_note") };
  }
  const title = (named.length ? named : reasons).map((reason) => format(texts, `panel_source_${reason.source}`));
  return { title: title.join(", "), note: null };
}

// The sources a plain move names (as its title does), sorted; null for any other kind or a move without reasons.
function sourcesOf(move) {
  if (move?.kind !== "move") return null;
  const reasons = Array.isArray(move.reasons) ? move.reasons : [];
  const named = reasons.filter((reason) => !FORMULA.has(reason.source));
  const sources = [...new Set((named.length ? named : reasons).map((reason) => reason.source))]
    .sort((a, b) => a.localeCompare(b));
  return sources.length ? sources.join("|") : null;
}

// The moves newest first, a fluctuation as one group of its moves (newest first): at least FLUCTUATION_MIN plain moves
// in a row with the same sources, each within FLUCTUATION_GAP of the next. Any other move is a group of one.
function groupMoves(moves) {
  const sorted = Array.isArray(moves) ? [...moves] : [];
  sorted.sort((a, b) => (time(b.t) ?? 0) - (time(a.t) ?? 0));
  const groups = [];
  let run = [];
  const close = () => {
    if (run.length >= FLUCTUATION_MIN) groups.push(run);
    else groups.push(...run.map((move) => [move]));
    run = [];
  };
  for (const move of sorted) {
    const sources = sourcesOf(move);
    const previous = run.at(-1);
    const joins = previous !== undefined && sources !== null && sources === sourcesOf(previous)
      && time(previous.t) !== null && time(move.t) !== null && time(previous.t) - time(move.t) <= FLUCTUATION_GAP;
    if (!joins) close();
    run.push(move);
  }
  close();
  return groups;
}

// The list entry of a fluctuation, named after its oldest move.
function fluctuationKey(group) {
  return `fluct:${moveKey(group.at(-1))}`;
}

// The list's entries, newest first: each with its key and the time it is listed at (a fluctuation at its first move).
export function entryTimes(moves) {
  return groupMoves(moves).map((group) => ({
    key: group.length >= FLUCTUATION_MIN ? fluctuationKey(group) : moveKey(group[0]),
    t: time(group.at(-1).t),
  }));
}

// Which list entry the point of a move jumps to when the move is part of a fluctuation (move key -> entry key).
export function entryKeys(moves) {
  const keys = new Map();
  for (const group of groupMoves(moves)) {
    if (group.length < FLUCTUATION_MIN) continue;
    const key = fluctuationKey(group);
    for (const move of group) keys.set(moveKey(move), key);
  }
  return keys;
}

// One formatter per locale, time zone and options (the chart's dates and the list's clock times): building one is
// costly, a year view needs thousands of dates. An unknown time zone falls back to the browser's, said once per zone.
const FORMATTERS = new Map();
// The time zones already reported as unknown: one warning per zone, not per date.
const WARNED_ZONES = new Set();

export function formatter(locale, timeZone, options) {
  const cacheKey = `${locale || "en"}|${timeZone ?? ""}|${JSON.stringify(options)}`;
  let found = FORMATTERS.get(cacheKey);
  if (found) return found;
  for (const zone of [timeZone, undefined]) {
    try {
      found = new Intl.DateTimeFormat(locale || "en", { ...options, timeZone: zone });
      break;
    } catch {
      // an unknown time zone or locale: the browser's, said once per zone
      if (zone !== undefined && !WARNED_ZONES.has(zone)) {
        WARNED_ZONES.add(zone);
        console.warn(`HAGHS history: unknown time zone "${zone}", the browser's time zone is used`);
      }
    }
  }
  found ??= new Intl.DateTimeFormat("en", options);
  FORMATTERS.set(cacheKey, found);
  return found;
}

function clock(value, locale, timeZone) {
  return formatter(locale, timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}

// Which way the score went from `from` to `to`.
function direction(from, to) {
  if (to > from) return "up";
  if (to < from) return "down";
  return "equal";
}

// One entry for a fluctuation: "Integrations fluctuating, 24× between 00:29 and 00:44", from the first move's score to
// the last one's, listed at its first move.
function fluctuationRow(group, texts, locale, timeZone) {
  const newest = group[0];
  const oldest = group.at(-1);
  return {
    key: fluctuationKey(group),
    keys: group.map(moveKey),
    t: oldest.t,
    when: shortDate(oldest.t, locale, timeZone) ?? "",
    kind: "move",
    title: format(texts, "panel_move_fluctuating", {
      sources: moveTitle(newest, texts).title,
      count: group.length,
      first: clock(oldest.t, locale, timeZone),
      last: clock(newest.t, locale, timeZone),
    }),
    detail: "",
    delta: `${oldest.from} → ${newest.to}`,
    dir: direction(oldest.from, newest.to),
    faded: false,
    count: group.length,
  };
}

// The moves, newest first: when, title by kind (a plain move names its sources), the reasons, from → to; a
// fluctuation (b4) is one entry.
export function moveRows(payload, texts, locale = "en", timeZone = undefined) {
  return groupMoves(payload?.moves).map((group) => {
    if (group.length >= FLUCTUATION_MIN) return fluctuationRow(group, texts, locale, timeZone);
    const [move] = group;
    const reasons = Array.isArray(move.reasons) ? move.reasons : [];
    const details = reasons.map((reason) => reasonText(reason, texts));
    const { title, note } = moveTitle(move, texts);
    const restart = move.kind === "restart";
    return {
      key: moveKey(move),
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

// The ticks of the panel's actions: one per single action, one per bulk run (its entries share a `bulk_id`: "Disabled
// 4 zombies · Dec 12, 14:02", at its first entry), in the order of the log.
export function actionMarks(actions, texts, locale = "en", timeZone = undefined) {
  const marks = [];
  const runs = new Map();
  for (const action of actions) {
    const kind = RUN_KINDS[action.action];
    if (typeof action.bulk_id === "string" && action.bulk_id && kind) {
      const run = runs.get(action.bulk_id);
      if (run) {
        run.count += 1;
        continue;
      }
      const mark = { ts: action.ts, kind, count: 1 };
      runs.set(action.bulk_id, mark);
      marks.push(mark);
      continue;
    }
    marks.push({
      ts: action.ts,
      label: format(texts, "panel_history_marker", {
        action: format(texts, ACTION_LABELS[action.action] ?? String(action.action)),
      }),
    });
  }
  for (const mark of runs.values()) {
    mark.label = format(texts, `panel_history_bulk_${mark.kind}_${mark.count === 1 ? "one" : "other"}`, {
      count: mark.count, time: shortDate(mark.ts, locale, timeZone) ?? "",
    });
  }
  return marks.map(({ ts, label }) => ({ ts, label }));
}

// What the page keeps per entry and range read: the answer, the result it was read at (readKey), a running read, an
// error. Another entry starts over (30 days); the chosen range stays across redraws (`state.days`).
// While the entry reloads (or is not loaded) every range is marked: the new coordinator counts its results from 1
// again, so an equal rev afterwards is no proof that nothing moved (a reload with other options records a move).
export function historyState(state, entryId, status = "ok", error = null) {
  if (state.entryId !== entryId) {
    state.entryId = entryId;
    state.data = {};
    state.days = 30;
  }
  if (!VIEWS.some((view) => view.days === state.days)) state.days = 30;
  state.data ??= {};
  if (restarting(status, error)) {
    for (const slot of Object.values(state.data)) slot.restarted = true;
  }
  // One slot per range read: the 24-hour view shares the week's answer.
  return state.data[readDays(state.days)] ??= { payload: null, rev: undefined, loading: false, error: null };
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
