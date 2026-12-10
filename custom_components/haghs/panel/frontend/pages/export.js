// Export page (/haghs/export): the AI report and the zombie CSV (SPEC item 9) come with P6.
// Until then the page is hidden: no tab, and its URL shows the overview.
import { pendingPage } from "./pending.js";

export const available = false;

export function render(ctx) {
  return pendingPage(ctx, "panel_tab_export");
}
