// HAGHS panel displays (P3): what the overview's "What helps most" and "Coverage", the Zombies page and the
// Excluded page show, from the snapshot (`haghs-snapshot/1`). Pure functions, no DOM, so `node --test` covers them.
// Python decides, the panel draws: every gain, group, exclusion and coverage status comes from the snapshot; this
// module only picks words, orders as sent and pages long lists.
import { integrationName } from "./integration-names.js";
import { filterRows, normalizeQuery } from "./list-filter.js";
import { advisorRows, format, pointsLabel } from "./view-model.js";
import {
  GROUP_ORDERS, SORT_ORDERS, groupOrderLabelKey, orderGroups, sortLabelKey, sortZombies, validGroupOrder, validSort,
} from "./zombie-sort.js";

export const PAGE_SIZE = 100;
const HARDWARE_CHECKS = ["cpu", "ram", "io", "disk"];

// The label of a link to a place in Home Assistant (the snapshot's `fix` paths, spec 12-09 §5.4).
const FIX_LABELS = {
  "/config/updates": "panel_sub_updates",
  "/config/repairs": "panel_sub_repairs",
  "/config/integrations/dashboard": "panel_sub_integrations",
  "/config/backup": "panel_sub_backup",
  "/config/entities": "panel_sub_stale",
  "/config/hardware": "panel_fix_hardware",
  "/config/storage": "panel_fix_storage",
  "/config/system_health": "panel_fix_system_health",
};

export function fixLabel(texts, href) {
  return format(texts, FIX_LABELS[href] ?? "panel_fix_open");
}

// "+5"; a gain of 0 is "+0" and carries its reason.
export function gainText(gain) {
  return `+${gain}`;
}

// Why a row or group gains nothing (`blocked_by`, SPEC A.2), in words; null when it gains something.
export function blockedText(texts, item) {
  if (!item || item.gain !== 0 || !item.blocked_by) return null;
  const text = format(texts, `panel_blocked_${item.blocked_by}`);
  const blockers = Array.isArray(item.blockers) ? item.blockers : [];
  if (item.blocked_by !== "cap_99" || blockers.length === 0) return text;
  const sources = blockers.map((source) => format(texts, `panel_source_${source}`)).join(", ");
  return `${text} · ${format(texts, "panel_blocked_by", { sources })}`;
}

function sourceTag(source) {
  return `// ${source.replaceAll("_", " ")}`;
}

// The biggest integration group of the zombies (the first in the order the Zombies page shows).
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

// `titles`: integration names by domain (integration-names.js); a domain without one shows as it is.
// `locale`: the panel's language, so ties sort as on the Zombies page.
function biggestGroup(snapshot, texts, titles = {}, locale = undefined) {
  const group = integrationGroupOrder(snapshot?.zombies?.groups?.integration, titles, locale)[0];
  if (!group || typeof group.count !== "number" || group.count < 2) return null;
  const name = group.key ? integrationName(titles, group.key) : group.name ?? format(texts, "panel_group_no_integration");
  // No gain in the text: the row's chip already shows it (Z-20261214-10, "doppelte Zahlen verwirren"). `gain` stays
  // empty for a text that still has the placeholder (an older cached translation), so it never shows "{gain}".
  return format(texts, "panel_help_biggest_group", { name, count: group.count, gain: "" }).trim();
}

// "What helps most" (SPEC item 1), titled "Best next step" since b4: the rows as Python sorted them (gain, then
// points), each with its text, its points on its pillar, the way to fix, the gain chip or why it gains nothing. The
// first row is the best next step, the others fold away (overview.js). `values`: placeholders per source (the dates
// of "backup_missing"); `titles`: the integration names for the biggest zombie group; `locale`: the panel's
// language, for ties as on the Zombies page.
export function helpModel(snapshot, texts, values = {}, titles = {}, locale = undefined) {
  if (!snapshot || typeof snapshot !== "object") return { state: "none" };
  if (snapshot.complete !== true) return { state: "incomplete" };
  const gains = snapshot.gains ?? {};
  const rows = Array.isArray(gains.rows) ? gains.rows : [];
  if (rows.length === 0) return { state: "empty" };
  const result = rows.map((row) => {
    const zero = row.gain === 0;
    return {
      source: row.source,
      pillar: row.pillar,
      tag: sourceTag(row.source),
      text: advisorRows([row], texts, values)[0].text, // the advisor's wording; the order stays Python's
      points: format(texts, `panel_help_points_${row.pillar}`, { points: pointsLabel(row.points) }),
      volatile: row.volatile === true,
      fix: row.source === "zombies"
        ? { page: "zombies", label: format(texts, "panel_help_open_zombies") }
        : row.fix ? { href: row.fix, label: fixLabel(texts, row.fix) } : null,
      group: row.source === "zombies" ? biggestGroup(snapshot, texts, titles, locale) : null,
      gain: row.gain,
      chip: gainText(row.gain),
      zero,
      blocked: blockedText(texts, row),
    };
  });
  return { state: "rows", rows: result };
}

// The score reachable when every deduction is fixed (b4 U1): Python's `gains.together.score_after` of a complete
// snapshot, only when it is above the score shown; else null (at 100, without a deduction, or nothing to gain).
export function reachableScore(snapshot, score) {
  if (!snapshot || typeof snapshot !== "object" || snapshot.complete !== true) return null;
  const after = snapshot.gains?.together?.score_after;
  return typeof after === "number" && typeof score === "number" && after > score ? after : null;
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
    removable: item.removable === true ? format(texts, "panel_chip_removable") : null,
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

// The group chip: "+5 together", "+1" for a group of one; null without a complete calculation. b5 (Z-20261214-14):
// only from one point on; a group that gains nothing (+0, whatever holds it) shows no chip and no reason.
export function groupChip(texts, group) {
  if (typeof group.gain !== "number" || group.gain < 1) return null;
  return group.count === 1 ? gainText(group.gain) : format(texts, "panel_group_together", { gain: gainText(group.gain) });
}

// The Zombies page's cost line (zombieView's head.cost): the gain from one point on, else the zombies row's points
// when it takes any, else nothing.
function zombieCost(texts, deduction) {
  if (typeof deduction?.gain === "number" && deduction.gain >= 1) {
    return format(texts, deduction.gain === 1 ? "panel_zombies_cost_one" : "panel_zombies_cost", { points: deduction.gain });
  }
  if (typeof deduction?.points === "number" && deduction.points !== 0) {
    return format(texts, "panel_help_points_application", { points: pointsLabel(deduction.points) });
  }
  return null;
}

// The Zombies page: header, the groups of the chosen mode (Python's keys, names and gains; open/closed and paging
// from `view`), or the flat list (mode none). `matching` (Q8): every zombie the search matches, in display order,
// before paging and whether its group is open or not (each group also has its own `matching`). view: {mode, query, open: {key: bool}, shown: {key: n}, titles}: in the
// integration mode a group is headed by the integration's name (`titles` by domain), else its domain. `view.sort`
// (#290, zombie-sort.js): the order of the zombies inside each group and in the flat list; `view.groupOrder`: the
// groups by size (as sent) or by the name shown. `matching` follows both. A group of one entry (`single`) starts open;
// b6 (Z-20261216-03) the page heads it like every other group (its name, count and gain chip), so its zombie never
// reads as a row of the group above it.
export function zombieView(snapshot, texts, view = {}, locale = "en", timeZone = undefined) {
  const zombies = snapshot?.zombies ?? {};
  const items = Array.isArray(zombies.items) ? zombies.items : [];
  const mode = GROUP_MODES.includes(view.mode) ? view.mode : "integration";
  const query = String(view.query ?? "").trim();
  const open = view.open ?? {};
  const shown = view.shown ?? {};
  const deduction = (snapshot?.gains?.rows ?? []).find((row) => row.source === "zombies");
  const head = {
    total: typeof zombies.total === "number" ? zombies.total : items.length,
    chip: format(texts, "panel_zombies_of", { count: zombies.total ?? items.length, total: zombies.denominator ?? "–" }),
    // b5: what the zombies cost the global score (Python's gain of the zombies row: what fixing all of them brings),
    // in the page's subtitle ("4 of 64 entities · cost 12 points"); from one point on. Below one point (the score's
    // cap or another pillar holds it) the row's own points, as before b5 ("−20 application points"), so what the
    // zombies cost never disappears; no "+0".
    cost: zombieCost(texts, deduction),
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
      chip: groupChip(texts, group),
      zero: group.gain === 0,
      // b5: no "+0: …" reason on the Zombies page any more (the overview's best next step keeps its own).
      blocked: null,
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
  { id: "label", kinds: ["label"], label: "panel_kind_label" },
  { id: "pattern", kinds: ["pattern"], label: "panel_kind_pattern" },
  { id: "conditional_label", kinds: ["conditional_label"], label: "panel_kind_conditional_label" },
  { id: "disabled", kinds: ["disabled_entity", "disabled_device", "disabled_config_entry"], label: "panel_section_disabled" },
  {
    id: "integrations",
    kinds: ["ignored_integration_entry", "core_lag_ignored", "core_lag_skipped"],
    label: "panel_section_integrations",
  },
]);
// Rows whose origin is one entity's own setting: they say where it was set (HAGHS's action log or HA).
const SET_BY_KINDS = new Set(["disabled_entity"]);
// Undo kinds the panel offers as a button through P4's optional hook (one entity each, SPEC §14 decision 3).
export const BUTTON_UNDO = new Set(["remove_label", "enable_entity"]);

function originText(row, texts) {
  const label = row.label_name ?? row.label_id ?? "";
  switch (row.kind) {
    case "label":
      return format(texts, "panel_origin_label", { label, via: format(texts, `panel_via_${row.via ?? "entity"}`) });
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
  if (row.kind === "ignored_integration_entry") return format(texts, "panel_excluded_integration_entry");
  if ((row.kind === "disabled_device" || row.kind === "disabled_config_entry") && ids.length === 0) {
    return row.entity_id ?? null;
  }
  if (row.kind === "disabled_device" || row.kind === "disabled_config_entry" || ids.length > 1) {
    return plural(texts, "panel_entities", ids.length);
  }
  return row.entity_id ?? ids[0] ?? null;
}

// Where a row was set, with who set it where that is one entity's own setting ("label Ignore on the entity · in Home
// Assistant"): the reason the Excluded page heads its rows with (b5).
function rowOrigin(row, texts) {
  const setBy = SET_BY_KINDS.has(row.kind) || (row.via === "entity" && row.kind.endsWith("label"))
    ? format(texts, `panel_set_by_${row.set_by === "haghs" ? "haghs" : "home_assistant"}`)
    : null;
  return setBy ? `${originText(row, texts)} · ${setBy}` : originText(row, texts);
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

// The Excluded page: filter chips with the complete counts, the rows of the chosen filter by section, paged by 100.
// view: {filter: "all" | section id, shown: n, query: text}. `settingsHref(key)`: where an option is changed. The
// search (#290, list-filter.js) runs over every row of the snapshot, not only the page shown; the chips keep their
// counts, the paging counts the hits. `integrationName(domain)`: HA's name of an integration, a list of its names, or
// null (list-filter.js searchTexts). `matching` (Q8): every row of the chosen filter the search matches, in display
// order (section by section), before paging.
export function excludedView(snapshot, texts, view = {}, settingsHref = () => null, integrationName = () => null) {
  const exclusions = snapshot?.exclusions ?? {};
  const counts = exclusions.counts && typeof exclusions.counts === "object" ? exclusions.counts : {};
  const items = Array.isArray(exclusions.items) ? exclusions.items : [];
  const total = Object.values(counts).reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
  const filters = [{ id: "all", label: format(texts, "panel_filter_all"), count: total }];
  for (const section of SECTIONS) {
    const count = section.kinds.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
    if (count > 0) filters.push({ id: section.id, label: format(texts, section.label), count });
  }
  const filter = filters.some((item) => item.id === view.filter) ? view.filter : "all";
  for (const item of filters) item.on = item.id === filter;
  const searching = normalizeQuery(view.query) !== "";
  const hits = filterRows(items, view.query, integrationName);
  const limit = view.shown ?? PAGE_SIZE;
  let left = limit;
  let rest = 0;
  let listed = 0;
  let found = 0;
  const matching = [];
  const sections = [];
  for (const section of SECTIONS) {
    if (filter !== "all" && filter !== section.id) continue;
    listed += items.filter((row) => section.kinds.includes(row.kind)).length;
    // b5: the rows of one reason together (in the order the first of each comes), so the page, the paging and the
    // selection's display order (Shift+click ranges) all follow the reason headings.
    const rows = originGroups(hits.filter((row) => section.kinds.includes(row.kind))
      .map((row) => ({ origin: rowOrigin(row, texts), row }))).flatMap((group) => group.rows.map((item) => item.row));
    found += rows.length;
    matching.push(...rows);
    if (rows.length === 0) continue;
    const visible = rows.slice(0, Math.max(0, left));
    left -= visible.length;
    rest += rows.length - visible.length;
    if (visible.length === 0) continue;
    const shownRows = visible.map((row) => {
      const id = rowId(row, texts);
      const entityId = typeof id === "string" && id !== "" && id === (row.entity_id ?? row.entity_ids?.[0]) ? id : null;
      return {
        name: row.name ?? row.entity_id ?? "",
        id,
        // b5 (Z-20261214-14): the entity ID leaves the row for its ⋯ menu; a count ("2 entities") or the kind of
        // row ("integration entry") stays in the row's detail line.
        entityId,
        detail: entityId ? null : id,
        origin: rowOrigin(row, texts),
        // Python's `would_count`: an update entity would count as a pending update, any other as a zombie.
        wouldCount: row.would_count !== true ? null
          : format(texts, String(row.entity_id ?? "").startsWith("update.")
            ? "panel_chip_would_count_update" : "panel_chip_would_count"),
        undo: undoOf(row, texts, settingsHref),
        row,
      };
    });
    sections.push({
      id: section.id,
      tag: `// ${format(texts, section.label).toLowerCase()}`,
      rows: shownRows,
      groups: originGroups(shownRows),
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
