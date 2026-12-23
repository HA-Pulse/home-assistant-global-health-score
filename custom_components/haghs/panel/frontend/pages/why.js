// "How 85 points come about" (/haghs/why, v2.6): the score as a bill, from 100 down, one line per cause.
import { billNode, causeEnv } from "../cause-view.js";
import { CAUSE_STYLES } from "../causes-styles.js";
import { causeItems } from "../causes-model.js";
import { el } from "../dom.js";
import { backLink } from "../list-pages.js";
import { unfinished } from "./today.js";

export const available = true;

export function render(ctx) {
  const page = el("div", "page");
  if (ctx.snapshot.causes?.complete !== true) {
    page.append(el("style", null, CAUSE_STYLES), backLink(ctx), unfinished(ctx));
    return page;
  }
  const box = el("section", "why");
  box.append(el("h1", null, ctx.t("panel_why_title", { score: ctx.snapshot.causes.score })), billNode(ctx, causeEnv(ctx)));
  box.append(el("p", "note", causeItems(ctx.snapshot).length ? ctx.t("panel_why_share") : ctx.t("panel_why_none")),
    el("p", "note", ctx.t("panel_why_note")));
  const more = ctx.link("quiet", ctx.href("details"), ctx.t("panel_why_details"), ctx.backState);
  more.dataset.focusKey = "details";
  box.append(more);
  page.append(el("style", null, CAUSE_STYLES), backLink(ctx), box);
  return page;
}
