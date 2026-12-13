// Devices page (/haghs/devices, Q4c; no tab, reached from the overview's notes on dead devices and devices without
// entities): both lists of the last calculation as two cards, each device's name linked to its page in Home
// Assistant, with its area. Information only (no points), read-only.
import { el } from "../dom.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { LIST_STYLES, backLink, cardHead, devicesModel, listBody, listRow } from "../list-pages.js";

export const available = true;

const SECTIONS = [
  { kind: "dead", title: "panel_devices_dead", cap: "panel_cap_dead", none: "panel_devices_dead_none" },
  { kind: "empty", title: "panel_devices_empty", cap: "panel_cap_empty", none: "panel_devices_empty_none" },
];

export function render(ctx) {
  const model = devicesModel(ctx.snapshot);
  const page = el("div", "page");
  page.append(el("style", null, DISPLAY_STYLES + LIST_STYLES), backLink(ctx));
  let card = null;
  for (const spec of SECTIONS) {
    const part = model[spec.kind];
    card = el("section", "card");
    card.dataset.list = spec.kind;
    card.append(cardHead(ctx, spec.title, part.total, spec.cap));
    card.append(...listBody(ctx, part, spec.none, (row) => listRow(ctx, {
      key: row.key, name: row.name, href: row.href, details: [row.area],
    })));
    page.append(card);
  }
  card.append(el("div", "note", ctx.t("panel_devices_note")));
  return page;
}
