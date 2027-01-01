// HAGHS panel element: the shell (toolbar, tabs, bottom bar on phones, router) around one page module per route.
// Plain DOM with textContent only (entity and entry names come from users), no framework, no build step.
//
// Data: the score sensor from `hass.states` (overview) and the snapshot of the chosen entry over the WebSocket
// (ws.js: subscription, a new read after every cycle, reconnect). Pages get one `ctx` object (see `_context`) and
// return a DOM node from `render(ctx)`; a page whose package is not shipped yet says `available = false` and stays
// hidden. The shell itself never writes; the pages send their write commands (Settings: haghs/options/set).
import { flashNode, forgetFailure } from "./cause-view.js";
import { el, focusCandidates, patchChildren } from "./dom.js";
import { Feel } from "./feel.js";
import { FEEL_STYLES } from "./feel-styles.js";
import { backLink } from "./list-pages.js";
import * as all from "./pages/all.js";
import * as cause from "./pages/cause.js";
import * as excluded from "./pages/excluded.js";
import * as exportPage from "./pages/export.js";
import * as history from "./pages/history.js";
import * as devices from "./pages/devices.js";
import * as details from "./pages/details.js";
import * as repairs from "./pages/repairs.js";
import * as settings from "./pages/settings.js";
import * as today from "./pages/today.js";
import * as tour from "./pages/tour.js";
import * as updates from "./pages/updates.js";
import * as why from "./pages/why.js";
import * as zombies from "./pages/zombies.js";
import {
  PAGES, availablePages, backState, backTarget, entryParam, oneStep, pageHref, pageOf, resolveRoute, sameEntryUrl,
  unlistedEntry, withoutBackState,
} from "./router.js";
import { ShellBars } from "./shell-bars.js";
import { STYLES } from "./styles.js";
import { EN } from "./texts.js";
import { format, isDarkColor, isExternal, loadTexts, selectEntry } from "./view-model.js";
import { SnapshotSource, settleActions } from "./ws.js";

const MODULES = Object.freeze({
  overview: today, history, all, cause, tour, why, details, zombies, excluded, settings, export: exportPage, repairs,
  updates, devices,
});

// An open ⋯ menu belongs to the drawn rows, so a new drawing closes it: new data waits for it, at most this long.
const OPEN_MENU = '[aria-haspopup="menu"][aria-expanded="true"]';
const MENU_HOLD_MS = 10_000;
const MENU_CHECK_MS = 250;
// How long the page keeps an entry that left the panel's list: a reload (options saved) brings it back within
// seconds; a deleted entry does not come back, then the page moves on.
const RELOAD_HOLD_MS = 60_000;

function unavailable(stateObj) {
  return !stateObj || stateObj.state === "unavailable" || stateObj.state === "unknown";
}

// Another page shows (a tab, the bottom bar, Back from Export, the browser's back/forward): it starts at the top.
// Which element scrolls depends on Home Assistant's layout (the document, or a container around the panel across
// shadow roots), so every scrolled ancestor of the panel goes back to 0, and the window too; no smooth scrolling.
export function scrollToTop(host, win) {
  for (let node = host; node; node = node.parentNode ?? (node.nodeType === 11 ? node.host : null)) {
    if (node.scrollTop > 0) node.scrollTop = 0;
  }
  if (typeof win?.scrollTo !== "function") return;
  try {
    win.scrollTo({ top: 0, behavior: "instant" });
  } catch {
    win.scrollTo(0, 0); // a browser that does not know "instant" yet
  }
}

// A page that keeps something open beyond its own drawing (the Excluded filter list and its listener on the document)
// says so with `leave(state)`: called with its state when another page is drawn in its place and when the panel
// leaves the document. Pages without `leave` are left alone.
export function leavePage(modules, page, state) {
  if (page === null || page === undefined) return;
  modules[page]?.leave?.(state);
}

class HaghsPanel extends ShellBars {
  constructor() {
    super();
    this._root = this.attachShadow({ mode: "open" });
    this._texts = EN;
    this._language = null;
    this._entryId = null;
    this._search = undefined;
    this._redrawOnBlur = false;
    this._selectBusyUntil = 0;
    this._holdTimer = null;
    this._menuTimer = null; // new data waits for an open ⋯ menu (_dataUpdate)
    this._menuSince = null;
    this._drawn = null;
    this._drawnPage = null; // the page last drawn: another one starts at the top (scrollToTop)
    this._shown = { rev: null, score: null }; // the result it was drawn from
    this._pageStates = new Map();
    this._shownEntry = null;
    this._shownSearch = undefined;
    this._vanishedAt = null;
    this._vanishTimer = null;
    this._lastGood = new Map(); // entry_id -> the last available score sensor state (kept through a reload)
    this._recalculating = null; // the snapshot rev a running recalculation started from
    this._actionError = null; // {error, rev}: the failed action and the snapshot rev it failed on
    this._queued = false;
    this._resize = null;
    this._wakeTimer = null; // the next redraw a page asked for (ctx.later)
    this._wakeAt = 0;
    // One function: who shares a request is called once.
    this._redraw = () => this._feel.whenFree(() => this._update(true));
    this._step = oneStep(globalThis); // a double tap on Back or Close is one step (router.js)
    this._source = new SnapshotSource(() => this._queueUpdate());
    this._feel = new Feel(this, this._root, { // how it feels (feel.js): around every drawing, no page knows of it
      main: () => this._main ?? null,
      hass: () => this._hass,
      canLeave: () => Boolean(pageOf(this._drawnPage).parent) && !pageOf(this._drawnPage).bare,
      leave: () => {
        this._root.activeElement?.blur?.(); // as a tap on Back does: what is typed in a field is saved
        this._leave();
      },
    });
    // Development only (the browser harness sets it): also show the pages whose package is not shipped yet.
    this.showAllPages = false;
  }

  set hass(hass) {
    this._hass = hass;
    const language = hass?.locale?.language ?? hass?.language ?? "en";
    if (language !== this._language) {
      this._language = language;
      void this._loadTexts(hass, language); // errors fall back to English inside
    }
    this._dataUpdate();
  }

  set narrow(value) {
    this._narrow = Boolean(value);
    this._update(true);
  }

  set panel(value) {
    this._panel = value;
    this._update(true);
  }

  set route(value) {
    this._route = value;
    this._update(true); // another page, or another ?entry= in the URL
  }

  connectedCallback() {
    this._feel.open();
    this._update(true);
    // Today has one or two columns by its own width: draw it anew when a turned tablet or a resized window crosses it.
    if (typeof ResizeObserver !== "function") return;
    const watch = today.columnsWatch(() => this._queueUpdate());
    this._resize = new ResizeObserver(() => watch(this.clientWidth));
    this._resize.observe(this);
  }

  disconnectedCallback() {
    leavePage(MODULES, this._drawnPage, this._drawnPage === null ? null : this._pageState(this._drawnPage));
    this._releaseSelect();
    clearTimeout(this._vanishTimer);
    this._vanishTimer = null;
    this._vanishedAt = null;
    this._resize?.disconnect();
    this._resize = null;
    clearTimeout(this._wakeTimer);
    this._wakeTimer = null;
    clearTimeout(this._menuTimer);
    this._menuTimer = null;
    this._menuSince = null;
    this._source.close();
    this._feel.close();
  }

  // The selector is done (picked, left or the page closed): no hold, no pending catch-up redraw.
  _releaseSelect() {
    this._selectBusyUntil = 0;
    clearTimeout(this._holdTimer);
    this._holdTimer = null;
  }

  // New data from the WebSocket: one redraw after the current task (never inside another redraw).
  _queueUpdate() {
    if (this._queued) return;
    this._queued = true;
    queueMicrotask(() => {
      this._queued = false;
      this._dataUpdate(true);
    });
  }

  // A redraw because of new data, not of something the user did. It never closes a ⋯ menu under the finger: it waits
  // until the menu is closed (or a finger lets go, feel.js), at the latest until MENU_HOLD_MS. What the user does
  // draws at once (_update), or when a pushed row is back in its place (ctx.redraw).
  _dataUpdate(force = false) {
    if (this._feel?.held || this._root.querySelector?.(OPEN_MENU)) {
      this._menuSince ??= Date.now();
      if (Date.now() - this._menuSince < MENU_HOLD_MS) {
        this._menuTimer ??= setTimeout(() => {
          this._menuTimer = null;
          this._dataUpdate(true);
        }, MENU_CHECK_MS);
        return;
      }
    }
    this._menuSince = null;
    this._update(force);
  }

  // One redraw after `ms`, for what goes with the time (a note, "Just checked"). The earliest wish counts: every drawing
  // says anew what it still waits for.
  _later(ms) {
    const at = Date.now() + ms;
    if (this._wakeTimer !== null && this._wakeAt <= at) return;
    clearTimeout(this._wakeTimer);
    this._wakeAt = at;
    this._wakeTimer = setTimeout(() => {
      this._wakeTimer = null;
      this._queueUpdate();
    }, ms);
  }

  async _loadTexts(hass, language) {
    const callWS = typeof hass?.callWS === "function" ? (message) => hass.callWS(message) : null;
    const texts = await loadTexts(callWS, language, EN);
    if (language !== this._language) return; // the user switched language meanwhile: the newer load wins
    this._texts = texts;
    this._update(true);
  }

  _entries() {
    return Array.isArray(this._panel?.config?.entries) ? this._panel.config.entries : [];
  }

  _available() {
    return this.showAllPages ? PAGES.map((page) => page.id) : availablePages(MODULES);
  }

  // The entry to show. An entry that just left the list (its reload) stays for RELOAD_HOLD_MS, unless the user
  // picked another one or opened another ?entry= meanwhile. An entry the URL names but the list lacks is "unlisted":
  // the page shows that entry (Settings, or "not loaded"), never another entry's data.
  _pickEntry(entries, search) {
    const chosen = this._entryId ? entries.find((item) => item.entry_id === this._entryId) : null;
    const shown = this._shownEntry;
    // The URL may change meanwhile without naming another entry (a tab or Export link rewrites the query, e.g.
    // ?config_entry= becomes ?entry=): only another named entry ends the hold (P3 must item, #278 review).
    const vanished = Boolean(shown) && !entries.some((item) => item.entry_id === shown.entry_id)
      && (!this._entryId || this._entryId === shown.entry_id) && sameEntryUrl(search, this._shownSearch);
    if (vanished) {
      if (this._vanishedAt === null) {
        this._vanishedAt = Date.now();
        this._vanishTimer = setTimeout(() => {
          this._vanishTimer = null;
          this._update(true);
        }, RELOAD_HOLD_MS);
      }
      if (Date.now() - this._vanishedAt < RELOAD_HOLD_MS) return { entry: shown, held: true, unlisted: false };
    } else {
      this._vanishedAt = null;
      clearTimeout(this._vanishTimer);
      this._vanishTimer = null;
    }
    if (chosen) return { entry: chosen, held: false, unlisted: false };
    const missing = unlistedEntry(search, entries.map((item) => item.entry_id));
    if (missing) {
      if (this._unlisted?.entry_id !== missing) this._unlisted = { entry_id: missing, title: "", entity_id: null };
      return { entry: this._unlisted, held: false, unlisted: true };
    }
    const named = entryParam(search);
    const entry = selectEntry(entries, named ? `?config_entry=${encodeURIComponent(named)}` : "");
    return { entry, held: false, unlisted: false };
  }

  _update(force = false, fromSelect = false) {
    if (!this._hass || !this.isConnected) return;
    const entries = this._entries();
    const search = window.location.search;
    if (search !== this._search) {
      // A new ?entry= or ?config_entry= (links into the panel) wins over an earlier pick in the selector.
      this._search = search;
      this._entryId = null;
    }
    const { entry, held, unlisted } = this._pickEntry(entries, search);
    this._source.connect(this._hass, entry?.entry_id ?? null);
    const source = this._source.state;
    const reloading = held || source.status === "reloading";
    let stateObj = entry?.entity_id ? this._hass.states[entry.entity_id] : undefined;
    if (entry && !unavailable(stateObj)) this._lastGood.set(entry.entry_id, stateObj);
    // While the entry reloads, its sensor is briefly unavailable: keep showing its last state.
    if (entry && reloading && unavailable(stateObj)) stateObj = this._lastGood.get(entry.entry_id) ?? stateObj;
    const available = this._available();
    // Unknown and hidden pages show the overview; HA's gear link and an entry that is not loaded open Settings
    // (router.js, resolveRoute).
    const { page, replace, notLoaded } = resolveRoute(
      this._route?.prefix, this._route?.path ?? "", search, available, { unlisted },
    );
    if (replace !== null) this._replaceUrl(replace);
    // A newer result or a reload ends a running recalculation and an action's error banner.
    ({ recalculating: this._recalculating, actionError: this._actionError } = settleActions(
      { recalculating: this._recalculating, actionError: this._actionError }, source,
    ));
    const dark = this._hass.themes?.darkMode === true
      || isDarkColor(getComputedStyle(this).getPropertyValue("--primary-background-color"));
    // `hass` changes on every state change in HA: redraw only when what this page shows changed. A page that also
    // follows other states of Home Assistant says which (`redrawKey`: the updates page, an install running).
    const pageKey = MODULES[page]?.redrawKey?.(this._hass, source.snapshot) ?? null;
    const key = [stateObj, dark, this._texts, this._narrow, entry, entries.length, source, page, held, notLoaded, pageKey];
    if (!force && this._drawn && key.every((value, index) => value === this._drawn[index])) return;
    const holdLeft = this._selectBusyUntil - Date.now();
    if (!fromSelect && holdLeft > 0) {
      // Never close the entry selector while the user works it, not even when forced; at the latest after
      // SELECT_HOLD_MS the page catches up (a picker closed with Escape or on the same entry fires no change).
      this._redrawOnBlur = true;
      this._holdTimer ??= setTimeout(() => {
        this._holdTimer = null;
        this._update(true);
      }, holdLeft);
      return;
    }
    this._redrawOnBlur = false;
    this._drawn = key;
    if (!held) {
      this._shownEntry = unlisted ? null : entry; // only a listed entry can be held through a reload
      this._shownSearch = search;
    }
    this.classList.toggle("dark", dark);
    this.classList.toggle("narrow", Boolean(this._narrow));
    const change = this._feel.before({
      ...this._shown, from: this._drawnPage, to: page, parent: pageOf(this._drawnPage).parent,
      order: (id) => PAGES.findIndex((item) => item.id === id),
    });
    if (this._drawnPage !== null && this._drawnPage !== page) {
      leavePage(MODULES, this._drawnPage, this._pageState(this._drawnPage));
      forgetFailure(entry?.entry_id);
    }
    this._render({ entries, entry, stateObj, page, available, source, reloading, unlisted, notLoaded });
    // Only another page scrolls: to its top, or on the way back to where it was left. A redraw of the same page (new
    // results, Show more, a filter) keeps the place. Once more in the next frame: after a history step (Back from Export,
    // the browser's back) a phone's browser puts back the old place of that URL only after this draw.
    if (this._drawnPage !== null && this._drawnPage !== page) {
      const scroll = () => {
        scrollToTop(this, window);
        this._feel.scroll(change);
      };
      scroll();
      window.requestAnimationFrame?.(scroll);
    }
    this._drawnPage = page;
    const { snapshot } = source;
    this._shown = { rev: snapshot?.rev ?? null, score: snapshot?.causes?.score ?? null };
    this._feel.after(change, { ...this._shown, complete: snapshot?.complete === true });
  }

  _replaceUrl(href) {
    window.history.replaceState(window.history.state, "", href);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
  }

  _t(key, values) {
    return format(this._texts, key, values);
  }

  // A click the panel handles itself; a middle click or one with a modifier key opens the link the browser's way.
  _plainClick(event) {
    return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
  }

  _navigate(event, href, state = null) {
    if (!this._plainClick(event)) return;
    event.preventDefault();
    window.history.pushState(state, "", href);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  // `state`: the history state of the new entry (the Export link keeps the page it was opened from, router.js).
  _link(className, href, text, state = null) {
    const link = el("a", className, text);
    link.href = href;
    if (isExternal(href)) {
      link.target = "_blank";
      link.rel = "noopener";
    } else {
      link.addEventListener("click", (event) => this._navigate(event, href, state));
    }
    return link;
  }

  // A link that opens Home Assistant's dialog of one entity (the event the Disable fallback sends too); a modified
  // click (new tab, new window) follows `fallback`.
  _moreInfoLink(className, entityId, text, fallback) {
    const link = el("a", className, text);
    link.href = fallback;
    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      link.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId } }));
    });
    return link;
  }

  // Back on the export page (router.js, backTarget): the browser's back step when the entry before it is the panel
  // page it was opened from, so the browser's and the app's back button and this one agree; else that page (or the
  // overview) takes the export page's place in the history.
  _back(event) {
    if (!this._plainClick(event)) return;
    event.preventDefault();
    this._leave();
  }

  _leave() {
    if (this._step.busy()) return;
    const target = backTarget(
      window.history.state, this._route?.prefix, window.location.search, this._available(), this._drawnPage,
    );
    if (target.pop) {
      this._step.back();
      return;
    }
    this._step.replaced();
    window.history.replaceState(withoutBackState(window.history.state), "", target.href);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
  }

  // Leaving as an answer does, which may take seconds (the write, then the recalculation): only while the page it was
  // given on still shows. Who went on to a dashboard or another page meanwhile stays there.
  _leaveFrom(page, search) {
    if (this.isConnected && this._drawnPage === page && window.location.search === search) this._leave();
  }

  // One state object per page (bounded by the routes); the page itself resets what belongs to an entry when
  // another entry shows (the overview: tiles and "Sensor text" start closed).
  _pageState(page) {
    if (!this._pageStates.has(page)) this._pageStates.set(page, {});
    return this._pageStates.get(page);
  }

  // What every page gets. Pages read, format and draw; they never compute a score.
  _context(view) {
    const search = window.location.search;
    return {
      hass: this._hass,
      narrow: Boolean(this._narrow),
      width: this.clientWidth || null, // of the panel itself, without Home Assistant's sidebar
      texts: this._texts,
      t: (key, values) => this._t(key, values),
      entry: view.entry,
      listed: !view.unlisted, // false: the URL names an entry that is not loaded (no sensor, no snapshot)
      stateObj: view.stateObj,
      snapshot: view.source.snapshot,
      status: view.source.status,
      reloads: view.source.reloads, // grows with every reload, also one on another page (ws.js, SnapshotSource)
      error: view.source.error,
      search,
      section: new URLSearchParams(search).get("section"),
      state: this._pageState(view.page), // kept across redraws, per page
      // `state`: the history state of the new entry (a list page opened from the overview keeps it, for Back).
      link: (className, href, text, state = null) => this._link(className, href, text, state),
      moreInfo: (className, entityId, text, fallback) => this._moreInfoLink(className, entityId, text, fallback),
      href: (page) => pageHref(this._route?.prefix, page, window.location.search),
      // Back on the export page: its link target, and what a click on it does (_back).
      back: {
        href: backTarget(window.history.state, this._route?.prefix, search, view.available, view.page).href,
        follow: (event) => this._back(event),
      },
      // v2.6: the state a link to another page of the panel carries, so Back there returns here; leaving this page as
      // Back does (an answered cause, the end of the check-up); the snapshot as it is now, for code that waited.
      backState: backState(view.page, search),
      leave: () => this._leaveFrom(view.page, search),
      latest: () => this._source.state.snapshot,
      call: (type, params) => this._source.call(type, params),
      refresh: () => this._source.refresh(),
      redraw: this._redraw,
      later: (ms) => this._later(ms),
    };
  }

  _render(view) {
    // The page is drawn anew on every change: keep the focused control focused (keyboard users). Read before the
    // page draws: a page may move a kept node (the export page's text area) into its new tree, which ends its focus.
    const focusKey = this._root.activeElement?.dataset?.focusKey;
    clearTimeout(this._wakeTimer);
    this._wakeTimer = null;
    const ctx = this._context(view);
    // `main` stays, and so does a node a page keeps from one drawing to the next (the export page's text area to copy
    // by hand): patchChildren never takes a kept node out of the document.
    const main = (this._main ??= el("main"));
    const current = pageOf(view.page);
    const bare = current.bare === true && Boolean(view.source.snapshot) && !view.notLoaded;
    // A page below a tab gets its Back link here, unless it draws its own.
    const back = current.parent && !current.ownBack && view.entry && !view.notLoaded && !view.unlisted ? [backLink(ctx)] : [];
    patchChildren(main, [...this._banners(view), ...back, this._page(view, ctx)]);
    const nav = bare ? null : this._nav(view);
    const bottom = nav?.className === "bottom";
    const nodes = [el("style", null, STYLES + FEEL_STYLES), ...(bare ? [] : [this._toolbar(view)]), ...(nav && !bottom ? [nav] : []), main];
    main.className = bare ? "tour-main" : bottom ? "above-bar" : "";
    if (bottom) nodes.push(nav);
    const flash = bare || !view.entry ? null : flashNode(ctx); // the check-up says its score at the top itself
    if (flash) {
      const box = this.getBoundingClientRect();
      flash.style.setProperty("--hg-left", `${box.left}px`);
      flash.style.setProperty("--hg-width", `${box.width}px`);
      nodes.push(flash);
    }
    nodes.push(...this._feel.nodes());
    patchChildren(this._root, nodes);
    if (focusKey) {
      for (const node of focusCandidates(this._root.querySelectorAll("[data-focus-key]"), focusKey)) {
        node.focus();
        if (this._root.activeElement === node) break;
      }
    }
  }

  _page(view, ctx) {
    if (view.notLoaded) return this._notLoadedCard();
    // Without an entry every route shows the overview's empty state (it links to the integration).
    if (!view.entry || view.page === "overview") return MODULES.overview.render(ctx);
    // Pages drawn from the snapshot wait for it; the others read their own commands.
    if (PAGES.find((item) => item.id === view.page)?.snapshot) {
      if (view.source.status === "error" && !view.source.snapshot) return this._errorCard(view.source.error);
      if (!view.source.snapshot) return el("div", "card empty", this._t("panel_loading"));
    }
    return MODULES[view.page].render(ctx);
  }
}

if (!customElements.get("haghs-panel")) customElements.define("haghs-panel", HaghsPanel);
