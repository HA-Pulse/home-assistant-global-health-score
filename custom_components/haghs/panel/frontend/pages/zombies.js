// Zombies page (/haghs/zombies): the zombies grouped by device, integration and area with the gain per group
// (SPEC item 6) come with P3, Ignore and Disable per zombie (item 3) with P4, Delete (item 11) with P7.
// Until then the page is hidden: no tab, and its URL shows the overview.
import { pendingPage } from "./pending.js";

export const available = false;

export function render(ctx) {
  return pendingPage(ctx, "panel_tab_zombies");
}
