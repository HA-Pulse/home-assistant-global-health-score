// Excluded page (/haghs/excluded, SPEC item 4): what is disabled or ignored and why, read-only from the snapshot's
// `exclusions`: filters by kind with their counts, one section per kind, per row its name and device, in the row
// layout of the Zombies page. b5 (Z-20261214-14): where it was set ("label Ignore on the entity · in Home Assistant")
// heads the rows of the same reason once (with the count of all its matching rows) instead of standing in every row;
// "counts as a zombie otherwise" is an amber label at the end of the row's second line; the entity ID sits in the row's ⋯ menu ("Copy entity ID"); filters, search and Select stand in their
// own toolbar above the list card. The Undo and Enable buttons of single entities come from P4's optional hook
// (`row-actions.js`, exclusionActions) as icon buttons; what is not one entity's own setting links to the place where
// it is changed (device, area, integration, the settings; SPEC §14 decision 3).
// A search field (#290) narrows every row of the snapshot by name, entity ID, device or integration, together with
// the chosen filter. An integration matches by its domain, the frontend's own title and the title the Zombies page
// heads its groups with (integration-names.js). Q8: "Select" picks several single-entity exclusions for one bulk
// Undo (bulk-page.js); link rows keep their link and get no checkbox.
import { bulkPage } from "../bulk-page.js";
import { el, entityIdItem } from "../dom.js";
import { PAGE_SIZE, excludedView, settingsLink } from "../displays.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { integrationTitles } from "../integration-names.js";
import { integrationNames, rowDomains, searchField } from "../list-filter.js";
import { listRow, listToolbar } from "../list-pages.js";
import { hookContext, hookNodes, rowHooks } from "../row-hooks.js";
import { selectable } from "../selection.js";
import { rowMenu } from "../view-menu.js";
import { available as settingsAvailable } from "./settings.js";
import { locale } from "./zombies.js";

export const available = true;

export function pageState(ctx) {
  const state = ctx.state;
  if (state.entryId !== ctx.entry?.entry_id) {
    state.entryId = ctx.entry?.entry_id;
    state.filter = "all";
    state.shown = PAGE_SIZE;
    state.query = "";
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
  page.append(el("style", null, DISPLAY_STYLES));
  const card = el("section", "card");
  const head = el("div", "card-head wrap");
  head.append(el("span", "t", ctx.t("panel_excluded_title")), el("span", "chip", String(model.total)),
    el("span", "cap", ctx.t("panel_cap_excluded")));
  card.append(head);
  if (model.empty) {
    card.append(el("div", "clear", ctx.t("panel_excluded_empty")));
    page.append(card);
    return page;
  }

  const seg = el("div", "seg");
  seg.setAttribute("role", "group");
  for (const filter of model.filters) {
    const button = el("button", null, `${filter.label} ${filter.count}`);
    button.type = "button";
    button.dataset.focusKey = `filter-${filter.id}`;
    button.setAttribute("aria-pressed", String(filter.on));
    button.addEventListener("click", () => {
      state.filter = filter.id;
      state.shown = PAGE_SIZE;
      ctx.redraw();
    });
    seg.append(button);
  }
  const body = el("div", "xlist");
  const hookCtx = hookContext(ctx);
  // Typing redraws only the list (chips keep their counts), so the field keeps its caret and the keyboard stays open.
  const search = searchField({
    value: state.query,
    label: ctx.t("panel_excluded_search"),
    focusKey: "excluded-search",
    onInput: (value) => {
      state.query = value;
      state.shown = PAGE_SIZE;
      const next = view();
      if (selecting) {
        selecting.match(next.matching);
        const fresh = selecting.bar(state.query);
        bar.replaceWith(fresh);
        bar = fresh;
      }
      body.replaceChildren(...listNodes(ctx, next, state, hooks, hookCtx, selecting));
    },
  });
  const filters = listToolbar(seg, search, bulk ? bulk.selectButton() : null);
  page.append(filters); // above the list card (the card follows below)
  const selecting = bulk?.on ? bulk : null;
  let bar = null;
  if (selecting) {
    card.classList.add("selecting");
    // Escape in the list or in the toolbar above it (search, View, Select) leaves the selection mode, as before b5.
    for (const node of [card, filters]) node.addEventListener("keydown", (event) => selecting.keydown(event));
    selecting.match(model.matching);
    bar = selecting.bar(state.query);
    card.append(bar);
  }
  body.append(...listNodes(ctx, model, state, hooks, hookCtx, selecting));
  card.append(body);
  if (model.truncated) card.append(el("div", "note", model.truncated));
  page.append(card);
  return page;
}

function listNodes(ctx, model, state, hooks, hookCtx, bulk = null) {
  if (model.beyond) return [el("div", "clear", model.beyond)];
  if (model.noMatch) return [el("div", "clear", model.noMatchText)];
  const nodes = [];
  for (const section of model.sections) {
    nodes.push(el("div", "section-label", section.tag));
    // b5: one heading per reason, its rows below it (the reason no longer stands in every row).
    for (const group of section.groups) {
      const heading = el("h3", "xgroup");
      heading.append(el("span", "xreason", group.origin), el("span", "xcount", String(group.total ?? group.rows.length)));
      const list = el("ul", "rows");
      for (const row of group.rows) list.append(rowNode(ctx, row, hooks, hookCtx, bulk));
      nodes.push(heading, list);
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

// One row (b4, U2, the layout of the Zombies rows; b5 at most two lines): the name, then the device for one entity's
// row ("No device" without one; only for the kinds in DEVICE_KINDS) or "n entities" / "integration entry", and
// "counts as a zombie otherwise"; on the right the undo (P4's icon button or the link to its place) and the ⋯ menu
// with the entity ID. Where it was set heads the group (listNodes).
function rowNode(ctx, row, hooks, hookCtx, bulk = null) {
  const check = bulk && selectable("excluded", row.row);
  const classes = ["xrow"];
  let lead = null;
  if (bulk) {
    // Selection mode: a checkbox for one entity's own exclusion, its place kept for a link row.
    classes.push("sel");
    if (check && bulk.selection.ids.has(row.row.entity_id)) classes.push("on");
    lead = check ? bulk.rowCheck(row.row.entity_id, row.name) : bulk.spacer();
  }
  // The device detail only where Python gives the row its entity's device (DEVICE_KINDS); "No device" when that
  // entity has none.
  const device = row.row.entity_id && DEVICE_KINDS.has(row.row.kind)
    ? row.row.device_name || ctx.t("panel_group_no_device") : null;
  let actions = [];
  if (row.undo.kind === "button" && bulk) {
    actions = []; // the row's own buttons hide while rows are selected
  } else if (row.undo.kind === "button") {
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
  if (!bulk && row.entityId) {
    const key = `${row.row.kind}-${row.row.via ?? ""}-${row.entityId}-${row.row.label_id ?? ""}`;
    const copy = entityIdItem(ctx.t("panel_action_copy_id"), row.entityId,
      { focusKey: `copy-${key}`, failed: ctx.t("panel_copy_failed") });
    actions = [...actions, ...rowMenu(ctx, [copy], `more-${key}`)];
  }
  const node = listRow(ctx, {
    className: classes.join(" "),
    name: row.name,
    details: [device, row.detail],
    tags: [row.wouldCount ? el("span", "hint warn", row.wouldCount) : null],
    lead,
    actions,
  });
  node.dataset.kind = row.row.kind;
  const item = el("li");
  item.append(node);
  return item;
}
