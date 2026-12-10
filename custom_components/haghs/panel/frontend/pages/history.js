// History page (/haghs/history): the score over time with a reason per move (SPEC item 5) comes with P3.
// Until then the page is hidden: no tab, and its URL shows the overview.
import { pendingPage } from "./pending.js";

export const available = false;

export function render(ctx) {
  return pendingPage(ctx, "panel_tab_history");
}
