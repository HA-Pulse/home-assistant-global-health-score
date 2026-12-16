// Repairs page (/haghs/repairs, Q4c; reached from the overview's repairs row, b6: and its tab while repairs are
// counted, router.js NEED_TABS): the open repairs the last
// calculation counted, each with its title and integration as Home Assistant's repairs page shows them and its
// severity. Home Assistant has no address for a single repair, so every row's one action, "Open in Home Assistant"
// (b4), opens its repairs page. Read-only.
import { el } from "../dom.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { integrationTitles } from "../integration-names.js";
import { issueTexts } from "../issue-titles.js";
import {
  LIST_STYLES, backLink, listHead, language, listBody, listRow, openLink, repairDomains, repairsModel,
} from "../list-pages.js";

export const available = true;

export function render(ctx) {
  const domains = repairDomains(ctx.snapshot);
  const titles = integrationTitles(ctx.hass, language(ctx), domains, ctx.redraw);
  const texts = issueTexts(ctx.hass, language(ctx), domains, ctx.redraw);
  const model = repairsModel(ctx.snapshot, ctx.texts, titles, texts);
  const page = el("div", "page");
  page.append(el("style", null, DISPLAY_STYLES + LIST_STYLES), backLink(ctx));
  page.append(listHead(ctx, "panel_repairs_title", model.total, "panel_cap_repairs"));
  const card = el("section", "card");
  card.dataset.list = "repairs";
  card.append(...listBody(ctx, model, "panel_repairs_empty", (row) => listRow(ctx, {
    key: row.key, name: row.title, details: [row.integration, row.severity], actions: [openLink(ctx, row.href, row.key)],
  })));
  if (!model.empty) card.append(el("div", "note", ctx.t("panel_repairs_note")));
  page.append(card);
  return page;
}
