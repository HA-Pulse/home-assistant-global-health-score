// Excluded page (/haghs/excluded): what does not count and why, from the snapshot's `exclusions`: a search, a filter by
// kind (ignore labels each by name) with the counts, and one list per reason under its heading. A label on a device or
// an area is one row for the whole; from four single entries on a device's entries are one row that opens. A row says
// what it is, its device and, in the warning colour, that it would count as a zombie (or a pending update)
// otherwise; a tap opens the entry in Home Assistant. On the right
// it counts again: a button for one entry's own setting (row-actions.js, exclusionActions) or a pause, else the link
// to the place where it is changed (device, area, integration, the settings). The search covers every row of the
// snapshot by name, entity ID, device or integration, together with the chosen filter. "Select" picks several for one
// go (bulk-page.js); rows that only link get no checkbox. The filter "No longer needed" (v2.7) lists the exclusions
// nothing needed for a month (exclusion_days.py), one row each, a pattern too.
import { bulkPage } from "../bulk-page.js";
import { countRestart, resumePauses, session } from "../cause-view.js";
import { el, entityIdItem, icon } from "../dom.js";
import { PAGE_SIZE, deviceLabel, shortDate } from "../displays.js";
import { excludedView, foldCountText, settingsLink } from "../excluded-model.js";
import { PAGE_STYLES } from "../displays-styles.js";
import { integrationName, integrationTitles } from "../integration-names.js";
import { integrationNames, rowDomains, searchField } from "../list-filter.js";
import { listRow, listToolbar, pageHead, searchBox, section } from "../list-pages.js";
import { entityHref } from "../overview-lists.js";
import { hookContext, hookNodes, rowHooks } from "../row-hooks.js";
import { selectable } from "../selection.js";
import { rowMenu } from "../view-menu.js";
import { available as settingsAvailable } from "./settings.js";
import { locale } from "./zombies.js";

export const available = true;

const FILTER_LIST_ID = "haghs-excluded-filters";

// The open filter list's click listener on the document (one Excluded page is drawn at a time): removed when the list
// closes and when the page draws its filter menu anew, so a list left behind by a redraw never acts again.
let detachOutside = null;

// The shell (haghs-panel.js) calls this when another page is drawn in place of this one: the filter list starts
// closed when the page comes back, and its listener on the document goes now, not on the next click.
export function leave(state) {
  if (state) state.filterOpen = false;
  detachOutside?.();
  detachOutside = null;
}

export function pageState(ctx) {
  const state = ctx.state;
  if (state.entryId !== ctx.entry?.entry_id) {
    state.entryId = ctx.entry?.entry_id;
    state.filter = "all";
    state.shown = PAGE_SIZE;
    state.query = "";
    state.open = {}; // the devices whose entries show
    state.filterOpen = false; // another entry's filter list starts closed, like the Zombies page's View menu
  }
  state.query ??= "";
  state.open ??= {};
  return state;
}

export function render(ctx) {
  const state = pageState(ctx);
  const hooks = rowHooks(ctx.redraw);
  const settingsHref = (key) => settingsLink(ctx.href("settings"), key, settingsAvailable);
  // The search's names of an integration: the Zombies page's title (asked for once, the page draws again when it is
  // there) and the frontend's own title; either may be missing, the domain always matches.
  const localized = integrationNames(ctx.hass);
  const items = Array.isArray(ctx.snapshot?.exclusions?.items) ? ctx.snapshot.exclusions.items : [];
  const titles = integrationTitles(ctx.hass, locale(ctx), 
    items.flatMap((row) => [...rowDomains(row), ...(namedLikeDevice(row) ? [domainOf(row)] : [])]), ctx.redraw);
  const names = (domain) => [titles[domain] ?? null, localized(domain)];
  const view = () => excludedView(ctx.snapshot, ctx.texts, state, settingsHref, names, (row) => targetName(ctx.hass, row));
  const model = view();
  const bulk = bulkPage(ctx, "excluded", state);
  const page = el("div", "page");
  // All of the snapshot's counts, not only the rows it lists.
  const total = model.empty ? null
    : ctx.t(model.total === 1 ? "panel_excluded_total_one" : "panel_excluded_total", { count: model.total });
  page.append(el("style", null, PAGE_STYLES), pageHead(ctx.t("panel_tab_excluded"), total));
  if (model.empty) {
    // No toolbar without exclusions (the last one undone while the filter list was open): the list is closed and its
    // listener on the document goes, as when the page is left.
    leave(state);
    bulk?.clear();
    page.append(el("p", "empty-list", ctx.t("panel_excluded_empty")));
    return page;
  }

  const body = el("div", "xlist");
  const hookCtx = hookContext(ctx);
  // Typing redraws only the list (the filter keeps its counts), so the field keeps its caret and the keyboard stays
  // open.
  const search = searchField({
    value: state.query,
    label: ctx.t("panel_excluded_search"), // the owner design's short placeholder
    ariaLabel: ctx.t("panel_excluded_search_label"), // what the search really covers, for screen readers
    focusKey: "excluded-search",
    onInput: (value) => {
      state.query = value;
      state.shown = PAGE_SIZE;
      const next = view();
      if (selecting) {
        selecting.match(next.matching, items);
        const fresh = selecting.bar(state.query);
        bar.replaceWith(fresh);
        bar = fresh;
      }
      body.replaceChildren(...(bar ? [bar] : []), ...listNodes(ctx, next, state, hooks, hookCtx, selecting),
        ...(bar ? [bar.dock] : []));
    },
  });
  let filters = null;
  // While the filter list is open the toolbar rises above the bottom bar and the lists (displays-styles.js).
  const raise = (open) => {
    if (open) filters?.classList.add("filter-open");
    else filters?.classList.remove("filter-open");
  };
  filters = listToolbar(searchBox(search), filterMenu(ctx, model, state, raise), bulk ? bulk.selectButton() : null);
  raise(state.filterOpen === true);
  page.append(filters); // above the lists (their cards follow below)
  if (model.unneeded) page.append(unneededNote(ctx, model.unneeded, state));
  const selecting = bulk?.on ? bulk : null;
  let bar = null;
  if (selecting) {
    body.classList.add("selecting");
    // Escape in the lists or in the toolbar above them (search, filter, Select) leaves the selection mode.
    for (const node of [body, filters]) node.addEventListener("keydown", (event) => selecting.keydown(event));
    selecting.match(model.matching, items);
    bar = selecting.bar(state.query);
    body.append(bar);
  }
  body.append(...listNodes(ctx, model, state, hooks, hookCtx, selecting));
  // The selection's action bar (b6) follows the lists and stays at the bottom of the view while they scroll.
  if (bar) body.append(bar.dock);
  page.append(body);
  if (model.truncated) page.append(el("p", "note", model.truncated));
  return page;
}

// v2.7: how many exclusions can go, with the way there; in that list what "no longer needed" means.
function unneededNote(ctx, { hint, about }, state) {
  if (about) return el("p", "note tidy", about);
  const note = el("p", "note tidy", `${hint} `);
  const show = el("button", "btn small", ctx.t("panel_unneeded_show"));
  show.type = "button";
  show.dataset.focusKey = "unneeded-show";
  show.addEventListener("click", () => {
    state.filter = "unneeded";
    state.shown = PAGE_SIZE;
    ctx.redraw();
  });
  note.append(show);
  return note;
}

// The filter as a menu pill (owner design 2026-12-14): "All reasons ⌄" (or the chosen filter's name) opens the list
// of filters with their counts; a choice, Escape, the pill again or a click anywhere else closes it (also on Home
// Assistant's sidebar or header: the listener sits on the document while the list is open, as rowMenu's does).
function filterMenu(ctx, model, state, raise = () => {}) {
  const wrap = el("div", "filter-menu");
  const current = model.filters.find((filter) => filter.on) ?? model.filters[0];
  const label = !current || current.id === "all" ? ctx.t("panel_filter_all_reasons") : current.label;
  const toggle = el("button", "btn filter-toggle");
  toggle.type = "button";
  toggle.dataset.focusKey = "filter-toggle";
  toggle.setAttribute("aria-controls", FILTER_LIST_ID); // a group of toggle buttons, no menu: no aria-haspopup
  toggle.append(el("span", null, label), icon("chevron_down"));
  const seg = el("div", "seg filter-list");
  seg.id = FILTER_LIST_ID;
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", ctx.t("panel_filter_by_reason")); // the group's own name, not one of its choices
  const show = (open) => {
    state.filterOpen = open;
    seg.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    raise(open);
    detachOutside?.();
    detachOutside = null;
    if (!open) return;
    const doc = globalThis.document;
    const outside = (event) => {
      if (!event.composedPath?.().includes(wrap)) show(false);
    };
    doc?.addEventListener?.("click", outside, true);
    detachOutside = () => doc?.removeEventListener?.("click", outside, true);
  };
  show(state.filterOpen === true);
  for (const filter of model.filters) {
    const button = el("button", null, `${filter.label} ${filter.count}`);
    button.type = "button";
    button.dataset.focusKey = `filter-${filter.id}`;
    button.setAttribute("aria-pressed", String(filter.on));
    button.addEventListener("click", () => {
      state.filter = filter.id;
      state.shown = PAGE_SIZE;
      show(false); // closed, and its listener on the document gone, before the page draws anew
      ctx.redraw();
    });
    seg.append(button);
  }
  toggle.addEventListener("click", () => show(seg.hidden));
  wrap.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || seg.hidden) return;
    event.stopPropagation?.();
    show(false);
    toggle.focus?.();
  });
  wrap.append(toggle, seg);
  return wrap;
}

// The device or area a label sits on, by the name Home Assistant shows.
function targetName(hass, row) {
  if (row.via === "area") return hass?.areas?.[row.target_id]?.name ?? null;
  const device = hass?.devices?.[row.target_id];
  return device?.name_by_user || device?.name || null;
}

const domainOf = (row) => String(row.entity_id ?? "").split(".", 1)[0];
const namedLikeDevice = (row) => Boolean(row.entity_id && row.device_name) && row.name === row.device_name;

// The entries of one device: its name, how many, and the entries below while it is open.
function foldNode(ctx, block, state, bulk, draw) {
  const box = el("div", "group");
  const toggle = el("button", "ghead");
  toggle.type = "button";
  toggle.dataset.focusKey = `fold-${block.id}`;
  toggle.setAttribute("aria-expanded", String(block.open));
  const text = el("span", "t");
  const sub = el("span", "sub", ctx.t("panel_entities_other", { count: block.rows.length }));
  const counting = foldCountText(block.rows, ctx.texts);
  if (counting) sub.append(document.createTextNode(" · "), el("span", "otherwise", counting));
  text.append(el("b", null, block.name), sub);
  const end = el("span", "end");
  toggle.append(text, end, icon("chevron_down"));
  toggle.addEventListener("click", () => {
    state.open[block.id] = !block.open;
    ctx.redraw();
  });
  const keys = bulk ? block.rows.filter((row) => selectable("excluded", row.row)).map((row) => row.row.entity_id) : [];
  if (bulk) {
    const [check, ...notes] = keys.length ? bulk.groupCheck(keys, block.name, block.open, `fold-${block.id}`)
      : [bulk.disabledCheck()];
    end.prepend(...notes);
    const line = el("div", "ghead-sel");
    line.append(check, toggle);
    box.append(line);
  } else {
    box.append(toggle);
  }
  if (block.open) {
    const list = el("ul", "rowlist");
    for (const row of block.rows) list.append(draw(row));
    box.append(list);
  }
  const item = el("li", "fold");
  item.append(box);
  return item;
}

function listNodes(ctx, model, state, hooks, hookCtx, bulk = null) {
  if (model.beyond) return [el("p", "empty-list", model.beyond)];
  if (model.noMatch) return [el("p", "empty-list", model.noMatchText)];
  const nodes = [];
  const keys = new Map(); // the ⋯ keys drawn so far (rowKey)
  for (const part of model.sections) {
    for (const group of part.groups) {
      const list = el("ul", "rowlist");
      for (const block of group.blocks) {
        const draw = (row) => rowNode(ctx, row, hooks, hookCtx, bulk, keys, block.id === null ? null : block.name);
        list.append(block.id === null ? draw(block.rows[0]) : foldNode(ctx, block, state, bulk, draw));
      }
      nodes.push(section(group.origin, null, [list]));
    }
  }
  if (model.more > 0) {
    const more = el("button", "btn more", ctx.t("panel_show_more", { count: model.more }));
    more.type = "button";
    more.dataset.focusKey = "excluded-more";
    more.addEventListener("click", () => {
      state.shown += PAGE_SIZE;
      ctx.redraw();
    });
    nodes.push(more);
  }
  return nodes;
}

// The kinds whose rows snapshot.py (exclusions) gives their entity's device_name: one entity's own row and the
// ignored Core lag. A disabled device or integration entry (a group, even with one entity), an ignored integration
// entry and a Core version skipped in HA get none: no device detail on them, not "No device".
const DEVICE_KINDS = new Set(["label", "conditional_label", "pattern", "disabled_entity", "core_lag_ignored"]);

// The focus key of an Excluded row's ⋯ and its copy entry: the reason (kind, via, label) and the entity, then what
// tells two rows of one entity and reason apart (the pattern, the helper of a conditional label, the target); rows
// that are still alike get their place among them ("-2", "-3"), counted in `keys` over one drawing.
function rowKey(item, keys) {
  const base = [item.kind, item.via ?? "", item.entity_id ?? "", item.label_id ?? ""].join("-");
  const apart = item.pattern ?? item.helper ?? item.target_id ?? null;
  const key = apart ? `${base}-${apart}` : base;
  const seen = (keys.get(key) ?? 0) + 1;
  keys.set(key, seen);
  return seen > 1 ? `${key}-${seen}` : key;
}

// "paused since Dec 22" on a paused row (v2.6), null on every other one.
function pausedSince(ctx, row) {
  const date = row.kind === "paused" ? shortDate(row.since, locale(ctx), ctx.hass?.config?.time_zone, false) : null;
  return date ? ctx.t("panel_paused_since", { date }) : null;
}

// One row: the name, then its device ("No device" without one; only for the kinds in DEVICE_KINDS) or how many entries
// it covers, and what it would count as otherwise; on the right how it counts again and, for one entry, the ⋯ menu with
// "Copy entity ID". The entity ID is also the row's tooltip. Where it was set heads the list (listNodes).
// `within`: the device whose row holds this one; then neither its name nor its detail says the device again.
function rowNode(ctx, row, hooks, hookCtx, bulk = null, keys = new Map(), within = null) {
  const check = bulk && selectable("excluded", row.row);
  const classes = ["xrow"];
  let lead = null;
  if (bulk) {
    // Selection mode (b6, Z-20261216-03): a checkbox on the left of every row, the rest of the row as before. A row
    // that cannot be undone together with others (a label on a device or an area, a pattern, a link) shows its
    // checkbox greyed out.
    classes.push("sel");
    if (check && bulk.selection.ids.has(row.row.entity_id)) classes.push("on");
    lead = check ? bulk.rowCheck(row.row.entity_id, row.name) : bulk.disabledCheck();
  }
  // The device detail only where Python gives the row its entity's device (DEVICE_KINDS); "No device" when that
  // entity has none.
  const type = namedLikeDevice(row.row)
    ? integrationName(integrationTitles(ctx.hass, locale(ctx), [domainOf(row.row)], ctx.redraw), domainOf(row.row)) : null;
  const name = within === null ? row.name : type
    ?? (row.name.startsWith(`${row.row.device_name} `) ? row.name.slice(row.row.device_name.length + 1) : row.name);
  const device = within === null && row.row.entity_id && DEVICE_KINDS.has(row.row.kind)
    // Not where the name says it already, unless that does not say which one.
    && !(row.row.device_name && !row.row.device_place && row.name.startsWith(row.row.device_name))
    ? deviceLabel(row.row) || ctx.t("panel_group_no_device") : null;
  let actions = [];
  if (row.undo.kind === "button") {
    actions = hookNodes(hooks?.reversible, "exclusionActions", row.row, hookCtx);
  } else if (row.undo.kind === "link") {
    const link = ctx.link(null, row.undo.href, row.undo.label);
    link.dataset.focusKey = `undo-${row.row.kind}-${row.row.entity_id ?? row.row.target_id ?? row.name}`;
    actions = [link];
  } else if (["resume", "count_restart"].includes(row.undo.kind) && ctx.snapshot?.actions_enabled?.[row.undo.kind] === true) {
    const { pause, repairs } = row.undo;
    const resume = el("button", "btn small", row.undo.label);
    resume.type = "button";
    resume.dataset.focusKey = pause ? `resume-${pause.kind}-${pause.target}` : "count-restart";
    resume.setAttribute("aria-label", `${row.undo.label}: ${row.name}`);
    resume.disabled = session(ctx).busy !== null;
    resume.addEventListener("click", () => void (pause ? resumePauses(ctx, [pause], row.name) : countRestart(ctx, repairs)));
    actions = [resume];
  } else if (row.undo.kind === "more_info") {
    const link = ctx.moreInfo(null, row.undo.entityId, row.undo.label, row.undo.href);
    link.dataset.focusKey = `undo-${row.row.kind}-${row.undo.entityId}`;
    actions = [link];
  }
  if (row.entityId) {
    // The ⋯ menu with "Copy entity ID" on every row of one entity, as on Zombies and Updates (a tooltip alone is
    // out of reach on touch); its keys tell the rows apart (rowKey), since one entity can have several rows.
    const key = rowKey(row.row, keys);
    const copy = entityIdItem(ctx.t("panel_action_copy_id"), row.entityId,
      { focusKey: `copy-${key}`, failed: ctx.t("panel_copy_failed") });
    actions = [...actions, ...rowMenu(ctx, [copy], `more-${key}`)];
  }
  // A disabled entry has no dialog in Home Assistant.
  const open = bulk || !row.entityId || row.row.kind === "disabled_entity" ? null : ctx.moreInfo(null, row.entityId, undefined, entityHref(row.entityId));
  if (open) open.dataset.focusKey = `entry-${rowKey(row.row, new Map())}`;
  // In the warning colour: undoing this one costs points.
  const otherwise = row.wouldCount && row.row.kind !== "paused" ? { text: row.wouldCount, className: "otherwise" } : null;
  const node = listRow(ctx, {
    className: classes.join(" "),
    name,
    open,
    details: [device, within === null ? type : null, row.twin ? row.entityId : null, row.detail, pausedSince(ctx, row.row), otherwise],
    lead,
    actions,
  });
  node.dataset.kind = row.row.kind;
  if (row.entityId) {
    node.title = row.entityId; // the entity ID as the row's tooltip (and in its ⋯ menu)
    // A link in place of Undo names it as P4's icon button does ("Open device: sensor.x"), for screen readers.
    for (const link of actions) {
      if (link?.tagName === "A") link.setAttribute("aria-label", `${link.textContent}: ${row.entityId}`);
    }
  }
  const item = el("li");
  item.dataset.key = rowKey(row.row, new Map());
  item.append(node);
  return item;
}
