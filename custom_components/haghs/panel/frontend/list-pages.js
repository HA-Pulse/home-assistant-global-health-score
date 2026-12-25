// HAGHS panel, Q4c: the list pages behind the overview's rows for repairs, updates and dead or empty devices
// (/haghs/repairs, /haghs/updates, /haghs/devices). What the lists show comes from the snapshot, exactly what the last
// calculation counted (or, for the devices, reported); this module only picks words, links and the order sent. Pure
// models first (node --test), then the few DOM parts the three pages share (Back, the card head, a row). Read-only:
// the only write is P7's install, which the updates page opens through its own dialog.
import { shortDate } from "./displays.js";
import { el, icon } from "./dom.js";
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

// What a repair is about, when its title does not say it ("Restart required" three times): the name Home Assistant
// gives with it.
function aboutOf(item) {
  const name = item?.translation_placeholders?.name;
  return typeof name === "string" && name.trim() ? name : null;
}

// The repairs page: per counted repair its title as Home Assistant shows it, the integration's name and the
// severity; several repairs with one title also say what each is about. Every row links to Home Assistant's repairs
// page (REPAIRS_PATH). `titles`: integration names by domain;
// `issueTexts`: HA's issue translations (issue-titles.js).
export function repairsModel(snapshot, texts, titles = {}, issueTexts = {}) {
  const items = list(snapshot?.repairs?.items);
  const titleOf = items.map((item) => repairTitle(issueTexts, item));
  const rows = items.map((item, index) => ({
    key: `${item.domain}/${item.issue_id}`,
    title: titleOf[index],
    about: titleOf.indexOf(titleOf[index]) === titleOf.lastIndexOf(titleOf[index]) ? null : aboutOf(item),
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

// Back to the page this one was opened from (the shell decides how: router.js, backTarget), like the export page.
export function backLink(ctx) {
  const link = el("a", "back page-back");
  link.href = ctx.back?.href ?? ctx.href("overview");
  link.dataset.focusKey = "page-back";
  link.append(icon("back"), el("span", null, ctx.t("panel_back")));
  link.addEventListener("click", (event) => ctx.back?.follow?.(event));
  return link;
}

// The head of a page: its title, `what` (a line that explains the title) and one muted line below it.
export function pageHead(title, subtitle = null, what = null) {
  const head = el("header", "page-head");
  head.append(el("h1", "page-title", title));
  if (what) head.append(el("p", "page-sub", what));
  if (subtitle) head.append(el("p", "page-sub", subtitle));
  return head;
}

// One list of a page with several: its name, one line that says what is in it, then its rows.
export function section(title, sub, nodes, key = null) {
  const box = el("section", "section");
  if (key) box.dataset.list = key;
  const head = el("div", "part");
  head.append(el("h2", null, title));
  box.append(head);
  if (sub) box.append(el("p", "part-sub", sub));
  box.append(...nodes);
  return box;
}

// The toolbar's search field with its magnifier (b5): the field keeps its class `search`, the box takes the width.
export function searchBox(input) {
  const box = el("label", "search-box");
  box.append(icon("magnify"), input);
  return box;
}

// One row of a list with actions: what it is, one line of details below it (a detail is a text or {text, title}, the
// title a tooltip such as the exact time of a relative one; empty ones are left out) and on the right what can be done
// with it (`actions`). `open`: a link whose text the two lines become, so a tap on them opens the entry in Home
// Assistant. `lead`: a node before the text (a checkbox while several are selected). `className`: the row's class.
export function listRow(ctx, { name, details = [], actions = [], key, open = null, lead = null, className = "lrow" }) {
  const row = el("div", className);
  if (key) row.dataset.key = key;
  if (lead) row.append(lead);
  const text = open ?? el("div");
  text.className = "txt item";
  text.append(el("span", "nm", name));
  const shown = details.filter((detail) => detail && (typeof detail === "string" || detail.text));
  if (shown.length) {
    const meta = el("span", "meta");
    shown.forEach((detail, index) => {
      const part = el("span", detail.className ?? null, typeof detail === "string" ? detail : detail.text);
      if (detail.title) part.title = detail.title;
      // The dot belongs to the detail after it: where a line breaks before that detail, the styles hide it.
      const box = el("span");
      if (index > 0) box.append(el("span", "dot", " · "));
      box.append(part);
      meta.append(box);
    });
    text.append(meta);
  }
  row.append(text);
  const shownActions = actions.filter(Boolean);
  if (shownActions.length) {
    const box = el("div", "acts");
    box.append(...shownActions);
    row.append(box);
  }
  return row;
}

// One row of a list that only leads somewhere: the whole row is the link to its place in Home Assistant.
export function linkRow(ctx, { name, details = [], href, key }) {
  const link = ctx.link("line", href, undefined);
  link.dataset.focusKey = `item-${key}`;
  const text = el("span", "t", name);
  const shown = details.filter(Boolean);
  if (shown.length) text.append(el("small", null, shown.join(" · ")));
  link.append(text, icon("chevron_right"));
  const item = el("li");
  item.dataset.key = key;
  item.append(link);
  return item;
}

// Search, order and Select above a list.
export function listToolbar(...children) {
  const bar = el("div", "list-toolbar");
  bar.append(...children.filter(Boolean));
  return bar;
}

// The rows of a list in `box`, or its empty text ("none" or "not checked"), and "n more" for a capped list.
export function listBody(ctx, model, noneKey, row, box = el("ul", "lines")) {
  if (model.empty) return [el("p", "empty-list", ctx.t(model.empty === "none" ? noneKey : "panel_list_not_checked"))];
  box.append(...model.rows.map(row));
  return model.more > 0 ? [box, el("p", "note", ctx.t("panel_list_more", { count: model.more }))] : [box];
}

export function language(ctx) {
  return ctx.hass?.locale?.language ?? ctx.hass?.language ?? "en";
}
