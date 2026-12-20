// History page (/haghs/history, SPEC item 5, Q5): the global score over 24 hours, 7 days, 30 days or a year (own
// SVG, no library; geometry in history-chart.js) with markers for the panel's actions and for restarts, then the moves
// newest first, grouped by day (a fluctuation as one entry, b4; a short outage as one entry, b5). Each entry is what
// happened, wrapped over as many lines as it needs (b6), with the score change at its end; "Details" (b5) shows only
// what the line does not say (a note, times; b6), the points per source sit behind "How was it calculated?" (inside
// Details, or on the line when Details would only repeat it), each opened by a click, a tap or Enter and kept open
// across redraws. A point of the chart jumps to its entry in the list (click, tap,
// or the arrow keys and Enter). Read with `haghs/history/list`; read again when a newer result arrives (a move may
// have been recorded).
import { el, svgEl } from "../dom.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { idText } from "../id-text.js";
import { chartView, dayGroups, viewPayload } from "../history-chart.js";
import {
  LIST, VIEWS, errorKey, historyState, moveKey, moveRows, needsRead, readDays, readKey, unknownRows,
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
  for (const range of VIEWS) {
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
  head.append(el("span", "cap", ctx.t("panel_cap_history")));
  card.append(head);
  // b5 (Z-20261214-14): the range stands in the lists' toolbar above the card (displays-styles.js, .list-toolbar).
  const toolbar = el("div", "filters list-toolbar range-bar");
  toolbar.append(seg);
  page.append(toolbar);

  if (slot.payload === null) {
    if (slot.error) card.append(errorBox(ctx, slot));
    else card.append(el("div", "clear", ctx.t("panel_loading")));
    page.append(card);
    return page;
  }
  pruneOpen(state);
  const timeZone = ctx.hass?.config?.time_zone;
  const now = Date.now();
  const chart = chartView(slot.payload, state.days, now, ctx.texts, {
    width: ctx.narrow ? 360 : 700, height: ctx.narrow ? 180 : 190, locale: locale(ctx), timeZone,
  });
  if (!chart.empty) card.append(chartNode(chart, ctx.t("panel_history_title"), state), legend(ctx, chart));
  const rows = moveRows(viewPayload(slot.payload, state.days, now), ctx.texts, locale(ctx), timeZone);
  if (rows.length === 0) {
    card.append(el("div", "clear", ctx.t("panel_history_empty")));
  } else {
    card.append(dayList(dayGroups(rows, now, locale(ctx), timeZone), ctx));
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

// The open "Details" keep only moves of a loaded range (any of `state.data`): a move that left every range or was
// pruned is forgotten, one only outside the range on screen stays open for when that range is shown again.
function pruneOpen(state) {
  const present = new Set();
  for (const slot of Object.values(state.data ?? {})) {
    for (const move of Array.isArray(slot?.payload?.moves) ? slot.payload.moves : []) present.add(moveKey(move));
  }
  for (const opened of [state.openDetails, state.openCalc]) {
    for (const key of opened) if (!present.has(key)) opened.delete(key);
  }
}

// One read per range and result; an answer for an entry that is no longer shown is dropped.
function read(ctx, state, slot, rev) {
  const data = state.data;
  slot.loading = true;
  slot.rev = rev;
  slot.restarted = false;
  ctx.call(LIST, { days: readDays(state.days) })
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

let chartCount = 0;

function chartNode(chart, label, state) {
  const box = el("div", chart.daily ? "chart daily" : "chart");
  const id = `hg-chart-${chartCount += 1}`;
  const summary = el("p", "sr-only", chart.summary);
  summary.id = `${id}-sum`;
  const svg = svgEl("svg", {
    viewBox: `0 0 ${chart.width} ${chart.height}`, role: "group", "aria-label": label, "aria-describedby": summary.id,
  });
  const deco = svgEl("g", { "aria-hidden": "true" });
  for (const tick of chart.yTicks) {
    deco.append(svgEl("line", { class: tick.v === 100 ? "grid top" : "grid", x1: chart.left, x2: chart.right, y1: tick.y, y2: tick.y }));
    deco.append(text({ class: "lbl", x: chart.left - 6, y: tick.y + 3, "text-anchor": "end" }, String(tick.v)));
  }
  // One line, no fill below it and no band (b4): the hourly and daily values already calm it.
  deco.append(svgEl("path", { class: "line", d: chart.path }));
  for (const restart of chart.restarts) {
    deco.append(svgEl("line", { class: "rs", x1: restart.x, x2: restart.x, y1: chart.top, y2: chart.bottom }));
    deco.append(text({ class: "lbl", x: restart.x - 4, y: chart.top + 8, "text-anchor": "end" }, restart.label));
  }
  for (const label of chart.xLabels) {
    deco.append(text({ class: "lbl", x: label.x, y: chart.bottom + 14, "text-anchor": label.anchor }, label.text));
  }
  svg.append(deco);
  for (const action of chart.actions) {
    const mark = svgEl("path", {
      class: "act", d: `M${action.x.toFixed(1)} ${chart.bottom - 7} l4 7 h-8 z`,
    });
    mark.append(titleOf(action.label));
    svg.append(mark);
  }
  svg.append(pointsNode(chart.points, state, chart.hitRadius ?? 11));
  box.append(svg, summary);
  return box;
}

// The points: one tab stop (the newest point, or the one last clicked or reached with the keys while it is still
// drawn: `state.point` keeps it across redraws), the arrow keys move between them, Enter, Space or a click jumps to
// the entry in the list. A point shows only under the pointer or with the focus (the line is a step line, not dots).
function pointsNode(drawn, state, hit = 11) {
  const group = svgEl("g", { class: "pts" });
  // A point that jumps nowhere (an hour of a week without any move listed) is drawn with its title only: no button,
  // no tab stop.
  const points = drawn.filter((point) => !point.inert);
  const kept = points.findIndex((point) => point.key === state?.point);
  const stop = kept >= 0 ? kept : points.length - 1;
  const move = (to) => {
    for (const [at, other] of nodes.entries()) other.setAttribute("tabindex", at === to ? "0" : "-1");
    if (state) state.point = points[to].key;
  };
  const nodes = points.map((point, index) => {
    const node = svgEl("g", {
      class: point.restart ? "pt restart" : "pt", role: "button", tabindex: index === stop ? "0" : "-1",
      "aria-label": point.label,
    });
    node.dataset.focusKey = `pt-${point.key}`;
    node.append(
      svgEl("circle", { class: "hit", cx: point.x, cy: point.y, r: point.hit ?? hit }),
      svgEl("circle", { class: "ring", cx: point.x, cy: point.y, r: 4.5 }),
      titleOf(point.label),
    );
    node.addEventListener("click", () => {
      move(index);
      jump(node, point);
    });
    node.addEventListener("keydown", (event) => {
      const moves = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
      let next = null;
      if (event.key in moves) next = index + moves[event.key];
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = points.length - 1;
      else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        jump(node, point);
        return;
      } else return;
      event.preventDefault();
      if (next < 0 || next >= nodes.length) return;
      move(next);
      nodes[next].focus();
    });
    return node;
  });
  const inert = drawn.filter((point) => point.inert).map((point) => {
    const node = svgEl("g", { class: "pt inert" });
    node.append(
      svgEl("circle", { class: "hit", cx: point.x, cy: point.y, r: point.hit ?? hit }),
      svgEl("circle", { class: "ring", cx: point.x, cy: point.y, r: 4.5 }),
      titleOf(point.label),
    );
    return node;
  });
  group.append(...nodes, ...inert);
  return group;
}

// To the list entry of a point (a move or the fluctuation it is part of, the nearest entry, or the day header in the
// 7-day, 30-day and year views): scrolled into view, focused and briefly marked.
function jump(node, point) {
  const root = node.getRootNode();
  const wanted = point.target === "day" ? point.day : point.entry ?? point.key;
  const attribute = point.target === "day" ? "dayKey" : "moveKey";
  const found = [...root.querySelectorAll(point.target === "day" ? "[data-day-key]" : "[data-move-key]")]
    .find((candidate) => candidate.dataset[attribute] === wanted);
  if (!found) return;
  const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  found.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
  found.focus({ preventScroll: true });
  found.classList.add("hl");
  setTimeout(() => found.classList.remove("hl"), 1600);
}

function text(attributes, content) {
  const node = svgEl("text", attributes);
  node.textContent = content;
  return node;
}

function titleOf(content) {
  const title = svgEl("title", {});
  title.textContent = content;
  return title;
}

function legend(ctx, chart) {
  const box = el("div", "legend");
  // Only what the view draws: action markers, restart lines.
  const items = [];
  if (chart.actions.length) items.push(["▲", "panel_legend_action"]);
  if (chart.restarts.length) items.push(["┊", "panel_legend_restart"]);
  if (items.length === 0) return el("div", "legend");
  for (const [symbol, key] of items) {
    const item = el("span");
    item.append(el("span", "sym", symbol), document.createTextNode(ctx.t(key)));
    box.append(item);
  }
  return box;
}

// The moves grouped by day (#290): a header per day, then its moves newest first with their time of day.
function dayList(groups, ctx) {
  const box = el("div", "days");
  for (const group of groups) {
    const head = el("h3", "day-head", group.label);
    head.dataset.dayKey = group.key;
    head.tabIndex = -1;
    const list = el("ul", "moves");
    for (const row of group.rows) list.append(moveNode(row, row.clock, ctx));
    box.append(head, list);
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

let detailCount = 0;

// A button (aria-expanded, aria-controls) that shows and hides `panel` without drawing the page again; whether it is
// open is kept in `opened` (a set of the page state) by the entry's moves, not its key: an open entry stays open when a
// move joins it (a drop that becomes "briefly failed", a run that becomes a fluctuation). `toggled` hears each click.
function disclosure(button, panel, opened, members, toggled = () => {}) {
  let open = members.some((key) => opened.has(key) === true);
  detailCount += 1;
  panel.id = `hg-mv-detail-${detailCount}`;
  panel.hidden = !open;
  button.type = "button";
  button.setAttribute("aria-expanded", String(open));
  button.setAttribute("aria-controls", panel.id);
  button.addEventListener("click", () => {
    open = !open;
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    for (const key of members) {
      if (open) opened.add(key);
      else opened.delete(key);
    }
    toggled(open);
  });
}

// The "How was it calculated?" button and the calculation it opens (b6): 44 px to tap, kept open in `openCalc`.
function calcNodes(row, members, ctx, toggled) {
  const calc = idText(el("p", "calc"), row.calc); // Z-20261220-01: names, IDs among them
  const how = el("button", "calc-btn", ctx.t("panel_history_calc"));
  how.dataset.focusKey = `calc-${members.at(-1)}`;
  disclosure(how, calc, ctx.state.openCalc, members, toggled);
  return [how, calc];
}

// One entry: its time, what happened (wrapped over as many lines as it needs, b6: every name readable on a phone without
// opening it, so no tooltip), the score change. Text never shows twice (b6): when the details have words the line does
// not say (`detail`: a note, times, a settings change's words; no points), a "Details" button opens them below, with
// the "How was it calculated?" button of the calculation (`calc`: points per source) inside; without such words, the
// line carries "How was it calculated?" itself; with neither, no button. Which entries and calculations are open is
// kept in the page state (`openDetails`, `openCalc`, set by `historyState`); `ctx` (texts and state) is required.
function moveNode(row, when, ctx) {
  const item = el("li", row.faded ? "mv restart" : "mv");
  item.dataset.kind = row.kind;
  item.dataset.moveKey = row.key;
  item.tabIndex = -1;
  const body = el("div", "txt");
  const head = el("div", "head");
  head.append(idText(el("span", "line"), row.title)); // Z-20261220-01: names, IDs among them
  body.append(head);
  // Focus follows the entry's first move.
  const members = Array.isArray(row.keys) && row.keys.length ? row.keys : [row.key];
  if (row.detail) {
    const detail = el("div", "detail");
    detail.append(idText(el("p", "words"), row.detail));
    if (row.calc) detail.append(...calcNodes(row, members, ctx));
    const toggle = el("button", "more-btn", ctx.t("panel_history_details"));
    toggle.dataset.focusKey = `details-${members.at(-1)}`;
    // The entry's Details button takes the focus of a calculation button one of its moves had on its line while that
    // calculation is hidden in closed Details (a short outage) or gone (a fluctuation; dom.js focusTarget): a keyboard
    // user keeps their place when the moves are grouped. With the Details open, the calculation button keeps it.
    toggle.dataset.focusAlso = members.map((key) => `calc-${key}`).join(" ");
    disclosure(toggle, detail, ctx.state.openDetails, members);
    head.append(toggle);
    body.append(detail);
  } else if (row.calc) {
    // Opened on the line, the entry counts as open too: when a move joins it (a short outage, a fluctuation) its
    // Details open with the calculation still open inside.
    const opened = ctx.state.openDetails;
    const [how, calc] = calcNodes(row, members, ctx, (open) => {
      for (const key of members) {
        if (open) opened.add(key);
        else opened.delete(key);
      }
    });
    head.append(how);
    body.append(calc);
  }
  item.append(el("span", "when", when ?? row.when), body, el("span", `delta ${row.dir}`, row.delta));
  return item;
}
