// Devices page (/haghs/devices): the devices that do not answer at all and those without entries, as the last
// calculation found them. A row opens the device's page in Home Assistant. Information only (no points), read-only.
import { el } from "../dom.js";
import { PAGE_STYLES } from "../displays-styles.js";
import { devicesModel, linkRow, listBody, pageHead, section } from "../list-pages.js";

export const available = true;

const SECTIONS = [
  { kind: "dead", title: "panel_devices_dead", sub: "panel_cap_dead", none: "panel_devices_dead_none" },
  { kind: "empty", title: "panel_devices_empty", sub: "panel_cap_empty", none: "panel_devices_empty_none" },
];

export function render(ctx) {
  const model = devicesModel(ctx.snapshot);
  const page = el("div", "page");
  page.append(el("style", null, PAGE_STYLES), pageHead(ctx.t("panel_devices_title"), ctx.t("panel_devices_sub")));
  for (const spec of SECTIONS) {
    const part = model[spec.kind];
    page.append(section(ctx.t(spec.title), part.empty ? null : ctx.t(spec.sub), listBody(ctx, part, spec.none,
      (row) => linkRow(ctx, { key: row.key, name: row.name, details: [row.area], href: row.href })), spec.kind));
  }
  return page;
}
