// "All" (/haghs/all, v2.6): every list of HAGHS, and the way to the measured values, the settings and the report.
import { CAUSE_STYLES } from "../causes-styles.js";
import { el } from "../dom.js";
import { chevron } from "../cause-parts.js";
import { tabCounts } from "../router.js";

export const available = true;

const LISTS = [
  ["zombies", "panel_all_values"], ["updates", "panel_tab_updates"], ["repairs", "panel_tab_repairs"],
  ["devices", "panel_all_devices"], ["excluded", "panel_all_excluded"],
];
const PAGES = [["details", "panel_details_title"], ["settings", "panel_tab_settings"], ["export", "panel_all_report"]];

export function render(ctx) {
  const counts = tabCounts(ctx.snapshot);
  const page = el("div", "page");
  const box = el("section", "all");
  box.append(el("h1", null, ctx.t("panel_all_title")));
  const tiles = el("div", "tiles");
  for (const [id, label] of LISTS) {
    const link = ctx.link("tile-link", ctx.href(id), undefined, ctx.backState);
    link.dataset.focusKey = `all-${id}`;
    link.append(el("b", null, String(counts[id] ?? 0)), el("span", null, ctx.t(label)));
    tiles.append(link);
  }
  box.append(tiles);
  const list = el("ul", "lines");
  for (const [id, label] of PAGES) {
    const link = ctx.link("line", ctx.href(id), undefined, ctx.backState);
    link.dataset.focusKey = `all-${id}`;
    link.append(el("span", "t", ctx.t(label)), chevron());
    const item = el("li");
    item.append(link);
    list.append(item);
  }
  box.append(list);
  page.append(el("style", null, CAUSE_STYLES), box);
  return page;
}
