// Zombies page (/haghs/zombies, SPEC item 6): the zombies grouped by device, integration or area with the gain per
// group from the snapshot, or as one list; search by name or entity ID; per zombie its reason, since when and the
// neutral "can be deleted" chip. The buttons come from the optional hooks: Ignore and Disable from P4
// (`row-actions.js`, zombieActions), "More" with Delete from P7 (`row-actions-irreversible.js`, zombieMoreMenu); a
// module that is not shipped means no buttons. Q8: "Select" picks several zombies for one bulk action (bulk-page.js).
// #290 (Q4b): the order of the groups (by size or by name) and of the zombies inside them (name, since newest or
// oldest first), both kept per browser (zombie-sort.js).
import { bulkPage } from "../bulk-page.js";
import { el } from "../dom.js";
import { PAGE_SIZE, groupModes, groupOrderModes, sortModes, zombieView } from "../displays.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { infoNote } from "../info.js";

import { integrationTitles } from "../integration-names.js";
import { hookContext, hookNodes, rowHooks } from "../row-hooks.js";
import { readGroupOrder, readSortOrder, writeGroupOrder, writeSortOrder } from "../zombie-sort.js";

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
  const view = () => zombieView(ctx.snapshot, ctx.texts, { ...state, titles }, locale(ctx), timeZone);
  const model = view();
  const bulk = bulkPage(ctx, "zombies", state);

  const head = el("div", "card-head wrap");
  head.append(el("span", "t", ctx.t("panel_zombies_title")), el("span", "chip", model.head.chip));
  if (model.head.cap) head.append(el("span", "cap", model.head.cap));
  card.append(head);
  if (model.empty) {
    card.append(el("div", "clear", ctx.t("panel_zombies_empty")));
    page.append(card);
    return page;
  }

  const filters = el("div", "filters zombie-filters");
  const seg = el("div", "seg");
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", ctx.t("panel_group_by"));
  for (const option of groupModes(ctx.texts)) {
    const button = el("button", null, option.label);
    button.type = "button";
    button.dataset.focusKey = `group-${option.mode}`;
    button.setAttribute("aria-pressed", String(option.mode === model.mode));
    button.addEventListener("click", () => {
      state.mode = option.mode;
      ctx.redraw();
    });
    seg.append(button);
  }
  // The group order only where there are groups; without them the control is not drawn.
  const order = model.mode === "none" ? null : el("div", "seg group-order");
  if (order) {
    order.setAttribute("role", "group");
    order.setAttribute("aria-label", ctx.t("panel_group_order_by"));
    for (const option of groupOrderModes(ctx.texts)) {
      const button = el("button", null, option.label);
      button.type = "button";
      button.dataset.focusKey = `group-order-${option.order}`;
      button.setAttribute("aria-pressed", String(option.order === model.groupOrder));
      button.addEventListener("click", () => {
        state.groupOrder = option.order;
        writeGroupOrder(option.order);
        ctx.redraw();
      });
      order.append(button);
    }
  }
  const sort = el("div", "seg sort");
  sort.setAttribute("role", "group");
  sort.setAttribute("aria-label", ctx.t("panel_sort_by"));
  for (const option of sortModes(ctx.texts)) {
    const button = el("button", null, option.label);
    button.type = "button";
    button.dataset.focusKey = `sort-${option.sort}`;
    button.setAttribute("aria-pressed", String(option.sort === model.sort));
    button.addEventListener("click", () => {
      state.sort = option.sort;
      writeSortOrder(option.sort);
      ctx.redraw();
    });
    sort.append(button);
  }
  const search = el("input", "search");
  search.type = "search";
  search.value = state.query;
  search.placeholder = ctx.t("panel_search");
  search.setAttribute("aria-label", ctx.t("panel_search"));
  search.dataset.focusKey = "zombie-search";
  // Focus comes back after every redraw: put the caret after the text, not before it.
  search.addEventListener("focus", () => search.setSelectionRange(search.value.length, search.value.length));
  filters.append(...[seg, order, sort, search].filter(Boolean));
  if (bulk) filters.append(bulk.selectButton());
  card.append(filters);

  const body = el("div", "zlist");
  const selecting = bulk?.on ? bulk : null;
  let bar = null;
  if (selecting) {
    card.classList.add("selecting");
    card.addEventListener("keydown", (event) => selecting.keydown(event));
    selecting.match(model.matching);
    bar = selecting.bar(state.query);
    card.append(bar);
  }
  // Typing redraws only the list, so the field keeps its caret and the keyboard stays open on phones.
  search.addEventListener("input", () => {
    state.query = search.value;
    const next = view();
    if (selecting) {
      selecting.match(next.matching);
      const fresh = selecting.bar(state.query);
      bar.replaceWith(fresh);
      bar = fresh;
    }
    body.replaceChildren(...listNodes(ctx, next, state, hooks, selecting));
  });
  body.append(...listNodes(ctx, model, state, hooks, selecting));
  card.append(body, infoNote(ctx.t("panel_zombies_note_short"), ctx.t("panel_zombies_note"), ctx.t("panel_info_more"),
    { key: "zombies" }));
  page.append(card);
  return page;
}

function listNodes(ctx, model, state, hooks, bulk = null) {
  if (model.noMatch) return [el("div", "clear", ctx.t("panel_no_match"))];
  if (model.flat) {
    return [
      ...model.flat.rows.map((row) => zombieRowNode(ctx, row, hooks, bulk)),
      ...moreButton(ctx, state, "none", model.flat.more),
    ];
  }
  const nodes = [];
  for (const group of model.groups) {
    const box = el("div", "group");
    const toggle = el("button", "ghead");
    toggle.type = "button";
    toggle.dataset.focusKey = `group-${group.id}`;
    toggle.setAttribute("aria-expanded", String(group.open));
    toggle.append(el("span", "caret", group.open ? "▾" : "▸"), el("b", null, group.name), el("span", "sub", group.sub));
    const end = el("span", "end");
    if (group.blocked) end.append(el("span", "why-zero", group.blocked));
    if (group.chip) end.append(el("span", group.zero ? "gain zero" : "gain", group.chip));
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
      for (const row of group.rows) box.append(zombieRowNode(ctx, row, hooks, bulk));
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

function zombieRowNode(ctx, row, hooks, bulk = null) {
  const node = el("div", "zrow");
  node.dataset.entityId = row.entityId;
  if (bulk) {
    // Selection mode: a checkbox instead of the row's buttons.
    node.classList.add("sel");
    if (bulk.selection.ids.has(row.entityId)) node.classList.add("on");
    node.append(bulk.rowCheck(row.entityId, row.name));
  }
  const text = el("div", "txt");
  text.append(document.createTextNode(row.name));
  if (row.name !== row.entityId) text.append(el("span", "why", row.entityId));
  const small = el("small");
  small.append(document.createTextNode(row.since ? `${row.why} · ${row.since}` : row.why));
  if (row.removable) small.append(el("span", "chip inline", row.removable));
  text.append(small);
  node.append(text);
  if (bulk) return node;
  const hookCtx = hookContext(ctx);
  const actions = [
    ...hookNodes(hooks?.reversible, "zombieActions", row.item, hookCtx),
    ...hookNodes(hooks?.irreversible, "zombieMoreMenu", row.item, hookCtx),
  ];
  if (actions.length) {
    const box = el("div", "acts");
    box.append(...actions);
    node.append(box);
  }
  return node;
}
