// HAGHS panel history (P3, SPEC item 5): the moves list, the page state and the action marks from
// `haghs/history/list` (`haghs-history/1`). Pure functions, no DOM, so `node --test` covers them. The kinds, reasons and
// points come from Python; this module only words them (the chart geometry is in history-chart.js). From b5 a reason
// can name what came and went (`added`, `removed`, at most three names each with their full counts): an entry then
// says what happened ("Tuya failed", "2 new zombies: Kitchen light, Hall lamp"). A move without names (recorded before
// b5, or a source whose items were not known) keeps the general text. From b6 the line wraps, "Details" shows only
// what the line does not say (a note, the times of a short outage or a fluctuation, the words of a settings change),
// and what counted how much sits behind its own button (`shares`): inside Details, or on the line itself when
// there are no such words.
import { format } from "./view-model.js";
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
// A short outage (b5): a move that adds names and the next one that removes the same names within this time are one
// entry ("Tuya briefly failed (4 min)").
const BRIEF_GAP = 15 * 60_000;
// The sources whose reasons can carry names, each with its own words (`panel_event_<source>_…`).
const NAMED = new Set(["zombies", "integrations", "updates", "repairs", "stale"]);
// How many names a line shows before "+N more" (Python stores at most three per reason and direction).
const NAMES_SHOWN = 3;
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
  pause: "panel_action_pause",
  resume: "panel_action_resume",
  ignore_restart: "panel_action_ignore",
  count_restart: "panel_action_resume",
  options: "panel_tab_settings",
};

// Q8: the kind of a bulk run by the actions of its entries (an undo run mixes unignore and enable).
const RUN_KINDS = { ignore: "ignore", disable: "disable", unignore: "undo", enable: "undo", delete_entity: "delete" };

function time(value) {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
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

// The names of one side of a reason ("added" or "removed") with their full count, or null without valid names (a move
// recorded before b5, a source whose items were not known, or a source without words for names).
export function namesOf(reason, side) {
  if (!NAMED.has(reason?.source)) return null;
  const names = reason[side];
  const count = reason[`${side}_count`];
  if (!Array.isArray(names) || names.length === 0 || !names.every((name) => typeof name === "string")) return null;
  if (!Number.isInteger(count) || count < names.length) return null;
  // The item keys stored next to the names (entity ID, config entry ID, repair "domain/issue_id"): what a short
  // outage and a fluctuation are matched by; null for a move without them (recorded before they were stored).
  const keys = reason[`${side}_keys`];
  const keyed = Array.isArray(keys) && keys.length === names.length && keys.every((key) => typeof key === "string");
  return { names: reason.source === "repairs" ? names.map(repairName) : names, count, keys: keyed ? keys : null };
}

// A repair as Home Assistant shows one without a translated title: "domain: issue_id". The history stores the raw
// "domain/issue_id" (a domain is a slug); any other name (one stored as "domain: issue_id" before) shows as it is.
const RAW_REPAIR = /^[a-z0-9_]+\//;
export function repairName(name) {
  return RAW_REPAIR.test(name) ? name.replace("/", ": ") : name;
}

// "Kitchen light, Hall lamp, +1 more": the names, then how many more there are.
export function nameList(names, count, texts) {
  const shown = names.slice(0, NAMES_SHOWN);
  const more = count - shown.length;
  return [...shown, ...(more > 0 ? [format(texts, "panel_more", { count: more })] : [])].join(", ");
}

// The devices behind the entries without a value that came or went (v2.6, `history_devices.py`): {items, count}, or
// null for a move recorded without them.
export function devicesOf(reason, side) {
  const items = reason?.[`${side}_devices`];
  const count = reason?.[`${side}_devices_count`];
  if (reason?.source !== "zombies" || !Array.isArray(items) || items.length === 0) return null;
  if (!items.every((item) => typeof item?.name === "string" && Number.isInteger(item.count))) return null;
  return Number.isInteger(count) && count >= items.length ? { items, count } : null;
}

// What happened to them: a device that went or came back as a whole ("Kitchen tablet failed"), several of them in one
// phrase, else how many of its values ("Kitchen tablet: 3 values missing") or which one.
function deviceEvents(found, side, texts) {
  const { items, count } = found;
  const way = side === "added" ? "added" : items.every((item) => item.back) ? "back" : "removed";
  if (count > 1 && way !== "removed" && items.every((item) => item.whole)) {
    return [format(texts, `panel_event_devices_${way}`, { count, names: nameList(items.map((item) => item.name), count, texts) })];
  }
  const said = items.map((item) => {
    const own = side === "added" ? "added" : item.back ? "back" : "removed";
    if (item.whole) return format(texts, `panel_event_device_${own}`, { name: item.name });
    return format(texts, `panel_event_values_${own}_${item.count === 1 ? "one" : "other"}`, { name: item.name, count: item.count });
  });
  if (count > items.length) said.push(format(texts, "panel_more", { count: count - items.length }));
  return said;
}

// Moves recorded before v2.6 know only up to three names of what may be one tablet. Where Home Assistant still knows
// the devices of these entries, the line names them instead ("25 entries without a value, among them Kitchen tablet").
export function withDevices(payload, hass) {
  if (!Array.isArray(payload?.moves) || !hass?.entities || !hass?.devices) return payload;
  const deviceName = (key) => {
    const device = hass.devices[hass.entities[key]?.device_id];
    return device?.name_by_user || device?.name || null;
  };
  const known = (reason) => {
    let result = reason;
    for (const side of ["added", "removed"]) {
      const named = namesOf(reason, side);
      if (reason?.source !== "zombies" || devicesOf(reason, side) || !named?.keys || named.count <= named.names.length) continue;
      const among = [...new Set(named.keys.map((key, index) => deviceName(key) ?? named.names[index]))];
      result = { ...result, [`${side}_among`]: among };
    }
    return result;
  };
  return {
    ...payload,
    moves: payload.moves.map((move) => (Array.isArray(move?.reasons) ? { ...move, reasons: move.reasons.map(known) } : move)),
  };
}

// The repairs in a payload as their page in Home Assistant calls them: the history stores "domain/issue_id".
// `nameOf(domain, issueId)`: the title, or null while it is not known (the raw name stays then).
export function withRepairTitles(payload, nameOf) {
  if (!Array.isArray(payload?.moves)) return payload;
  const title = (raw) => {
    const at = RAW_REPAIR.test(raw) ? raw.indexOf("/") : -1;
    return at < 0 ? raw : nameOf(raw.slice(0, at), raw.slice(at + 1)) ?? raw;
  };
  const known = (reason) => {
    if (reason?.source !== "repairs") return reason;
    const result = { ...reason };
    for (const side of ["added", "removed"]) if (namesOf(reason, side)) result[side] = reason[side].map(title);
    return result;
  };
  return {
    ...payload,
    moves: payload.moves.map((move) => (Array.isArray(move?.reasons) ? { ...move, reasons: move.reasons.map(known) } : move)),
  };
}

// The integrations whose repairs a payload names.
export function repairDomains(payload) {
  const reasons = (Array.isArray(payload?.moves) ? payload.moves : []).flatMap((move) => causes(move));
  const names = reasons.filter((reason) => reason?.source === "repairs")
    .flatMap((reason) => ["added", "removed"].flatMap((side) => (namesOf(reason, side) ? reason[side] : [])));
  return [...new Set(names.filter((name) => RAW_REPAIR.test(name)).map((name) => name.slice(0, name.indexOf("/"))))];
}

// What happened in one reason, as words: one phrase per side with names ("Tuya failed", "Update counts now: Core
// 2026.12.3"); empty without names.
function events(reason, texts) {
  const found = [];
  for (const side of ["added", "removed"]) {
    const devices = devicesOf(reason, side);
    if (devices) {
      found.push(...deviceEvents(devices, side, texts));
      continue;
    }
    const named = namesOf(reason, side);
    if (!named) continue;
    if (reason.source === "zombies" && named.count > named.names.length) {
      found.push(format(texts, `panel_event_zombies_${side}_among`, {
        names: (reason[`${side}_among`] ?? named.names).join(", "), count: named.count,
      }));
      continue;
    }
    // Two repairs called by their integration read alike: once is enough.
    const names = reason.source === "repairs" ? [...new Set(named.names)] : named.names;
    const listed = nameList(names, named.count - (named.names.length - names.length), texts);
    found.push(format(texts, `panel_event_${reason.source}_${side}_${named.count === 1 ? "one" : "other"}`, {
      names: listed, count: named.count,
    }));
  }
  return found;
}

// The sources whose points say which way they went (b5): `panel_event_<source>_start` (from 0), `_worse`, `_better`,
// `_clear` (back to 0). For the bonus the same steps mean earned, lower, higher, lost.
const DIRECTED = new Set([
  "cpu", "ram", "io", "disk", "power", "backup", "backup_missing", "core_lag", "database", "config_bonus",
]);

// Which way a reason's points went: from 0, back to 0, or worse or better in between (lower points cost more; a
// higher bonus is better).
function step(reason) {
  if (reason.before === 0) return "start";
  if (reason.after === 0) return "clear";
  return reason.after < reason.before ? "worse" : "better";
}

// The words of one reason (b5, every line says what happened): its names; else, for a source that lists what it
// counts, how many more or fewer ("Integration failed", "3 new zombies"); else, for a measured source, which way it went ("CPU
// load high", "Backup up to date again"); else its source label. A zombie share that moved with the same count (the
// denominator changed) says so; any other source whose count stayed keeps its label.
function phrases(reason, texts) {
  const said = events(reason, texts);
  if (said.length) return said;
  const source = reason.source;
  let phrase = null;
  if (NAMED.has(source)) phrase = countPhrase(reason, texts);
  else if (DIRECTED.has(source) && numeric(reason)) phrase = format(texts, `panel_event_${source}_${step(reason)}`);
  return [phrase ?? format(texts, `panel_source_${source}`)];
}

// Both points of a reason are numbers.
function numeric(reason) {
  return typeof reason.before === "number" && typeof reason.after === "number";
}

function countOf(value) {
  return Number.isInteger(value) ? value : 0;
}

// A source that lists what it counts, without names: how many more or fewer; a zombie share that moved with the
// same count says which way. Null when neither applies.
function countPhrase(reason, texts) {
  const source = reason.source;
  const diff = countOf(reason.count_after) - countOf(reason.count_before);
  if (diff !== 0) {
    const count = Math.abs(diff);
    const way = diff > 0 ? "more" : "fewer";
    return format(texts, `panel_event_${source}_${way}_${count === 1 ? "one" : "other"}`, { count });
  }
  if (source === "zombies" && numeric(reason) && reason.after !== reason.before) {
    return format(texts, `panel_event_zombies_${reason.after < reason.before ? "worse" : "better"}`);
  }
  return null;
}

// The hardware sources averaged over the measured components (b5): a reason marked `components_changed` moved because
// that set changed; all such reasons of a move say so once, and one whose own load moved too (`load`) also says which
// way ("CPU load higher"). One marked `components_unknown` (the set is known on one side only: on the first move after
// the update to b5, or when a result carries no measured components after a point that knew them, or the other way
// round) cannot tell load from the average: it says its source label only.
const AVERAGED = new Set(["cpu", "ram", "io", "disk"]);
const LOADS = new Set(["worse", "better"]);

// The words of a move's reasons in order; the components phrase stands where the first marked reason stood.
function saidOf(reasons, texts) {
  const said = [];
  let components = false;
  for (const reason of reasons) {
    if (!AVERAGED.has(reason.source)) {
      said.push(...phrases(reason, texts));
    } else if (reason.components_changed === true) {
      if (!components) said.push(format(texts, "panel_event_components_changed"));
      components = true;
      if (LOADS.has(reason.load)) said.push(format(texts, `panel_event_${reason.source}_${reason.load}`));
    } else if (reason.components_unknown === true) {
      said.push(format(texts, `panel_source_${reason.source}`));
    } else {
      said.push(...phrases(reason, texts));
    }
  }
  // An integration with one device often has its name: "Kitchen tablet failed" once is enough.
  return [...new Set(said)];
}

// The reasons a line words: every source but the formula's caps and floor; of the two backup sources that hand over
// to each other in one move (a stale backup becomes "no backup detected", or back), only the one that took over.
function worded(reasons) {
  const named = reasons.filter((reason) => !FORMULA.has(reason?.source));
  const backups = named.filter((reason) => reason.source === "backup" || reason.source === "backup_missing");
  if (backups.length === 2) {
    const handed = backups.find((reason) => reason.after === 0);
    if (handed && backups.some((reason) => reason !== handed && reason.after !== 0)) {
      return named.filter((reason) => reason !== handed);
    }
  }
  return named;
}

// The title of a move by its kind and the note under it: a plain move says what happened (b5: with names where it has
// them, else which way each source went), joined by " · "; a move whose sources all stayed within their shown points
// (no reasons, 3-4), or one of the formula's caps and floor only, says that the score changed (the caps and floor are
// never a line of their own: `shareRows` counts them in). A rise by excluding says so, then what came and went.
// `parts` are the phrases of the title (b6: what the details leave out, so no text shows twice).
export function moveTitle(move, texts) {
  const { parts, note } = titleParts(move, texts);
  return { title: parts.join(" · "), note, parts };
}

function titleParts(move, texts) {
  const reasons = causes(move);
  // A swap of names (its own field) rides along at the end of the line; it never explains the move.
  const swapped = swapWords([move], texts);
  const named = worded(reasons);
  if (move?.kind === "exclusion") {
    // The move cannot tell which of the zombies or updates that went were excluded and which came back by themselves
    // in the same cycle: the line says it is a rise by excluding, then what came and went in its own words.
    return {
      parts: [format(texts, "panel_move_exclusion"), ...saidOf(named, texts), ...swapped],
      note: format(texts, "panel_move_exclusion_note"),
    };
  }
  if (move?.kind === "setting") return { parts: [format(texts, "panel_move_setting"), ...swapped], note: null };
  const untitled = [format(texts, "panel_move_untitled"), ...swapped];
  if (reasons.length === 0) return { parts: untitled, note: format(texts, "panel_move_untitled_note") };
  if (named.length === 0) return { parts: untitled, note: null };
  return { parts: [...saidOf(named, texts), ...swapped], note: null };
}

// A b5 swap: a named source whose points and count stayed while its items changed (one zombie went, another came),
// with an `added` or `removed` list (the rule of `history.is_swap`). It is stored in the move's own `swaps` field,
// never among its reasons, so it never counts as a source of the move (title, grouping, pairing).
function isSwap(reason) {
  return NAMED.has(reason?.source) && typeof reason.before === "number" && reason.before === reason.after
    && (reason.count_before ?? null) === (reason.count_after ?? null) && ("added" in reason || "removed" in reason);
}

// The reasons that explain a move.
function causes(move) {
  return Array.isArray(move?.reasons) ? move.reasons : [];
}

// The swaps a move carries (b5): the well-formed entries of its `swaps` field.
function swapsOf(move) {
  return Array.isArray(move?.swaps) ? move.swaps.filter(isSwap) : [];
}

// The swaps of moves (oldest first) in their words, each wording once and none that a reason of these moves says: since
// v2.6.1 an integration whose missing entities already cost the points comes along without points of its own, and
// "Kitchen tablet failed" once is enough.
function swapWords(moves, texts) {
  const said = new Set(moves.flatMap((move) => saidOf(worded(causes(move)), texts)));
  const swapped = moves.flatMap((move) => swapsOf(move).flatMap((reason) => events(reason, texts)));
  return [...new Set(swapped)].filter((phrase) => !said.has(phrase));
}

// What a move says in words (b6): what happened, as a plain move's line does (names where it has them, else which way
// each source went), then each swap by its names; no points. `line` are the phrases its entry's line already shows:
// those are left out, so the details never repeat the line.
function wordsOf(move, texts, line = []) {
  const said = [...saidOf(worded(causes(move)), texts), ...swapWords([move], texts)];
  return said.filter((phrase) => !line.includes(phrase));
}

// The part of the score a source belongs to, as its share in the global score (scoring.py: 40 and 60 percent).
const HARDWARE = new Set(["cpu", "ram", "io", "disk", "power"]);

// So far apart the sources and the change can be by rounding alone (both parts and the score are whole numbers).
const ROUNDING = 1.5;

// Whole numbers that add up to `total`, each next to its exact value (largest remainder, as causes.py splits the bill).
function wholes(exact, total) {
  const result = exact.map(Math.floor);
  const order = exact.map((_, index) => index)
    .sort((a, b) => (exact[b] - result[b]) - (exact[a] - result[a]) || a - b);
  const left = total - result.reduce((sum, value) => sum + value, 0);
  const given = Math.min(Math.max(left, 0), order.length);
  for (const index of order.slice(0, given)) result[index] += 1;
  // The parts of the score are rounded on their own: a point beyond that goes to what counted most.
  const most = exact.reduce((best, value, index) => (Math.abs(value) > Math.abs(exact[best]) ? index : best), 0);
  result[most] += left - given;
  return result;
}

// What counted how much (v2.6): one line per source of a move in points of the score, always adding up to the change.
// What the limits of the formula held back or gave is a line of its own. Empty where the entry has one cause only: its
// line and the number at its end say it all.
export function shareRows(move, texts) {
  const total = Math.round(move.to - move.from);
  const found = causes(move).filter((reason) => !FORMULA.has(reason?.source) && numeric(reason) && reason.after !== reason.before);
  if (found.length < 2) return [];
  const exact = found.map((reason) => (reason.after - reason.before) * (HARDWARE.has(reason.source) ? 0.4 : 0.6));
  const sum = exact.reduce((all, value) => all + value, 0);
  const own = Math.abs(sum - total) < ROUNDING ? total : Math.round(sum);
  const rows = wholes(exact, own).map((points, index) => ({
    title: (NAMED.has(found[index].source) ? countPhrase(found[index], texts) : null) ?? saidOf([found[index]], texts).join(", "),
    points,
  }));
  if (own !== total) rows.push({ title: format(texts, "panel_history_calc_limit"), points: total - own });
  return rows;
}

// The sources a plain move names (as its title does), sorted; null for any other kind or a move without reasons.
function sourcesOf(move) {
  if (move?.kind !== "move") return null;
  const reasons = causes(move);
  const named = reasons.filter((reason) => !FORMULA.has(reason.source));
  const sources = [...new Set((named.length ? named : reasons).map((reason) => reason.source))]
    .sort((a, b) => a.localeCompare(b));
  return sources.length ? sources.join("|") : null;
}

// The named changes of a plain move, one per source and side ("integrations|added|Tuya|1"), sorted; null when any of
// its sources (other than the formula's) has no names, or it is no plain move.
function changesOf(move, side) {
  if (move?.kind !== "move") return null;
  const reasons = causes(move).filter((reason) => !FORMULA.has(reason?.source));
  if (reasons.length === 0) return null;
  const changes = [];
  for (const reason of reasons) {
    const other = side === "added" ? "removed" : "added";
    const named = namesOf(reason, side);
    // Every name must be known (at most three are stored): two sets that only share their first names never pair.
    if (!named || other in reason || named.count > named.names.length) return null;
    changes.push({ source: reason.source, names: named.names, keys: named.keys, count: named.count });
  }
  return changes.sort((a, b) => a.source.localeCompare(b.source));
}

// The order sort() uses without a compare function (UTF-16 code units), written out: these lists are only compared,
// so any fixed order works, and this one keeps the order of earlier versions.
function byCodeUnit(a, b) {
  const left = String(a);
  const right = String(b);
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

// The same changes: by item key when both sides carry keys (two entries titled "Home" are two items), else by name
// (moves recorded before the keys were stored).
function sameChanges(a, b) {
  const field = [...a, ...b].every((change) => change.keys) ? "keys" : "names";
  const shape = (changes) => JSON.stringify(changes.map((change) => [change.source, [...change[field]].sort(byCodeUnit), change.count]));
  return shape(a) === shape(b);
}

// The sources a short outage may pair: their items count from the moment they fail and stop counting when they come
// back (a failed integration entry, an open repair), so the minutes between the two moves are how long it lasted. A
// zombie counts only after its grace, a stale entity after its threshold and an update after its grace days, but each
// stops counting at once: the minutes between their moves would say less than the outage took.
const BRIEF_SOURCES = new Set(["integrations", "repairs"]);

// A short outage (b5): the older move only adds names, the newer one only removes the same names (same sources and
// counts) within BRIEF_GAP, every source one of BRIEF_SOURCES.
function briefPair(older, newer) {
  const gap = time(newer.t) - time(older.t);
  if (time(newer.t) === null || time(older.t) === null || gap < 0 || gap > BRIEF_GAP) return false;
  const came = changesOf(older, "added");
  const went = changesOf(newer, "removed");
  return came !== null && went !== null && came.every((change) => BRIEF_SOURCES.has(change.source))
    && sameChanges(came, went);
}

// The moves newest first, a fluctuation as one group of its moves (newest first): at least FLUCTUATION_MIN plain moves
// in a row with the same sources, each within FLUCTUATION_GAP of the next. Two such moves that are a short outage (b5,
// `briefPair`) are one group too (`brief`). Any other move is a group of one.
function groupMoves(moves) {
  const sorted = Array.isArray(moves) ? [...moves] : [];
  sorted.sort((a, b) => (time(b.t) ?? 0) - (time(a.t) ?? 0));
  const groups = [];
  let run = [];
  const close = () => {
    if (run.length >= FLUCTUATION_MIN) groups.push(run);
    else if (run.length === 2 && briefPair(run[1], run[0])) groups.push(Object.assign(run, { brief: true }));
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

// The list entry of a group: a fluctuation's, a short outage's (named after its first move), or the move's own.
function groupKey(group) {
  if (group.length >= FLUCTUATION_MIN) return fluctuationKey(group);
  if (group.brief) return `brief:${moveKey(group.at(-1))}`;
  return moveKey(group[0]);
}

function isEntry(group) {
  return group[0]?.kind !== "restart";
}

// The list's entries, newest first: each with its key and the time it is listed at (a fluctuation or a short outage at
// its first move).
export function entryTimes(moves) {
  return groupMoves(moves).filter(isEntry).map((group) => ({ key: groupKey(group), t: time(group.at(-1).t) }));
}

// Which list entry the point of a move jumps to when the move is part of a fluctuation or a short outage (move key ->
// entry key).
export function entryKeys(moves) {
  const keys = new Map();
  for (const group of groupMoves(moves)) {
    if (group.length < 2) continue;
    const key = groupKey(group);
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

// What an entry shows at its end ("+3", "−6"; nothing where the score came out the same) and the score after it.
function change(from, to) {
  const diff = Math.round(to - from);
  const delta = diff === 0 ? "" : diff > 0 ? `+${diff}` : `−${-diff}`;
  return { delta, score: to };
}

// The sources of a plain move by their labels ("CPU, Integrations"): what a fluctuation without names is named after.
function sourceTitle(move, texts) {
  const reasons = causes(move);
  const named = reasons.filter((reason) => !FORMULA.has(reason.source));
  return (named.length ? named : reasons).map((reason) => format(texts, `panel_source_${reason.source}`)).join(", ");
}

// Minutes between two moves, at least 1 ("briefly failed (1 min)").
function minutes(from, to) {
  return Math.max(1, Math.round((time(to) - time(from)) / 60_000));
}

// How long a fluctuation lasted: minutes up to 90, then hours up to 48, then days ("21 min", "7 h", "3 days").
function duration(from, to, texts) {
  const count = minutes(from, to);
  if (count <= 90) return format(texts, "panel_duration_minutes", { count });
  if (count <= 48 * 60) return format(texts, "panel_duration_hours", { count: Math.round(count / 60) });
  return format(texts, "panel_duration_days", { count: Math.round(count / 1440) });
}

// The names a fluctuation is named after: the same names in every move (what came and went again and again), all of
// them known (at most three stored per reason); none otherwise, so neither a part is named as the whole (a move before
// b5 in the group) nor different things are said to fluctuate (three zombies that came one after another).
function groupNames(group) {
  const sideOf = (reason, side) => {
    const devices = devicesOf(reason, side);
    if (!devices) return namesOf(reason, side);
    const names = devices.items.map((item) => item.name);
    return { names, count: devices.count, keys: names.map((name) => `device ${name}`) };
  };
  const sidesOf = (reason) => ["added", "removed"].map((side) => sideOf(reason, side)).filter(Boolean);
  const named = (move) => causes(move).filter((reason) => !FORMULA.has(reason?.source));
  // By item key when every move carries keys (two entries titled "Home" are two items), else by name.
  const byKey = group.every((move) => named(move).every((reason) => sidesOf(reason).every((side) => side.keys)));
  const shown = new Map();
  let shared = null;
  for (const move of group) {
    const items = new Set();
    for (const reason of named(move)) {
      const sides = sidesOf(reason);
      if (sides.length === 0 || sides.some((side) => side.count > side.names.length)) return { names: [], count: 0 };
      for (const side of sides) {
        side.names.forEach((name, index) => {
          const item = `${reason.source}\u0000${byKey ? side.keys[index] : name}`;
          items.add(item);
          shown.set(item, name);
        });
      }
    }
    const key = [...items].sort(byCodeUnit).join("\u0001");
    if (shared !== null && key !== shared) return { names: [], count: 0 };
    shared = key;
  }
  const items = shared ? shared.split("\u0001") : [];
  // By key each item once (two items may read alike); by name each display name once (two sources may show it).
  const names = byKey ? items.map((item) => shown.get(item)) : [...new Set(items.map((item) => shown.get(item)))];
  names.sort((a, b) => a.localeCompare(b));
  return { names, count: names.length };
}

// One entry for a fluctuation: "Tuya fluctuating, 6× in 21 min" (b5: its names when every move has them, else its
// source labels, "CPU fluctuating, 24× in 15 min"), from the first move's score to the last one's, listed at its first
// move; its times under the details.
function fluctuationRow(group, texts, locale, timeZone) {
  const newest = group[0];
  const oldest = group.at(-1);
  const named = groupNames(group);
  const name = named.names.length ? nameList(named.names, named.count, texts) : sourceTitle(newest, texts);
  const first = clock(oldest.t, locale, timeZone);
  const last = clock(newest.t, locale, timeZone);
  // `sources`, `first` and `last` are the b4 placeholders: an older cached text still reads in full.
  const title = format(texts, "panel_move_fluctuating", {
    name, count: group.length, duration: duration(oldest.t, newest.t, texts), sources: name, first, last,
  });
  const times = format(texts, "panel_move_fluctuating_times", { first, last });
  // A swap one of its moves carries rides along at the end of the line (b6: and only there, never twice).
  return {
    key: fluctuationKey(group),
    keys: group.map(moveKey),
    t: oldest.t,
    when: shortDate(oldest.t, locale, timeZone) ?? "",
    kind: "move",
    title: [title, ...swappedOf(group, texts)].join(" · "),
    detail: times,
    shares: [],
    ...change(oldest.from, newest.to),
    dir: direction(oldest.from, newest.to),
    count: group.length,
  };
}

// The moves of a group (stored newest first) from the oldest on.
function oldestFirst(group) {
  return [...group].reverse();
}

// The swaps the moves of a group carry, in their words, oldest first and each wording once: they ride along at the
// end of the group's line (b5), as at the end of one move's line (moveTitle); they never explain the group.
function swappedOf(group, texts) {
  return swapWords(oldestFirst(group), texts);
}

// One entry for a short outage (b5): "Tuya briefly failed (4 min)", from the score before the drop to the score after
// the return, listed at the drop; its details give both moves in words with their times ("10:00 Tuya failed · 10:04
// Tuya back"; a swap only on the line).
function briefRow(group, texts, locale, timeZone) {
  const [newer, older] = group;
  const swapped = swappedOf(group, texts);
  const title = [...changesOf(older, "added").map((change) => format(texts, `panel_event_${change.source}_brief`, {
    names: nameList(change.names, change.count, texts), minutes: minutes(older.t, newer.t),
  })), ...swapped].join(" · ");
  const timed = (of) => [older, newer].map((move) => `${clock(move.t, locale, timeZone)} ${
    of(move, texts, swapped).join(" · ")}`).join(" · ");
  return {
    key: groupKey(group),
    keys: group.map(moveKey),
    t: older.t,
    when: shortDate(older.t, locale, timeZone) ?? "",
    kind: "move",
    title,
    detail: timed(wordsOf),
    shares: [],
    ...change(older.from, newer.to),
    dir: direction(older.from, newer.to),
    count: 2,
  };
}

// The moves, newest first: when, title by kind (a plain move says what happened or names its sources), what "Details"
// says beyond the line (`detail`, b6: notes, times and words the line does not show, no points; empty when the line
// says it all), what counted how much (`shares`), from → to; a
// fluctuation (b4) and a short outage (b5) are one entry each.
// Restarts are no entries: they moved nothing, and the chart shows them as lines.
export function moveRows(payload, texts, locale = "en", timeZone = undefined) {
  return groupMoves(payload?.moves).filter(isEntry).map((group) => {
    if (group.length >= FLUCTUATION_MIN) return fluctuationRow(group, texts, locale, timeZone);
    if (group.brief) return briefRow(group, texts, locale, timeZone);
    const [move] = group;
    const { title, note, parts } = moveTitle(move, texts);
    const words = wordsOf(move, texts, parts);
    return {
      key: moveKey(move),
      t: move.t,
      when: shortDate(move.t, locale, timeZone) ?? "",
      kind: move.kind,
      title,
      detail: [...words, ...(note ? [note] : [])].join(" · "),
      shares: shareRows(move, texts),
      ...change(move.from, move.to),
      dir: direction(move.from, move.to),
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

// v2.6: the history in one sentence ("12 points less in the last 30 days"): the score the range starts with (its first
// point, or the last one before it) against the latest one. Null without two points to compare.
export function trend(payload, days, now, texts) {
  const points = (Array.isArray(payload?.points) ? payload.points : [])
    .map((point) => ({ at: time(point?.t), score: point?.global }))
    .filter((point) => point.at !== null && typeof point.score === "number")
    .sort((a, b) => a.at - b.at);
  if (points.length < 2) return null;
  const from = now - days * 86_400_000;
  const first = points.filter((point) => point.at <= from).at(-1) ?? points[0];
  const diff = points.at(-1).score - first.score;
  const range = days === 1 ? format(texts, "panel_trend_day")
    : days >= 365 ? format(texts, "panel_trend_year") : format(texts, "panel_trend_days", { count: days });
  if (diff === 0) return format(texts, "panel_trend_same", { range });
  const count = Math.abs(diff);
  return format(texts, `panel_trend_${diff > 0 ? "up" : "down"}_${count === 1 ? "one" : "other"}`, { count, range });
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
    state.openDetails = new Set();
    state.openCalc = new Set();
  }
  // The entries whose "Details" are open (b5), and those whose "What counted how much?" is open (b6), kept across
  // redraws.
  state.openDetails ??= new Set();
  state.openCalc ??= new Set();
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
