// What the panel shell draws around a page: the toolbar with the entry and Recalculate, the banners, the tab bar.
// `HaghsPanel` (haghs-panel.js) holds the state and decides when to draw.
import { FLASH_LONG_MS } from "./cause-view.js";
import { el, icon, logo } from "./dom.js";
import { PAGES, entryOptions, pageHref, tabs } from "./router.js";
import { timeLeft } from "./timed.js";
import { toError } from "./ws.js";

const SELECT_HOLD_MS = 10_000;
const RECALCULATE = "haghs/recalculate";

export class ShellBars extends HTMLElement {
  // The URL names an entry that is not loaded (and the settings page is not there to fix it).
  _notLoadedCard() {
    const card = el("div", "card empty");
    card.append(el("p", null, this._t("panel_error_not_loaded")),
      this._link(null, "/config/integrations/integration/haghs", this._t("panel_open_integration")));
    return card;
  }

  _errorText(error) {
    const text = this._t(`panel_error_${error?.code ?? "error"}`);
    return error?.message ? `${text} ${this._t("panel_error_detail", { message: error.message })}` : text;
  }

  _retryButton(className) {
    const retry = el("button", className, this._t("panel_retry"));
    retry.type = "button";
    retry.dataset.focusKey = "retry";
    retry.addEventListener("click", () => this._source.retry());
    return retry;
  }

  _errorCard(error) {
    const card = el("div", "card empty");
    card.append(el("p", null, this._errorText(error)), this._retryButton("btn"));
    return card;
  }

  // An action failed: shown for a while, until the next result or until dismissed.
  _actionErrorBanner(error) {
    const banner = el("div", "banner crit");
    const dismiss = el("button", "btn small", this._t("panel_close"));
    dismiss.type = "button";
    dismiss.dataset.focusKey = "dismiss-action-error";
    dismiss.addEventListener("click", () => {
      this._actionError = null;
      this._update(true);
    });
    banner.append(el("span", null, this._errorText(error)), dismiss);
    return banner;
  }

  _banners(view) {
    const banners = [];
    const { source } = view;
    if (!view.entry || view.notLoaded) return banners;
    if (source.offline) banners.push(el("div", "banner", this._t("panel_offline")));
    // An entry that is not loaded answers like one that reloads; Settings says what that means for it.
    else if (view.reloading && !view.unlisted) banners.push(el("div", "banner info", this._t("panel_reloading")));
    if (this._actionError && !timeLeft({ later: (ms) => this._later(ms) }, this._actionError, FLASH_LONG_MS)) this._actionError = null;
    if (this._actionError) banners.push(this._actionErrorBanner(this._actionError.error));
    // A snapshot page without its snapshot shows the error as its content (_page); elsewhere it is a banner.
    const errorCard = PAGES.find((item) => item.id === view.page)?.snapshot && !source.snapshot;
    if (source.status === "error" && !view.notLoaded && !errorCard) {
      const banner = el("div", "banner crit");
      banner.append(el("span", null, this._errorText(source.error)), this._retryButton("btn small"));
      banners.push(banner);
    }
    // The overview has its own banner from the sensor; the other pages say why gains and groups are missing.
    if (!["overview", "details", "cause", "why", "tour"].includes(view.page) && source.snapshot?.complete === false) {
      banners.push(el("div", "banner", this._t("panel_snapshot_incomplete")));
    }
    return banners;
  }

  _toolbar(view) {
    const { entries, entry } = view;
    const bar = el("header", "toolbar"); // a landmark for screen readers
    if (this._narrow) {
      const menu = el("button", "icon-btn menu");
      menu.dataset.focusKey = "menu";
      menu.type = "button";
      menu.setAttribute("aria-label", this._t("panel_menu"));
      menu.append(icon("menu"));
      menu.addEventListener("click", () => {
        this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true }));
      });
      bar.append(menu);
    }
    bar.append(logo(), el("span", "title", "HAGHS"));
    const right = el("span", "right");
    const options = entryOptions(entries, entry);
    if (options.length > 1) {
      right.append(this._entrySelect(options));
    } else if (entry?.title) {
      right.append(el("span", "entry", entry.title));
    }
    if (entry && !view.unlisted) {
      right.append(this._recalculateButton(view));
    }
    bar.append(right);
    return bar;
  }

  // Recalculate (SPEC item 2, P4): off until the snapshot's actions_enabled.recalculate says Python offers it.
  _recalculateButton(view) {
    const snapshot = view.source.snapshot;
    const enabled = snapshot?.actions_enabled?.recalculate === true && !view.reloading;
    const busy = this._recalculating !== null;
    const button = el("button", busy ? "icon-btn spin" : "icon-btn");
    button.type = "button";
    button.dataset.focusKey = "recalculate";
    const label = this._t(enabled ? "panel_recalculate" : "panel_recalculate_unavailable");
    button.setAttribute("aria-label", label);
    button.title = label;
    button.disabled = !enabled || busy;
    button.append(icon("recalculate"));
    button.addEventListener("click", () => {
      // Spins until the snapshot of the new result arrives (another rev), or the command fails.
      this._recalculating = snapshot?.rev ?? null;
      this._actionError = null;
      this._update(true);
      this._source.call(RECALCULATE).catch((error) => {
        this._recalculating = null;
        this._actionError = { error: toError(error), rev: this._source.state.snapshot?.rev ?? null };
        this._update(true);
      });
    });
    return button;
  }

  // The options come from entryOptions: a held entry is one of them, selected, while it reloads.
  _entrySelect(options) {
    const select = el("select");
    select.dataset.focusKey = "entry";
    select.setAttribute("aria-label", this._t("panel_entry"));
    for (const item of options) {
      const option = el("option", null, item.label);
      option.value = item.value;
      option.selected = item.selected;
      select.append(option);
    }
    const busy = () => {
      this._selectBusyUntil = Date.now() + SELECT_HOLD_MS; // opened or worked with the keyboard: hold redraws
    };
    select.addEventListener("pointerdown", busy);
    select.addEventListener("keydown", busy);
    select.addEventListener("change", () => {
      this._releaseSelect();
      this._entryId = select.value;
      this._actionError = null;
      // The pick goes into the URL, so Back and a reload show the same entry.
      const url = new URL(window.location.href);
      url.searchParams.delete("config_entry");
      url.searchParams.set("entry", select.value);
      window.history.replaceState(window.history.state, "", url);
      this._search = window.location.search;
      this._update(true, true);
    });
    select.addEventListener("blur", () => {
      this._releaseSelect();
      if (this._redrawOnBlur) this._update(true);
    });
    return select;
  }

  _tabLink(tab, className) {
    const link = this._link(tab.on ? `${className} on` : className,
      pageHref(this._route?.prefix, tab.id, window.location.search));
    link.dataset.focusKey = `${className}-${tab.id}`;
    if (tab.on) link.setAttribute("aria-current", "page");
    return link;
  }

  // The tab bar (v2.6: Today, History, All): a wide screen has it as the row under the toolbar, a phone (HA's `narrow`)
  // as the bottom bar. null when the start page is the only page (no bar needed).
  _nav(view) {
    const tabList = tabs(view.available, view.page);
    if (tabList.length <= 1) return null;
    return this._narrow ? this._bottomBar(tabList) : this._tabs(tabList);
  }

  _tabs(tabList) {
    const nav = el("nav", "tabs");
    nav.setAttribute("aria-label", this._t("panel_tabs"));
    for (const tab of tabList) {
      const link = this._tabLink(tab, "tab");
      link.append(el("span", null, this._t(tab.label)));
      nav.append(link);
    }
    return nav;
  }

  // Phones: the tabs as a bottom bar, icon above label, clear of the home indicator.
  _bottomBar(tabList) {
    const nav = el("nav", "bottom");
    nav.setAttribute("aria-label", this._t("panel_tabs"));
    for (const tab of tabList) {
      const link = this._tabLink(tab, "bottom-tab");
      const pill = el("span", "bi");
      pill.append(icon(tab.icon));
      link.append(pill, el("span", "bl", this._t(tab.label)));
      nav.append(link);
    }
    return nav;
  }
}
