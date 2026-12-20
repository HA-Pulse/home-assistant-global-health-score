// HAGHS panel, Q4c: the list pages behind the overview's rows for repairs, updates and dead or empty devices
// (/haghs/repairs, /haghs/updates, /haghs/devices). What the lists show comes from the snapshot, exactly what the last
// calculation counted (or, for the devices, reported); this module only picks words, links and the order sent. Pure
// models first (node --test), then the few DOM parts the three pages share (Back, the card head, a row). Read-only:
// the only write is P7's install, which the updates page opens through its own dialog.
import { shortDate } from "./displays.js";
import { el, icon } from "./dom.js";
import { idText } from "./id-text.js";
import { integrationName } from "./integration-names.js";
import { repairTitle } from "./issue-titles.js";
import { format } from "./view-model.js";

// Home Assistant opens one repair only on a click on its repairs page (no URL names an issue: the page reads no
// parameter but `dialog=system-health`, HA frontend src/panels/config/repairs/ha-config-repairs-dashboard.ts), so
// every repair row links to that page.
export const REPAIRS_PATH = "/config/repairs";
export const UPDATES_PATH = "/config/updates";
const SEVERITIES = new Set(["critical", "error", "warning"]);

export function devicePath(deviceId) {
  return `/config/devices/device/${encodeURIComponent(deviceId)}`;
}

function list(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : [];
}

function count(value, fallback) {
  return typeof value === "number" && value >= fallback ? value : fallback;
}

// Whether the check behind a list ran in the last calculation (its coverage tile says "measured"); a snapshot
// without the tile counts as checked.
export function checked(snapshot, check) {
  const tile = list(snapshot?.coverage).find((item) => item.check === check);
  return !tile || tile.status === "measured";
}

// "none" (the check ran and found nothing), "not_checked" (it did not run or failed) or null (there are rows).
function emptyState(snapshot, check, rows) {
  if (!checked(snapshot, check)) return "not_checked";
  return rows.length ? null : "none";
}

// --- Repairs ----------------------------------------------------------------------------------------------------

// The domains whose integration names and issue texts the repairs page needs.
export function repairDomains(snapshot) {
  return [...new Set(list(snapshot?.repairs?.items).map((item) => item.domain).filter((domain) => typeof domain === "string" && domain))];
}

// The repairs page: per counted repair its title as Home Assistant shows it, the integration's name and the
// severity; every row links to Home Assistant's repairs page (REPAIRS_PATH). `titles`: integration names by domain;
// `issueTexts`: HA's issue translations (issue-titles.js).
export function repairsModel(snapshot, texts, titles = {}, issueTexts = {}) {
  const items = list(snapshot?.repairs?.items);
  const rows = items.map((item) => ({
    key: `${item.domain}/${item.issue_id}`,
    title: repairTitle(issueTexts, item),
    integration: integrationName(titles, item.domain),
    severity: SEVERITIES.has(item.severity) ? format(texts, `panel_severity_${item.severity}`) : null,
    href: REPAIRS_PATH,
  }));
  const total = count(snapshot?.repairs?.total, rows.length);
  return { total, rows, more: total - rows.length, empty: emptyState(snapshot, "repairs", rows) };
}

// --- Updates ----------------------------------------------------------------------------------------------------

// Whether Home Assistant reports an install running on an update entity (`in_progress` true or a percentage), the
// rule P7's install follower reads too.
export function installing(state) {
  const progress = state?.attributes?.in_progress;
  return progress !== undefined && progress !== null && progress !== false;
}

// The update entity of the snapshot with an install running in Home Assistant right now, else null.
export function runningInstall(snapshot, states) {
  const found = list(snapshot?.updates).find((item) => installing(states?.[item.entity_id]));
  return found ? found.entity_id : null;
}

// What the shell compares to know the updates page needs a redraw when only Home Assistant's states changed: the
// running state of each update entity of the snapshot.
export function installKey(snapshot, states) {
  return list(snapshot?.updates).map((item) => `${item.entity_id}:${installing(states?.[item.entity_id])}`).join(",");
}

function validTime(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

// b6: the day a waiting update starts to count ("Dec 23"), in the user's language and Home Assistant's time zone,
// like the panel's other dates (displays.js, shortDate).
export function countsFromDate(ctx, iso) {
  return shortDate(iso, language(ctx), ctx.hass?.config?.time_zone, false) ?? iso;
}

// b6: the pending updates in their 7-day grace period (#26), which do not count yet: the snapshot's rows with
// `counted: false` and the time they start to count (`counts_from`). A row without that time is left out (no date to
// show; Python sends one for every waiting update it has a first-seen time for). The one that counts first comes
// first, the one the overview's note names.
export function waitingUpdates(snapshot) {
  return list(snapshot?.updates)
    .filter((item) => item.counted === false && validTime(item.counts_from))
    .sort((a, b) => Date.parse(a.counts_from) - Date.parse(b.counts_from));
}

// The updates page: the counted pending updates with their versions, then (b6) the waiting ones with the time they
// start to count (`countsFrom`, null on a counted row); `total` counts both, like the tab. b6 (owner decision
// B-20261216-104400, question 2): Install… is offered on every row Home Assistant can install, counted or waiting, also
// with a single row (the page decides per row with P7's offersInstall; the overview's own Install is unchanged).
// `busy`: the update whose install runs (the panel's install dialog is open for it, `open`, or Home Assistant reports
// one running), so every Install waits; null when none runs.
export function updatesModel(snapshot, states, open = null) {
  const counted = list(snapshot?.updates).filter((item) => item.counted === true);
  const row = (item) => ({
    key: item.entity_id,
    name: item.title || item.entity_id,
    versions: item.installed && item.latest ? `${item.installed} → ${item.latest}` : null,
    installable: item.installable !== false,
    countsFrom: item.counted === true ? null : item.counts_from,
    update: item,
  });
  const rows = [...counted, ...waitingUpdates(snapshot)].map(row);
  return {
    total: rows.length,
    waiting: rows.length - counted.length,
    rows,
    busy: open ?? runningInstall(snapshot, states),
    empty: emptyState(snapshot, "updates", rows),
  };
}

// --- Devices ----------------------------------------------------------------------------------------------------

function deviceSection(snapshot, kind, check) {
  const part = snapshot?.devices?.[kind];
  const rows = list(part?.items).filter((item) => typeof item.device_id === "string" && item.device_id).map((item) => ({
    key: item.device_id,
    name: item.name || item.device_id,
    area: typeof item.area_name === "string" && item.area_name ? item.area_name : null,
    href: devicePath(item.device_id),
  }));
  const total = count(part?.total, rows.length);
  return { total, rows, more: total - rows.length, empty: emptyState(snapshot, check, rows) };
}

// The devices page: dead devices and devices without entities, each with its area and a link to its device page in
// Home Assistant ("Open in Home Assistant").
export function devicesModel(snapshot) {
  return { dead: deviceSection(snapshot, "dead", "dead_devices"), empty: deviceSection(snapshot, "empty", "empty_devices") };
}

// --- Tab counts (b6) ----------------------------------------------------------------------------------------------

// The counts on the tabs of the three list pages (router.js, tabCounts): updates = counted + waiting, repairs = the
// repairs the last calculation counted, devices = dead + empty devices. A check that did not run in the last
// calculation adds 0 (its page says "not checked"); null for all three until the snapshot is read.
export function listCounts(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return { updates: null, repairs: null, devices: null };
  const updates = checked(snapshot, "updates") ? updatesModel(snapshot).total : 0;
  const repairs = checked(snapshot, "repairs") ? count(snapshot.repairs?.total, list(snapshot.repairs?.items).length) : 0;
  const { dead, empty } = devicesModel(snapshot);
  const devices = (checked(snapshot, "dead_devices") ? dead.total : 0)
    + (checked(snapshot, "empty_devices") ? empty.total : 0);
  return { updates, repairs, devices };
}

// --- Shared DOM ---------------------------------------------------------------------------------------------------

export const LIST_STYLES = `
.page-back { justify-self: start; display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px 6px 10px;
             text-decoration: none; }
.page-back svg { width: 18px; height: 18px; }
.lrows { padding-bottom: 6px; }
.lrow { display: grid; grid-template-columns: 1fr auto; gap: 10px; padding: 9px 20px; align-items: center;
        border-top: 1px solid var(--hg-line); }
.lrow:first-child { border-top: 0; }
.lrow .txt { overflow-wrap: anywhere; }
.lrow .txt > a { color: var(--hg-accent-fg); text-decoration: none; }
.lrow .txt > a:hover, .lrow .txt > a:focus-visible { text-decoration: underline; outline: none; }
.lrow small { color: var(--hg-fg-2); }
.lrow .btn:disabled { opacity: .45; cursor: default; }
.foot a { color: var(--hg-accent-fg); text-decoration: none; }
.foot a:hover, .foot a:focus-visible { text-decoration: underline; outline: none; }
:host(.narrow) .lrow { grid-template-columns: 1fr; }
:host(.narrow) .lrow .acts { justify-content: flex-start; }
@media (max-width: 480px) {
  .lrow { grid-template-columns: 1fr; }
  .lrow .acts { justify-content: flex-start; }
}
`;

// Back to the page this one was opened from (the shell decides how: router.js, backTarget), like the export page.
export function backLink(ctx) {
  const link = el("a", "btn page-back");
  link.href = ctx.back?.href ?? ctx.href("overview");
  link.dataset.focusKey = "page-back";
  link.append(icon("back"), el("span", null, ctx.t("panel_back")));
  link.addEventListener("click", (event) => ctx.back?.follow?.(event));
  return link;
}

// b5 (owner design 2026-12-14): a page's head above its toolbar and cards, outside any card: the title, large, and
// one muted line below it. No monospace "// …" lines: a caption's lead "// " is dropped (plain).
export function pageHead(title, subtitle = null) {
  const head = el("header", "page-head");
  head.append(el("h1", "page-title", title));
  if (subtitle) head.append(el("p", "page-sub", subtitle));
  return head;
}

export function plain(text) {
  return String(text ?? "").replace(/^\/\/\s*/, "");
}

// "Repairs" with "3 · repairs that count" below it: the head of a list page (updates, repairs). One of them reads in
// the singular ("1 · repair that counts", key `<cap>_one`; b6 test 18.12.).
export function listHead(ctx, title, total, cap) {
  return pageHead(ctx.t(title), `${total} · ${plain(ctx.t(total === 1 ? `${cap}_one` : cap))}`);
}

// The heading of one list outside its card ("DEAD DEVICES · 2", small and uppercase), with a muted note.
export function listHeading(text, note = null) {
  const head = el("div", "list-heading");
  head.append(el("h2", null, text));
  if (note) head.append(el("span", "sub", note));
  return head;
}

// The toolbar's search field with its magnifier (b5): the field keeps its class `search`, the box takes the width.
export function searchBox(input) {
  const box = el("label", "search-box");
  box.append(icon("magnify"), input);
  return box;
}

// One row of a list (b4, U2; the same on Zombies, Excluded, repairs, updates and devices): the name with its chips,
// the details below it (device, since when and the like; a detail is a text or {text, title}, the title a tooltip
// such as the exact time of a relative one; empty ones are left out) with `tags` after them (b5: inline labels,
// `.hint`, behind a " · "), and on the right the row's one main action and its ⋯ menu (`actions`). b5: these two
// lines (b6: the details wrap where they do not fit); the lists put the entity ID into the ⋯ menu (dom.js,
// entityIdItem) and pass no `entityId` (a third line, kept for a caller that needs it). `lead`: a node before the text (a checkbox while several are selected).
// `className`: the row's class (the Zombies and Excluded rows keep theirs). `badges`: chips on a line of their own
// under the details, only where a row has one (the Excluded row's "counts as a zombie otherwise", owner design).
export function listRow(ctx, {
  name, details = [], actions = [], key, entityId = null, chips = [], tags = [], lead = null, className = "lrow",
  badges = [],
}) {
  const row = el("div", className);
  if (key) row.dataset.key = key;
  if (lead) row.append(lead);
  const text = el("div", "txt item");
  const title = el("div", "nm");
  // Z-20261220-01: names, IDs where a row has no name, and the details break only after "." and "_" (id-text.js).
  title.append(idText(el("span", "name"), name), ...chips.filter(Boolean));
  text.append(title);
  const shown = details.filter((detail) => detail && (typeof detail === "string" || detail.text));
  const shownTags = tags.filter(Boolean);
  if (shown.length || shownTags.length) {
    const meta = el("small", shownTags.length ? "meta tagged" : "meta");
    // b5: with labels the details sit in their own span (b6: on a phone the line wraps instead, displays-styles.js).
    const detailNode = shownTags.length ? el("span", "det") : meta;
    shown.forEach((detail, index) => {
      if (index > 0) detailNode.append(document.createTextNode(" · "));
      if (typeof detail === "string") {
        detailNode.append(idText(el("span"), detail));
        return;
      }
      const part = el("span", "since", detail.text);
      if (detail.title) part.title = detail.title;
      detailNode.append(part);
    });
    if (detailNode !== meta && shown.length) meta.append(detailNode);
    // b5: a tag is an inline label after the details ("No device · counts as a zombie otherwise"), not a chip.
    shownTags.forEach((tag, index) => {
      if (shown.length || index > 0) meta.append(el("span", "msep", " · "));
      meta.append(tag);
    });
    text.append(meta);
  }
  const shownBadges = badges.filter(Boolean);
  if (shownBadges.length) {
    const line = el("div", "badges");
    line.append(...shownBadges);
    text.append(line);
  }
  if (entityId && entityId !== name) text.append(idText(el("span", "eid"), entityId));
  row.append(text);
  const shownActions = actions.filter(Boolean);
  if (shownActions.length) {
    const box = el("div", "acts");
    box.append(...shownActions);
    row.append(box);
  }
  return row;
}

// b5 (Z-20261214-14): the toolbar of a list page, the same on every list with a search or a filter (Zombies,
// Excluded, History): search, filter or sort and Select in a tinted, framed area of their own above the list card
// (displays-styles.js, .list-toolbar). It keeps the class `filters` of the bar it replaces.
export function listToolbar(...children) {
  const bar = el("div", "filters list-toolbar");
  bar.append(...children.filter(Boolean));
  return bar;
}

// The row's link to its place in Home Assistant ("Open in Home Assistant"), the main action of the repairs and
// devices rows.
export function openLink(ctx, href, key) {
  const link = ctx.link("open-ha", href, ctx.t("panel_fix_open"));
  if (key) link.dataset.focusKey = `item-${key}`;
  return link;
}

// The rows of a list, its empty text ("none" or "not checked") and "n more, see Home Assistant" for a capped list.
export function listBody(ctx, model, noneKey, row) {
  if (model.empty) return [el("div", "clear", ctx.t(model.empty === "none" ? noneKey : "panel_list_not_checked"))];
  const box = el("div", "lrows");
  box.append(...model.rows.map(row));
  const nodes = [box];
  if (model.more > 0) nodes.push(el("div", "note", ctx.t("panel_list_more", { count: model.more })));
  return nodes;
}

export function language(ctx) {
  return ctx.hass?.locale?.language ?? ctx.hass?.language ?? "en";
}
