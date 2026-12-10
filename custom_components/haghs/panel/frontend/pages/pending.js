// The placeholder of a page whose package is not shipped yet (only reachable where the shell shows hidden pages).
import { el } from "../dom.js";

export function pendingPage(ctx, titleKey) {
  const card = el("section", "card");
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t(titleKey)));
  card.append(head, el("div", "empty", ctx.t("panel_page_pending")));
  return card;
}
