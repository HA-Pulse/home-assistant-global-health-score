// The HAGHS dashboard card (v2.6.1): the score, one sentence and the two biggest causes on a dashboard. card.js loads
// this module with the first card on a page. The card reads one subscription (`haghs/card/subscribe`, card_api.py),
// which every user may open and which changes nothing; names, sentences and colours are the panel's own. Only an
// administrator gets links into the panel, because only they can open it.
import { BAND_COLOR, arcNode, chevron, minusNode, sinceText, stateWord } from "./cause-parts.js";
import { causeDomains, causeEffect, causeTitle, checkupText, headline, isCalm } from "./causes-model.js";
import { el, icon, svgEl } from "./dom.js";
import { integrationTitles } from "./integration-names.js";
import { issueTexts } from "./issue-titles.js";
import { EN } from "./texts.js";
import { DARK_COLORS, LIGHT_COLORS } from "./theme.js";
import { band, format, isDarkColor, language, loadTexts } from "./view-model.js";

export const SUBSCRIBE = "haghs/card/subscribe";
export const FORMAT = "haghs-card/1";
// The causes that get a row of their own (CARD_ROWS of card_api.py); the others share one line.
export const ROWS = 2;
const PANEL = "/haghs";
// After a refused subscription (Home Assistant is still starting HAGHS): the pauses before the next tries.
const RETRY_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

// --- Texts ----------------------------------------------------------------------------------------------------------

const texts = new Map(); // language -> promise of its texts, one request for all cards of a page

// English for want of an answer, not by choice.
function missing(lang, found) {
  return lang !== "en" && found === EN;
}

export function cardTexts(hass) {
  const lang = language({ hass });
  if (!texts.has(lang)) {
    texts.set(lang, loadTexts((message) => hass.callWS(message), lang, EN).then((found) => {
      if (missing(lang, found)) texts.delete(lang); // the request failed: the next card or the next value asks again
      return found;
    }));
  }
  return texts.get(lang);
}

// Tests only.
export function resetCardTexts() {
  texts.clear();
}

// --- What the card says -----------------------------------------------------------------------------------------------

// A cause as the panel's text functions read it. The payload names how many entities and devices hang on it, not which.
export function toCause(item) {
  const one = typeof item.value_domain === "string" ? `${item.value_domain}.` : "";
  return {
    ...item,
    entity_ids: Array.from({ length: item.entities ?? 0 }, () => one),
    names: item.value ? [item.value] : [],
    device_ids: Array.from({ length: item.devices ?? 0 }, () => ""),
    // A repair solved since the calculation has no text any more: its integration's name stands in for it.
    repairs: item.kind === "repair" ? [item.repair ?? { domain: item.integration }] : [],
  };
}

// What the texts of the rows need from Home Assistant (integration names, repair titles), like the panel's causeEnv.
function envOf(ctx, rows) {
  const lang = language(ctx);
  const domains = causeDomains(rows.filter((cause) => !cause.name || cause.value));
  return {
    titles: integrationTitles(ctx.hass, lang, domains, ctx.redraw),
    issueTexts: issueTexts(ctx.hass, lang, rows.flatMap((cause) => cause.repairs.map(({ domain }) => domain)), ctx.redraw),
  };
}

function counted(ctx, key, count) {
  return ctx.t(`${key}_${count === 1 ? "one" : "other"}`, { count });
}

// The one sentence. With a full score there is nothing to do, but what is open is still said.
export function sentence(ctx, items) {
  const { state, score } = ctx.data;
  if (state !== "ok") return ctx.t("panel_card_incomplete");
  if (score < 100 || !items.length) return headline(items, 100 - score, ctx.texts);
  return counted(ctx, isCalm(items, 0) ? "panel_today_calm" : "panel_card_open", items.length);
}

// The sentence as a line of its own, without its full stop.
function line(text) {
  return text.replace(/[.。]$/, "");
}

// Whether the card has nothing to say to somebody who asked it to hide then: it appears with the first missing point.
export function hides(data, config, preview) {
  if (!config.hide_when_well || preview) return false;
  return typeof data?.score !== "number" || data.score >= 100;
}

function hrefOf(ctx, page = "", params = {}) {
  const query = new URLSearchParams(params);
  if (ctx.data.entry_id) query.set("entry", ctx.data.entry_id);
  const text = query.toString();
  return `${PANEL}${page && `/${page}`}${text && `?${text}`}`;
}

// A link into the panel for an administrator, plain text for everybody else. Home Assistant's frontend opens links to
// its own pages without loading the page anew.
function linked(ctx, className, key, href) {
  const node = el(ctx.data.admin ? "a" : "div", className);
  if (ctx.data.admin) {
    node.href = href;
    node.dataset.focusKey = key;
  }
  return node;
}

// --- Drawing ----------------------------------------------------------------------------------------------------------

function row(ctx, key, href, title, sub, cause) {
  const node = linked(ctx, "row", key, href);
  const text = el("span", "t", title);
  if (sub) text.append(el("small", null, sub));
  node.append(text, minusNode(ctx, cause, ctx.data.score));
  if (ctx.data.admin) node.append(chevron());
  return node;
}

function rowNodes(ctx, items) {
  const shown = items.slice(0, ROWS);
  const env = envOf(ctx, shown);
  const nodes = shown.map((cause, index) => row(
    ctx, `cause-${index}`, hrefOf(ctx, "cause", { cause: cause.id ?? "" }), causeTitle(cause, ctx.texts, env),
    sinceText(ctx, cause) ?? causeEffect(cause, ctx.texts), cause, // one short line: the panel says the rest
  ));
  const rest = items.slice(ROWS);
  if (rest.length) {
    const cost = rest.reduce((sum, cause) => sum + cause.cost, 0);
    nodes.push(row(ctx, "rest", hrefOf(ctx), counted(ctx, "panel_card_more", rest.length), null, { cost }));
  }
  return nodes;
}

// As on the panel's Today: from two causes on, also on a quiet day with only small things open.
function checkupButton(ctx, items) {
  const { data, config } = ctx;
  if (!data.admin || config.checkup === false || data.state !== "ok" || data.score >= 100) return null;
  if (!checkupText(items, ctx.texts)) return null;
  return () => {
    const button = linked(ctx, "big", "tour", hrefOf(ctx, "tour"));
    button.append(ctx.t("panel_checkup_start"));
    return button;
  };
}

// The arc with what it means beside it, the causes below; on a wide card the causes stand beside the arc. The sentence
// and the button have a place in each of the two layouts, the style sheet shows one of them.
function todayNode(ctx, items) {
  const { score } = ctx.data;
  const card = el("div", "today");
  const head = linked(ctx, "head", "head", hrefOf(ctx));
  const said = sentence(ctx, items);
  const words = el("div", "words");
  words.append(stateWord(ctx, score), el("div", "said", said));
  head.append(arcNode(ctx, score, ctx.from), words);
  const rows = score < 100 ? rowNodes(ctx, items) : []; // with a full score the card stays small
  if (!rows.length) {
    card.append(head);
    return card;
  }
  card.className = "today full";
  const button = checkupButton(ctx, items);
  const side = el("div", "side");
  side.append(head);
  const main = el("div", "main");
  main.append(el("div", "said wide", said), ...rows);
  if (button) {
    const [below, beside] = [button(), button()];
    below.className = "big narrow";
    beside.className = "big wide";
    beside.dataset.focusKey = "tour-wide";
    side.append(beside);
    main.append(below);
  }
  card.append(side, main);
  return card;
}

function arcCard(ctx, items) {
  const card = linked(ctx, "arc-view", "head", hrefOf(ctx));
  card.append(arcNode(ctx, ctx.data.score, ctx.from), stateWord(ctx, ctx.data.score),
    el("div", "muted", line(sentence(ctx, items))));
  return card;
}

function ring(ctx, score) {
  const box = el("div", "ring");
  const now = band(score);
  box.style.setProperty("--band", BAND_COLOR[now]);
  const svg = svgEl("svg", { viewBox: "0 0 40 40", role: "img" });
  svg.setAttribute("aria-label", ctx.t("panel_today_score_label", { score, status: ctx.t(`panel_status_${now}`) }));
  const circle = { cx: "20", cy: "20", r: "17.5", pathLength: "100" };
  svg.append(svgEl("circle", { ...circle, class: "ground" }));
  if (score > 0) svg.append(svgEl("circle", { ...circle, class: "value", "stroke-dasharray": `${score} 200` }));
  const number = el("div", "n", String(score));
  number.setAttribute("aria-hidden", "true");
  box.append(svg, number);
  return box;
}

// One line on a narrow tile (HAGHS and how much is open), the biggest cause under how much is open on a wide one. The
// sentence stands there only where it fits on its line: a cut sentence says nothing.
function tileNode(ctx, items) {
  const { state, score, admin } = ctx.data;
  const card = linked(ctx, "tile", "head", hrefOf(ctx));
  const wide = el("div", "words wide");
  const said = line(sentence(ctx, items));
  if (score < 100 && items.length) {
    const top = items.slice(0, 1);
    wide.append(el("div", "name long", said), el("div", "name short", counted(ctx, "panel_card_open", items.length)),
      el("div", "muted", causeTitle(top[0], ctx.texts, envOf(ctx, top))));
  } else {
    wide.append(el("div", "name", said));
  }
  const narrow = el("div", "words narrow");
  if (state !== "ok") {
    narrow.append(el("div", "name", ctx.t("panel_card_incomplete_short"))); // too long for one line: alone, on two
  } else {
    narrow.append(el("div", "name", "HAGHS"),
      el("div", "muted", items.length ? counted(ctx, "panel_card_open", items.length) : ctx.t("panel_card_well")));
  }
  card.append(ring(ctx, score), wide, narrow);
  if (admin) card.append(chevron());
  return card;
}

// No score to show: why, and that it comes by itself.
function emptyNode(ctx) {
  const { state } = ctx.data;
  const tile = ctx.config.view === "tile";
  const card = el("div", tile ? "tile empty" : "empty");
  const words = el("div", tile ? "words wide" : "words");
  words.append(el("div", "name", ctx.t({ none: "panel_card_none", disabled: "panel_card_disabled" }[state] ?? "panel_card_no_value")));
  if (state === "no_value") words.append(el("div", "muted", ctx.t("panel_card_no_value_sub")));
  card.append(icon("alert"), words);
  if (tile) {
    const narrow = el("div", "words narrow");
    narrow.append(el("div", "name", "HAGHS"), el("div", "muted", ctx.t("panel_card_no_value_short")));
    card.append(narrow);
  }
  return card;
}

// ctx: {hass, config, data, texts, t, from, redraw}.
export function drawCard(ctx) {
  if (typeof ctx.data.score !== "number") return emptyNode(ctx);
  const items = ctx.data.state === "ok" ? ctx.data.causes.map(toCause) : [];
  if (ctx.config.view === "tile") return tileNode(ctx, items);
  return ctx.config.view === "arc" ? arcCard(ctx, items) : todayNode(ctx, items);
}

// --- One card on a page -----------------------------------------------------------------------------------------------

// `timers` (tests): {set(fn, ms) -> handle, clear(handle)} for the tries after a refused subscription.
export class CardView {
  constructor(host, timers = null) {
    this._host = host;
    this._timers = timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle) };
    this._data = null;
    this._texts = null;
    this._connection = null;
    this._generation = 0;
    this._tries = 0;
    this._drawn = [];
    this._redraw = () => this._draw(); // one function, so a shared request calls each card once
    this._card = document.createElement("ha-card");
    host.shadowRoot.replaceChildren(el("style", null, CARD_STYLES), this._card);
  }

  // A new `hass` comes with every state change in Home Assistant: draw only when something the card shows changed.
  update(hass, config, preview) {
    this._hass = hass;
    this._config = config;
    this._preview = preview;
    const lang = language({ hass });
    if (lang !== this._lang) {
      this._lang = lang;
      this._loadTexts();
    }
    if (hass.connection !== this._connection || (config.entry ?? null) !== this._entry) this._follow();
    const key = [this._texts, config, preview, this._dark()];
    if (key.some((value, index) => value !== this._drawn[index])) this._draw();
  }

  _loadTexts() {
    const lang = this._lang;
    void cardTexts(this._hass).then((found) => {
      if (lang !== this._lang || found === this._texts) return;
      this._texts = found;
      this._draw();
    });
  }

  close() {
    this._stop();
    this._connection?.removeEventListener?.("ready", this._ready);
    this._connection = null;
  }

  _dark() {
    return this._hass.themes?.darkMode === true
      || isDarkColor(getComputedStyle(this._host).getPropertyValue("--primary-background-color"));
  }

  _follow() {
    this.close();
    this._connection = this._hass.connection;
    this._entry = this._config.entry ?? null;
    // Home Assistant's connection lost its subscriptions; a restart may have ended this one for good, so the card opens
    // it anew itself instead of leaving that to the connection. The old one is only forgotten: ending it now would end
    // whatever subscription of the page got its number on the new connection.
    this._ready = () => {
      this._unsubscribe = null;
      this._subscribe();
    };
    this._connection?.addEventListener?.("ready", this._ready);
    this._tries = 0;
    this._subscribe();
  }

  _stop() {
    this._generation += 1;
    this._timers.clear(this._timer);
    const unsubscribe = this._unsubscribe;
    this._unsubscribe = null;
    if (unsubscribe) void Promise.resolve().then(unsubscribe).catch(() => {}); // a closed connection is fine
  }

  _subscribe() {
    this._stop();
    const generation = this._generation;
    const message = { type: SUBSCRIBE, ...(this._entry ? { entry_id: this._entry } : {}) };
    Promise.resolve().then(() => this._connection.subscribeMessage((data) => {
      if (generation === this._generation) this._show(data);
    }, message, { resubscribe: false })).then((unsubscribe) => {
      this._tries = 0;
      if (generation === this._generation) this._unsubscribe = unsubscribe;
      else void Promise.resolve(unsubscribe?.()).catch(() => {}); // the card moved on meanwhile
    }, () => {
      if (generation !== this._generation) return;
      this._show({ format: FORMAT, state: "no_value", score: null, causes: [], admin: false });
      this._timer = this._timers.set(() => this._subscribe(), RETRY_MS[Math.min(this._tries, RETRY_MS.length - 1)]);
      this._tries += 1;
    });
  }

  _show(data) {
    this._data = data;
    if (this._texts && missing(this._lang, this._texts)) this._loadTexts();
    this._draw();
  }

  _draw() {
    if (!this._config) return;
    const host = this._host;
    const dark = this._dark();
    this._drawn = [this._texts, this._config, this._preview, dark];
    host.classList.toggle("dark", dark);
    const hidden = hides(this._data, this._config, this._preview);
    if (host.hidden !== hidden) {
      host.hidden = hidden;
      host.dispatchEvent(new CustomEvent("card-visibility-changed", { detail: { value: !hidden }, bubbles: true, composed: true }));
    }
    this._card.className = `view-${this._config.view}`;
    if (!this._data || !this._texts) return; // the empty frame keeps the place
    const focused = host.shadowRoot.activeElement?.dataset?.focusKey;
    const ctx = {
      hass: this._hass, config: this._config, data: this._data, texts: this._texts, from: this._score,
      t: (key, values) => format(this._texts, key, values), redraw: this._redraw,
    };
    const box = el("div", "box");
    box.append(this._data.format === FORMAT ? drawCard(ctx) : el("div", "empty", ctx.t("panel_card_reload")));
    this._score = this._data.score ?? undefined;
    this._card.replaceChildren(box);
    if (focused) host.shadowRoot.querySelector(`[data-focus-key="${focused}"]`)?.focus();
  }
}

// --- Settings -----------------------------------------------------------------------------------------------------------

// The form Home Assistant's card editor draws. Which HAGHS is only a question where there is more than one.
export async function configForm(hass, entries) {
  const found = hass ? await cardTexts(hass) : EN;
  const t = (key) => format(found, key);
  const titles = entries.map((entry) => entry.title);
  const label = ({ title, entity_id: id }) => (titles.filter((other) => other === title).length > 1 && id ? `${title} (${id})` : title);
  const schema = [
    { name: "view", required: true, selector: { button_toggle: {
      options: ["today", "arc", "tile"].map((value) => ({ value, label: t(`panel_card_view_${value}`) })),
    } } },
    { name: "checkup", selector: { boolean: {} } },
    { name: "hide_when_well", selector: { boolean: {} } },
  ];
  if (entries.length > 1) {
    schema.push({ name: "entry", selector: { select: {
      mode: "dropdown", options: entries.map((entry) => ({ value: entry.entry_id, label: label(entry) })),
    } } });
  }
  const labels = {
    view: "panel_card_view", checkup: "panel_card_checkup", hide_when_well: "panel_card_hide", entry: "panel_card_entry",
  };
  const helpers = { checkup: "panel_card_checkup_sub", hide_when_well: "panel_card_hide_sub" };
  return {
    schema,
    computeLabel: ({ name }) => (labels[name] ? t(labels[name]) : undefined),
    computeHelper: ({ name }) => (helpers[name] ? t(helpers[name]) : undefined),
  };
}

// --- Style ----------------------------------------------------------------------------------------------------------------

// Sizes and colours are the panel's (causes-styles.js). The frame is Home Assistant's own card, so a theme's radius,
// border and shadow hold; without one it looks like the panel's cards.
export const CARD_STYLES = `
:host { display: block; height: 100%; font-size: 14px;
${LIGHT_COLORS}}
:host(.dark) {
${DARK_COLORS}}
:host([hidden]) { display: none; }
* { box-sizing: border-box; }
ha-card {
  height: 100%; min-height: 56px; overflow: hidden; border-radius: var(--ha-card-border-radius, 16px);
  border-color: var(--ha-card-border-color, var(--hg-line));
}
:host(.dark) ha-card { border-color: var(--ha-card-border-color, transparent); }
.box { container-type: inline-size; height: 100%; }
a { color: inherit; text-decoration: none; -webkit-tap-highlight-color: transparent; }
a:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: -3px; border-radius: 14px; }
.wide { display: none; }
.word { font-size: 13px; font-weight: 500; color: var(--band-text); }
.said { font-size: 17px; line-height: 1.25; font-weight: 500; text-wrap: balance; overflow-wrap: anywhere; }
.muted, small { color: var(--hg-fg-2); font-size: 12px; line-height: 1.35; }
.name { font-size: 14px; line-height: 1.3; font-weight: 500; overflow-wrap: anywhere; }
svg { display: block; flex: none; }

.arc { position: relative; flex: none; width: 124px; height: 70px; }
.arc svg { width: 100%; height: 100%; overflow: visible; }
.arc path { fill: none; stroke-width: 17; stroke-linecap: round; }
.arc .ground, .ring .ground { stroke: var(--hg-track); }
.arc .value { stroke: var(--band); filter: drop-shadow(0 0 5px var(--band)) drop-shadow(0 0 12px var(--band)); }
:host(.dark) .arc .value { filter: drop-shadow(0 0 8px var(--band)); }
@media (prefers-reduced-motion: no-preference) {
  .arc .value { transition: stroke-dasharray .6s ease-out, stroke .6s; }
}
.arc .n { position: absolute; left: 0; right: 0; bottom: 0; text-align: center; font-size: 38px; line-height: 1;
          font-weight: 500; letter-spacing: -1px; font-variant-numeric: tabular-nums; }

.today { padding: 18px 16px 16px; }
.head { display: flex; align-items: center; gap: 16px; }
.head .words { flex: 1; min-width: 0; display: grid; gap: 4px; }
.main { margin-top: 14px; }
.main > .row:last-child { margin-bottom: -8px; }
.row { display: flex; align-items: center; gap: 12px; min-height: 56px; padding: 8px 0; border-top: 1px solid var(--hg-line); }
.row .t { flex: 1; min-width: 0; font-size: 14px; line-height: 1.3; overflow-wrap: anywhere; }
.row small { display: block; margin-top: 2px; }
.cost { font-weight: 700; color: var(--hg-warn-fg); white-space: nowrap; font-variant-numeric: tabular-nums; }
.row svg, .tile > svg { width: 18px; height: 18px; color: var(--hg-fg-2); }
.row svg { margin-right: -5px; }
.big {
  align-items: center; justify-content: center; width: 100%; min-height: 48px; padding: 8px 16px; border-radius: 14px;
  background: #047857; color: #fff; font-size: 14px; font-weight: 500; text-align: center;
}
:host(.dark) .big { background: #34d399; color: #06281c; }
.big.narrow { display: flex; margin-top: 8px; }
.big:focus-visible { outline-offset: 2px; }

.arc-view { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
            padding: 22px 16px 18px; text-align: center; }
.arc-view .arc { width: 216px; height: 121px; margin-bottom: 4px; }
.arc-view .arc path { stroke-width: 14; }
.arc-view .arc .n { font-size: 58px; letter-spacing: -2px; }
.arc-view .muted { font-size: 13px; }

.tile { height: 100%; min-height: 54px; display: flex; align-items: center; gap: 12px; padding: 6px 12px; }
.tile .words { flex: 1; min-width: 0; }
.tile .words > * { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; }
.tile .words > :only-child { -webkit-line-clamp: 2; }
.tile .words.wide, .tile .words > .long { display: none; }
.ring { position: relative; flex: none; width: 40px; height: 40px; }
.ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
.ring circle { fill: none; stroke-width: 3.5; stroke-linecap: round; }
.ring .value { stroke: var(--band); }
.ring .n { position: absolute; inset: 0; display: grid; place-items: center; font-size: 14px; font-weight: 700;
           font-variant-numeric: tabular-nums; }

.empty { display: flex; align-items: center; gap: 16px; padding: 18px 16px; }
.empty > svg, .tile.empty > svg { width: 24px; height: 24px; color: var(--hg-warn-fg); }
.empty .words { min-width: 0; }
.tile.empty { padding: 6px 12px; gap: 12px; }

/* Half a phone's width: the arc above its words. */
@container (max-width: 279px) {
  .head { flex-direction: column; text-align: center; }
  .arc-view .arc { width: 136px; height: 76px; }
  .arc-view .arc path { stroke-width: 16; }
  .arc-view .arc .n { font-size: 40px; letter-spacing: -1px; }
}
@container (min-width: 320px) {
  .tile .words.wide { display: block; }
  .tile .words.narrow { display: none; }
}
@container (max-width: 319px) {
  .tile > svg:last-child { display: none; }
}
@container (min-width: 460px) {
  .tile .words > .long { display: -webkit-box; }
  .tile .words > .short { display: none; }
}
/* A tablet or a wide column: the arc on the left, the causes on the right. */
@container (min-width: 560px) {
  .today.full { display: grid; grid-template-columns: 236px minmax(0, 1fr); gap: 32px; align-items: center; padding: 20px 24px; }
  .full .head { flex-direction: column; gap: 10px; text-align: center; }
  .full .head .arc { width: 190px; height: 106px; }
  .full .head .arc path { stroke-width: 15; }
  .full .head .arc .n { font-size: 54px; letter-spacing: -2px; }
  .full .head .said { display: none; }
  .full .main { margin: 0; }
  .full .main > .row:last-child { margin-bottom: 0; }
  .full .said.wide { display: block; padding-bottom: 10px; }
  .full .big.wide { display: flex; margin-top: 12px; }
  .full .big.narrow { display: none; }
}
`;
