// The check-up (/haghs/tour, v2.6; called walk-through before v2.6.1): every cause as one question, one after the other, with the score rising above
// it. The order is fixed when it opens; a cause that is gone by its turn is skipped, and one that goes while it shows
// (answered, or solved by itself) moves on to the next. "Decide later" leaves a cause as it is.
import { sinceText } from "../cause-parts.js";
import { answerNodes, causeEnv, factNodes } from "../cause-view.js";
import { CAUSE_STYLES } from "../causes-styles.js";
import { CHECKUP_LIMIT, causeItems, causeTitle, causeWhy, tourQuestion } from "../causes-model.js";
import { el, icon } from "../dom.js";
import { nextCount } from "../feel-model.js";
import { follow } from "../motion.js";
import { incompleteText } from "../overview-lists.js";

export const available = true;

// Which question shows: {order, index}. `index` equals the length at the end.
export function advance(state, items) {
  state.order ??= items.slice(0, CHECKUP_LIMIT).map((cause) => cause.id);
  state.index ??= 0;
  const open = new Set(items.map((cause) => cause.id));
  while (state.index < state.order.length && !open.has(state.order[state.index])) state.index += 1;
  return state;
}

export function leave(state) {
  for (const key of ["order", "index", "count", "start", "end"]) delete state[key];
}

export function render(ctx) {
  const { state } = ctx;
  const items = causeItems(ctx.snapshot);
  if (state.entryId !== ctx.entry?.entry_id) {
    leave(state);
    state.entryId = ctx.entry?.entry_id;
  }
  const score = ctx.snapshot.causes?.score ?? ctx.snapshot.scores?.global ?? 0;
  const page = el("div", "tour");
  if (ctx.snapshot.causes?.complete !== true) {
    // Nothing to ask yet is not "all solved": the order waits for the calculation, a running check-up stays where it is.
    const ask = el("div", "ask");
    ask.append(el("p", "unfinished", incompleteText(ctx.stateObj?.attributes, ctx.texts)));
    page.append(el("style", null, CAUSE_STYLES), bar(ctx, state, score), ask, finishButton(ctx));
    return page;
  }
  advance(state, items);
  state.start ??= score;
  const env = causeEnv(ctx);
  page.append(el("style", null, CAUSE_STYLES), bar(ctx, state, score));
  const cause = items.find((item) => item.id === state.order[state.index]);
  page.dataset.step = cause?.id ?? "end"; // another step comes in from the side (feel-steps.js)
  page.append(...(cause ? question(ctx, cause, env, state) : end(ctx, items, score)));
  return page;
}

function bar(ctx, state, score) {
  const box = el("div", "tour-bar");
  const close = el("button", "close");
  close.type = "button";
  close.dataset.focusKey = "tour-close";
  close.setAttribute("aria-label", ctx.t("panel_tour_close"));
  close.append(icon("close"));
  close.addEventListener("click", () => ctx.leave());
  const steps = el("div", "steps");
  const count = state.order?.length ?? 0;
  if (count) {
    steps.setAttribute("role", "img");
    steps.setAttribute("aria-label", ctx.t("panel_tour_step", { step: Math.min(state.index + 1, count), count }));
    state.order.forEach((_, index) => steps.append(
      el("span", index < state.index ? "past" : index === state.index ? "now" : null)));
  }
  box.append(close, steps, counted("span", "score", score, nextCount(state.count ??= {}, score, Date.now())));
  return box;
}

// A score that counts to its value, where it just changed.
function counted(tag, className, score, move) {
  const node = el(tag, className, String(score));
  if (move) {
    follow(node, move, (value) => {
      node.textContent = String(Math.round(value));
    });
  }
  return node;
}

function question(ctx, cause, env, state) {
  const next = () => {
    state.index += 1;
    ctx.redraw();
  };
  const ask = el("div", "ask");
  const asked = tourQuestion(cause, ctx.texts, env);
  const title = causeTitle(cause, ctx.texts, env);
  const meta = [sinceText(ctx, cause), asked ? title : null].filter(Boolean).join(" · ");
  if (meta) ask.append(el("p", "meta", meta));
  ask.append(el("h1", null, asked ?? title), el("p", null, causeWhy(cause, ctx.texts).join(" ")));
  ask.append(...factNodes(ctx, cause, env, state));
  const later = el("button", "quiet", ctx.t("panel_cause_later"));
  later.type = "button";
  later.dataset.focusKey = "tour-later";
  later.addEventListener("click", next);
  // An answer that writes ends with a new snapshot, and the cause is gone from it: `advance` moves on by itself.
  // Leaving it to HAGHS ("I will switch it on again") writes nothing, so it moves on here.
  const at = state.index;
  const after = () => {
    if (state.index === at && causeStill(ctx, cause)) next();
  };
  return [ask, ...answerNodes(ctx, cause, env, after), later];
}

function causeStill(ctx, cause) {
  return causeItems(ctx.latest?.() ?? ctx.snapshot).some((item) => item.id === cause.id);
}

function end(ctx, items, score) {
  const { state } = ctx;
  const all = items.length === 0;
  const box = el("div", "end");
  // The end shows once what the round brought: from the score it began with to the one now.
  state.end ??= { score: state.start };
  box.append(counted("div", "n", score, nextCount(state.end, score, Date.now())), el("h1", null, ctx.t(all ? "panel_tour_done_all" : "panel_tour_done_some")),
    el("p", null, ctx.t(all ? "panel_tour_done_all_sub" : "panel_tour_done_some_sub")));
  return [box, finishButton(ctx)];
}

function finishButton(ctx) {
  const finish = el("button", "big", ctx.t("panel_tour_finish"));
  finish.type = "button";
  finish.dataset.focusKey = "tour-finish";
  finish.addEventListener("click", () => ctx.leave());
  return finish;
}
