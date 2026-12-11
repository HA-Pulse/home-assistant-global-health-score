// History page (/haghs/history, SPEC item 5): the global score over 7 days, 30 days or a year as a step line (own
// SVG, no library) with markers at the moves (dashed for a rise by excluding), a dotted line per restart and ticks
// for the panel's actions, then the moves newest first with their reasons. Read with `haghs/history/list`; read
// again when a newer result arrives (a move may have been recorded).
import { el, svgEl } from "../dom.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import {
  LIST, RANGES, chartModel, errorKey, historyState, moveRows, needsRead, readKey, unknownRows,
} from "../history-model.js";
import { hookContext, rowHooks } from "../row-hooks.js";
import { locale } from "./zombies.js";

export const available = true;

export function render(ctx) {
  const state = ctx.state;
  const entryId = ctx.entry?.entry_id ?? null;
  const slot = historyState(state, entryId, ctx.status, ctx.error);
  const rev = readKey(ctx.snapshot);
  if (entryId && needsRead(slot, rev, ctx.status, ctx.error)) read(ctx, state, slot, rev);

  const page = el("div", "page");
  page.append(el("style", null, DISPLAY_STYLES));
  const card = el("section", "card");
  const head = el("div", "card-head wrap");
  head.append(el("span", "t", ctx.t("panel_history_title")));
  const seg = el("div", "seg");
  seg.setAttribute("role", "group");
  for (const range of RANGES) {
    const button = el("button", null, ctx.t(range.label));
    button.type = "button";
    button.dataset.focusKey = `range-${range.days}`;
    button.setAttribute("aria-pressed", String(range.days === state.days));
    button.addEventListener("click", () => {
      state.days = range.days;
      ctx.redraw();
    });
    seg.append(button);
  }
  head.append(seg, el("span", "cap", ctx.t("panel_cap_history")));
  card.append(head);

  if (slot.payload === null) {
    if (slot.error) card.append(errorBox(ctx, slot));
    else card.append(el("div", "clear", ctx.t("panel_loading")));
    page.append(card);
    return page;
  }
  const timeZone = ctx.hass?.config?.time_zone;
  const chart = chartModel(slot.payload, state.days, Date.now(), ctx.texts, {
    width: ctx.narrow ? 360 : 700, height: ctx.narrow ? 180 : 190, locale: locale(ctx), timeZone,
  });
  if (!chart.empty) card.append(chartNode(chart, ctx.t("panel_history_title")), legend(ctx));
  const rows = moveRows(slot.payload, ctx.texts, locale(ctx), timeZone);
  if (rows.length === 0) {
    card.append(el("div", "clear", ctx.t("panel_history_empty")));
  } else {
    const list = el("ul", "moves");
    for (const row of rows) list.append(moveNode(row));
    card.append(list);
  }
  const unknown = unknownList(
    unknownRows(slot.payload, state.days, Date.now(), ctx.texts, locale(ctx), timeZone),
    rowHooks(ctx.redraw),
    hookContext(ctx),
  );
  if (unknown) card.append(unknown);
  if (slot.error) card.append(errorBox(ctx, slot));
  card.append(el("div", "note", ctx.t("panel_history_limit")));
  page.append(card);
  return page;
}

// One read per range and result; an answer for an entry that is no longer shown is dropped.
function read(ctx, state, slot, rev) {
  const data = state.data;
  slot.loading = true;
  slot.rev = rev;
  slot.restarted = false;
  ctx.call(LIST, { days: state.days })
    .then((payload) => {
      slot.payload = payload;
      slot.error = null;
    })
    .catch((error) => {
      slot.error = error ?? { code: "error" };
    })
    .finally(() => {
      slot.loading = false;
      if (state.data === data) ctx.redraw();
    });
}

function errorBox(ctx, slot) {
  const box = el("div", "clear");
  box.append(el("p", null, ctx.t(errorKey(slot.error))));
  if (slot.error?.message) box.append(el("p", null, ctx.t("panel_error_detail", { message: slot.error.message })));
  const retry = el("button", "btn small", ctx.t("panel_retry"));
  retry.type = "button";
  retry.dataset.focusKey = "history-retry";
  retry.addEventListener("click", () => {
    slot.error = null;
    slot.payload = null;
    slot.rev = undefined;
    ctx.redraw();
  });
  box.append(retry);
  return box;
}

function text(attributes, content) {
  const node = svgEl("text", attributes);
  node.textContent = content;
  return node;
}

function chartNode(chart, label) {
  const box = el("div", "chart");
  const svg = svgEl("svg", { viewBox: `0 0 ${chart.width} ${chart.height}`, role: "img", "aria-label": label });
  for (const tick of chart.yTicks) {
    svg.append(svgEl("line", { class: "grid", x1: chart.left, x2: chart.right, y1: tick.y, y2: tick.y }));
    svg.append(text({ class: "lbl", x: chart.left - 6, y: tick.y + 3, "text-anchor": "end" }, String(tick.v)));
  }
  svg.append(svgEl("path", { class: "area", d: chart.area }), svgEl("path", { class: "line", d: chart.path }));
  for (const restart of chart.restarts) {
    svg.append(svgEl("line", { class: "rs", x1: restart.x, x2: restart.x, y1: chart.top, y2: chart.bottom }));
    svg.append(text({ class: "lbl", x: restart.x - 4, y: chart.top + 8, "text-anchor": "end" }, restart.label));
  }
  for (const action of chart.actions) {
    const tick = svgEl("line", { class: "act", x1: action.x, x2: action.x, y1: chart.bottom - 6, y2: chart.bottom });
    tick.append(titleOf(action.label));
    svg.append(tick);
  }
  for (const marker of chart.markers) {
    svg.append(svgEl("circle", { class: marker.exclusion ? "mk ex" : "mk", cx: marker.x, cy: marker.y, r: 4 }));
  }
  for (const label of chart.xLabels) {
    svg.append(text({ class: "lbl", x: label.x, y: chart.bottom + 14, "text-anchor": label.anchor }, label.text));
  }
  box.append(svg);
  return box;
}

function titleOf(content) {
  const title = svgEl("title", {});
  title.textContent = content;
  return title;
}

function legend(ctx) {
  const box = el("div", "legend");
  for (const [symbol, key] of [["●", "panel_legend_move"], ["○", "panel_legend_exclusion"], ["┊", "panel_legend_restart"]]) {
    const item = el("span");
    item.append(el("span", "sym", symbol), document.createTextNode(ctx.t(key)));
    box.append(item);
  }
  return box;
}

// The panel's actions with the result "unknown" in the range (Deniz's OK 2 condition on P7: "Result unknown" with a
// link to HA's page, in the log and in the panel), drawn by P7's `resultNode`; null without such an action or
// while P7's module is not loaded (or does not draw).
export function unknownList(rows, hooks, hookCtx) {
  const draw = hooks?.irreversible?.resultNode;
  if (rows.length === 0 || typeof draw !== "function") return null;
  const list = el("ul", "moves unknown");
  for (const row of rows) {
    let node = null;
    try {
      node = draw(hookCtx, row.record);
    } catch (error) {
      console.error("HAGHS panel: resultNode failed", error);
    }
    if (!node) continue;
    const item = el("li", "mv");
    item.dataset.kind = "unknown";
    const body = el("div", "txt", row.label);
    const detail = el("small", null);
    detail.append(node);
    body.append(detail);
    item.append(el("span", "when", row.when), body);
    list.append(item);
  }
  return list.children.length ? list : null;
}

function moveNode(row) {
  const item = el("li", row.faded ? "mv restart" : "mv");
  item.dataset.kind = row.kind;
  const body = el("div", "txt");
  body.append(document.createTextNode(row.title));
  if (row.detail) body.append(el("small", null, row.detail));
  item.append(el("span", "when", row.when), body, el("span", `delta ${row.dir}`, row.delta));
  return item;
}
