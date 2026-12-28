// What happened in one move of the history, in words: names where the move has them, else which way each source went.
// Pure functions, no DOM.
import { SOURCES } from "./sources.js";
import { FORMULA, format, sourcesWith } from "./view-model.js";

// The sources whose reasons can carry names, each with its own words (`panel_event_<source>_…`).
export const NAMED = sourcesWith("named");
// How many names a line shows before "+N more" (Python stores at most three per reason and direction).
const NAMES_SHOWN = 3;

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
const DIRECTED = new Set(SOURCES.filter((source) => !source.named).map((source) => source.name));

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
export function numeric(reason) {
  return typeof reason.before === "number" && typeof reason.after === "number";
}

function countOf(value) {
  return Number.isInteger(value) ? value : 0;
}

// A source that lists what it counts, without names: how many more or fewer; a zombie share that moved with the
// same count says which way. Null when neither applies.
export function countPhrase(reason, texts) {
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
const AVERAGED = sourcesWith("averaged");
const LOADS = new Set(["worse", "better"]);

// The words of a move's reasons in order; the components phrase stands where the first marked reason stood.
export function saidOf(reasons, texts) {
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
export function causes(move) {
  return Array.isArray(move?.reasons) ? move.reasons : [];
}

// The swaps a move carries (b5): the well-formed entries of its `swaps` field.
function swapsOf(move) {
  return Array.isArray(move?.swaps) ? move.swaps.filter(isSwap) : [];
}

// The swaps of moves (oldest first) in their words, each wording once and none that a reason of these moves says: since
// v2.6.1 an integration whose missing entities already cost the points comes along without points of its own, and
// "Kitchen tablet failed" once is enough.
export function swapWords(moves, texts) {
  const said = new Set(moves.flatMap((move) => saidOf(worded(causes(move)), texts)));
  const swapped = moves.flatMap((move) => swapsOf(move).flatMap((reason) => events(reason, texts)));
  return [...new Set(swapped)].filter((phrase) => !said.has(phrase));
}

// What a move says in words (b6): what happened, as a plain move's line does (names where it has them, else which way
// each source went), then each swap by its names; no points. `line` are the phrases its entry's line already shows:
// those are left out, so the details never repeat the line.
export function wordsOf(move, texts, line = []) {
  const said = [...saidOf(worded(causes(move)), texts), ...swapWords([move], texts)];
  return said.filter((phrase) => !line.includes(phrase));
}
