// "All measured values" (/haghs/details, v2.6): what HAGHS checked and what it found, one row per check, in the two
// parts of the score. The points are those of the part, so they add up to its number. Below, what costs no points and
// is still good to know. Drawn from the score sensor and the snapshot's coverage; without a snapshot only from the
// sensor.
import { chevron } from "../cause-parts.js";
import { CAUSE_STYLES } from "../causes-styles.js";
import { checkLabel, coverageModel } from "../displays.js";
import { el } from "../dom.js";
import { language } from "../list-pages.js";
import { conditionalNote, entityHref, listFor, recorderShort } from "../overview-lists.js";
import { SOURCES } from "../sources.js";
import { buildModel, pointsLabel, skippedCoreEntity } from "../view-model.js";

export const available = true;

// The deductions a row stands for. One without a row of its own among the checks (the bonus, a limit, the Core lag) comes
// after them.
const sourcesOfRow = (id) => SOURCES.filter((source) => source.name === id || source.row === id).map((source) => source.name);
// The checked parts of one pillar, in the order of the sources.
export function checksOf(pillar, tiles) {
  return SOURCES.filter((source) => source.pillar === pillar && !source.row)
    .map((source) => tiles.find((tile) => tile.check === source.name)).filter(Boolean);
}
const CHECK_PAGES = { zombies: "zombies", updates: "updates", repairs: "repairs" };
const NOTE_PAGES = { dead_devices: "devices", empty_devices: "devices" };
const LIMITS = { cap_100: 100, cap_99: 99 };

// What is worth reading under a check's name: why it is not measured, how much was checked, where a value comes from.
// Not that it was measured at all, nor the kernel interface behind the load values.
function detailOf(check, t) {
  if (check.status !== "measured") return check.detail;
  if (check.check === "zombies") return t("panel_details_checked", { entities: check.detail });
  return ["disk", "backup", "database", "stale"].includes(check.check) ? check.detail : null;
}

// The rows of one part: {id, label, detail, points, status, page}. `points` null: nothing deducted.
export function partRows(checks, part, texts, t) {
  const left = new Map(part.rows.map((row) => [row.source, row]));
  const rows = checks.map((check) => {
    const found = sourcesOfRow(check.check).map((source) => left.get(source)).filter(Boolean);
    for (const row of found) left.delete(row.source);
    return {
      id: check.check,
      label: check.check === "zombies" ? t("panel_all_values") : checkLabel(texts, check.check),
      detail: detailOf(check, t),
      points: found.length ? found.reduce((sum, row) => sum + row.points, 0) : null,
      status: check.status,
      page: CHECK_PAGES[check.check] ?? null,
    };
  });
  for (const row of left.values()) {
    rows.push({
      id: row.source, detail: null, points: row.points, status: "measured", page: row.source === "core_lag" ? "updates" : null,
      label: row.bonus ? t("panel_details_bonus")
        : LIMITS[row.source] ? t("panel_details_cap", { limit: LIMITS[row.source] }) : row.label,
    });
  }
  return rows;
}

export function render(ctx) {
  const page = el("div", "page");
  const box = el("section", "all");
  box.append(el("h1", null, ctx.t("panel_details_title")));
  const model = buildModel(ctx.stateObj, ctx.texts, ctx.hass?.config?.time_zone);
  if (model.status === "ok") {
    const attributes = ctx.stateObj.attributes ?? {};
    const { tiles } = coverageModel(ctx.snapshot, ctx.texts);
    const database = recorderShort(attributes, ctx.texts, language(ctx));
    for (const tile of tiles) if (tile.check === "database" && tile.status === "measured" && database) tile.detail = database;
    for (const part of model.tiles) {
      box.append(...partNodes(ctx, part, partRows(checksOf(part.pillar, tiles), part, ctx.texts, ctx.t)));
    }
    const formula = typeof ctx.snapshot?.formula === "string" ? ctx.snapshot.formula : model.formula;
    if (formula) box.append(el("p", "checked", ctx.t("panel_details_formula", { formula })));
    box.append(...noteNodes(ctx, model, attributes), ...sensorNodes(ctx));
  } else {
    box.append(el("p", "checked", ctx.t(model.status === "missing" ? "panel_no_sensor" : "panel_unavailable")));
  }
  page.append(el("style", null, CAUSE_STYLES), box);
  return page;
}

function partNodes(ctx, part, rows) {
  const head = el("div", "part");
  head.append(el("h2", null, ctx.t(`panel_details_${part.pillar}`)),
    el("span", "of", part.score === null ? "–" : ctx.t("panel_details_of", { score: part.score })));
  const list = el("ul", "lines");
  for (const row of rows) list.append(checkItem(ctx, row));
  return [head, el("p", "part-sub", ctx.t(`panel_details_${part.pillar}_sub`)), list];
}

function checkItem(ctx, row) {
  const node = row.page && ctx.snapshot ? ctx.link("line", ctx.href(row.page), undefined, ctx.backState) : el("div", "line plain");
  if (row.page) node.dataset.focusKey = `check-${row.id}`;
  const text = el("span", "t", row.label);
  if (row.detail) text.append(el("small", null, row.detail));
  let value = el("span", "fine", row.status === "measured" ? ctx.t("panel_details_ok") : "–");
  if (row.points !== null) value = el("span", row.points > 0 ? "plus" : "cost", localized(pointsLabel(row.points), language(ctx)));
  node.append(text, value);
  if (row.page) node.append(chevron());
  const item = el("li");
  item.append(node);
  return item;
}

// "−2,5" in German: the hardware part has half points.
function localized(label, locale) {
  const mark = new Intl.NumberFormat(locale || "en").formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? ".";
  return label.replace(".", mark);
}

// The sensor behind the score: whoever builds a dashboard or an automation opens it here.
function sensorNodes(ctx) {
  const entityId = ctx.stateObj?.entity_id;
  if (typeof entityId !== "string" || !entityId) return [];
  const link = ctx.moreInfo("line", entityId, undefined, entityHref(entityId));
  link.dataset.focusKey = "score-sensor";
  const text = el("span", "t", ctx.t("panel_details_sensor"));
  text.append(el("small", null, ctx.t("panel_details_sensor_sub")));
  link.append(text, chevron());
  const item = el("li");
  item.append(link);
  const list = el("ul", "lines own");
  list.append(item);
  return [list];
}

// Notes that cost nothing: a link to their list in the panel or to their place, or their list right here.
function noteNodes(ctx, model, attributes) {
  const conditional = conditionalNote(attributes, ctx.texts);
  const notes = [...model.notes, ...(conditional ? [{ ...conditional, href: ctx.href("excluded") }] : [])];
  if (!notes.length) return [];
  const head = el("div", "part");
  head.append(el("h2", null, ctx.t("panel_details_notes")));
  const list = el("ul", "lines");
  for (const note of notes) list.append(noteItem(ctx, note, attributes));
  return [head, el("p", "part-sub", ctx.t("panel_details_notes_sub")), list];
}

function noteItem(ctx, note, attributes) {
  const item = el("li");
  const page = ctx.snapshot ? NOTE_PAGES[note.source] : null;
  const entityId = note.moreInfo ? skippedCoreEntity(ctx.snapshot) : null;
  const model = page || entityId ? null
    : listFor(note.source, { attributes, snapshot: ctx.snapshot, states: ctx.hass?.states, titles: {}, texts: ctx.texts });
  const open = model !== null && ctx.state.openNote === note.source;
  let node;
  if (page) node = ctx.link("line", ctx.href(page), undefined, ctx.backState);
  else if (entityId) node = ctx.moreInfo("line", entityId, undefined, note.href);
  else if (model) {
    node = el("button", "line");
    node.type = "button";
    node.setAttribute("aria-expanded", String(open));
    node.addEventListener("click", () => {
      ctx.state.openNote = open ? null : note.source;
      ctx.redraw();
    });
  } else node = note.href ? ctx.link("line", note.href, undefined) : el("div", "line plain");
  node.dataset.focusKey = `note-${note.source}`;
  const text = el("span", "t", note.text);
  if (model) text.append(el("small", null, ctx.t(open ? "panel_cause_list_hide" : "panel_details_show")));
  node.append(text);
  if (page || entityId || (!model && note.href)) node.append(chevron());
  item.append(node);
  if (open) {
    const list = el("ul", "affected");
    for (const entry of model.items) {
      const row = el("li");
      const name = entry.href ? ctx.link(null, entry.href, entry.name) : el("span", null, entry.name);
      if (entry.code) name.title = entry.code;
      row.append(name);
      list.append(row);
    }
    if (model.more > 0) {
      const row = el("li");
      row.append(el("span", null, ctx.t("panel_cause_list_more", { count: model.more })));
      list.append(row);
    }
    item.append(list);
  }
  return item;
}
