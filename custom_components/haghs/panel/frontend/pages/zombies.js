// Zombies page (/haghs/zombies, SPEC item 6): the zombies grouped by device, integration or area with the gain per
// group from the snapshot, or as one list; search by name, device or entity ID; per zombie its device, reason, since when
// (relative, the exact time as tooltip), the neutral "can be deleted" chip and its entity ID. The buttons come from
// the optional hooks: the one main action Ignore from P4 (`row-actions.js`, zombieActions), the ⋯ menu with Disable,
// Delete and Open in Home Assistant from P7 (`row-actions-irreversible.js`, zombieMoreMenu); a module that is not
// shipped means no buttons (b5: without P7 a ⋯ menu with only "Copy entity ID"). Q8: "Select" picks several zombies for one bulk action (bulk-page.js).
// #290 (Q4b): the order of the groups (by size or by name) and of the zombies inside them (name, since newest or
// oldest first), both kept per browser (zombie-sort.js). b4 (U2): the three choices sit in one View menu
// (view-menu.js); a group of one entry was a plain row with its gain chip, without a header (b6: headed like every
// group, Z-20261216-03). b5 (Z-20261214-14): the
// search, View and Select stand in their own toolbar above the list card; a gain chip only from one point on (no "+0"
// and no reason why), the gain of all zombies in the page header; the entity ID sits in the row's ⋯ menu; grouped by
// device, a row no longer repeats the device its group is headed by. Owner design (2026-12-14): the title with
// "4 of 64 entities · cost 12 points" above the toolbar, outside the card; an amber dot before each row; its second
// line starts with the device, else the integration.
import { bulkPage } from "../bulk-page.js";
import { el, entityIdItem } from "../dom.js";
import { PAGE_SIZE, relativeTime, zombieView } from "../displays.js";
import { idText } from "../id-text.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { infoNote } from "../info.js";

import { integrationName, integrationTitles } from "../integration-names.js";
import { listRow, listToolbar, pageHead, searchBox } from "../list-pages.js";
import { hookContext, hookNodes, rowHooks } from "../row-hooks.js";
import { rowMenu, viewMenu } from "../view-menu.js";
import { readGroupOrder, readSortOrder } from "../zombie-sort.js";

export const available = true;

// ctx.state: the grouping, the search, which groups are open and how many rows each shows, per entry; the group
// and row orders are the browser's (localStorage), the same for every entry.
export function pageState(ctx) {
  const state = ctx.state;
  if (state.entryId !== ctx.entry?.entry_id) {
    state.entryId = ctx.entry?.entry_id;
    state.query = "";
    state.open = {};
    state.shown = {};
    state.viewOpen = false;
  }
  state.mode ??= "integration";
  state.sort ??= readSortOrder();
  state.groupOrder ??= readGroupOrder();
  return state;
}

export function locale(ctx) {
  return ctx.hass?.locale?.language ?? ctx.hass?.language ?? "en";
}

export function render(ctx) {
  const state = pageState(ctx);
  const timeZone = ctx.hass?.config?.time_zone;
  const hooks = rowHooks(ctx.redraw);
  const page = el("div", "page");
  page.append(el("style", null, DISPLAY_STYLES));
  const card = el("section", "card");
  // Integration groups are headed by the integration's name; HA's titles come in after the first draw.
  const domains = (ctx.snapshot?.zombies?.groups?.integration ?? []).map((group) => group?.key);
  const titles = integrationTitles(ctx.hass, locale(ctx), domains, ctx.redraw);
  const view = () => ({ ...zombieView(ctx.snapshot, ctx.texts, { ...state, titles }, locale(ctx), timeZone), titles });
  const model = view();
  const bulk = bulkPage(ctx, "zombies", state);

  // b5 (owner design): the title and "4 of 64 entities · cost 12 points" above the toolbar, outside the card.
  page.append(pageHead(ctx.t("panel_zombies_title"),
    [model.head.chip, model.head.cost].filter(Boolean).join(" · ")));
  if (model.empty) {
    bulk?.clear();
    card.append(el("div", "clear", ctx.t("panel_zombies_empty")));
    page.append(card);
    return page;
  }

  const search = el("input", "search");
  search.type = "search";
  search.value = state.query;
  search.placeholder = ctx.t("panel_search");
  // The placeholder is the owner design's short one; screen readers hear all the search covers.
  search.setAttribute("aria-label", ctx.t("panel_search_label"));
  search.dataset.focusKey = "zombie-search";
  // Focus comes back after every redraw: put the caret after the text, not before it.
  search.addEventListener("focus", () => search.setSelectionRange(search.value.length, search.value.length));
  // b4 (U2): grouping, group order and sort in one View menu next to the search. b5: in the toolbar above the card,
  // which lets the open menu out (class view-open).
  const filters = listToolbar();
  filters.className = "filters list-toolbar zombie-filters";
  if (state.viewOpen) filters.classList.add("view-open");
  filters.append(searchBox(search), viewMenu(ctx, state, model, page, filters));
  if (bulk) filters.append(bulk.selectButton());
  page.append(filters);

  const body = el("div", "zlist");
  const selecting = bulk?.on ? bulk : null;
  let bar = null;
  if (selecting) {
    card.classList.add("selecting");
    // Escape in the list or in the toolbar above it (search, View, Select) leaves the selection mode, as before b5.
    for (const node of [card, filters]) node.addEventListener("keydown", (event) => selecting.keydown(event));
    selecting.match(model.matching, ctx.snapshot?.zombies?.items);
    bar = selecting.bar(state.query);
    card.append(bar);
  }
  // Typing redraws only the list, so the field keeps its caret and the keyboard stays open on phones.
  search.addEventListener("input", () => {
    state.query = search.value;
    const next = view();
    if (selecting) {
      selecting.match(next.matching, ctx.snapshot?.zombies?.items);
      const fresh = selecting.bar(state.query);
      bar.replaceWith(fresh);
      bar.dock.replaceWith(fresh.dock);
      bar = fresh;
    }
    body.replaceChildren(...listNodes(ctx, next, state, hooks, selecting));
  });
  body.append(...listNodes(ctx, model, state, hooks, selecting));
  // The selection's action bar (b6) follows the rows and stays at the bottom of the view while they scroll.
  // b6 (Z-20261216-03): "How the actions work" with its three lines in sight (gain chip, undo, Delete); the rest of
  // the explanation behind its (i).
  const lines = ["panel_zombies_actions_gain", "panel_zombies_actions_undo", "panel_zombies_actions_delete"]
    .map((key) => ctx.t(key));
  const note = infoNote(ctx.t("panel_zombies_actions_title"), ctx.t("panel_zombies_note"), ctx.t("panel_info_more"),
    { key: "zombies", lines });
  card.append(body, ...(bar ? [bar.dock] : []), note);
  page.append(card);
  return page;
}

function listNodes(ctx, model, state, hooks, bulk = null) {
  if (model.noMatch) return [el("div", "clear", ctx.t("panel_no_match"))];
  if (model.flat) {
    return [
      ...model.flat.rows.map((row) => zombieRowNode(ctx, row, hooks, bulk, model.mode, model.titles)),
      ...moreButton(ctx, state, "none", model.flat.more),
    ];
  }
  const nodes = [];
  for (const group of model.groups) {
    // b6 (Z-20261216-03): a group of one has the same header as the others (name, count, its gain chip), open at
    // first; drawn as a plain row it read as a row of the group above it.
    const box = el("div", "group");
    const toggle = el("button", "ghead");
    toggle.type = "button";
    toggle.dataset.focusKey = `group-${group.id}`;
    toggle.setAttribute("aria-expanded", String(group.open));
    // The group name may be an integration's domain (Z-20261220-01, id-text.js).
    toggle.append(el("span", "caret", group.open ? "▾" : "▸"), idText(el("b"), group.name), el("span", "sub", group.sub));
    const end = el("span", "end");
    if (group.chip) end.append(el("span", "gain", group.chip));
    toggle.append(end);
    toggle.addEventListener("click", () => {
      state.open[group.id] = !group.open;
      ctx.redraw();
    });
    if (bulk) {
      // The group's checkbox takes its matching zombies, also while it is closed ("3 of 7 selected" then).
      const [check, ...notes] = bulk.groupCheck(group.matching.map((item) => item.entity_id), group.name, group.open,
        group.id);
      end.prepend(...notes);
      const line = el("div", "ghead-sel");
      line.append(check, toggle);
      box.append(line);
    } else {
      box.append(toggle);
    }
    if (group.open) {
      for (const row of group.rows) box.append(zombieRowNode(ctx, row, hooks, bulk, model.mode, model.titles));
      box.append(...moreButton(ctx, state, group.id, group.more));
    }
    nodes.push(box);
  }
  return nodes;
}

function moreButton(ctx, state, key, more) {
  if (more <= 0) return [];
  const button = el("button", "btn small more", ctx.t("panel_show_more", { count: Math.min(PAGE_SIZE, more) }));
  button.type = "button";
  button.dataset.focusKey = `more-${key}`;
  button.addEventListener("click", () => {
    state.shown[key] = (state.shown[key] ?? PAGE_SIZE) + PAGE_SIZE;
    ctx.redraw();
  });
  return [button];
}

// One zombie (b4, U2; b5 at most two lines): name, then device ("No device" without one; left out under a device's
// group heading), why and since when (relative; the exact time as tooltip), Ignore and the ⋯ menu (with the entity
// ID) on the right. `mode`: the page's grouping. b6: no group name or gain chip on the row any more; every group,
// also a group of one, carries them in its header.
// The row's first detail (owner design: "<device or integration> · …"): its device, else its integration's name;
// grouped by integration (the heading names it) or by device (its group is "No device") "No device" as before, and
// where neither is known.
function origin(ctx, item, mode, titles) {
  if (item.device_name) return item.device_name;
  if ((mode === "area" || mode === "none") && item.integration) return integrationName(titles, item.integration);
  return ctx.t("panel_group_no_device");
}

function statusDot() {
  const dot = el("span", "zdot");
  dot.setAttribute("aria-hidden", "true");
  return dot;
}

function zombieRowNode(ctx, row, hooks, bulk = null, mode = null, titles = {}) {
  const item = row.item ?? {};
  const classes = ["zrow"];
  if (bulk) {
    // Selection mode (b6, Z-20261216-03): the checkbox on the left in the dot's place, text and buttons as before.
    classes.push("sel");
    if (bulk.selection.ids.has(row.entityId)) classes.push("on");
  }
  // Under a device's group heading the device stands once, in the heading (b6: also in a group of one).
  const underDevice = mode === "device";
  const ago = relativeTime(item.since, locale(ctx));
  const hookCtx = hookContext(ctx);
  const more = hookNodes(hooks?.irreversible, "zombieMoreMenu", item, hookCtx);
  // Without P7 (not shipped, or not loaded yet) the entity ID keeps a ⋯ menu of its own (b5).
  if (more.length === 0 && row.entityId) {
    const copy = entityIdItem(ctx.t("panel_action_copy_id"), row.entityId, { failed: ctx.t("panel_copy_failed") });
    more.push(...rowMenu(ctx, [copy], `menu-${row.entityId}`)); // not "more-": that is Show more
  }
  const actions = [...hookNodes(hooks?.reversible, "zombieActions", item, hookCtx), ...more];
  const node = listRow(ctx, {
    className: classes.join(" "),
    name: row.name,
    details: [
      underDevice ? null : origin(ctx, item, mode, titles),
      row.why,
      ago ? { text: ago, title: row.since } : null,
    ],
    tags: [row.removable ? el("span", "hint", row.removable) : null],
    // b5 (owner design): an amber status dot before the row; the checkbox takes its place while selecting.
    lead: bulk ? bulk.rowCheck(row.entityId, row.name) : statusDot(),
    actions,
  });
  node.dataset.entityId = row.entityId;
  return node;
}
