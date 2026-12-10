// Excluded page (/haghs/excluded): what is disabled or ignored and why (SPEC item 4) comes with P3, the undo per
// row with P4 (entities) and P5 (options).
// Until then the page is hidden: no tab, and its URL shows the overview.
import { pendingPage } from "./pending.js";

export const available = false;

export function render(ctx) {
  return pendingPage(ctx, "panel_tab_excluded");
}
