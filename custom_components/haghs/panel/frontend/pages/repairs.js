// Repairs page (/haghs/repairs): the open repairs the last calculation counted, each with its title and integration as
// Home Assistant's repairs page shows them and its severity. Home Assistant has no address for a single repair, so
// every row opens its repairs page. Read-only.
import { el } from "../dom.js";
import { PAGE_STYLES } from "../displays-styles.js";
import { integrationTitles } from "../integration-names.js";
import { issueTexts } from "../issue-titles.js";
import { language, linkRow, listBody, pageHead, repairDomains, repairsModel } from "../list-pages.js";

export const available = true;

export function render(ctx) {
  const domains = repairDomains(ctx.snapshot);
  const titles = integrationTitles(ctx.hass, language(ctx), domains, ctx.redraw);
  const texts = issueTexts(ctx.hass, language(ctx), domains, ctx.redraw);
  const model = repairsModel(ctx.snapshot, ctx.texts, titles, texts);
  const page = el("div", "page");
  const sub = model.empty ? null : ctx.t(model.total === 1 ? "panel_cap_repairs_one" : "panel_cap_repairs");
  const box = el("section", "section");
  box.dataset.list = "repairs";
  box.append(...listBody(ctx, model, "panel_repairs_empty",
    (row) => linkRow(ctx, { key: row.key, name: row.title, details: [row.about, row.integration, row.severity], href: row.href })));
  page.append(el("style", null, PAGE_STYLES), pageHead(ctx.t("panel_repairs_title"), sub), box);
  return page;
}
