// History page (/haghs/history): the score over 24 hours, 7 days, 30 days or a year. On top one sentence says what the
// line shows; the line is an own SVG (geometry in history-chart.js) with marks for the panel's actions and for
// restarts; below, day by day, what happened, newest first (a fluctuation and a short outage as one entry each). An
// entry says what changed, when, the score after it and at its end how much it moved. "Details" opens only what the
// line does not say (a note, times), "What counted how much?" one line per cause where several came together; both stay open across redraws.
// A point of the chart jumps to its entry (click, tap, or the arrow keys and Enter). Read with `haghs/history/list`;
// read again when a newer result arrives (a move may have been recorded). When the history starts is said only by the
// chart ("History since …", from the first point); before the first point one sentence says that it is still to come.
import { el, svgEl } from "../dom.js";
import { PAGE_STYLES } from "../displays-styles.js";
import { chartView, dayGroups, dayOf, viewPayload } from "../history-chart.js";
import { followFinger, moveLine } from "../history-motion.js";
import {
  LIST, VIEWS, errorKey, historyState, moveKey, moveRows, needsRead, readDays, readKey, trend, unknownRows,
} from "../history-model.js";
import { repairDomains, withDevices, withRepairTitles } from "../history-words.js";
import { integrationName, integrationTitles } from "../integration-names.js";
import { issueTexts, pastRepairTitle } from "../issue-titles.js";
import { language, pageHead } from "../list-pages.js";
import { fold } from "../motion.js";
import { hookContext, rowHooks } from "../row-hooks.js";
import { locale } from "./zombies.js";

export const available = true;

// The history with the names a person knows: devices and repair titles as Home Assistant shows them. A repair without
// a title is called by its integration.
function readable(ctx, payload) {
  const domains = repairDomains(payload);
  if (!domains.length) return withDevices(payload, ctx.hass);
  const texts = issueTexts(ctx.hass, language(ctx), domains, ctx.redraw);
  const titles = integrationTitles(ctx.hass, language(ctx), domains, ctx.redraw);
  return withRepairTitles(withDevices(payload, ctx.hass),
    (domain, issueId) => pastRepairTitle(texts, domain, issueId) ?? integrationName(titles, domain));
}

export function render(ctx) {
  const state = ctx.state;
  const entryId = ctx.entry?.entry_id ?? null;
  const slot = historyState(state, entryId, ctx.status, ctx.error);
  const rev = readKey(ctx.snapshot);
  if (entryId && needsRead(slot, rev, ctx.status, ctx.error)) read(ctx, state, slot, rev);

  const page = el("div", "page");
  page.append(el("style", null, PAGE_STYLES));
  const box = el("section", "section");
  const seg = el("div", "seg range");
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
  // What the chart says, as a sentence above it.
  const sentence = slot.payload === null ? null : trend(slot.payload, state.days, Date.now(), ctx.texts);
  page.append(pageHead(sentence ?? ctx.t("panel_history_title")), seg);

  if (slot.payload === null) {
    page.append(slot.error ? errorBox(ctx, slot) : el("p", "empty-list", ctx.t("panel_loading")));
    return page;
  }
  pruneOpen(state);
  const timeZone = ctx.hass?.config?.time_zone;
  const now = Date.now();
  const payload = readable(ctx, slot.payload);
  const chart = chartView(payload, state.days, now, ctx.texts, {
    width: ctx.narrow ? 360 : 700, height: ctx.narrow ? 180 : 190, locale: locale(ctx), timeZone,
  });
  if (!chart.empty) box.append(chartNode(chart, ctx), ...legend(ctx, chart));
  const rows = moveRows(viewPayload(payload, state.days, now), ctx.texts, locale(ctx), timeZone);
  if (rows.length === 0) {
    // No point yet: the first one waits for the grace periods after HAGHS started in this run (history.py), so on a new
    // installation the page is empty for about an hour. With a point, only the range on screen had no change. A stored
    // history that could not be read (`read_only`) records nothing before the next start of Home Assistant.
    const none = slot.payload.read_only ? "panel_history_unreadable" : "panel_history_none";
    box.append(el("p", "empty-list", ctx.t(slot.payload.points?.length ? "panel_history_empty" : none)));
  } else {
    const words = { today: ctx.t("panel_history_day_today"), yesterday: ctx.t("panel_history_day_yesterday") };
    box.append(dayList(dayGroups(rows, now, locale(ctx), timeZone, words), ctx));
  }
  const unknown = unknownList(
    unknownRows(slot.payload, state.days, Date.now(), ctx.texts, locale(ctx), timeZone),
    rowHooks(ctx.redraw),
    hookContext(ctx),
  );
  if (unknown) box.append(unknown);
  if (slot.error) box.append(errorBox(ctx, slot));
  page.append(box);
  return page;
}

const RECENT = 3; // rows on the start page

// What happened since yesterday, for a quiet start page: the last few entries, the way to the whole history through
// each. Nothing while it is read or could not be read (the start page never waits for it). "Nothing has changed" only
// once the history reaches back to yesterday: on the first day HAGHS does not know what happened since then.
export function recentNodes(ctx) {
  const kept = ctx.state.recent ??= {};
  const entryId = ctx.entry?.entry_id ?? null;
  historyState(kept, entryId, ctx.status, ctx.error);
  kept.days = 7;
  const slot = historyState(kept, entryId, ctx.status, ctx.error);
  const rev = readKey(ctx.snapshot);
  if (entryId && needsRead(slot, rev, ctx.status, ctx.error)) read(ctx, kept, slot, rev);
  if (slot.payload === null) return [];
  const timeZone = ctx.hass?.config?.time_zone;
  const now = Date.now();
  const words = { today: ctx.t("panel_history_day_today"), yesterday: ctx.t("panel_history_day_yesterday") };
  const rows = moveRows(viewPayload(readable(ctx, slot.payload), 2, now), ctx.texts, locale(ctx), timeZone);
  const recent = dayGroups(rows, now, locale(ctx), timeZone, words)
    .filter((group) => Object.values(words).includes(group.label))
    .flatMap((group) => group.rows.map((row) => ({ ...row, when: `${group.label}, ${row.clock}` })))
    .slice(0, RECENT);
  if (recent.length === 0) {
    const first = Date.parse(slot.payload.points?.[0]?.t); // oldest first
    const known = !Number.isNaN(first) && dayOf(first, timeZone).n < dayOf(now, timeZone).n;
    return known ? [el("p", "since-none", ctx.t("panel_today_since_none"))] : [];
  }
  const list = el("ul", "lines");
  for (const row of recent) {
    const link = ctx.link("line", ctx.href("history"), undefined);
    link.dataset.focusKey = `recent-${row.key}`;
    const text = el("span", "t", row.title);
    text.append(el("small", null, row.when));
    link.append(text, el("span", `delta ${row.dir}`, row.delta));
    const item = el("li");
    item.append(link);
    list.append(item);
  }
  return [el("h2", "since", ctx.t("panel_today_since")), list];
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
  const box = el("div", "empty");
  box.append(el("p", null, ctx.t(errorKey(slot.error))));
  if (slot.error?.message) box.append(el("p", null, ctx.t("panel_error_detail", { message: slot.error.message })));
  const retry = el("button", "btn", ctx.t("panel_retry"));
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

function chartNode(chart, ctx) {
  const { state } = ctx;
  const label = ctx.t("panel_history_title");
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
  const line = svgEl("path", { class: "line", d: chart.path });
  deco.append(line);
  moveLine(line, chart, state);
  for (const restart of chart.restarts) {
    // The line alone: the legend below says what it is, so several restarts close together never write over each other.
    const line = svgEl("line", { class: "rs", x1: restart.x, x2: restart.x, y1: chart.top, y2: chart.bottom });
    line.append(titleOf(restart.label));
    deco.append(line);
  }
  for (const label of chart.xLabels) {
    deco.append(text({ class: "lbl", x: label.x, y: chart.bottom + 14, "text-anchor": label.anchor }, label.text));
  }
  svg.append(deco);
  const marks = apart(chart.actions);
  for (const action of marks) {
    const mark = svgEl("path", {
      class: "act", d: `M${action.x.toFixed(1)} ${chart.bottom - 7} l4 7 h-8 z`,
    });
    mark.append(titleOf(action.label));
    svg.append(mark);
  }
  svg.append(pointsNode({ ...chart, actions: marks }, state));
  box.append(svg, summary);
  followFinger(box, svg, chart, ctx, (point) => entryOf(box, point));
  return box;
}

// Marks that would touch become one, which names all of them.
const MARK_WIDTH = 9;

function apart(marks) {
  const kept = [];
  for (const mark of [...marks].sort((a, b) => a.x - b.x)) {
    const last = kept.at(-1);
    if (last && mark.x - last.x < MARK_WIDTH) last.label = `${last.label}\n${mark.label}`;
    else kept.push({ ...mark });
  }
  return kept;
}

// The points: one tab stop (the newest point, or the one last clicked or reached with the keys while it is still
// drawn: `state.point` keeps it across redraws), the arrow keys move between them, Enter, Space or a click jumps to
// the entry in the list. A point shows only under the pointer or with the focus (the line is a step line, not dots).
function pointsNode({ points: drawn, top, bottom, restarts, actions }, state) {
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
  // The area of a point lies above the marks for restarts and actions, so its title names those inside it.
  const inside = ({ x, hit }) => [...restarts, ...actions.map((mark) => ({ ...mark, side: 4 }))]
    .filter(({ x: at, side = 0 }) => at + side >= x - hit.left && at - side <= x + hit.right).map((mark) => mark.label);
  const shapes = ({ x, y, hit, label }) => [
    svgEl("rect", { class: "hit", x: x - hit.left, y: top, width: hit.left + hit.right, height: bottom - top }),
    svgEl("circle", { class: "ring", cx: x, cy: y, r: 4.5 }),
    titleOf([label, ...inside({ x, hit })].join("\n")),
  ];
  const nodes = points.map((point, index) => {
    const node = svgEl("g", {
      class: "pt", role: "button", tabindex: index === stop ? "0" : "-1",
      "aria-label": point.label,
    });
    node.dataset.focusKey = `pt-${point.key}`;
    node.append(...shapes(point));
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
    node.append(...shapes(point));
    return node;
  });
  group.append(...nodes, ...inert);
  return group;
}

function entryOf(node, point) {
  const wanted = point.target === "day" ? point.day : point.entry ?? point.key;
  const attribute = point.target === "day" ? "dayKey" : "moveKey";
  return [...node.getRootNode().querySelectorAll(point.target === "day" ? "[data-day-key]" : "[data-move-key]")]
    .find((candidate) => candidate.dataset[attribute] === wanted) ?? null;
}

// To the list entry of a point (a move or the fluctuation it is part of, the nearest entry, or the day header in the
// 7-day, 30-day and year views): scrolled into view, focused and briefly marked.
function jump(node, point) {
  const found = entryOf(node, point);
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
  // Only what the view draws: action markers, restart lines.
  const items = [];
  if (chart.actions.length) items.push(["▲", "panel_legend_action"]);
  if (chart.restarts.length) items.push(["┊", "panel_legend_restart"]);
  if (items.length === 0) return [];
  const box = el("div", "legend");
  for (const [symbol, key] of items) {
    const item = el("span");
    item.append(el("span", "sym", symbol), document.createTextNode(ctx.t(key)));
    box.append(item);
  }
  return [box];
}

// The moves grouped by day (#290): a header per day, then its moves newest first with their time of day.
function dayList(groups, ctx) {
  const box = el("div", "days");
  for (const group of groups) {
    const head = el("h2", "day-head", group.label);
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
    const body = el("div");
    const under = el("div", "under");
    under.append(el("span", "when", row.when), node);
    body.append(el("span", "says", row.label), under);
    item.append(body);
    list.append(item);
  }
  return list.children.length ? list : null;
}

function signed(points) {
  if (points === 0) return "0";
  return points > 0 ? `+${points}` : `−${-points}`;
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
    fold(panel, open);
    button.setAttribute("aria-expanded", String(open));
    for (const key of members) {
      if (open) opened.add(key);
      else opened.delete(key);
    }
    toggled(open);
  });
}

// The "What counted how much?" button and the small sum it opens: 44 px to tap, kept open in `openCalc`.
function calcNodes(row, members, ctx, toggled) {
  const calc = el("ul", "calc");
  const line = (title, points, className = null) => {
    const item = el("li", className);
    item.append(el("span", "t", title), el("span", "p", points));
    calc.append(item);
  };
  for (const { title, points } of row.shares) line(title, points === 0 ? "< 1" : signed(points));
  line(ctx.t("panel_history_calc_sum"), signed(row.shares.reduce((sum, share) => sum + share.points, 0)), "sum");
  const how = el("button", "calc-btn", ctx.t("panel_history_calc"));
  how.dataset.focusKey = `calc-${members.at(-1)}`;
  disclosure(how, calc, ctx.state.openCalc, members, toggled);
  return [how, calc];
}

// One entry: what happened, below it when and the score after it, at the end how much it moved. Text never shows twice:
// when the details have words the line does not say (`detail`: a note, times; no points), a "Details" button opens
// them, with the "What counted how much?" button (`shares`) inside; without such
// words the line carries that button itself; with neither, no button. Which entries and calculations are open is kept
// in the page state (`openDetails`, `openCalc`, set by `historyState`); `ctx` (texts and state) is required.
function moveNode(row, when, ctx) {
  const item = el("li", "mv");
  item.dataset.kind = row.kind;
  item.dataset.moveKey = row.key;
  item.tabIndex = -1;
  const body = el("div");
  const under = el("div", "under");
  const facts = [when ?? row.when, row.delta ? ctx.t("panel_history_score", { score: Math.round(row.score) }) : null];
  under.append(el("span", "when", facts.filter(Boolean).join(" · ")));
  body.append(el("div", "says", row.title), under);
  let sum = null; // below both columns, so its numbers stand under the entry's own
  // Focus follows the entry's first move.
  const members = Array.isArray(row.keys) && row.keys.length ? row.keys : [row.key];
  if (row.detail) {
    const detail = el("div", "detail");
    detail.append(el("p", "words", row.detail));
    if (row.shares.length) detail.append(...calcNodes(row, members, ctx));
    const toggle = el("button", "more-btn", ctx.t("panel_history_details"));
    toggle.dataset.focusKey = `details-${members.at(-1)}`;
    // The entry's Details button takes the focus of a calculation button one of its moves had on its line while that
    // calculation is hidden in closed Details (a short outage) or gone (a fluctuation; dom.js focusTarget): a keyboard
    // user keeps their place when the moves are grouped. With the Details open, the calculation button keeps it.
    toggle.dataset.focusAlso = members.map((key) => `calc-${key}`).join(" ");
    disclosure(toggle, detail, ctx.state.openDetails, members);
    under.append(toggle);
    body.append(detail);
  } else if (row.shares.length) {
    // Opened on the line, the entry counts as open too: when a move joins it (a short outage, a fluctuation) its
    // Details open with the calculation still open inside.
    const opened = ctx.state.openDetails;
    const [how, calc] = calcNodes(row, members, ctx, (open) => {
      for (const key of members) {
        if (open) opened.add(key);
        else opened.delete(key);
      }
    });
    under.append(how);
    sum = calc;
  }
  item.append(body, el("span", `delta ${row.dir}`, row.delta), ...(sum ? [sum] : []));
  return item;
}
