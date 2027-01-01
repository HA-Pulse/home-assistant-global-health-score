// HAGHS panel displays (P3): what the overview's "What helps most" and "Coverage", the Zombies page and the
// Excluded page show, from the snapshot (`haghs-snapshot/1`). Pure functions, no DOM, so `node --test` covers them.
// Python decides, the panel draws: every gain, group, exclusion and coverage status comes from the snapshot; this
// module only picks words, orders as sent and pages long lists.
import { integrationName } from "./integration-names.js";
import { format, sourcesWith } from "./view-model.js";
import {
  GROUP_ORDERS, SORT_ORDERS, groupOrderLabelKey, orderGroups, sortLabelKey, sortZombies, validGroupOrder, validSort,
} from "./zombie-sort.js";

export const PAGE_SIZE = 100;
const AVERAGED = sourcesWith("averaged");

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
const DATABASE_KEYS = {
  sensor: "panel_coverage_detail_db_sensor",
  auto: "panel_coverage_detail_db_auto",
  none: "panel_db_size_none",
};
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
    if ([...off].some((check) => AVERAGED.has(check))) meaning.push(format(texts, "panel_coverage_hardware_average"));
    for (const check of off) {
      const own = `panel_coverage_meaning_${check}`;
      if (Object.hasOwn(texts, own)) meaning.push(texts[own]);
    }
    lines.push([format(texts, "panel_coverage_not_measured_line", { checks: missing.join(", ") }), ...meaning].join(" "));
  }
  const waiting = named(["deferred"], true);
  if (waiting.length) lines.push(format(texts, "panel_coverage_deferred_line", { checks: waiting.join(", ") }));
  const failed = named(["failed"], false);
  if (failed.length) lines.push(format(texts, "panel_coverage_failed_line", { checks: failed.join(", ") }));
  return { tiles, lines };
}

const LOAD = ["cpu", "ram", "io", "disk"];

// What the last calculation looked at, for the start page with a full score: [{id, label, detail}]. Only checks that
// ran, with numbers of the snapshot; a check without a finding to show (no backup HAGHS can see, a database of unknown
// size) is left out.
export function provenRows(snapshot, texts, locale) {
  const ran = new Map(coverageModel(snapshot, texts).tiles.filter((tile) => tile.status === "measured")
    .map((tile) => [tile.check, tile]));
  const rows = [];
  for (const id of ["zombies", "integrations", "repairs", "updates", "backup", "database"]) {
    const tile = ran.get(id);
    if (!tile || sawNothing(snapshot, id)) continue;
    if (id === "zombies") {
      rows.push({ id, label: format(texts, "panel_all_values"), detail: format(texts, "panel_details_checked", { entities: tile.detail }) });
    } else rows.push({ id, label: id === "updates" ? format(texts, "panel_updates_title") : tile.label, detail: id === "backup" ? tile.detail : null });
  }
  const load = LOAD.filter((id) => ran.has(id)).map((id) => ran.get(id).label);
  if (load.length) rows.push({ id: "load", label: new Intl.ListFormat(locale || "en").format(load), detail: null });
  return rows;
}

function sawNothing(snapshot, check) {
  return snapshot.coverage.find((tile) => tile.check === check).detail === "none";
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
  return [item.name, item.entity_id, item.device_name, item.device_place, ...integration]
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

// "Port 1 · Core switch": the device of a row, with where it belongs when its name does not say which one is meant.
export function deviceLabel(row) {
  return [row?.device_name, row?.device_place].filter(Boolean).join(" · ") || null;
}

export function plural(texts, base, count) {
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
