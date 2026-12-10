// Overview page (/haghs): the score card and the advisor, from the score sensor's state (as in v2.6.0b1). P3 adds
// "What helps most" and "Coverage" from the snapshot.
import { el, icon, svgEl } from "../dom.js";
import {
  TILE_ROWS, buildModel, pointsLabel, rowKind, statusWordColor, visibleRows,
} from "../view-model.js";

export const available = true;

const ARC = "M15 120 A95 95 0 0 1 205 120";
const ARC_LENGTH = Math.PI * 95;
const SOURCE_ICON = { updates: "refresh", core_lag: "refresh", repairs: "wrench", integrations: "wrench" };
const BAND_COLOR = { healthy: "var(--hg-accent)", attention: "var(--hg-warn)", critical: "var(--hg-crit)" };
const KIND_ICON = { tip: "bulb", info: "info" };

// ctx.state (kept per page by the shell): which tiles are open, whether "Sensor text" is open, for which entry.
export function pageState(ctx) {
  const state = ctx.state;
  state.expanded ??= new Set();
  if (ctx.entry?.entry_id !== state.entryId) {
    // Another entry: its tiles and "Sensor text" start closed.
    state.entryId = ctx.entry?.entry_id;
    state.expanded.clear();
    state.sensorTextOpen = false;
  }
  return state;
}

export function render(ctx) {
  const state = pageState(ctx);
  const model = buildModel(ctx.stateObj, ctx.texts, ctx.hass?.config?.time_zone);
  const page = el("div", "page");
  if (model.status === "missing") {
    const box = el("div", "card empty");
    box.append(el("p", null, ctx.t("panel_no_sensor")),
      ctx.link(null, "/config/integrations/integration/haghs", ctx.t("panel_open_integration")));
    page.append(box);
  } else if (model.status === "unavailable") {
    page.append(el("div", "card empty", ctx.t("panel_unavailable")));
  } else {
    if (model.incomplete) page.append(el("div", "banner", ctx.t("panel_incomplete")));
    page.append(scoreCard(ctx, model), advisorCard(ctx, model, state));
  }
  return page;
}

function scoreCard(ctx, model) {
  const card = el("section", "card");
  card.style.setProperty("--band", BAND_COLOR[model.band] ?? "var(--hg-crit)");
  // The status word in the colour of the gauge arc while the score needs attention (SPEC r3, Deniz 2026-12-10).
  card.style.setProperty("--band-text", statusWordColor(model.band));
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t("panel_score_title")), el("span", "cap", ctx.t("panel_cap_score")));
  card.append(head);

  const wrap = el("div", "gauge-wrap");
  const svg = svgEl("svg", { viewBox: "0 0 220 146", "aria-hidden": "true" });
  svg.append(svgEl("path", { class: "track", d: ARC }));
  const share = Math.max(0, Math.min(100, model.score)) / 100;
  svg.append(svgEl("path", {
    class: "fill", d: ARC, "stroke-dasharray": `${ARC_LENGTH}`, "stroke-dashoffset": `${ARC_LENGTH * (1 - share)}`,
  }));
  // R2: the scale labels sit below the arc ends, clear of the round stroke caps.
  for (const [x, label] of [[15, "0"], [205, "100"]]) {
    const tick = svgEl("text", { class: "tick", x: String(x), y: "142", "text-anchor": "middle" });
    tick.textContent = label;
    svg.append(tick);
  }
  const readout = el("div", "readout");
  const inner = el("div");
  inner.setAttribute("role", "img");
  inner.setAttribute("aria-label", `${model.score} / 100, ${model.statusWord}`);
  inner.append(el("span", "num", String(model.score)), el("span", "of", "/100"), el("div", "status", model.statusWord));
  readout.append(inner);
  wrap.append(svg, readout);
  const gauge = el("div", "gauge");
  gauge.append(wrap);
  card.append(gauge);

  const split = el("div", "split");
  for (const tile of model.tiles) split.append(pillarTile(ctx, tile));
  card.append(split);
  return card;
}

function pillarTile(ctx, tile) {
  const state = ctx.state;
  const box = el("div", "tile");
  // Label above the number, "/100" never wraps away from it (SPEC r3, phone tiles).
  box.append(el("div", "k", tile.label));
  const value = el("div", "v", tile.score === null ? "–" : String(tile.score));
  value.append(el("span", "of", " /100"));
  box.append(value);
  if (tile.rows.length === 0) {
    box.append(el("div", "none", ctx.t("panel_no_deductions")));
    return box;
  }
  const expanded = state.expanded.has(tile.pillar);
  const shown = visibleRows(tile.rows, expanded);
  const list = el("ul");
  for (const row of shown.rows) {
    const item = el("li");
    item.append(el("span", null, row.label), el("span", row.bonus ? "p bonus" : "p", pointsLabel(row.points)));
    list.append(item);
  }
  box.append(list);
  if (tile.rows.length > TILE_ROWS) { // only a tile with more rows than fit has something to open or close
    const toggle = el("button", "more",
      expanded ? ctx.t("panel_less") : ctx.t("panel_more", { count: shown.more }));
    toggle.type = "button";
    toggle.dataset.focusKey = `more-${tile.pillar}`;
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.addEventListener("click", () => {
      if (expanded) state.expanded.delete(tile.pillar);
      else state.expanded.add(tile.pillar);
      ctx.redraw();
    });
    box.append(toggle);
  }
  return box;
}

function advisorRow(ctx, row, kind, note = false) {
  const className = note ? "row note" : "row";
  const node = row.href ? ctx.link(className, row.href) : el("div", className);
  if (row.href) node.dataset.focusKey = `${note ? "note" : "row"}-${row.source}`;
  const badge = el("span", `ic ${kind}`);
  badge.append(icon(KIND_ICON[kind] ?? SOURCE_ICON[row.source] ?? "alert"));
  const text = el("span", "txt");
  text.append(el("span", "tag", row.tag), document.createTextNode(row.text));
  if (row.subtitle) text.append(el("small", null, row.subtitle));
  node.append(badge, text);
  // R6: notes without points carry no chip.
  if (!note) node.append(el("span", row.bonus ? "chip bonus" : "chip", row.chip));
  const item = el("li");
  item.append(node);
  return item;
}

function advisorCard(ctx, model, state) {
  const card = el("section", "card");
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t("panel_advisor")), el("span", "cap", ctx.t("panel_cap_advisor")));
  card.append(head);
  if (model.allClear) {
    card.append(el("div", "clear", ctx.t("panel_all_clear")));
  } else {
    const list = el("ul", "rows");
    for (const row of model.advisor) list.append(advisorRow(ctx, row, rowKind(row, model.band)));
    card.append(list);
  }
  if (model.notes.length) {
    card.append(el("div", "section-label", ctx.t("panel_cap_notes")));
    const list = el("ul", "rows");
    for (const row of model.notes) list.append(advisorRow(ctx, row, "info", true));
    card.append(list);
  }
  if (model.sensorText.length) {
    const details = el("details");
    details.open = state.sensorTextOpen === true; // stays open across redraws
    details.addEventListener("toggle", () => {
      state.sensorTextOpen = details.open;
    });
    const summary = el("summary", null, ctx.t("panel_sensor_text"));
    summary.dataset.focusKey = "sensor-text";
    details.append(summary);
    for (const line of model.sensorText) details.append(el("p", null, line));
    card.append(details);
  }
  const foot = el("div", "foot");
  const sensor = el("span");
  sensor.append(el("span", "dot"), document.createTextNode(model.entityId));
  foot.append(sensor);
  if (model.formula) foot.append(el("span", null, model.formula));
  card.append(foot);
  return card;
}
