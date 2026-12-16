// Excluded page (/haghs/excluded, SPEC item 4): what is disabled or ignored and why, read-only from the snapshot's
// `exclusions`: a filter by kind with the counts, the rows grouped by where they were set, per row its name and
// device. b5 (Z-20261214-14, owner design 2026-12-14): the page's title and one line ("11 entries · Not counted in
// the score · grouped by reason") above a toolbar (search, the filter as a menu pill, Select); where it was set heads
// its rows once, outside the cards, with one card per reason; a row has its name, its device and, only where it would
// count otherwise, the amber chip "counts as a zombie otherwise" on a line of its own; Undo (an arrow back) and Enable
// (an eye) are icon buttons whose names carry the entity ID, which is also the row's tooltip; every row of one entity
// has a ⋯ menu with "Copy entity ID", as on Zombies and Updates, so the ID is reachable on touch too. The Undo and
// Enable buttons come from P4's optional hook (`row-actions.js`, exclusionActions); what is not one entity's own
// setting links to the place where it is changed (device, area, integration, the settings; SPEC §14 decision 3).
// A search field (#290) narrows every row of the snapshot by name, entity ID, device or integration, together with
// the chosen filter. An integration matches by its domain, the frontend's own title and the title the Zombies page
// heads its groups with (integration-names.js). Q8: "Select" picks several single-entity exclusions for one bulk
// Undo (bulk-page.js); link rows keep their link and get no checkbox.
import { bulkPage } from "../bulk-page.js";
import { el, entityIdItem, icon } from "../dom.js";
import { PAGE_SIZE, excludedView, settingsLink } from "../displays.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { integrationTitles } from "../integration-names.js";
import { integrationNames, rowDomains, searchField } from "../list-filter.js";
import { listRow, listToolbar, pageHead, searchBox } from "../list-pages.js";
import { hookContext, hookNodes, rowHooks } from "../row-hooks.js";
import { selectable } from "../selection.js";
import { rowMenu } from "../view-menu.js";
import { available as settingsAvailable } from "./settings.js";
import { locale } from "./zombies.js";

export const available = true;

const FILTER_LIST_ID = "haghs-excluded-filters";

// The selection's filter key: the filter the view applied (it falls back to "all" while the chosen one has no rows,
// displays.js) and the search, so a switch back to the chosen filter counts as a filter change, not an update.
function filterKey(model, state) {
  const applied = model.filters?.find((filter) => filter.on)?.id ?? "all";
  return `${applied}|${state.query ?? ""}`;
}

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
    state.filterOpen = false; // another entry's filter list starts closed, like the Zombies page's View menu
  }
  state.query ??= "";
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
  const titles = integrationTitles(ctx.hass, locale(ctx), items.flatMap(rowDomains), ctx.redraw);
  const names = (domain) => [titles[domain] ?? null, localized(domain)];
  const view = () => excludedView(ctx.snapshot, ctx.texts, state, settingsHref, names);
  const model = view();
  const bulk = bulkPage(ctx, "excluded", state);
  const page = el("div", "page");
  // b5 (owner design): the page is titled as its tab ("Excluded"), the line below says how many there are (all of
  // the snapshot's counts, like the Zombies page's "4 of 64 entities") and what they are.
  const total = model.empty ? null
    : ctx.t(model.total === 1 ? "panel_excluded_total_one" : "panel_excluded_total", { count: model.total });
  page.append(el("style", null, DISPLAY_STYLES),
    pageHead(ctx.t("panel_tab_excluded"), [total, ctx.t("panel_excluded_sub")].filter(Boolean).join(" · ")));
  if (model.empty) {
    // No toolbar without exclusions (the last one undone while the filter list was open): the list is closed and its
    // listener on the document goes, as when the page is left.
    leave(state);
    bulk?.clear();
    const card = el("section", "card");
    card.append(el("div", "clear", ctx.t("panel_excluded_empty")));
    page.append(card);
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
        selecting.match(next.matching, filterKey(next, state));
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
  const selecting = bulk?.on ? bulk : null;
  let bar = null;
  if (selecting) {
    body.classList.add("selecting");
    // Escape in the lists or in the toolbar above them (search, filter, Select) leaves the selection mode.
    for (const node of [body, filters]) node.addEventListener("keydown", (event) => selecting.keydown(event));
    selecting.match(model.matching, filterKey(model, state));
    bar = selecting.bar(state.query);
    body.append(bar);
  }
  body.append(...listNodes(ctx, model, state, hooks, hookCtx, selecting));
  // The selection's action bar (b6) follows the lists and stays at the bottom of the view while they scroll.
  if (bar) body.append(bar.dock);
  page.append(body);
  if (model.truncated) page.append(el("div", "note", model.truncated));
  return page;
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

// A message in place of the lists (no hit, beyond the snapshot's limit), in a card like the lists'.
function messageCard(text) {
  const card = el("section", "card");
  card.append(el("div", "clear", text));
  return card;
}

function listNodes(ctx, model, state, hooks, hookCtx, bulk = null) {
  if (model.beyond) return [messageCard(model.beyond)];
  if (model.noMatch) return [messageCard(model.noMatchText)];
  const nodes = [];
  const keys = new Map(); // the ⋯ keys drawn so far (rowKey)
  for (const section of model.sections) {
    // b5 (owner design): where it was set heads its rows once, outside the card; one card per reason.
    for (const group of section.groups) {
      const card = el("section", "card xcard");
      const list = el("ul", "rows");
      for (const row of group.rows) list.append(rowNode(ctx, row, hooks, hookCtx, bulk, keys));
      card.append(list);
      nodes.push(el("h2", "xgroup", group.origin), card); // under the page's h1, like the other lists' headings
    }
  }
  if (model.more > 0) {
    const more = el("button", "btn small more", ctx.t("panel_show_more", { count: model.more }));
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

// One row (b4, U2; b5 owner design): the name, then the device for one entity's row ("No device" without one; only
// for the kinds in DEVICE_KINDS) or "n entities" / "integration entry", and only where it would count otherwise the
// chip "counts as a zombie otherwise" on a line of its own; on the right the undo (P4's icon button, its name with the
// entity ID, or the link to its place) and, on a row of one entity, the ⋯ menu with "Copy entity ID" (also where
// the row has no action). The entity ID is also the row's tooltip. Where it was set heads the group (listNodes).
function rowNode(ctx, row, hooks, hookCtx, bulk = null, keys = new Map()) {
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
  const device = row.row.entity_id && DEVICE_KINDS.has(row.row.kind)
    ? row.row.device_name || ctx.t("panel_group_no_device") : null;
  let actions = [];
  if (row.undo.kind === "button") {
    actions = hookNodes(hooks?.reversible, "exclusionActions", row.row, hookCtx);
  } else if (row.undo.kind === "link") {
    const link = ctx.link(null, row.undo.href, row.undo.label);
    link.dataset.focusKey = `undo-${row.row.kind}-${row.row.entity_id ?? row.row.target_id ?? row.name}`;
    actions = [link];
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
  const node = listRow(ctx, {
    className: classes.join(" "),
    name: row.name,
    details: [device, row.detail],
    badges: [row.wouldCount ? el("span", "chip warn", row.wouldCount) : null],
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
  item.append(node);
  return item;
}
