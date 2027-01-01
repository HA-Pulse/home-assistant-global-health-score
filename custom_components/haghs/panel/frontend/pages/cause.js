// One cause (/haghs/cause?cause=<id>, v2.6): what happened, why it costs points and the answers. A cause that is gone
// (solved, or the address is old) says so and leads back.
import { causeEnv, causeNodes, leavingCause } from "../cause-view.js";
import { CAUSE_STYLES } from "../causes-styles.js";
import { findCause } from "../causes-model.js";
import { el } from "../dom.js";
import { backLink } from "../list-pages.js";
import { unfinished } from "./today.js";

export const available = true;

export function causeParam(search) {
  return new URLSearchParams(search ?? "").get("cause");
}

export function render(ctx) {
  const page = el("div", "page");
  page.append(el("style", null, CAUSE_STYLES), backLink(ctx));
  if (ctx.snapshot.causes?.complete !== true) {
    page.append(unfinished(ctx)); // not calculated yet is not "solved"
    return page;
  }
  const id = causeParam(ctx.search);
  // The result of an answer arrives a moment before the page closes: it does not turn into "solved" for that moment.
  const cause = findCause(ctx.snapshot, id) ?? (leavingCause(ctx, id) && ctx.state.last?.id === id ? ctx.state.last : null);
  if (cause) ctx.state.last = cause;
  if (!cause) {
    const box = el("div", "solved");
    const home = ctx.link("big", ctx.href("overview"), ctx.t("panel_cause_solved_back"));
    home.dataset.focusKey = "home";
    box.append(el("h1", null, ctx.t("panel_cause_solved")), el("p", null, ctx.t("panel_cause_solved_sub")), home);
    page.append(box);
    return page;
  }
  page.append(causeNodes(ctx, cause, causeEnv(ctx), ctx.state, () => ctx.leave()));
  return page;
}
