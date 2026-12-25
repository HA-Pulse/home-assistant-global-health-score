// Start page (/haghs, v2.6): the score, one sentence about it, the check-up (v2.6.1) as the green card with the next
// step, and the causes below; a single cause has that card itself. On a desktop the bill, the causes and the chosen cause stand side by side. Without a complete calculation it shows the
// score alone and says why nothing more is known yet.
import {
  causeEnv, causeHref, causeNodes, chevron, effectText, minusNode,
  scoreArc, session, sinceText, stateWord,
} from "../cause-view.js";
import { CAUSE_STYLES } from "../causes-styles.js";
import { causeItems, causeTitle, checkupText, headline, isCalm, pauses } from "../causes-model.js";
import { relativeTime } from "../displays.js";
import { el } from "../dom.js";
import { countsFromDate, language, waitingUpdates } from "../list-pages.js";
import { buildModel } from "../view-model.js";
import { incompleteText } from "../overview-lists.js";
import { recentNodes } from "./history.js";

export const available = true;
export const TWO_COLUMNS = 792; // the 760 px of causes-styles.js plus the page's margins

// Calls back when a new width of the panel changes the number of columns. Hidden (no width) says nothing.
export function columnsWatch(changed) {
  let two = null;
  return (width) => {
    if (!width) return;
    const now = width >= TWO_COLUMNS;
    if (two !== null && now !== two) changed();
    two = now;
  };
}

export function render(ctx) {
  const page = el("div", "page");
  page.append(el("style", null, CAUSE_STYLES));
  const { status } = buildModel(ctx.stateObj, ctx.texts, ctx.hass?.config?.time_zone);
  if (!ctx.entry || status === "missing" || status === "unavailable") {
    page.append(noScore(ctx, status));
    return page;
  }
  if (ctx.snapshot?.causes?.complete !== true) {
    page.append(unfinished(ctx));
    return page;
  }
  const items = causeItems(ctx.snapshot);
  const env = causeEnv(ctx);
  // Between a phone and a desktop (a small window beside the sidebar) there is no room for two columns.
  const single = ctx.narrow || (typeof ctx.width === "number" && ctx.width < TWO_COLUMNS);
  page.append(single || !items.length ? phone(ctx, items, env) : desk(ctx, items, env));
  return page;
}

// No score sensor, or none that answers right now.
function noScore(ctx, status) {
  const box = el("div", "solved");
  box.append(el("h1", null, ctx.t(status === "unavailable" ? "panel_unavailable" : "panel_no_sensor")));
  if (status !== "unavailable") {
    box.append(ctx.link("big", "/config/integrations/integration/haghs", ctx.t("panel_open_integration")));
  }
  return box;
}

// The score without a bill: the snapshot is still being read, or a check of the last calculation did not finish. The
// page then says so instead of naming causes that may be wrong.
export function unfinished(ctx) {
  const box = el("div", "today");
  const score = Number(ctx.stateObj?.state);
  if (Number.isFinite(score)) box.append(scoreArc(ctx, score), stateLine(ctx, score, false));
  if (!ctx.snapshot) {
    if (!ctx.error) box.append(el("p", "checked", ctx.t("panel_today_reading"))); // an error has its own banner
    return box;
  }
  box.append(el("p", "unfinished", incompleteText(ctx.stateObj?.attributes, ctx.texts)), detailsLink(ctx));
  return box;
}

function stateLine(ctx, score, withWhy) {
  const line = el("div", "state-line");
  line.append(stateWord(ctx, score));
  if (withWhy) {
    const why = ctx.link(null, ctx.href("why"), ctx.t("panel_today_why", { score }), ctx.backState);
    why.dataset.focusKey = "why";
    line.append(why);
  }
  return line;
}

function phone(ctx, items, env) {
  const { score } = ctx.snapshot.causes;
  const box = el("div", "today");
  box.append(scoreArc(ctx, score), stateLine(ctx, score, items.length > 0),
    el("h1", null, headline(items, 100 - score, ctx.texts)));
  // On a quiet day nothing asks for attention: the small things are plain rows, then what happened since yesterday.
  const calm = isCalm(items, 100 - score);
  const checkup = calm ? [] : checkupCard(ctx, items);
  const [first, ...rest] = calm || checkup.length ? [null, ...items] : items;
  if (first) {
    const lead = el("section", "lead");
    const top = el("div", "top");
    top.append(el("h2", null, causeTitle(first, ctx.texts, env)), minusNode(ctx, first));
    const facts = el("p", null, [sinceText(ctx, first), effectText(ctx, first)].filter(Boolean).join(". "));
    const open = ctx.link("big", causeHref(ctx, first.id), ctx.t("panel_today_open"), ctx.backState);
    open.dataset.focusKey = `cause-${first.id}`;
    lead.append(top, facts, open);
    box.append(lead);
  }
  box.append(...checkup);
  const list = el("ul", "lines");
  for (const cause of rest) {
    list.append(lineItem(ctx.link("line", causeHref(ctx, cause.id), undefined, ctx.backState),
      `cause-${cause.id}`, causeTitle(cause, ctx.texts, env),
      [sinceText(ctx, cause), effectText(ctx, cause)].filter(Boolean).join(". "), minusNode(ctx, cause)));
  }
  list.append(...otherLines(ctx));
  if (list.children.length) box.append(list);
  if (calm) box.append(...checkupLink(ctx, items), ...recentNodes(ctx));
  box.append(checkedNode(ctx));
  return box;
}

function desk(ctx, items, env) {
  const { score } = ctx.snapshot.causes;
  const { state } = ctx;
  const chosen = items.find((cause) => cause.id === state.chosen) ?? items[0];
  const box = el("div", "desk");
  const grid = el("div", "desk-grid");

  const calm = isCalm(items, 100 - score);
  const first = el("div", "col first today");
  first.append(scoreArc(ctx, score), stateLine(ctx, score, false), el("h1", null, headline(items, 100 - score, ctx.texts)),
    ...(calm ? checkupLink(ctx, items) : checkupCard(ctx, items)));
  const others = otherLines(ctx);
  if (others.length) {
    const more = el("ul", "lines");
    more.append(...others);
    first.append(more);
  }
  if (calm) first.append(...recentNodes(ctx));
  first.append(checkedNode(ctx));

  // The bill is the list to choose from: 100, every cause with its share, the score.
  const second = el("div", "col second");
  second.append(el("h2", null, ctx.t("panel_why_title", { score })));
  const list = el("ul", "lines bill-lines");
  list.append(sumItem(ctx.t("panel_why_full"), "100"));
  for (const cause of items) {
    const button = el("button", "line pick");
    button.type = "button";
    button.setAttribute("aria-pressed", String(cause.id === chosen.id));
    button.addEventListener("click", () => {
      state.chosen = cause.id;
      session(ctx).failed = null;
      ctx.redraw();
    });
    list.append(lineItem(button, `cause-${cause.id}`, causeTitle(cause, ctx.texts, env),
      [sinceText(ctx, cause), effectText(ctx, cause)].filter(Boolean).join(". "), minusNode(ctx, cause), false));
  }
  list.append(sumItem(ctx.t("panel_why_total"), String(score), "total"));
  second.append(list, el("p", "note", `${ctx.t("panel_why_share")} ${ctx.t("panel_why_note")}`), detailsLink(ctx));

  const solution = el("div", "col solution");
  solution.append(causeNodes(ctx, chosen, env, state, () => ctx.redraw()));
  grid.append(first, second, solution);
  box.append(grid);
  return box;
}

function sumItem(label, points, className = "") {
  const item = el("li", `sum-line ${className}`.trim());
  item.append(el("span", "t", label), el("span", "p", points));
  return item;
}

function detailsLink(ctx) {
  const link = ctx.link("quiet", ctx.href("details"), ctx.t("panel_why_details"), ctx.backState);
  link.dataset.focusKey = "details";
  return link;
}

// The check-up (/haghs/tour): every cause as one question. The one green card of the page, so it is the next step.
function checkupCard(ctx, items) {
  const text = checkupText(items, ctx.texts);
  if (!text) return [];
  const card = el("section", "checkup");
  const start = ctx.link("big", ctx.href("tour"), ctx.t("panel_checkup_start"), ctx.backState);
  start.dataset.focusKey = "tour";
  card.append(el("h2", null, ctx.t("panel_tab_tour")), el("p", null, text), start);
  return [card];
}

// The same round on a quiet day: there for who wants it, without asking.
function checkupLink(ctx, items) {
  if (!checkupText(items, ctx.texts)) return [];
  const link = ctx.link("quiet", ctx.href("tour"), ctx.t("panel_checkup_start"), ctx.backState);
  link.dataset.focusKey = "tour";
  return [link];
}

function lineItem(node, key, title, sub, right, arrow = true) {
  node.dataset.focusKey = key;
  const text = el("span", "t", title);
  if (sub) text.append(el("small", null, sub));
  node.append(text);
  if (right) node.append(right);
  if (arrow) node.append(chevron());
  const item = el("li");
  item.append(node);
  return item;
}

// What costs nothing right now and is still good to know: updates in their grace period and what is paused.
function otherLines(ctx) {
  const lines = [];
  const waiting = waitingUpdates(ctx.snapshot);
  if (waiting.length) {
    const one = waiting.length === 1 ? "one" : "other";
    lines.push(lineItem(ctx.link("line", ctx.href("updates"), undefined, ctx.backState), "waiting",
      ctx.t(`panel_today_waiting_${one}`, { count: waiting.length }),
      ctx.t(`panel_today_waiting_from_${one}`, { date: countsFromDate(ctx, waiting[0].counts_from) })));
  }
  const paused = pauses(ctx.snapshot);
  if (paused.length) {
    const one = paused.length === 1 ? "one" : "other";
    lines.push(lineItem(ctx.link("line", ctx.href("excluded"), undefined, ctx.backState), "paused",
      ctx.t(`panel_today_paused_${one}`, { name: paused[0].name, count: paused.length }),
      ctx.t(`panel_today_paused_sub_${one}`)));
  }
  return lines;
}

function checkedNode(ctx) {
  const age = Date.now() - Date.parse(ctx.snapshot.computed_at);
  ctx.later?.(age >= 0 && age < 60_000 ? 60_000 - age : 60_000); // the text goes with the time, also between two results
  const when = age < 60_000 ? null : relativeTime(ctx.snapshot.computed_at, language(ctx));
  return el("p", "checked", when ? ctx.t("panel_today_checked", { when }) : ctx.t("panel_today_checked_now"));
}
