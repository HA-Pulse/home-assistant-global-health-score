// What the page Excluded shows, from the snapshot: one line per exclusion with its origin and the way back. Pure
// functions, no DOM.
import { PAGE_SIZE, deviceLabel, plural } from "./displays.js";
import { filterRows, normalizeQuery } from "./list-filter.js";
import { format } from "./view-model.js";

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
      return row.whole ? format(texts, "panel_kind_pattern") : format(texts, "panel_origin_pattern", { pattern: row.pattern ?? "" });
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
  if (row.whole && ids.length === 0) return format(texts, "panel_excluded_whole_pattern_none");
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

// What a row belongs to when that is more than its entry: the device or area with the label; with `patterns` the pattern
// too. A pattern that matches nothing has no entry and is always a row of its own.
function wholeOf(row, patterns) {
  if (row.kind === "pattern") return patterns || row.entity_ids?.length === 0 ? "pattern" : null;
  if (!["label", "conditional_label"].includes(row.kind) || !row.via || row.via === "entity") return null;
  return row.via === "area" ? "area" : "device";
}

function wholeName(row, whole, targetName) {
  if (whole === "pattern") return row.pattern;
  return targetName(row) ?? (whole === "area" ? row.name : deviceLabel(row) ?? row.name);
}

// A label on a device or an area excludes everything in it: one row for the whole, not one per entry. The snapshot
// lists the entries; `names` keeps theirs for the search. `targetName(row)`: the device's or area's name.
// `patterns`: a pattern is one row as well, where the page is about the exclusions and not about what they cover.
export function wholeRows(items, targetName = () => null, patterns = false) {
  const wholes = new Map();
  const rows = [];
  for (const row of items) {
    const kind = wholeOf(row, patterns);
    if (kind === null) {
      rows.push(row);
      continue;
    }
    const key = [row.kind, row.label_id, row.helper, kind, row.pattern ?? row.target_id ?? deviceLabel(row)].join("|");
    let whole = wholes.get(key);
    if (!whole) {
      whole = {
        ...row, whole: kind, name: wholeName(row, kind, targetName),
        entity_id: null, entity_ids: [], names: [], domains: new Set(), would_count: false, counting: 0,
      };
      wholes.set(key, whole);
      rows.push(whole);
    }
    whole.entity_ids.push(...(row.entity_ids ?? [row.entity_id]));
    whole.names.push(row.name, row.device_name, row.device_place);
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
    const device = deviceLabel(row);
    const key = device ? `d|${device}` : `e|${row.entity_id ?? devices.size}`;
    if (!devices.has(key)) devices.set(key, { name: device ?? row.name ?? row.entity_id, rows: [] });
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
  const all = Array.isArray(exclusions.items) ? exclusions.items : [];
  const unneeded = exclusions.unneeded?.count ?? 0;
  const total = Object.values(counts).reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
  const filters = [{ id: "all", label: format(texts, "panel_filter_all"), count: total }];
  if (unneeded > 0) filters.push({ id: "unneeded", label: format(texts, "panel_filter_unneeded"), count: unneeded });
  for (const section of SECTIONS) {
    const count = section.kinds.reduce((sum, kind) => sum + (counts[kind] ?? 0), 0);
    if (count <= 0) continue;
    if (section.id === "label") filters.push(...labelFilters(all, count, texts, exclusions.truncated === true));
    else filters.push({ id: section.id, label: format(texts, section.label), count });
  }
  const filter = filters.some((item) => item.id === view.filter) ? view.filter : "all";
  for (const item of filters) item.on = item.id === filter;
  const tidying = filter === "unneeded";
  const items = tidying ? all.filter((row) => row.unneeded === true) : all;
  const searching = normalizeQuery(view.query) !== "";
  const hits = filterRows(wholeRows(items, targetName, tidying), view.query, integrationName);
  const limit = view.shown ?? PAGE_SIZE;
  let left = limit;
  let rest = 0;
  let listed = 0;
  let found = 0;
  const matching = [];
  const sections = [];
  for (const section of SECTIONS) {
    const label = section.id === "label" && filter.startsWith("label:") ? filter.slice("label:".length) : null;
    if (!tidying && filter !== "all" && filter !== section.id && label === null) continue;
    const wanted = (row) => section.kinds.includes(row.kind) && (label === null || row.label_id === label);
    listed += items.filter(wanted).length;
    // b5: the rows of one reason together (in the order the first of each comes), so the page, the paging and the
    // selection's display order (Shift+click ranges) all follow the reason headings.
    const lists = originGroups(hits.filter(wanted).map((row) => ({ origin: originText(row, texts), row })))
      .map(({ origin, rows }) => ({ origin, blocks: listBlocks(rows.map((item) => item.row), origin) }));
    const listedRows = lists.flatMap((list) => list.blocks.flatMap((block) => block.rows));
    found += listedRows.length;
    matching.push(...listedRows);
    if (listedRows.length === 0) continue;
    // Two entries of one name and type are told apart by their entity ID.
    const twin = (row) => [row.name, String(row.entity_id).split(".", 1)[0]].join("|");
    const twins = new Map();
    for (const row of listedRows) if (row.entity_id) twins.set(twin(row), (twins.get(twin(row)) ?? new Set()).add(row.entity_id));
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
    ? format(texts, "panel_excluded_filter_beyond", { count: chosen.count, shown: all.length })
    : null;
  return {
    total,
    // What can go: a line that leads there, and there what it means.
    unneeded: unneeded === 0 ? null : tidying
      ? { about: format(texts, "panel_unneeded_about", { days: exclusions.unneeded.days }) }
      : { hint: plural(texts, "panel_unneeded_hint", unneeded) },
    filters,
    filter,
    sections,
    beyond,
    // The search found nothing among the rows of this filter (a filter without listed rows says `beyond` instead).
    noMatch: searching && listed > 0 && found === 0,
    // With a capped list the search covers only the rows the snapshot sent: an empty result says so.
    noMatchText: exclusions.truncated === true
      ? format(texts, "panel_no_match_truncated", { shown: all.length })
      : format(texts, "panel_no_match"),
    found,
    matching,
    more: Math.min(PAGE_SIZE, rest),
    // "Nothing is excluded" only when the counts say so too (items can be capped while counts are not).
    empty: total === 0 && all.length === 0,
    truncated: exclusions.truncated === true
      ? format(texts, "panel_excluded_truncated", { shown: all.length, total })
      : null,
  };
}
