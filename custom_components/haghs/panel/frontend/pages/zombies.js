// The zombie entities (/haghs/zombies; "zombie" as in the docs and the sensor attributes). One line under the title says
// what that means. Grouped by device, integration or area with what each group brings once it is solved, or as one
// list; search by name, device or entity ID. A tap on an entry opens it in Home Assistant; its ⋯ menu ignores, disables
// or deletes it (row-actions-irreversible.js, zombieMoreMenu; without that module a menu with only "Copy entity ID").
// "Select" picks several for one action (bulk-page.js). Grouping and order sit in one menu (view-menu.js); the orders
// are kept per browser (zombie-sort.js). What all entries of a group share (why the value is missing, the device's
// name) stands once in the group's head, not on every row.
import { bulkPage } from "../bulk-page.js";
import { el, entityIdItem, icon } from "../dom.js";
import { PAGE_SIZE, deviceLabel, relativeTime, zombieView } from "../displays.js";
import { PAGE_STYLES } from "../displays-styles.js";
import { integrationName, integrationTitles } from "../integration-names.js";
import { listRow, listToolbar, pageHead, searchBox } from "../list-pages.js";
import { entityHref } from "../overview-lists.js";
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
  state.mode ??= "device";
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
  page.append(el("style", null, PAGE_STYLES));
  // Integration groups are headed by the integration's name; HA's titles come in after the first draw.
  const domains = (ctx.snapshot?.zombies?.groups?.integration ?? []).map((group) => group?.key);
  // An entry named just like its device says what it is instead ("Media player").
  if (state.mode === "device") domains.push(...(ctx.snapshot?.zombies?.items ?? []).filter(isDevice).map(domainOf));
  const titles = integrationTitles(ctx.hass, locale(ctx), domains, ctx.redraw);
  const view = () => ({ ...zombieView(ctx.snapshot, ctx.texts, { ...state, titles }, locale(ctx), timeZone), titles });
  const model = view();
  const bulk = bulkPage(ctx, "zombies", state);

  page.append(pageHead(ctx.t("panel_zombies_title"),
    model.empty ? null : [model.head.chip, model.head.cost].filter(Boolean).join(" · "), ctx.t("panel_zombies_what")));
  if (model.empty) {
    bulk?.clear();
    // Before the first complete calculation the banner above says so; "none" is not known yet.
    if (ctx.snapshot?.complete !== false) page.append(el("p", "empty-list", ctx.t("panel_zombies_empty")));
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
  const filters = listToolbar();
  if (state.viewOpen) filters.classList.add("view-open");
  filters.append(searchBox(search), viewMenu(ctx, state, model, page, filters));
  if (bulk) filters.append(bulk.selectButton());
  page.append(filters);

  const box = el("section", "section");
  const body = el("div", "rowlist");
  const selecting = bulk?.on ? bulk : null;
  let bar = null;
  if (selecting) {
    box.classList.add("selecting");
    // Escape in the list or in the toolbar above it (search, View, Select) leaves the selection mode.
    for (const node of [box, filters]) node.addEventListener("keydown", (event) => selecting.keydown(event));
    selecting.match(model.matching, ctx.snapshot?.zombies?.items);
    bar = selecting.bar(state.query);
    box.append(bar);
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
  // The selection's action bar follows the rows and stays at the bottom of the view while they scroll.
  box.append(body, ...(bar ? [bar.dock] : []));
  const notes = el("div", "notes");
  for (const key of ["undo", "delete"]) {
    notes.append(el("p", "note", ctx.t(`panel_zombies_actions_${key}`)));
  }
  page.append(box, notes);
  return page;
}

// Why the values of a group are missing, when it is the same for all of them and says more than "no answer".
function sharedReason(group) {
  const reasons = new Set(group.matching.map((item) => item.reason));
  return reasons.size === 1 ? [...reasons][0] : null;
}

function reasonOf(ctx, reason) {
  return reason && reason !== "unavailable" ? ctx.t(`panel_reason_${reason}`) : null;
}

function listNodes(ctx, model, state, hooks, bulk = null) {
  if (model.noMatch) return [el("p", "empty-list", ctx.t("panel_no_match"))];
  if (model.flat) {
    return [
      ...model.flat.rows.map((row) => zombieRowNode(ctx, row, hooks, bulk, model.mode, model.titles)),
      ...moreButton(ctx, state, "none", model.flat.more),
    ];
  }
  const nodes = [];
  for (const group of model.groups) {
    const box = el("div", "group");
    const shared = sharedReason(group);
    const toggle = el("button", "ghead");
    toggle.type = "button";
    toggle.dataset.focusKey = `group-${group.id}`;
    toggle.setAttribute("aria-expanded", String(group.open));
    const text = el("span", "t");
    text.append(el("b", null, group.name), el("span", "sub", [group.sub, reasonOf(ctx, shared)].filter(Boolean).join(" · ")));
    const end = el("span", "end");
    if (group.cost !== null) {
      const cost = el("span", "cost", group.cost > 0 ? `−${group.cost}` : "< 1");
      cost.setAttribute("role", "img");
      cost.setAttribute("aria-label", group.cost > 0
        ? ctx.t("panel_cause_cost", { points: group.cost }) : ctx.t("panel_cause_cost_small"));
      end.append(cost);
    }
    toggle.append(text, end, icon("chevron_down"));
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
      for (const row of group.rows) box.append(zombieRowNode(ctx, row, hooks, bulk, model.mode, model.titles, shared));
      box.append(...moreButton(ctx, state, group.id, group.more));
    }
    nodes.push(box);
  }
  return nodes;
}

function moreButton(ctx, state, key, more) {
  if (more <= 0) return [];
  const button = el("button", "btn more", ctx.t("panel_show_more", { count: Math.min(PAGE_SIZE, more) }));
  button.type = "button";
  button.dataset.focusKey = `more-${key}`;
  button.addEventListener("click", () => {
    state.shown[key] = (state.shown[key] ?? PAGE_SIZE) + PAGE_SIZE;
    ctx.redraw();
  });
  return [button];
}

// Where an entry belongs, unless the group's head says it: its device, else its integration.
function origin(ctx, item, mode, titles) {
  if (mode === "device") return null;
  if (item.device_name) return deviceLabel(item);
  if ((mode === "area" || mode === "none") && item.integration) return integrationName(titles, item.integration);
  return ctx.t("panel_group_no_device");
}

function isDevice(item) {
  return Boolean(item?.device_name) && item.name === item.device_name;
}

function domainOf(item) {
  return String(item.entity_id).split(".", 1)[0];
}

// "Battery", not "Terrace sensor Battery", under the device's own head.
function shortName(item, name, mode, titles) {
  if (mode !== "device" || !item.device_name) return name;
  if (isDevice(item)) return integrationName(titles, domainOf(item));
  return name.startsWith(`${item.device_name} `) ? name.slice(item.device_name.length + 1) : name;
}

function zombieRowNode(ctx, row, hooks, bulk = null, mode = null, titles = {}, shared = null) {
  const item = row.item ?? {};
  const classes = ["zrow"];
  if (bulk) {
    classes.push("sel");
    if (bulk.selection.ids.has(row.entityId)) classes.push("on");
  }
  const ago = relativeTime(item.since, locale(ctx));
  const hookCtx = hookContext(ctx);
  let actions = hookNodes(hooks?.irreversible, "zombieMoreMenu", item, hookCtx);
  // Without that module (not shipped, or not loaded yet) the row keeps Ignore and its entity ID.
  if (actions.length === 0 && row.entityId) {
    const copy = entityIdItem(ctx.t("panel_action_copy_id"), row.entityId, { failed: ctx.t("panel_copy_failed") });
    actions = [...hookNodes(hooks?.reversible, "zombieActions", item, hookCtx),
      ...rowMenu(ctx, [copy], `menu-${row.entityId}`)]; // not "more-": that is Show more
  }
  // While selecting, a tap on the text belongs to the selection, not to Home Assistant.
  const open = bulk || !row.entityId ? null : ctx.moreInfo(null, row.entityId, undefined, entityHref(row.entityId));
  if (open) open.dataset.focusKey = `entry-${row.entityId}`;
  const node = listRow(ctx, {
    className: classes.join(" "),
    name: shortName(item, row.name, mode, titles),
    open,
    details: [
      origin(ctx, item, mode, titles),
      shared ? null : reasonOf(ctx, item.reason),
      ago ? { text: ago, title: row.since } : null,
    ],
    lead: bulk ? bulk.rowCheck(row.entityId, row.name) : null,
    actions,
  });
  node.dataset.entityId = row.entityId;
  return node;
}
