// Devices page (/haghs/devices, Q4c; reached from the overview's notes on dead devices and devices without
// entities, b6: and its tab while there are some, router.js NEED_TABS): both lists of the last calculation as two cards, each device with its area and "Open in Home Assistant"
// (its page there; b4). Information only (no points), read-only.
import { el } from "../dom.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import {
  LIST_STYLES, backLink, devicesModel, listBody, listHeading, listRow, openLink, pageHead, plain,
} from "../list-pages.js";

export const available = true;

const SECTIONS = [
  { kind: "dead", title: "panel_devices_dead", cap: "panel_cap_dead", none: "panel_devices_dead_none" },
  { kind: "empty", title: "panel_devices_empty", cap: "panel_cap_empty", none: "panel_devices_empty_none" },
];

export function render(ctx) {
  const model = devicesModel(ctx.snapshot);
  const page = el("div", "page");
  page.append(el("style", null, DISPLAY_STYLES + LIST_STYLES), backLink(ctx), pageHead(ctx.t("panel_devices_title")));
  let card = null;
  for (const spec of SECTIONS) {
    const part = model[spec.kind];
    // b5: each list's heading above its card, its explanation muted beside it.
    page.append(listHeading(`${ctx.t(spec.title)} · ${part.total}`, plain(ctx.t(spec.cap))));
    card = el("section", "card");
    card.dataset.list = spec.kind;
    card.append(...listBody(ctx, part, spec.none, (row) => listRow(ctx, {
      key: row.key, name: row.name, details: [row.area], actions: [openLink(ctx, row.href, row.key)],
    })));
    page.append(card);
  }
  // The note under the last card, as before, but only while one of the lists shows a device: it explains the rows and
  // their action (H-20261214-21); with both lists empty or not checked there is nothing to explain.
  if (SECTIONS.some((spec) => !model[spec.kind].empty)) card.append(el("div", "note", ctx.t("panel_devices_note")));
  return page;
}
