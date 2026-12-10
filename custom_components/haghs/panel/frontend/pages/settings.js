// Settings page (/haghs/settings?section=<id>): the options in the panel (SPEC item 8) come with P5.
// Until then the page is hidden: no tab, and its URL shows the overview.
import { pendingPage } from "./pending.js";

export const available = false;

export function render(ctx) {
  return pendingPage(ctx, "panel_tab_settings");
}
