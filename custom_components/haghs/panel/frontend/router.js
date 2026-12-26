// HAGHS panel router: which page a URL shows, the tabs, their counts and the links between pages. Pure functions,
// so `node --test` covers them. Every page lives in pages/<id>.js and exports `available` and `render(ctx)`; a page
// whose package is not shipped yet exports `available = false` and stays hidden (no tab, its URL shows the overview).
import { listCounts } from "./list-pages.js";

// The panel's pages. v2.6 (owner decision 2026-12-22): three tabs, Today, History and All, the same on every device (a
// row under the toolbar on a wide screen, the bottom bar on a phone); every other page is reached from one of them and
// has a Back link (`parent`: where Back leads without a page to go back to, and the tab that stays marked). `snapshot: true` pages are drawn from the snapshot and wait for
// it; the others read their own commands (history, options, export) or draw without it (the start page and the
// detailed score, from the sensor). `bare`: no toolbar and no tabs around it.
export const PAGES = Object.freeze([
  { id: "overview", path: "", tab: true, icon: "pulse", label: "panel_tab_overview" },
  { id: "history", path: "history", tab: true, icon: "history", label: "panel_tab_history" },
  { id: "all", path: "all", tab: true, icon: "list", label: "panel_tab_all", snapshot: true },
  { id: "cause", path: "cause", parent: "overview", label: "panel_tab_cause", snapshot: true, ownBack: true },
  { id: "tour", path: "tour", parent: "overview", label: "panel_tab_tour", snapshot: true, ownBack: true, bare: true },
  { id: "why", path: "why", parent: "overview", label: "panel_tab_why", snapshot: true, ownBack: true },
  { id: "details", path: "details", parent: "overview", label: "panel_tab_details" },
  { id: "zombies", path: "zombies", parent: "all", label: "panel_tab_zombies", snapshot: true },
  { id: "updates", path: "updates", parent: "all", label: "panel_tab_updates", snapshot: true },
  { id: "repairs", path: "repairs", parent: "all", label: "panel_tab_repairs", snapshot: true },
  { id: "devices", path: "devices", parent: "all", label: "panel_tab_devices", snapshot: true },
  { id: "excluded", path: "excluded", parent: "all", label: "panel_tab_excluded", snapshot: true },
  { id: "settings", path: "settings", parent: "all", label: "panel_tab_settings" },
  { id: "export", path: "export", parent: "all", label: "panel_tab_export", ownBack: true },
]);

export function pageOf(id) {
  return PAGES.find((page) => page.id === id) ?? PAGES[0];
}

// The query parameters every link between the pages keeps (SPEC item 10): the panel writes `?entry=<id>`;
// `?config_entry=<id>` is read too (links of v2.6.0b1, and Home Assistant's gear link, see resolveRoute).
export const KEPT_PARAMS = Object.freeze(["entry", "section"]);

// The entry a URL names: `entry` wins over `config_entry` when both are there; null when neither is.
export function entryParam(search) {
  const query = new URLSearchParams(search ?? "");
  return query.get("entry") || query.get("config_entry") || null;
}

// Whether two URLs name the same entry (both none counts as the same): a held entry stays held while the query
// changes otherwise, e.g. when a tab link writes ?config_entry=<id> as ?entry=<id> or drops other parameters.
export function sameEntryUrl(search, other) {
  return entryParam(search) === entryParam(other);
}

// The ids of the pages whose module says it is available; the overview always is.
export function availablePages(modules) {
  return PAGES.filter((page) => page.id === "overview" || modules?.[page.id]?.available === true).map((page) => page.id);
}

// The page of a route (HA's `route.path`: "", "/", "/zombies", "/zombies/x"); unknown or hidden pages give null.
export function pageForPath(path, available) {
  const first = String(path ?? "").split("/").filter(Boolean)[0] ?? "";
  const page = PAGES.find((item) => item.path === first);
  return page && available.includes(page.id) ? page.id : null;
}

// "?entry=…&section=…" of the current search, in a fixed order, without anything else (a `config_entry` is
// carried over as `entry`).
export function keptQuery(search) {
  const current = new URLSearchParams(search ?? "");
  const kept = new URLSearchParams();
  const entry = entryParam(search);
  if (entry) kept.set("entry", entry);
  const section = current.get("section");
  if (section) kept.set("section", section);
  const text = kept.toString();
  return text ? `?${text}` : "";
}

// The entry a URL names (?entry= or ?config_entry=) when it is not one of `entryIds` (the panel's loaded entries,
// plus one that is reloading right now), else null.
export function unlistedEntry(search, entryIds) {
  const named = entryParam(search);
  return named && !entryIds.includes(named) ? named : null;
}

// The entry selector's options: the listed entries, plus the drawn entry while it is held through its reload (it
// left the list for a moment), so the selected choice is always the entry the page draws.
export function entryOptions(entries, entry) {
  const options = entries.map((item) => ({
    value: item.entry_id, label: item.title || item.entry_id, selected: item.entry_id === entry?.entry_id,
  }));
  if (entry && !entries.some((item) => item.entry_id === entry.entry_id)) {
    options.unshift({ value: entry.entry_id, label: entry.title || entry.entry_id, selected: true });
  }
  return options;
}

// Which page a URL shows, the URL to put in its place when it is not the page's own URL (else null), and whether
// the page shows "this entry is not loaded" instead of its content.
// - Home Assistant builds the gear link of an integration entry from `config_panel_domain` as
//   "/haghs?config_entry=<id>" (it cannot add a path): that bare link opens the entry's Settings when the settings
//   page is available, else the overview.
// - `unlisted`: the URL names an entry that is not loaded. The page never shows another entry instead: Settings of
//   that entry when the settings page is available (its options work for every entry that is not disabled), else
//   the "not loaded" state on the requested page.
// - Unknown or hidden pages show the overview under the overview's URL.
export function resolveRoute(prefix, path, search, available, { unlisted = false } = {}) {
  const query = new URLSearchParams(search ?? "");
  const bare = !String(path ?? "").split("/").some(Boolean);
  const settings = available.includes("settings");
  if (bare && query.get("config_entry") && [...query.keys()].every((name) => name === "config_entry")) {
    const page = settings ? "settings" : "overview";
    return { page, replace: pageHref(prefix, page, search), notLoaded: unlisted && !settings };
  }
  const page = pageForPath(path, available);
  if (unlisted && settings) {
    return { page: "settings", replace: page === "settings" ? null : pageHref(prefix, "settings", search), notLoaded: false };
  }
  if (page === null && !bare) return { page: "overview", replace: pageHref(prefix, "overview", search), notLoaded: unlisted };
  return { page: page ?? "overview", replace: null, notLoaded: unlisted };
}

// The URL of a page under the panel's prefix ("/haghs"), keeping the entry (as ?entry=) and ?section=.
export function pageHref(prefix, id, search) {
  const page = PAGES.find((item) => item.id === id) ?? PAGES[0];
  const base = String(prefix || "/haghs").replace(/\/+$/, "");
  return `${base}${page.path ? `/${page.path}` : ""}${keptQuery(search)}`;
}

// The history state the toolbar's Export link pushes: the page it was opened from and that page's query, so Back on
// the export page knows where to go. Browsers keep `history.state` through a reload of the page.
export const BACK_STATE = "haghs_back";

export function backState(page, search) {
  return { [BACK_STATE]: { page, search: String(search ?? "") } };
}

// Where Back on the export page (and on the list pages of Q4c) leads. `pop`: the entry before this one in the browser history is the page it was
// opened from (pushed by the shell, same entry), so Back goes there like the browser's or the app's back button and
// the history stays as it was. Else (opened from a bookmark or a link, or another entry was picked meanwhile) `href`
// replaces the export page: the page it was opened from for the current entry, the overview without one.
export function backTarget(state, prefix, search, available, current = null) {
  const origin = state?.[BACK_STATE];
  const known = typeof origin?.page === "string" && origin.page !== "export" && origin.page !== current
    && available.includes(origin.page);
  const parent = current === null ? "overview" : pageOf(current).parent ?? "overview";
  const page = known ? origin.page : available.includes(parent) ? parent : "overview";
  return { href: pageHref(prefix, page, search), pop: known && sameEntryUrl(origin.search, search) };
}

// How long the second tap of a double tap may take: it lands on the page before, whose Back is in the same place.
const DOUBLE_TAP_MS = 400;

// One step back at a time, so a double tap on Back or Close is one step. `history.back()` only takes effect a moment
// later (popstate): until then the page and its history state are the old ones, and a second step would lead out of
// HAGHS. `busy` from the tap until a double tap is over; should no popstate come, for a second.
export function oneStep(target) {
  let timer = null;
  const hold = (ms) => {
    target.clearTimeout(timer);
    timer = target.setTimeout(() => {
      timer = null;
      target.removeEventListener("popstate", arrived);
    }, ms);
  };
  const arrived = () => {
    target.removeEventListener("popstate", arrived);
    hold(DOUBLE_TAP_MS);
  };
  return {
    busy: () => timer !== null,
    back: () => {
      hold(1000);
      target.addEventListener("popstate", arrived);
      target.history.back();
    },
    replaced: () => hold(DOUBLE_TAP_MS), // the page before took this one's place, without a step
  };
}

// The history state without the Back origin (what an entry keeps when Back replaces it), null when nothing is left.
export function withoutBackState(state) {
  if (!state || typeof state !== "object") return null;
  const rest = { ...state };
  delete rest[BACK_STATE];
  return Object.keys(rest).length ? rest : null;
}

// The numbers on All's tiles, from the snapshot (null until it is read): the zombies' total, every exclusion kind, and
// the three list pages' counts (list-pages.js, listCounts: pending updates counted or waiting, counted repairs, dead
// plus empty devices; a check that did not run adds 0).
export function tabCounts(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    return { zombies: null, updates: null, repairs: null, devices: null, excluded: null };
  }
  const zombies = typeof snapshot.zombies?.total === "number" ? snapshot.zombies.total : null;
  const counts = snapshot.exclusions?.counts;
  const excluded = counts && typeof counts === "object"
    ? Object.values(counts).reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0)
    : null;
  return { zombies, ...listCounts(snapshot), excluded };
}

// The tabs to draw: available tab pages with their label key, icon and whether they are the current page (or the page
// above it).
export function tabs(available, current) {
  return PAGES.filter((page) => page.tab && available.includes(page.id)).map((page) => ({
    id: page.id,
    label: page.label,
    icon: page.icon,
    on: page.id === current || page.id === pageOf(current).parent,
  }));
}
