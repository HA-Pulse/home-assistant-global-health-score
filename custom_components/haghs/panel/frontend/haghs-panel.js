// HAGHS panel element. Plain DOM with textContent only (entity and entry names come from users), no framework,
// no build step. It reads the score sensor from `hass.states` and its own panel config; it never writes.
import { STYLES } from "./styles.js";
import { EN } from "./texts.js";
import {
  TILE_ROWS, buildModel, format, isDarkColor, isExternal, loadTexts, pointsLabel, rowKind, selectEntry, statusColor,
  visibleRows,
} from "./view-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const ARC = "M15 120 A95 95 0 0 1 205 120";
const ARC_LENGTH = Math.PI * 95;
const ICONS = {
  menu: "M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z",
  refresh: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5",
  wrench: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z",
  alert: "M12 3 2.5 20h19zM12 10v4M12 17h.01",
  bulb: "M9 21h6M12 17v4M12 3a6 6 0 0 1 4 10.5c-.7.7-1 1.5-1 2.5H9c0-1-.3-1.8-1-2.5A6 6 0 0 1 12 3z",
  info: "M3 7h18v12H3zM8 7V5h8v2",
};
const SOURCE_ICON = { updates: "refresh", core_lag: "refresh", repairs: "wrench", integrations: "wrench" };
const BAND_COLOR = { healthy: "var(--hg-accent)", attention: "var(--hg-warn)", critical: "var(--hg-crit)" };
const KIND_ICON = { tip: "bulb", info: "info" };
const SELECT_HOLD_MS = 10_000;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function svgEl(tag, attributes) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function icon(name, filled = false) {
  const svg = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  svg.setAttribute("fill", filled ? "currentColor" : "none");
  if (!filled) {
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
  }
  svg.append(svgEl("path", { d: ICONS[name] }));
  return svg;
}

function logo() {
  // The HAGHS mark, inline (no image request).
  const svg = svgEl("svg", { viewBox: "0 0 64 64", "aria-hidden": "true" });
  svg.append(svgEl("rect", { width: "64", height: "64", rx: "15", fill: "#0c8c5f" }));
  svg.append(svgEl("path", {
    d: "M14 32h8l5-14 9 28 5-14h9", fill: "none", stroke: "#fff", "stroke-width": "5",
    "stroke-linecap": "round", "stroke-linejoin": "round",
  }));
  return svg;
}

class HaghsPanel extends HTMLElement {
  constructor() {
    super();
    this._root = this.attachShadow({ mode: "open" });
    this._texts = EN;
    this._language = null;
    this._expanded = new Set();
    this._entryId = null;
    this._search = undefined;
    this._redrawOnBlur = false;
    this._selectBusyUntil = 0;
    this._holdTimer = null;
    this._shownEntryId = undefined;
    this._sensorTextOpen = false;
    this._drawn = null;
    this._dark = false;
    this._darkThemes = undefined;
    this._darkSelected = undefined;
    this._darkRead = false;
    this._darkFrame = null;
  }

  set hass(hass) {
    this._hass = hass;
    const language = hass?.locale?.language ?? hass?.language ?? "en";
    if (language !== this._language) {
      this._language = language;
      void this._loadTexts(hass, language); // errors fall back to English inside
    }
    this._update();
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
    // MVP (R1): every route shows the overview; the pillar pages follow in v2.7.0.
    this._route = value;
    this._update(); // a new ?config_entry= in the URL shows that entry
  }

  connectedCallback() {
    this._darkRead = false; // attached again, maybe under another theme
    this._update(true);
  }

  disconnectedCallback() {
    this._releaseSelect();
    cancelAnimationFrame(this._darkFrame);
    this._darkFrame = null;
  }

  // The selector is done (picked, left or the page closed): no hold, no pending catch-up redraw.
  _releaseSelect() {
    this._selectBusyUntil = 0;
    clearTimeout(this._holdTimer);
    this._holdTimer = null;
  }

  // Dark comes from HA's flag or from the background colour the page is drawn on. Reading that colour costs a
  // style recalculation, so it is read only when HA's themes or the user's selected theme change (a theme without
  // light and dark modes changes only `selectedTheme`), when the page is attached, or while no colour was set yet.
  // HA passes the new `hass` down before it applies the theme's colours, so every such read is repeated once on the
  // next frame; a redraw follows only when the result changed.
  _isDark() {
    const { themes, selectedTheme } = this._hass;
    if (!this._darkRead || themes !== this._darkThemes || selectedTheme !== this._darkSelected) {
      this._readDark(themes, selectedTheme);
      this._darkFrame ??= requestAnimationFrame(() => {
        this._darkFrame = null;
        if (!this._hass || !this.isConnected) return;
        const before = this._dark;
        this._readDark(this._hass.themes, this._hass.selectedTheme);
        if (this._dark !== before) this._update();
      });
    }
    return this._dark;
  }

  _readDark(themes, selectedTheme) {
    const background = getComputedStyle(this).getPropertyValue("--primary-background-color").trim();
    this._dark = themes?.darkMode === true || isDarkColor(background);
    this._darkThemes = themes;
    this._darkSelected = selectedTheme;
    this._darkRead = background !== "" || themes?.darkMode === true;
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

  _update(force = false, fromSelect = false) {
    if (!this._hass || !this.isConnected) return;
    const entries = this._entries();
    const search = window.location.search;
    if (search !== this._search) {
      // A new ?config_entry= (the link in an entry's options) wins over an earlier pick in the selector.
      this._search = search;
      this._entryId = null;
    }
    const chosen = this._entryId ? entries.find((item) => item.entry_id === this._entryId) : null;
    const entry = chosen ?? selectEntry(entries, search);
    const stateObj = entry?.entity_id ? this._hass.states[entry.entity_id] : undefined;
    const dark = this._isDark();
    // `hass` changes on every state change in HA: redraw only when what this page shows changed.
    const key = [stateObj, dark, this._texts, this._narrow, entry, entries.length];
    if (!force && this._drawn && key.every((value, index) => value === this._drawn[index])) return;
    const held = this._selectBusyUntil - Date.now();
    if (!fromSelect && held > 0) {
      // Never close the entry selector while the user works it, not even when forced; at the latest after
      // SELECT_HOLD_MS the page catches up (a picker closed with Escape or on the same entry fires no change).
      this._redrawOnBlur = true;
      this._holdTimer ??= setTimeout(() => {
        this._holdTimer = null;
        this._update(true);
      }, held);
      return;
    }
    this._redrawOnBlur = false;
    this._drawn = key;
    this.classList.toggle("dark", dark);
    this._render(entries, entry, stateObj);
  }

  _t(key, values) {
    return format(this._texts, key, values);
  }

  _navigate(event, href) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  _link(className, href, text) {
    const link = el("a", className, text);
    link.href = href;
    if (isExternal(href)) {
      link.target = "_blank";
      link.rel = "noopener";
    } else {
      link.addEventListener("click", (event) => this._navigate(event, href));
    }
    return link;
  }

  _render(entries, entry, stateObj) {
    const details = this._root.querySelector("details");
    if (details) this._sensorTextOpen = details.open; // the new page opens "Sensor text" as the user left it
    if (entry?.entry_id !== this._shownEntryId) {
      // Another entry: its tiles and "Sensor text" start closed.
      this._shownEntryId = entry?.entry_id;
      this._expanded.clear();
      this._sensorTextOpen = false;
    }
    const model = buildModel(stateObj, this._texts);
    const main = el("main");
    if (model.status === "missing") {
      const box = el("div", "card empty");
      box.append(el("p", null, this._t("panel_no_sensor")),
        this._link(null, "/config/integrations/integration/haghs", this._t("panel_open_integration")));
      main.append(box);
    } else if (model.status === "unavailable") {
      main.append(el("div", "card empty", this._t("panel_unavailable")));
    } else {
      if (model.incomplete) main.append(el("div", "banner", this._t("panel_incomplete")));
      main.append(this._scoreCard(model), this._advisorCard(model));
    }
    // The page is drawn anew on every change: keep the focused control focused (keyboard users).
    const focusKey = this._root.activeElement?.dataset?.focusKey;
    this._root.replaceChildren(el("style", null, STYLES), this._toolbar(entries, entry), main);
    if (focusKey) {
      for (const node of this._root.querySelectorAll("[data-focus-key]")) {
        if (node.dataset.focusKey === focusKey) node.focus();
      }
    }
  }

  _toolbar(entries, entry) {
    const bar = el("div", "toolbar");
    if (this._narrow) {
      const menu = el("button", "menu");
      menu.dataset.focusKey = "menu";
      menu.type = "button";
      menu.setAttribute("aria-label", this._t("panel_menu"));
      menu.append(icon("menu", true));
      menu.addEventListener("click", () => {
        this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true }));
      });
      bar.append(menu);
    }
    bar.append(logo(), el("span", "title", "HAGHS"));
    if (entries.length > 1) {
      const select = el("select");
      select.dataset.focusKey = "entry";
      select.setAttribute("aria-label", this._t("panel_entry"));
      for (const item of entries) {
        const option = el("option", null, item.title || item.entry_id);
        option.value = item.entry_id;
        option.selected = item.entry_id === entry?.entry_id;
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
        // The pick goes into the URL, so Back and a reload show the same entry.
        const url = new URL(window.location.href);
        url.searchParams.set("config_entry", select.value);
        window.history.replaceState(window.history.state, "", url);
        this._search = window.location.search;
        this._update(true, true);
      });
      select.addEventListener("blur", () => {
        this._releaseSelect();
        if (this._redrawOnBlur) this._update(true);
      });
      bar.append(select);
    } else if (entry?.title) {
      bar.append(el("span", "entry", entry.title));
    }
    return bar;
  }

  _scoreCard(model) {
    const card = el("section", "card");
    card.style.setProperty("--band", BAND_COLOR[model.band] ?? "var(--hg-crit)");
    // The status word: the darker emerald when healthy, the primary text colour otherwise (the theme's warning and
    // error colours stay in the gauge arc, they fall below AA as small text; Deniz, 2026-12-09).
    card.style.setProperty("--band-text", statusColor(model.band));
    const head = el("div", "card-head");
    head.append(el("span", "t", this._t("panel_score_title")), el("span", "cap", this._t("panel_cap_score")));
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
    for (const tile of model.tiles) split.append(this._tile(tile));
    card.append(split);
    return card;
  }

  _tile(tile) {
    const box = el("div", "tile");
    box.append(el("div", "k", tile.label));
    const value = el("div", "v", tile.score === null ? "–" : String(tile.score));
    value.append(el("span", "of", " /100"));
    box.append(value);
    if (tile.rows.length === 0) {
      box.append(el("div", "none", this._t("panel_no_deductions")));
      return box;
    }
    const expanded = this._expanded.has(tile.pillar);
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
        expanded ? this._t("panel_less") : this._t("panel_more", { count: shown.more }));
      toggle.type = "button";
      toggle.dataset.focusKey = `more-${tile.pillar}`;
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.addEventListener("click", () => {
        if (expanded) this._expanded.delete(tile.pillar);
        else this._expanded.add(tile.pillar);
        this._update(true);
      });
      box.append(toggle);
    }
    return box;
  }

  _row(row, kind, note = false) {
    const className = note ? "row note" : "row";
    const node = row.href ? this._link(className, row.href) : el("div", className);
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

  _advisorCard(model) {
    const card = el("section", "card");
    const head = el("div", "card-head");
    head.append(el("span", "t", this._t("panel_advisor")), el("span", "cap", this._t("panel_cap_advisor")));
    card.append(head);
    if (model.allClear) {
      card.append(el("div", "clear", this._t("panel_all_clear")));
    } else {
      const list = el("ul", "rows");
      for (const row of model.advisor) list.append(this._row(row, rowKind(row, model.band)));
      card.append(list);
    }
    this._appendNotes(card, model);
    this._appendSensorText(card, model);
    card.append(this._foot(model));
    return card;
  }

  _appendNotes(card, model) {
    if (!model.notes.length) return;
    card.append(el("div", "section-label", this._t("panel_cap_notes")));
    const list = el("ul", "rows");
    for (const row of model.notes) list.append(this._row(row, "info", true));
    card.append(list);
  }

  _appendSensorText(card, model) {
    if (!model.sensorText.length) return;
    const details = el("details");
    details.open = this._sensorTextOpen; // stays open across redraws
    const summary = el("summary", null, this._t("panel_sensor_text"));
    summary.dataset.focusKey = "sensor-text";
    details.append(summary);
    for (const line of model.sensorText) details.append(el("p", null, line));
    card.append(details);
  }

  _foot(model) {
    const foot = el("div", "foot");
    const sensor = el("span");
    sensor.append(el("span", "dot"), document.createTextNode(model.entityId));
    foot.append(sensor);
    if (model.formula) foot.append(el("span", null, model.formula));
    return foot;
  }
}

if (!customElements.get("haghs-panel")) customElements.define("haghs-panel", HaghsPanel);
