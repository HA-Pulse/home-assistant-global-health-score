// HAGHS panel: the two sections above the pending updates (v2.7). "Since the update" shows what has been missing since
// the last one, as the causes of the start page, and the way back. "Before the update" shows what speaks against the
// waiting update of Home Assistant: backup, repairs, custom integrations and the changes HAGHS was shipped with.
// Python compares and judges (after_update.py, update_check.py); this module picks words and links. Pure parts first.
import { chevron, factsText } from "./cause-parts.js";
import { causeEnv, causeHref } from "./cause-view.js";
import { causeTitle, findCause, sinceDate } from "./causes-model.js";
import { el } from "./dom.js";
import { integrationName, integrationTitles } from "./integration-names.js";
import { issueTexts, repairTitle } from "./issue-titles.js";
import { BACKUP_PAGE } from "./irreversible-model.js";
import { REPAIRS_PATH, language, listRow, section } from "./list-pages.js";

const SHOWN_VERSIONS = 3;

function list(value) {
  return Array.isArray(value) ? value : [];
}

// Every text here goes through a `t(key, values)`: the pages and the dialogs have their own.
function count(t, key, n) {
  return t(`${key}_${n === 1 ? "one" : "other"}`, { count: n });
}

// --- After an update --------------------------------------------------------------------------------------------------

// The line on Today about the last update: {title, sub}, or null without a recent one.
export function afterLine(ctx) {
  const found = ctx.snapshot?.after_update;
  if (!found) return null;
  const n = list(found.causes).length;
  const title = found.status === "found" ? count(ctx.t, "panel_today_after_found", n)
    : ctx.t(`panel_today_after_${found.status}`);
  return { title, sub: ctx.t(`panel_today_after_${found.status}_sub`) };
}

// "Home Assistant from 2026.11.4 to 2026.12.3, HACS from …", at most three by name.
export function versionsText(found, t, titles = {}) {
  const versions = list(found?.versions);
  const shown = versions.slice(0, SHOWN_VERSIONS).map(({ domain, before, now }) => t("panel_after_version", {
    name: domain === null ? "Home Assistant" : integrationName(titles, domain), before, now,
  }));
  if (versions.length > shown.length) shown.push(t("panel_after_more", { count: versions.length - shown.length }));
  return shown.join(", ");
}

// The sentences about the way back.
export function wayBack(found, t, when) {
  const backup = found.backup_with_update ? t("panel_after_backup_with")
    : found.backup_at ? t("panel_after_backup", { when }) : null;
  if (!backup) return t("panel_after_backup_none");
  return `${backup} ${t(found.restores_version ? "panel_after_restores" : "panel_after_restores_not")}`;
}

function when(ctx, iso) {
  return sinceDate(iso, language(ctx), ctx.hass?.config?.time_zone) ?? iso;
}

export function afterNodes(ctx) {
  const found = ctx.snapshot?.after_update;
  if (!found) return [];
  const domains = list(found.versions).map((item) => item.domain).filter(Boolean);
  const titles = integrationTitles(ctx.hass, language(ctx), domains, ctx.redraw);
  const nodes = [el("p", "note", ctx.t(`panel_after_${found.status}`, { when: when(ctx, found.until) }))];
  const env = causeEnv(ctx);
  const rows = el("ul", "lines");
  for (const id of list(found.causes)) {
    const cause = findCause(ctx.snapshot, id);
    if (!cause) continue;
    const link = ctx.link("line", causeHref(ctx, id), undefined, ctx.backState ?? null);
    link.dataset.focusKey = `after-${id}`;
    const text = el("span", "t", causeTitle(cause, ctx.texts, env));
    text.append(el("small", null, factsText(ctx, cause)));
    link.append(text, chevron());
    const item = el("li");
    item.append(link);
    rows.append(item);
  }
  if (rows.children.length) nodes.push(rows);
  if (found.status === "found") {
    const back = el("p", "note", `${wayBack(found, ctx.t, when(ctx, found.backup_at))} `);
    back.append(ctx.link(null, BACKUP_PAGE, ctx.t("panel_after_back")));
    nodes.push(back);
  }
  const notes = list(found.versions).filter((item) => typeof item.release_url === "string" && item.release_url);
  if (notes.length) {
    const line = el("p", "note", `${ctx.t("panel_after_notes")}: `);
    notes.forEach((item, index) => {
      if (index) line.append(", ");
      line.append(ctx.link(null, item.release_url, item.domain === null ? "Home Assistant" : integrationName(titles, item.domain)));
    });
    nodes.push(line);
  }
  return [section(ctx.t("panel_after_title"), versionsText(found, ctx.t, titles), nodes, "after")];
}

// --- Before an update of Home Assistant -------------------------------------------------------------------------------

function backupText(row, t, whenText) {
  if (row.elsewhere) return t("panel_check_backup_elsewhere");
  const said = [row.last ? t("panel_check_backup_from", { when: whenText }) : t("panel_check_backup_none")];
  if (row.status !== "ok") said.push(t(row.with_update ? "panel_check_backup_with" : "panel_check_backup_first"));
  return said.join(" ");
}

function repairsText(row, t) {
  const said = [];
  if (row.breaks.length) said.push(count(t, "panel_check_repairs_stop", row.breaks.length));
  if (row.restart) said.push(t("panel_check_repairs_restart"));
  if (row.open) said.push(count(t, "panel_check_repairs_open", row.open));
  return said.join(" ") || t("panel_check_repairs_ok");
}

function customText(row, t) {
  if (row.pending.length) return count(t, "panel_check_custom_attention", row.pending.length);
  return row.count ? count(t, "panel_check_custom_unknown", row.count) : t("panel_check_custom_ok");
}

function changesText(row, t) {
  const said = [];
  if (row.items.length) said.push(count(t, "panel_check_changes_attention", row.items.length));
  if (row.unchecked.length) said.push(t("panel_check_changes_unknown", { versions: row.unchecked.join(", ") }));
  return said.join(" ") || t("panel_check_changes_ok");
}

// One sentence per row of the check. `whenText`: the time of the last backup in words.
export function checkText(row, t, whenText) {
  switch (row.check) {
    case "backup": return backupText(row, t, whenText);
    case "repairs": return repairsText(row, t);
    case "custom": return customText(row, t);
    default: return changesText(row, t);
  }
}

// What a change says in the user's language, else in English.
export function changeText(item, locale) {
  return item.text?.[String(locale).split("-")[0]] ?? item.text?.en ?? "";
}

function mark(ctx, status) {
  return el("span", `mark ${status}`, ctx.t(`panel_check_mark_${status}`));
}

// What belongs to one row: the repairs that warn, the updates that come first, the changes about the integrations.
function detailNodes(ctx, row) {
  const locale = language(ctx);
  const item = (title, sub, node) => {
    const line = el("li");
    const text = el("span", "t", title);
    if (sub) text.append(el("small", null, sub));
    line.append(text);
    if (node) line.append(node);
    return line;
  };
  const box = el("ul", "check-items");
  if (row.check === "repairs" && row.breaks.length) {
    const domains = row.breaks.map((repair) => repair.domain);
    const texts = issueTexts(ctx.hass, locale, domains, ctx.redraw);
    const titles = integrationTitles(ctx.hass, locale, domains, ctx.redraw);
    for (const repair of row.breaks) {
      box.append(item(repairTitle(texts, repair), integrationName(titles, repair.domain), ctx.link(null, REPAIRS_PATH, ctx.t("panel_fix_open"))));
    }
  } else if (row.check === "custom") {
    for (const update of row.pending) {
      box.append(item(update.title, null, update.release_url ? ctx.link(null, update.release_url, ctx.t("panel_after_notes")) : null));
    }
  } else if (row.check === "changes" && row.items.length) {
    const titles = integrationTitles(ctx.hass, locale, row.items.flatMap((change) => change.domains), ctx.redraw);
    for (const change of row.items) {
      const names = change.domains.map((domain) => (domain === "homeassistant" ? "Home Assistant" : integrationName(titles, domain))).join(", ");
      box.append(item(names, changeText(change, locale), ctx.link(null, change.link, change.version)));
    }
  }
  return box.children.length ? [box] : [];
}

export function checkNodes(ctx) {
  const found = ctx.snapshot?.update_check;
  if (!found) return [];
  const box = el("div", "rowlist");
  for (const row of found.rows) {
    const line = listRow(ctx, {
      key: `check-${row.check}`,
      name: ctx.t(`panel_check_${row.check}`),
      details: [checkText(row, ctx.t, when(ctx, row.last))],
      actions: [mark(ctx, row.status)],
    });
    box.append(line, ...detailNodes(ctx, row));
  }
  return [section(ctx.t("panel_check_title", { version: found.latest }), ctx.t(`panel_check_${found.status}`), [box], "check")];
}

// The check in the install dialog of Home Assistant: the whole in one sentence, and each row that asks for something.
export function checkLines(ctx, t, update) {
  const found = ctx.snapshot?.update_check;
  if (!found || found.entity_id !== update?.entity_id) return [];
  const locale = ctx.hass?.locale?.language ?? ctx.hass?.language ?? "en";
  const asks = found.rows.filter((row) => row.status === "attention" || row.status === "stop");
  return [t(`panel_check_${found.status}`), ...asks.map((row) => {
    const last = sinceDate(row.last, locale, ctx.hass?.config?.time_zone) ?? row.last;
    return `${t(`panel_check_${row.check}`)}: ${checkText(row, t, last)}`;
  })];
}
