// Overview page (/haghs): the score card and the advisor, from the score sensor's state (as in v2.6.0b1). P3 adds
// "What helps most" and "Coverage" from the snapshot (SPEC items 1 and 7). With a complete snapshot "What helps
// most" takes over the advisor's rows (the same deductions, now with their gain); the advisor card keeps the notes
// without points and the sensor text. The formula line sits in the score card (sketch), from the snapshot when
// there is one. Q4: the rows and notes with a list behind them (failed integration entries, repairs, updates, stale
// and the informational notes) open it in place; the advisor card ends with the database and
// recorder values. Q4c: the repairs and updates rows and the notes on dead devices and devices without entities lead to
// their list pages (/haghs/repairs, /haghs/updates, /haghs/devices), drawn from the snapshot. b4 (U1, D2): the score
// card adds "reachable: N"; "What helps most" becomes "Best next step" (the row with the largest gain and one button,
// the other rows folded); every advisor row with a list behind it pairs its list page (where there is one) with the
// expander and never links into Home Assistant itself (the folded "Best next step" rows keep their own links).
// b5 (Z-20261214-14): with a complete snapshot there is no advisor card: its notes without points and the sensor's
// "Recommendations" follow the best next step, the database line sits at Coverage's database tile and the sensor's ID
// on the Settings page. Without a complete snapshot the advisor card stays (it lists the deductions then).
// b6: a note without points says how many pending updates wait in their grace period and from when the first counts
// (from the snapshot's `counts_from`); it opens the updates page. The counted updates row stays as it was.
import { el, icon, svgEl } from "../dom.js";
import { idText } from "../id-text.js";
import { coverageModel, helpModel, reachableScore } from "../displays.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import { infoNote } from "../info.js";

import { integrationTitles } from "../integration-names.js";
import { countsFromDate } from "../list-pages.js";
import {
  conditionalNote, incompleteText, listDomains, listFor, recorderLine, recorderShort, strings, waitingNote,
} from "../overview-lists.js";
import { backState } from "../router.js";
import { hookContext, hookNodes, rowHooks } from "../row-hooks.js";
import {
  LINKS, TILE_ROWS, backupDates, buildModel, pointsLabel, rowKind, skippedCoreEntity, statusWordColor, visibleRows,
} from "../view-model.js";

export const available = true;

const ARC = "M15 120 A95 95 0 0 1 205 120";
const ARC_LENGTH = Math.PI * 95;
const SOURCE_ICON = { updates: "refresh", core_lag: "refresh", repairs: "wrench", integrations: "wrench" };
const HELP_ICON = { ...SOURCE_ICON, zombies: "zombie" };
const BAND_COLOR = { healthy: "var(--hg-accent)", attention: "var(--hg-warn)", critical: "var(--hg-crit)" };
const KIND_ICON = { tip: "bulb", info: "info" };
// Q4c: the list page behind a row or note, and the label of its link in "What helps most" (b4 D2: zombies too).
const LIST_PAGES = {
  zombies: "zombies", repairs: "repairs", updates: "updates", dead_devices: "devices", empty_devices: "devices",
  updates_waiting: "updates", // b6: the note on updates in their grace period
};
const LIST_LABELS = { repairs: "panel_help_open_repairs", updates: "panel_help_open_updates" };

// The URL of the list page behind a row or note; null without one or without a snapshot (the list pages draw from
// it), so the row keeps its link into Home Assistant.
export function listPageHref(ctx, source) {
  const page = Object.hasOwn(LIST_PAGES, source) ? LIST_PAGES[source] : null;
  return page && ctx.snapshot ? ctx.href(page) : null;
}

// A link to a list page that remembers the overview, so Back on that page returns here (router.js, backTarget).
function pageLink(ctx, className, href, text) {
  return ctx.link(className, href, text, backState("overview", ctx.search));
}

// ctx.state (kept per page by the shell): which tiles are open, whether "Sensor text" is open, for which entry.
// Q4: which lists are open (by source) and the config entries read for the failed integration entries.
export function pageState(ctx) {
  const state = ctx.state;
  state.expanded ??= new Set();
  state.listsOpen ??= new Set();
  if (ctx.entry?.entry_id !== state.entryId) {
    // Another entry: its tiles, lists and "Sensor text" start closed.
    state.entryId = ctx.entry?.entry_id;
    state.expanded.clear();
    state.listsOpen.clear();
    state.sensorTextOpen = false;
    state.helpMoreOpen = false;
  }
  return state;
}

function language(ctx) {
  return ctx.hass?.locale?.language ?? ctx.hass?.language ?? "en";
}

// Home Assistant's config entries, for the reason and the link of each failed entry: read again when the list of
// failed entries changes or the score sensor updates (a new state or reason of the same entry), not per snapshot.
// A failed request is forgotten, so the next drawing asks again (a failure does not redraw by itself: no loop).
// Without them the entries link to their integration.
export function loadConfigEntries(ctx, state, attributes) {
  const labels = strings(attributes?.integration_unhealthy_entries);
  if (labels.length === 0 || typeof ctx.hass?.callWS !== "function") return;
  const key = `${labels.join("\n")}|${ctx.stateObj?.last_updated ?? ""}`;
  if (state.entriesFor === key) return;
  state.entriesFor = key;
  Promise.resolve()
    .then(() => ctx.hass.callWS({ type: "config_entries/get" }))
    .then((entries) => {
      if (state.entriesFor !== key) return;
      state.configEntries = Array.isArray(entries) ? entries : null;
      ctx.redraw?.();
    }, () => {
      if (state.entriesFor !== key) return;
      // Asked again on the next drawing; until then no older read drives state or reason (integration page link).
      state.entriesFor = undefined;
      state.configEntries = null;
    });
}

// What the lists need: the sensor's attributes, the snapshot, HA's states, config entries and integration names.
export function listContext(ctx, state) {
  const attributes = ctx.stateObj?.attributes ?? {};
  loadConfigEntries(ctx, state, attributes);
  return {
    attributes,
    snapshot: ctx.snapshot,
    states: ctx.hass?.states,
    configEntries: state.configEntries ?? null,
    titles: integrationTitles(ctx.hass, language(ctx), listDomains(attributes), ctx.redraw),
    texts: ctx.texts,
  };
}

// Whether "What helps most" and "Coverage" show: only from a complete snapshot (the gains need a complete result).
export function helpFor(ctx) {
  if (!ctx.snapshot) return { state: "none" };
  const attributes = ctx.stateObj?.attributes ?? {};
  // The biggest group is the first the Zombies page shows: ties of the largest count sort by the name shown, so
  // every tied group needs its title (the domain shows until HA answers, then the page draws again).
  const groups = Array.isArray(ctx.snapshot?.zombies?.groups?.integration) ? ctx.snapshot.zombies.groups.integration : [];
  const largest = Math.max(0, ...groups.map((group) => (typeof group?.count === "number" ? group.count : 0)));
  const domains = groups.filter((group) => group?.count === largest).map((group) => group?.key);
  const titles = integrationTitles(ctx.hass, language(ctx), domains, ctx.redraw);
  const values = { backup_missing: backupDates(attributes, ctx.hass?.config?.time_zone) };
  return helpModel(ctx.snapshot, ctx.texts, values, titles, language(ctx));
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
    const attributes = ctx.stateObj?.attributes ?? {};
    if (model.incomplete) page.append(el("div", "banner", incompleteText(attributes, ctx.texts)));
    const help = helpFor(ctx);
    const own = help.state === "rows" || help.state === "empty";
    const lists = listContext(ctx, state);
    page.append(el("style", null, DISPLAY_STYLES));
    if (own) {
      // b4 U1: score and best next step side by side on a desktop (displays-styles.js), stacked on a phone. On a
      // phone (HA's narrow) the best next step sits right under the gauge, before the pillar tiles and the formula
      // (Z-20261214-10): the score card is drawn as two cards around it, so phones and screen readers get gauge,
      // best next step, pillars, coverage; a desktop keeps score, best next step, coverage.
      const top = el("div", "overview-top");
      if (ctx.narrow) {
        top.append(scoreCard(ctx, model, own, "gauge"), helpCard(ctx, help, model, state, lists),
          scoreCard(ctx, model, own, "pillars"));
      } else {
        top.append(scoreCard(ctx, model, own), helpCard(ctx, help, model, state, lists));
      }
      // Z-20261214-14 (b5): no advisor card next to the best next step any more. Its notes without points and the
      // "Recommendations" sit under the best next step (helpCard), the database facts at the database tile of
      // Coverage, the sensor's ID on the Settings page.
      page.append(top, ...coverageCard(ctx, lists));
    } else {
      // Without a complete snapshot the advisor still lists the deductions (no best next step to take them over).
      page.append(scoreCard(ctx, model, own), advisorCard(ctx, model, state, lists));
    }
  }
  return page;
}

// `helped`: with a complete snapshot the gauge adds "reachable: N" (b4 U1) when N is above the score. `part`: "all"
// (head, gauge, pillar tiles, formula), "gauge" (head and gauge) or "pillars" (the tiles and the formula, a card
// without a head of its own); a phone draws the best next step between the two parts (Z-20261214-10).
function scoreCard(ctx, model, helped = false, part = "all") {
  // The pillar card has no head of its own: a plain block, no second named region next to the score card's.
  const card = part === "pillars"
    ? el("div", "card pillars")
    : el("section", part === "gauge" ? "card gauge-only" : "card");
  card.style.setProperty("--band", BAND_COLOR[model.band] ?? "var(--hg-crit)");
  // The status word in the colour of the gauge arc while the score needs attention (SPEC r3, Deniz 2026-12-10).
  card.style.setProperty("--band-text", statusWordColor(model.band));
  if (part !== "pillars") gaugePart(ctx, model, helped, card);
  if (part !== "gauge") pillarsPart(ctx, model, card);
  return card;
}

// The score card's head and the gauge with "reachable: N", appended to `card`.
function gaugePart(ctx, model, helped, card) {
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t("panel_score_title"))); // b5: no monospace "// …" caption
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
  const status = el("div", "status", model.statusWord);
  inner.append(el("span", "num", String(model.score)), el("span", "of", "/100"), status);
  readout.append(inner);
  wrap.append(svg, readout);
  const gauge = el("div", "gauge");
  gauge.append(wrap);
  const reachable = helped ? reachableScore(ctx.snapshot, model.score) : null;
  if (reachable !== null) gauge.append(el("div", "reach", ctx.t("panel_score_reachable", { score: reachable })));
  card.append(gauge);
}

// The pillar tiles and the formula line, appended to `card`.
function pillarsPart(ctx, model, card) {
  const split = el("div", "split");
  for (const tile of model.tiles) split.append(pillarTile(ctx, tile));
  card.append(split);
  // "(96.67 × 0.4) + (84 × 0.6) → 89" (no floor brackets): Python's line from the snapshot, else the sensor's.
  const formula = typeof ctx.snapshot?.formula === "string" ? ctx.snapshot.formula : model.formula;
  if (formula) {
    const foot = el("div", "foot");
    foot.append(el("span", "formula", formula));
    card.append(foot);
  }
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

// The list behind a row or note, closed until opened (kept open across redraws): each item with its name (a link
// where HA has a page for it), its ID and its details; "n more" when HAGHS's list is capped.
function listNode(ctx, source, lists) {
  const model = lists ? listFor(source, lists) : null;
  if (!model) return null;
  const state = ctx.state;
  const details = el("details", "list");
  details.dataset.source = source;
  details.open = state.listsOpen?.has(source) === true;
  details.addEventListener("toggle", () => {
    if (details.open) state.listsOpen.add(source);
    else state.listsOpen.delete(source);
  });
  const summary = el("summary", null, ctx.t("panel_list_show"));
  summary.dataset.focusKey = `list-${source}`;
  details.append(summary);
  const list = el("ul");
  for (const item of model.items) {
    const li = el("li");
    // Z-20261220-01: the name (an ID where the entity has none) on top, the ID on its own line below, both breaking
    // only after "." and "_" (id-text.js).
    li.append(idText(item.href ? ctx.link(null, item.href) : el("span"), item.name));
    // A line of its own here (displays-styles.js, details.list li .why).
    if (item.code) li.append(idText(el("span", "why"), item.code));
    if (item.parts.length) li.append(el("small", null, item.parts.join(" · ")));
    list.append(li);
  }
  details.append(list);
  if (model.more > 0) details.append(el("p", null, ctx.t("panel_list_more", { count: model.more })));
  return details;
}

// The clickable part of an advisor row: a skipped Core version (C-2) opens the Core update entity's dialog, where the
// skip shows and can be cleared; Q4c: zombies (b4), repairs, updates and the device notes open their list page, which
// links on into Home Assistant. b4 D2: an advisor row with a list behind it (`listed`) never links into Home Assistant
// (the items of its list do); anything else follows its own link (or is plain text).
function advisorRowNode(ctx, row, className, note, listed = false) {
  const entityId = row.moreInfo ? skippedCoreEntity(ctx.snapshot) : null;
  const listHref = entityId ? null : listPageHref(ctx, row.source);
  const href = listHref ?? (listed ? null : row.href);
  let node;
  if (entityId) node = ctx.moreInfo(className, entityId, undefined, row.href);
  else if (listHref) node = pageLink(ctx, className, listHref);
  else node = href ? ctx.link(className, href) : el("div", className);
  if (href) node.dataset.focusKey = `${note ? "note" : "row"}-${row.source}`;
  return node;
}

function advisorRow(ctx, row, kind, note = false, lists = null) {
  const className = note ? "row note" : "row";
  const details = listNode(ctx, row.source, lists);
  const node = advisorRowNode(ctx, row, className, note, details !== null);
  const badge = el("span", `ic ${kind}`);
  badge.append(icon(KIND_ICON[kind] ?? SOURCE_ICON[row.source] ?? "alert"));
  const text = el("span", "txt");
  text.append(document.createTextNode(row.text)); // b5 (owner design): no "// source" line above the text
  if (row.subtitle) text.append(el("small", null, row.subtitle));
  node.append(badge, text);
  node.dataset.source = row.source;
  // R6: notes without points carry no chip.
  if (!note) node.append(el("span", row.bonus ? "chip bonus" : "chip", row.chip));
  const item = el("li");
  item.append(node);
  if (details) item.append(details);
  return item;
}

// The advisor card, only without a complete snapshot: the deductions (or "all clear"), the notes without points, the
// database and recorder line and the sensor's recommendations. The sensor's ID is on the Settings page (b5).
function advisorCard(ctx, model, state, lists = null) {
  const card = el("section", "card");
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t("panel_advisor")));
  card.append(head);
  if (model.allClear) {
    card.append(el("div", "clear", ctx.t("panel_all_clear")));
  } else {
    const list = el("ul", "rows");
    for (const row of model.advisor) list.append(advisorRow(ctx, row, rowKind(row, model.band), false, lists));
    card.append(list);
  }
  appendNotes(ctx, card, model, lists);
  const recorder = recorderLine(lists?.attributes, ctx.texts);
  if (recorder) {
    // b5 (owner design): no monospace "// …" line; the caption's words as the card's label.
    card.append(el("div", "tips-label", ctx.t("panel_cap_recorder").replace(/^\/\/\s*/, "")));
    card.append(el("div", "note recorder", recorder));
  }
  if (model.sensorText.length) card.append(sensorTextDetails(ctx, model, state));
  return card;
}

// The notes without points under their label "// notes without points", with the conditional-ignore note when it
// applies; nothing without notes (b5: no "no notes" line, no empty card).
function appendNotes(ctx, card, model, lists) {
  const conditional = conditionalNote(lists?.attributes, ctx.texts);
  // b6: updates in their grace period, from the snapshot (it opens the updates page, LIST_PAGES).
  const waiting = waitingNote(ctx.snapshot, ctx.texts, (iso) => countsFromDate(ctx, iso));
  const notes = [
    ...model.notes, ...(waiting ? [waiting] : []), ...(conditional ? [{ ...conditional, href: ctx.href("excluded") }] : []),
  ];
  if (notes.length === 0) return;
  // b5 (owner design): after a divider, "Tips without points" in the card's own type (no "// …" caption).
  card.append(el("div", "tips-label", ctx.t("panel_tips_title")));
  const list = el("ul", "rows");
  for (const row of notes) list.append(advisorRow(ctx, row, "info", true, lists));
  card.append(list);
}

// The sensor's recommendation lines, folded under "Recommendations"; open or closed stays across redraws.
function sensorTextDetails(ctx, model, state) {
  const details = el("details");
  details.open = state.sensorTextOpen === true;
  details.addEventListener("toggle", () => {
    state.sensorTextOpen = details.open;
  });
  const summary = el("summary", null, ctx.t("panel_sensor_text"));
  summary.dataset.focusKey = "sensor-text";
  details.append(summary);
  for (const line of model.sensorText) details.append(el("p", null, line));
  return details;
}

// --- Best next step (SPEC item 1, b4 U1) -------------------------------------------------------------------------

// The row with the largest gain (Python sends them ordered by gain) with its button; the other rows folded under
// "N more improvements"; the note on how the gains are computed.
// b5 (Z-20261214-14): the advisor's notes without points and the sensor's "Recommendations" follow under it.
function helpCard(ctx, help, model, state, lists = null) {
  const card = el("section", "card");
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t("panel_help_title")));
  card.append(head);
  if (help.state === "empty") {
    card.append(el("div", "clear", ctx.t("panel_help_empty")));
  } else {
    const hooks = rowHooks(ctx.redraw);
    const kind = rowKind({ points: -1 }, model.band);
    const [best, ...rest] = help.rows;
    const list = el("ul", "rows");
    list.append(helpRow(ctx, best, kind, hooks, lists, true));
    card.append(list);
    if (rest.length) card.append(moreHelp(ctx, rest, kind, hooks, lists));
    card.append(infoNote(ctx.t("panel_help_note_short"), ctx.t("panel_help_note"), ctx.t("panel_info_more"),
      { key: "help" }));
  }
  appendNotes(ctx, card, model, lists);
  if (model.sensorText.length) card.append(sensorTextDetails(ctx, model, state));
  return card;
}

// The other rows, as before, folded until opened (kept open across redraws).
function moreHelp(ctx, rows, kind, hooks, lists) {
  const state = ctx.state;
  const details = el("details", "more-help");
  details.open = state.helpMoreOpen === true;
  details.addEventListener("toggle", () => {
    state.helpMoreOpen = details.open;
  });
  const key = rows.length === 1 ? "panel_help_more_one" : "panel_help_more_other";
  const summary = el("summary", null, ctx.t(key, { count: rows.length }));
  summary.dataset.focusKey = "help-more";
  details.append(summary);
  const list = el("ul", "rows");
  for (const row of rows) list.append(helpRow(ctx, row, kind, hooks, lists));
  details.append(list);
  return details;
}

// The button of the best next step: its panel list (repairs, updates, zombies), else its place in Home Assistant;
// null when it has neither.
function stepLink(ctx, row) {
  const listHref = Object.hasOwn(LIST_LABELS, row.source) ? listPageHref(ctx, row.source) : null;
  let link = null;
  if (listHref) link = pageLink(ctx, "btn small", listHref, ctx.t(LIST_LABELS[row.source]));
  else if (row.fix?.page) link = ctx.link("btn small", ctx.href(row.fix.page), row.fix.label);
  else if (row.fix?.href) link = ctx.link("btn small", row.fix.href, row.fix.label);
  if (link) link.dataset.focusKey = `help-step-${row.source}`;
  return link;
}

// One row: badge, tag, text; below it the points on its pillar, "changes with load", P7's buttons, the way to fix,
// the biggest zombie group and why it gains nothing; the gain chip on the right. `best`: the best next step, whose
// one button (stepLink) takes the place of the links to its list and to Home Assistant.
function helpRow(ctx, row, kind, hooks, lists = null, best = false) {
  const node = el("div", "row help");
  node.dataset.source = row.source;
  const badge = el("span", `ic ${kind}`);
  badge.append(icon(HELP_ICON[row.source] ?? "alert"));
  const text = el("span", "txt");
  text.append(document.createTextNode(row.text));
  const parts = [document.createTextNode(row.points)];
  if (row.volatile) parts.push(document.createTextNode(ctx.t("panel_help_volatile")));
  parts.push(...actionNodes(ctx, row, hooks));
  // Q4c: "Open the repairs list" / "Open the updates list", like "Open the zombie list", before HA's own page.
  const listHref = !best && Object.hasOwn(LIST_LABELS, row.source) ? listPageHref(ctx, row.source) : null;
  if (listHref) {
    const link = pageLink(ctx, null, listHref, ctx.t(LIST_LABELS[row.source]));
    link.dataset.focusKey = `help-list-${row.source}`;
    parts.push(link);
  }
  const fixHref = row.fix?.page ? ctx.href(row.fix.page) : row.fix?.href;
  const href = best ? null : fixHref;
  if (href) {
    const link = ctx.link(null, href, row.fix.label);
    link.dataset.focusKey = `help-${row.source}`;
    parts.push(link);
  }
  if (row.group) parts.push(idText(el("span"), row.group)); // may name an integration by its domain (Z-20261220-01)
  if (row.blocked) parts.push(document.createTextNode(row.blocked));
  const small = el("small");
  parts.forEach((part, index) => {
    if (index > 0) small.append(el("span", "sep"));
    small.append(part);
  });
  text.append(small);
  const step = best ? stepLink(ctx, row) : null;
  if (step) {
    const box = el("span", "step");
    box.append(step);
    text.append(box);
  }
  node.append(badge, text, el("span", row.zero ? "gain zero" : "gain", row.chip));
  const item = el("li");
  item.append(node);
  const details = listNode(ctx, row.source, lists);
  if (details) item.append(details);
  return item;
}

// P7's buttons on the rows it acts on: "Install…" for the one counted update (several: the link to Settings ›
// Updates only), "Back up now" on the backup rows. A missing module or hook gives nothing.
function actionNodes(ctx, row, hooks) {
  const irreversible = hooks?.irreversible;
  if (!irreversible) return [];
  const snapshot = ctx.snapshot;
  let nodes = [];
  if (row.source === "updates") {
    const counted = (Array.isArray(snapshot?.updates) ? snapshot.updates : []).filter((item) => item.counted);
    if (counted.length === 1) nodes = hookNodes(irreversible, "updateActions", counted[0], hookContext(ctx));
  } else if ((row.source === "backup" || row.source === "backup_missing") && snapshot?.backup) {
    nodes = hookNodes(irreversible, "backupActions", snapshot.backup, hookContext(ctx));
  }
  if (nodes.length === 0) return [];
  const box = el("span", "acts");
  box.append(...nodes);
  return [box];
}

// --- Coverage (SPEC item 7) --------------------------------------------------------------------------------------

// b5 (Z-20261214-14, owner design): the database facts of the sensor (size, recorder days, entity filter, Config-Audit
// bonus) are the short line of the database tile, which comes first and takes a full row; without that tile the line
// follows the tiles.
function coverageCard(ctx, lists = null) {
  const model = coverageModel(ctx.snapshot, ctx.texts);
  const recorder = recorderLine(lists?.attributes, ctx.texts);
  const short = recorder ? recorderShort(lists?.attributes, ctx.texts, language(ctx)) : null;
  // b5 (owner design): "WHAT HAGHS MEASURES" above the card, outside it; the card holds the tiles only.
  const heading = el("h2", "section-heading", ctx.t("panel_coverage_heading"));
  const card = el("section", "card cov-card");
  card.setAttribute("aria-label", ctx.t("panel_coverage_heading"));
  const grid = el("div", "cov");
  // The database tile comes first and spans the row: its line holds the database facts (size, recorder days,
  // filter, Config-Audit bonus) and its chevron opens the scoring docs; the other tiles follow in columns.
  const isDb = (tile) => tile.check === "database";
  for (const tile of [...model.tiles.filter(isDb), ...model.tiles.filter((tile) => !isDb(tile))]) {
    const box = isDb(tile) ? el("a", "tile-c wide") : el("div", "tile-c");
    box.dataset.check = tile.check;
    // Each tile: its dot, its name and one muted line. The measured database tile shows its facts in short
    // ("412.3 MB · 10 days · filter on · audit 5/10", one line), the whole sentence as its tooltip; a tile not
    // measured keeps its own line.
    const facts = isDb(tile) && tile.dot === "ok" && short;
    // The tooltip keeps where the size comes from ("size sensor", "found automatically") before the whole sentence.
    box.title = facts ? `${tile.label}: ${[tile.detail, recorder].filter(Boolean).join(" · ")}` : `${tile.label}: ${tile.detail}`;
    box.append(el("span", `d ${tile.dot}`), el("span", "lb", tile.label),
      el("em", facts ? "db-facts" : null, facts ? short : tile.detail));
    if (isDb(tile)) {
      box.href = LINKS.database;
      box.target = "_blank";
      box.rel = "noopener";
      // The site's rule for a link that leaves the panel: screen readers hear that it opens a new tab (last child).
      box.append(icon("chevron_right"), el("span", "sr-only", ` ${ctx.t("panel_opens_new_tab")}`));
    }
    grid.append(box);
  }
  card.append(grid);
  if (recorder && !(short && model.tiles.some((tile) => isDb(tile) && tile.dot === "ok"))) {
    card.append(el("div", "note db-facts", recorder));
  }
  if (model.lines.length) {
    const note = el("div", "note");
    for (const line of model.lines) note.append(el("p", null, line));
    card.append(note);
  }
  return [heading, card];
}
