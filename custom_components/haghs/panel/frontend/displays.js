// HAGHS panel displays (P3): what the overview's "What helps most" and "Coverage", the Zombies page and the
// Excluded page show, from the snapshot (`haghs-snapshot/1`). Pure functions, no DOM, so `node --test` covers them.
// Python decides, the panel draws: every gain, group, exclusion and coverage status comes from the snapshot; this
// module only picks words, orders as sent and pages long lists.
import { integrationName } from "./integration-names.js";
import { filterRows, normalizeQuery } from "./list-filter.js";
import { format } from "./view-model.js";
import {
  GROUP_ORDERS, SORT_ORDERS, groupOrderLabelKey, orderGroups, sortLabelKey, sortZombies, validGroupOrder, validSort,
} from "./zombie-sort.js";

export const PAGE_SIZE = 100;
const HARDWARE_CHECKS = ["cpu", "ram", "io", "disk"];

// The integration groups in the order the page shows them: Python's count (largest first), then the name shown
// (HA's title, else the domain; Python sorts ties by domain, which no longer matches the headings), the group
// without an integration last among its equals. Only the order of equal counts can change.
export function integrationGroupOrder(groups, titles = {}, locale = undefined) {
  const list = Array.isArray(groups) ? groups : [];
  const shown = (group) => String(integrationName(titles, group.key) ?? "");
  return list
    .map((group, index) => ({ group, index }))
    .sort((a, b) => {
      const countA = typeof a.group.count === "number" ? a.group.count : 0;
      const countB = typeof b.group.count === "number" ? b.group.count : 0;
      if (countA !== countB) return countB - countA;
      const noneA = !a.group.key;
      const noneB = !b.group.key;
      if (noneA !== noneB) return noneA ? 1 : -1;
      const byName = shown(a.group).localeCompare(shown(b.group), locale, { sensitivity: "base" });
      return byName || a.index - b.index;
    })
    .map((item) => item.group);
}

// --- Coverage (SPEC item 7) --------------------------------------------------------------------------------------

const DETAIL_KEYS = {
  psi: "panel_coverage_detail_psi",
  sensor: "panel_coverage_detail_sensor",
  "sd-card": "panel_coverage_detail_sd_card",
  ssd: "panel_coverage_detail_ssd",
  emmc: "panel_coverage_detail_emmc",
};
const BACKUP_KEYS = {
  both: "panel_coverage_detail_backup_both",
  addon: "panel_coverage_detail_backup_addon",
  core: "panel_coverage_detail_backup_core",
  external: "panel_coverage_detail_backup_external",
  none: "panel_coverage_detail_backup_none",
};
const DATABASE_KEYS = { sensor: "panel_coverage_detail_db_sensor", auto: "panel_coverage_detail_db_auto" };
const DOT = { measured: "ok", not_measured: "no", off: "no", deferred: "no", failed: "fail" };

export function checkLabel(texts, check) {
  const own = `panel_check_${check}`;
  return Object.hasOwn(texts, own) ? texts[own] : format(texts, `panel_source_${check}`);
}

function reasonText(texts, tile) {
  const key = tile.reason_key ? `panel_coverage_reason_${tile.reason_key}` : null;
  return key && Object.hasOwn(texts, key) ? texts[key] : null;
}

function measuredDetail(texts, tile) {
  const detail = tile.detail;
  if (tile.check === "zombies" && typeof detail === "number") {
    return format(texts, `panel_entities_${detail === 1 ? "one" : "other"}`, { count: detail });
  }
  if (tile.check === "stale" && typeof detail === "number") {
    return format(texts, "panel_coverage_detail_hours", { hours: detail });
  }
  if (tile.check === "backup" && BACKUP_KEYS[detail]) return format(texts, BACKUP_KEYS[detail]);
  if (tile.check === "database" && DATABASE_KEYS[detail]) return format(texts, DATABASE_KEYS[detail]);
  if (typeof detail === "string" && DETAIL_KEYS[detail]) return format(texts, DETAIL_KEYS[detail]);
  return format(texts, "panel_coverage_measured");
}

function tileDetail(texts, tile) {
  if (tile.status === "measured") return measuredDetail(texts, tile);
  return reasonText(texts, tile) ?? format(texts, `panel_coverage_${tile.status}`);
}

// One tile per check with its status and detail, and the sentences under the tiles: what is not measured (with the
// reason) and what that means for the score, what still waits and what failed. Nothing here decides a status.
export function coverageModel(snapshot, texts) {
  const list = Array.isArray(snapshot?.coverage) ? snapshot.coverage : [];
  const tiles = list.filter((tile) => tile && typeof tile.check === "string").map((tile) => ({
    check: tile.check,
    label: checkLabel(texts, tile.check),
    status: tile.status,
    dot: DOT[tile.status] ?? "no",
    detail: tileDetail(texts, tile),
  }));
  const named = (statuses, withReason) => list
    .filter((tile) => statuses.includes(tile.status))
    .map((tile) => {
      const reason = withReason ? reasonText(texts, tile) : null;
      return reason ? `${checkLabel(texts, tile.check)} (${reason})` : checkLabel(texts, tile.check);
    });
  const lines = [];
  const missing = named(["not_measured", "off"], true);
  if (missing.length) {
    const meaning = [];
    const off = new Set(list.filter((t) => t.status === "not_measured" || t.status === "off").map((t) => t.check));
    if (HARDWARE_CHECKS.some((check) => off.has(check))) meaning.push(format(texts, "panel_coverage_hardware_average"));
    if (off.has("power")) meaning.push(format(texts, "panel_coverage_meaning_power"));
    if (off.has("stale")) meaning.push(format(texts, "panel_coverage_meaning_stale"));
    lines.push([format(texts, "panel_coverage_not_measured_line", { checks: missing.join(", ") }), ...meaning].join(" "));
  }
  const waiting = named(["deferred"], true);
  if (waiting.length) lines.push(format(texts, "panel_coverage_deferred_line", { checks: waiting.join(", ") }));
  const failed = named(["failed"], false);
  if (failed.length) lines.push(format(texts, "panel_coverage_failed_line", { checks: failed.join(", ") }));
  return { tiles, lines };
}

// --- Dates -------------------------------------------------------------------------------------------------------

// "Dec 6, 21:14" in the user's language and Home Assistant's time zone; null for a missing or broken time.
export function shortDate(iso, locale, timeZone, withTime = true) {
  if (typeof iso !== "string") return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const options = withTime
    ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
    : { month: "short", day: "numeric" };
  for (const zone of [timeZone, undefined]) {
    try {
      return new Intl.DateTimeFormat(locale || "en", { ...options, timeZone: zone }).format(date);
    } catch {
      // an unknown time zone or locale: the browser's
    }
  }
  return date.toISOString();
}

// The steps of a relative time (b4 lists): the largest unit that fits once, up to years.
const RELATIVE_STEPS = [
  ["year", 365 * 86_400_000], ["month", 30 * 86_400_000], ["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000],
];

// "3 days ago" in the user's language (the browser's Intl words, "yesterday" where the language has one); under a
// minute "now"; null for a missing or broken time. A time ahead of `now` (clocks apart) reads as now.
export function relativeTime(iso, locale, now = Date.now()) {
  if (typeof iso !== "string") return null;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return null;
  const past = Math.max(0, now - time);
  const [unit, size] = RELATIVE_STEPS.find(([, step]) => past >= step) ?? ["second", 1000];
  const value = unit === "second" ? 0 : Math.floor(past / size);
  for (const language of [locale || "en", "en"]) {
    try {
      return new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(-value, unit);
    } catch {
      // an unknown locale: English
    }
  }
  return null;
}

// --- Zombies (SPEC item 6) -----------------------------------------------------------------------------------------

export const GROUP_MODES = Object.freeze(["device", "integration", "area", "none"]);
const GROUP_FIELD = { device: "device_id", integration: "integration", area: "area_id" };
const MODE_LABEL = {
  device: "panel_group_device", integration: "panel_group_integration", area: "panel_group_area", none: "panel_group_none",
};

export function groupModes(texts) {
  return GROUP_MODES.map((mode) => ({ mode, label: format(texts, MODE_LABEL[mode]) }));
}

// The sort orders of the Zombies page (#290), in the control's order.
export function sortModes(texts) {
  return SORT_ORDERS.map((sort) => ({ sort, label: format(texts, sortLabelKey(sort)) }));
}

// The group orders of the Zombies page (#290): by size (the default) or by name.
export function groupOrderModes(texts) {
  return GROUP_ORDERS.map((order) => ({ order, label: format(texts, groupOrderLabelKey(order)) }));
}

export function matches(item, query, titles = {}) {
  const text = String(query ?? "").trim().toLowerCase();
  if (!text) return true;
  // b5 (owner design, "Search name or device"): the device's name too, and the integration (its domain and the name
  // shown, `titles` by domain), which a zombie without a device shows in its place when grouped by area or not at all.
  const integration = item.integration ? [item.integration, integrationName(titles, item.integration)] : [];
  return [item.name, item.entity_id, item.device_name, ...integration]
    .some((value) => String(value ?? "").toLowerCase().includes(text));
}

export function zombieRow(item, texts, locale, timeZone) {
  const reasonKey = `panel_reason_${item.reason}`;
  const why = Object.hasOwn(texts, reasonKey) ? texts[reasonKey] : format(texts, "panel_reason_unavailable");
  const since = shortDate(item.since, locale, timeZone);
  return {
    entityId: item.entity_id,
    name: item.name ?? item.entity_id,
    why,
    since: since ? format(texts, "panel_zombie_since", { date: since }) : null,
    item,
  };
}

function plural(texts, base, count) {
  return format(texts, `${base}_${count === 1 ? "one" : "other"}`, { count });
}

// The name a group is headed by: in the integration mode the integration's name (`titles` by domain), else its
// domain; Python's name in the other modes; "No device" and the like for the group without a key.
function groupName(group, mode, texts, titles) {
  const title = mode === "integration" && group.key ? integrationName(titles, group.key) : null;
  return title ?? group.name ?? format(texts, `panel_group_no_${mode}`);
}

// The causes of entries without a value (panel/causes.py); none without a complete calculation.
function lostCauses(snapshot) {
  const causes = snapshot?.causes;
  if (causes?.complete !== true || !(causes.score < 100) || !Array.isArray(causes.items)) return [];
  return causes.items.filter((cause) => Array.isArray(cause.entity_ids) && cause.entity_ids.length > 0);
}

// What a group costs, the same number as on the start page: the causes whose entries are all in it. Null where the
// group is only a part of a cause (one device of a failed stick), so no number is made up.
export function groupCost(causes, items) {
  const inside = new Set(items.map((item) => item.entity_id));
  const own = causes.filter((cause) => cause.entity_ids.every((id) => inside.has(id)));
  const covered = own.reduce((sum, cause) => sum + cause.entity_ids.length, 0);
  return own.length > 0 && covered === inside.size ? own.reduce((sum, cause) => sum + cause.cost, 0) : null;
}

// The page's cost line (zombieView's head.cost): what its causes cost together; null below one point.
function zombieCost(texts, causes) {
  const cost = causes.reduce((sum, cause) => sum + cause.cost, 0);
  return cost >= 1 ? format(texts, cost === 1 ? "panel_zombies_cost_one" : "panel_zombies_cost", { points: cost }) : null;
}

// The Zombies page: header, the groups of the chosen mode (Python's keys, names and gains; open/closed and paging
// from `view`), or the flat list (mode none). `matching` (Q8): every zombie the search matches, in display order,
// before paging and whether its group is open or not (each group also has its own `matching`). view: {mode, query, open: {key: bool}, shown: {key: n}, titles}: in the
// integration mode a group is headed by the integration's name (`titles` by domain), else its domain. `view.sort`
// (#290, zombie-sort.js): the order of the zombies inside each group and in the flat list; `view.groupOrder`: the
// groups by size (as sent) or by the name shown. `matching` follows both. A group of one entry (`single`) starts open;
// b6 (Z-20261216-03) the page heads it like every other group (its name, count and what it costs), so its zombie never
// reads as a row of the group above it.
export function zombieView(snapshot, texts, view = {}, locale = "en", timeZone = undefined) {
  const zombies = snapshot?.zombies ?? {};
  const items = Array.isArray(zombies.items) ? zombies.items : [];
  const mode = GROUP_MODES.includes(view.mode) ? view.mode : "device";
  const query = String(view.query ?? "").trim();
  const open = view.open ?? {};
  const shown = view.shown ?? {};
  const causes = lostCauses(snapshot);
  const head = {
    total: typeof zombies.total === "number" ? zombies.total : items.length,
    chip: format(texts, "panel_zombies_of", { count: zombies.total ?? items.length, total: zombies.denominator ?? "–" }),
    // What they cost, the sum of their causes on the start page ("4 of 64 entries · that costs 12 points").
    cost: zombieCost(texts, causes),
  };
  const sort = validSort(view.sort);
  const groupOrder = validGroupOrder(view.groupOrder);
  const found = sortZombies(items.filter((item) => matches(item, query, view.titles ?? {})), sort);
  const page = (key, list) => {
    const limit = shown[key] ?? PAGE_SIZE;
    return { rows: list.slice(0, limit).map((item) => zombieRow(item, texts, locale, timeZone)), more: Math.max(0, list.length - limit) };
  };
  const result = {
    mode, sort, groupOrder, head, empty: items.length === 0, noMatch: items.length > 0 && found.length === 0,
    groups: [], flat: null,
    matching: [],
  };
  if (mode === "none") {
    result.flat = page("none", found);
    result.matching = found;
    return result;
  }
  const field = GROUP_FIELD[mode];
  const sent = Array.isArray(zombies.groups?.[mode]) ? zombies.groups[mode] : [];
  const bySize = mode === "integration" ? integrationGroupOrder(sent, view.titles, locale) : sent;
  const groups = orderGroups(bySize, groupOrder, (group) => groupName(group, mode, texts, view.titles), locale);
  groups.forEach((group) => {
    const members = found.filter((item) => (item[field] ?? null) === (group.key ?? null));
    if (members.length === 0) return;
    const all = items.filter((item) => (item[field] ?? null) === (group.key ?? null));
    const devices = new Set(all.map((item) => item.device_id).filter(Boolean)).size;
    const parts = [plural(texts, "panel_entities", group.count)];
    if (mode !== "device" && devices > 0) parts.push(plural(texts, "panel_devices", devices));
    const id = `${mode}:${group.key ?? ""}`;
    // A group of one entry starts open (b4, U2: its one row stays in sight); b6: with its header, which closes it.
    const single = group.count === 1 && members.length === 1;
    // A search opens every matching group, but a group closed during the search stays closed. Without a search the
    // first group shown is open (3-7): groups without a zombie in the list and groups of one are skipped, so it is
    // not always index 0.
    const isOpen = open[id] ?? (single || query ? true : !result.groups.some((item) => !item.single));
    result.matching.push(...members);
    result.groups.push({
      id,
      name: groupName(group, mode, texts, view.titles),
      sub: parts.join(" · "),
      count: group.count,
      single,
      cost: groupCost(causes, all),
      open: isOpen,
      matching: members,
      ...(isOpen ? page(id, members) : { rows: [], more: 0 }),
    });
  });
  return result;
}

// --- Excluded (SPEC item 4) ---------------------------------------------------------------------------------------

// Sections in this order; each kind in exactly one.
export const SECTIONS = Object.freeze([
  { id: "paused", kinds: ["paused"], label: "panel_kind_paused" }, // v2.6: ends by itself, so it comes first
  { id: "label", kinds: ["label"], label: "panel_kind_label" },
  { id: "pattern", kinds: ["pattern"], label: "panel_kind_pattern" },
  { id: "conditional_label", kinds: ["conditional_label"], label: "panel_kind_conditional_label" },
  { id: "disabled", kinds: ["disabled_entity", "disabled_device", "disabled_config_entry"], label: "panel_section_disabled" },
  {
    id: "integrations",
    kinds: ["ignored_integration_entry", "core_lag_ignored", "core_lag_skipped"],
    label: "panel_section_integrations",
  },
  { id: "restart", kinds: ["ignored_restart"], label: "panel_kind_ignored_restart" },
]);
// Undo kinds the panel offers as a button through P4's optional hook (one entity each, SPEC §14 decision 3).
export const BUTTON_UNDO = new Set(["remove_label", "enable_entity"]);

function originText(row, texts) {
  const label = row.label_name ?? row.label_id ?? "";
  switch (row.kind) {
    case "label": // one list per label, wherever it sits: a row says itself when it is a whole device or area
      return format(texts, "panel_origin_label", { label });
    case "conditional_label":
      return format(texts, "panel_origin_conditional_label", { label, helper: row.helper ?? "" });
    case "pattern":
      return format(texts, "panel_origin_pattern", { pattern: row.pattern ?? "" });
    default:
      return format(texts, `panel_origin_${row.kind}`);
  }
}

// The settings section of each option a row can be undone in (P5's sections), and where the link goes: the panel's
// Settings page at that section when it ships, else the HAGHS integration in Home Assistant (its options flow).
const OPTION_SECTIONS = { ignore_patterns: "ignore", ignored_integration_entries: "integrations" };
export const INTEGRATION_PATH = "/config/integrations/integration/haghs";
// Where a link that opens an update entity's dialog goes on a modified click (new tab): the updates page.
export const UPDATES_PATH = "/config/updates";

export function settingsLink(settingsPageHref, key, settingsAvailable) {
  if (!settingsAvailable || typeof settingsPageHref !== "string") return INTEGRATION_PATH;
  const section = OPTION_SECTIONS[key];
  if (!section) return settingsPageHref;
  const [path, query = ""] = settingsPageHref.split("?");
  const params = new URLSearchParams(query);
  params.set("section", section);
  return `${path}?${params.toString()}`;
}

// What the row's undo becomes: a button of P4's hook, a link to the place in HA or the panel's settings, or nothing.
export function undoOf(row, texts, settingsHref) {
  const undo = row.undo ?? {};
  if (BUTTON_UNDO.has(undo.kind)) return { kind: "button" };
  if (undo.kind === "resume") {
    return { kind: "resume", label: format(texts, "panel_action_resume"), pause: { kind: undo.pause, target: undo.target } };
  }
  if (undo.kind === "count_restart") {
    return { kind: "count_restart", label: format(texts, "panel_action_resume"), repairs: undo.repairs };
  }
  if (undo.kind === "link" && typeof undo.path === "string") {
    const label = undo.path.startsWith("/config/devices/") ? "panel_undo_open_device"
      : undo.path.startsWith("/config/areas/") ? "panel_undo_open_area" : "panel_undo_open_integration";
    return { kind: "link", href: undo.path, label: format(texts, label) };
  }
  if (undo.kind === "options") {
    return { kind: "link", href: settingsHref(undo.key), label: format(texts, "panel_undo_edit_setting") };
  }
  // C-2: a Core version skipped in Home Assistant has no undo in HAGHS; its entity's dialog shows the skip and
  // clears it (the updates page hides skipped updates by default).
  if (undo.kind === "more_info" && typeof undo.entity_id === "string") {
    const label = format(texts, "panel_undo_open_entity");
    return { kind: "more_info", entityId: undo.entity_id, href: UPDATES_PATH, label };
  }
  return { kind: "none" };
}

// The row's second word next to the name: the entity ID, "n entities" for a row covering several, or the kind of
// row for an integration entry. A disabled device or entry without listed entities shows no count (3-13: never
// "0 entities").
function rowId(row, texts) {
  const ids = Array.isArray(row.entity_ids) ? row.entity_ids : [];
  if (row.whole) return plural(texts, `panel_excluded_whole_${row.whole}`, ids.length);
  if (row.kind === "paused" && ids.length !== 1) return ids.length ? plural(texts, "panel_entities", ids.length) : null;
  if (row.kind === "ignored_integration_entry") return format(texts, "panel_excluded_integration_entry");
  if ((row.kind === "disabled_device" || row.kind === "disabled_config_entry") && ids.length === 0) {
    return row.entity_id ?? null;
  }
  if (row.kind === "disabled_device" || row.kind === "disabled_config_entry" || ids.length > 1) {
    return plural(texts, "panel_entities", ids.length);
  }
  return row.entity_id ?? ids[0] ?? null;
}

// b5 (Z-20261214-14): the rows of one section under one heading per reason ("label Ignore on the entity · in Home
// Assistant"), in the order the first row of each reason comes; the rows keep their order inside a reason.
export function originGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.origin)) groups.set(row.origin, { origin: row.origin, rows: [] });
    groups.get(row.origin).rows.push(row);
  }
  return [...groups.values()];
}

const isWhole = (row) => ["label", "conditional_label"].includes(row.kind) && Boolean(row.via) && row.via !== "entity";

// A label on a device or an area excludes everything in it: one row for the whole, not one per entry. The snapshot
// lists the entries; `names` keeps theirs for the search. `targetName(row)`: the device's or area's name.
export function wholeRows(items, targetName = () => null) {
  const wholes = new Map();
  const rows = [];
  for (const row of items) {
    if (!isWhole(row)) {
      rows.push(row);
      continue;
    }
    const area = row.via === "area";
    const key = [row.kind, row.label_id, row.helper, area ? "area" : "device", row.target_id ?? row.device_name].join("|");
    let whole = wholes.get(key);
    if (!whole) {
      whole = {
        ...row, whole: area ? "area" : "device", name: targetName(row) ?? (area ? row.name : row.device_name ?? row.name),
        entity_id: null, entity_ids: [], names: [], domains: new Set(), would_count: false, counting: 0,
      };
      wholes.set(key, whole);
      rows.push(whole);
    }
    whole.entity_ids.push(...(row.entity_ids ?? [row.entity_id]));
    whole.names.push(row.name, row.device_name);
    if (row.integration) whole.domains.add(row.integration);
    if (row.would_count === true) {
      whole.would_count = true;
      whole.counting += asZombie(row) ? 1 : 0;
    }
  }
  for (const whole of wholes.values()) {
    whole.integration = [...whole.domains].join(" ") || null;
    delete whole.domains;
  }
  return rows;
}

// Python's `would_count`: an update entity would count as a pending update, any other as a zombie.
const asZombie = (row) => !String(row.entity_id ?? "").startsWith("update.");

// What an excluded row would count as without its exclusion, or null. A whole device or area says how many of its
// entries would count as zombies (`counting`), one entry says it of itself.
function wouldCountText(row, texts) {
  if (row.would_count !== true) return null;
  if (row.counting === 0 || !asZombie(row)) return format(texts, "panel_chip_would_count_update");
  return row.counting && row.entity_ids.length > 1 ? countingText(row.counting, texts) : format(texts, "panel_chip_would_count");
}

const countingText = (count, texts) => format(texts, `panel_chip_would_count_${count === 1 ? "one" : "other"}`, { count });

// The same for the closed entries of one device; null when none would count.
export function foldCountText(rows, texts) {
  const counting = rows.filter(({ row }) => row.would_count === true);
  if (counting.length === 0) return null;
  const zombies = counting.filter(({ row }) => asZombie(row)).length;
  return zombies ? countingText(zombies, texts) : format(texts, "panel_chip_would_count_update");
}

// From this many single entries of one device on they are one row that opens.
export const FOLD_AT = 4;
// The kinds that list single entries of devices.
const ENTRY_KINDS = new Set(["label", "conditional_label", "pattern", "disabled_entity"]);

// What one list shows, in order: first whole devices and areas, then the entries by device, both A to Z.
// {id: null, rows: [row]} is a row, {id, name, rows} the entries of one device under one row that opens.
export function listBlocks(rows, origin) {
  if (!rows.every((row) => ENTRY_KINDS.has(row.kind))) return rows.map((row) => ({ id: null, rows: [row] }));
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const byName = (a, b) => collator.compare(a.name ?? "", b.name ?? "");
  const wholes = rows.filter((row) => row.whole).sort(byName);
  const devices = new Map();
  for (const row of rows) {
    if (row.whole) continue;
    const key = row.device_name ? `d|${row.device_name}` : `e|${row.entity_id ?? devices.size}`;
    if (!devices.has(key)) devices.set(key, { name: row.device_name ?? row.name ?? row.entity_id, rows: [] });
    devices.get(key).rows.push(row);
  }
  const singles = [...devices.values()].sort(byName).flatMap((device) => {
    device.rows.sort(byName);
    return device.rows.length >= FOLD_AT ? [{ id: `${origin}|${device.name}`, ...device }]
      : device.rows.map((row) => ({ id: null, rows: [row] }));
  });
  return [...wholes.map((row) => ({ id: null, rows: [row] })), ...singles];
}

// One filter per ignore label when there are several; else one with the label's name. With a capped list the counts
// per label are not known: then one for all of them.
function labelFilters(items, count, texts, truncated) {
  const labels = new Map();
  for (const row of items) {
    if (row.kind !== "label") continue;
    const known = labels.get(row.label_id) ?? { label: originText(row, texts), count: 0 };
    known.count += 1;
    labels.set(row.label_id, known);
  }
  if (truncated || labels.size === 0) return [{ id: "label", label: format(texts, "panel_kind_label"), count }];
  if (labels.size === 1) return [{ id: "label", ...[...labels.values()][0] }];
  return [...labels].map(([id, item]) => ({ id: `label:${id}`, ...item }));
}

// The Excluded page: filter chips with the complete counts, the rows of the chosen filter by section, paged by 100.
// view: {filter: "all" | section id | "label:<id>", shown: n, query: text, open: {fold id: true}}. `settingsHref(key)`: where an option is changed. The
// search (#290, list-filter.js) runs over every row of the snapshot, not only the page shown; the chips keep their
// counts, the paging counts the hits. `integrationName(domain)`: HA's name of an integration, a list of its names, or
// null (list-filter.js searchTexts). `matching` (Q8): every row of the chosen filter the search matches, in display
// order (section by section), before paging.
export function excludedView(snapshot, texts, view = {}, settingsHref = () => null, integrationName = () => null,
  targetName = () => null) {
  const exclusions = snapshot?.exclusions ?? {};
  const counts = exclusions.counts && typeof exclusions.counts === "object" ? exclusions.counts : {};
  const items = Array.isArray(exclusions.items) ? exclusions.items : [];
  const total = Object.values(counts).reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
  const filters = [{ id: "all", label: format(texts, "panel_filter_all"), count: total }];
  for (const section of SECTIONS) {
    const count = section.kinds.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
    if (count <= 0) continue;
    if (section.id === "label") filters.push(...labelFilters(items, count, texts, exclusions.truncated === true));
    else filters.push({ id: section.id, label: format(texts, section.label), count });
  }
  const filter = filters.some((item) => item.id === view.filter) ? view.filter : "all";
  for (const item of filters) item.on = item.id === filter;
  const searching = normalizeQuery(view.query) !== "";
  const hits = filterRows(wholeRows(items, targetName), view.query, integrationName);
  const limit = view.shown ?? PAGE_SIZE;
  let left = limit;
  let rest = 0;
  let listed = 0;
  let found = 0;
  const matching = [];
  const sections = [];
  for (const section of SECTIONS) {
    const label = section.id === "label" && filter.startsWith("label:") ? filter.slice("label:".length) : null;
    if (filter !== "all" && filter !== section.id && label === null) continue;
    const wanted = (row) => section.kinds.includes(row.kind) && (label === null || row.label_id === label);
    listed += items.filter(wanted).length;
    // b5: the rows of one reason together (in the order the first of each comes), so the page, the paging and the
    // selection's display order (Shift+click ranges) all follow the reason headings.
    const lists = originGroups(hits.filter(wanted).map((row) => ({ origin: originText(row, texts), row })))
      .map(({ origin, rows }) => ({ origin, blocks: listBlocks(rows.map((item) => item.row), origin) }));
    const all = lists.flatMap((list) => list.blocks.flatMap((block) => block.rows));
    found += all.length;
    matching.push(...all);
    if (all.length === 0) continue;
    // Two entries of one name and type are told apart by their entity ID.
    const twin = (row) => [row.name, String(row.entity_id).split(".", 1)[0]].join("|");
    const twins = new Map();
    for (const row of all) if (row.entity_id) twins.set(twin(row), (twins.get(twin(row)) ?? new Set()).add(row.entity_id));
    const shown = (row) => {
      const id = rowId(row, texts);
      const entityId = typeof id === "string" && id !== "" && id === (row.entity_id ?? row.entity_ids?.[0]) ? id : null;
      return {
        name: row.name ?? row.entity_id ?? "",
        id,
        // b5 (Z-20261214-14): the entity ID leaves the row for its ⋯ menu; a count ("2 entities") or the kind of
        // row ("integration entry") stays in the row's detail line.
        entityId,
        twin: entityId !== null && twins.get(twin(row))?.size > 1,
        detail: entityId ? null : id,
        origin: originText(row, texts),
        wouldCount: wouldCountText(row, texts),
        undo: undoOf(row, texts, settingsHref),
        row,
      };
    };
    // Paged by what the list shows: closed, the entries of one device are one row.
    const groups = [];
    for (const list of lists) {
      const blocks = [];
      for (const block of list.blocks) {
        const open = block.id === null || searching || view.open?.[block.id] === true;
        if (left <= 0) {
          rest += block.rows.length;
          continue;
        }
        left -= open ? block.rows.length : 1;
        blocks.push({ ...block, open, rows: block.rows.map(shown) });
      }
      if (blocks.length) groups.push({ origin: list.origin, blocks, rows: blocks.flatMap((block) => block.rows) });
    }
    if (groups.length === 0) continue;
    sections.push({
      id: section.id,
      tag: `// ${format(texts, section.label).toLowerCase()}`,
      rows: groups.flatMap((group) => group.rows),
      groups,
    });
  }
  // A filter (or "All") with a count whose rows all lie beyond the snapshot's limit: say so instead of an empty card.
  const chosen = filters.find((item) => item.on);
  const beyond = listed === 0 && chosen.count > 0
    ? format(texts, "panel_excluded_filter_beyond", { count: chosen.count, shown: items.length })
    : null;
  return {
    total,
    filters,
    filter,
    sections,
    beyond,
    // The search found nothing among the rows of this filter (a filter without listed rows says `beyond` instead).
    noMatch: searching && listed > 0 && found === 0,
    // With a capped list the search covers only the rows the snapshot sent: an empty result says so.
    noMatchText: exclusions.truncated === true
      ? format(texts, "panel_no_match_truncated", { shown: items.length })
      : format(texts, "panel_no_match"),
    found,
    matching,
    more: Math.min(PAGE_SIZE, rest),
    // "Nothing is excluded" only when the counts say so too (items can be capped while counts are not).
    empty: total === 0 && items.length === 0,
    truncated: exclusions.truncated === true
      ? format(texts, "panel_excluded_truncated", { shown: items.length, total })
      : null,
  };
}
