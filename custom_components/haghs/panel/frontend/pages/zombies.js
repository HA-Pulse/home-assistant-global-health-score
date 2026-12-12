// Zombies page (/haghs/zombies, SPEC item 6): the zombies grouped by device, integration or area with the gain per
// group from the snapshot, or as one list; search by name or entity ID; per zombie its reason, since when and the
// neutral "can be deleted" chip. The buttons come from the optional hooks: Ignore and Disable from P4
// (`row-actions.js`, zombieActions), "More" with Delete from P7 (`row-actions-irreversible.js`, zombieMoreMenu); a
// module that is not shipped means no buttons.
import { el } from "../dom.js";
import { PAGE_SIZE, groupModes, zombieView } from "../displays.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { infoNote } from "../info.js";

import { integrationTitles } from "../integration-names.js";
import { hookContext, hookNodes, rowHooks } from "../row-hooks.js";

export const available = true;

// ctx.state: the grouping, the search, which groups are open and how many rows each shows, per entry.
export function pageState(ctx) {
  const state = ctx.state;
  if (state.entryId !== ctx.entry?.entry_id) {
    state.entryId = ctx.entry?.entry_id;
    state.query = "";
    state.open = {};
    state.shown = {};
  }
  state.mode ??= "integration";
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

  const head = el("div", "card-head wrap");
  head.append(el("span", "t", ctx.t("panel_zombies_title")), el("span", "chip", model.head.chip));
  if (model.head.cap) head.append(el("span", "cap", model.head.cap));
  card.append(head);
  if (model.empty) {
    card.append(el("div", "clear", ctx.t("panel_zombies_empty")));
    page.append(card);
    return page;
  }

  const filters = el("div", "filters");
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
  const search = el("input", "search");
  search.type = "search";
  search.value = state.query;
  search.placeholder = ctx.t("panel_search");
  search.setAttribute("aria-label", ctx.t("panel_search"));
  search.dataset.focusKey = "zombie-search";
  // Focus comes back after every redraw: put the caret after the text, not before it.
  search.addEventListener("focus", () => search.setSelectionRange(search.value.length, search.value.length));
  filters.append(seg, search);
  card.append(filters);

  const body = el("div", "zlist");
  // Typing redraws only the list, so the field keeps its caret and the keyboard stays open on phones.
  search.addEventListener("input", () => {
    state.query = search.value;
    body.replaceChildren(...listNodes(ctx, view(), state, hooks));
  });
  body.append(...listNodes(ctx, model, state, hooks));
  card.append(body, infoNote(ctx.t("panel_zombies_note_short"), ctx.t("panel_zombies_note"), ctx.t("panel_info_more"),
    { key: "zombies" }));
  page.append(card);
  return page;
}

function listNodes(ctx, model, state, hooks) {
  if (model.noMatch) return [el("div", "clear", ctx.t("panel_no_match"))];
  if (model.flat) {
    return [
      ...model.flat.rows.map((row) => zombieRowNode(ctx, row, hooks)),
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
    box.append(toggle);
    if (group.open) {
      for (const row of group.rows) box.append(zombieRowNode(ctx, row, hooks));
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

function zombieRowNode(ctx, row, hooks) {
  const node = el("div", "zrow");
  node.dataset.entityId = row.entityId;
  const text = el("div", "txt");
  text.append(document.createTextNode(row.name));
  if (row.name !== row.entityId) text.append(el("span", "why", row.entityId));
  const small = el("small");
  small.append(document.createTextNode(row.since ? `${row.why} · ${row.since}` : row.why));
  if (row.removable) small.append(el("span", "chip inline", row.removable));
  text.append(small);
  node.append(text);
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
