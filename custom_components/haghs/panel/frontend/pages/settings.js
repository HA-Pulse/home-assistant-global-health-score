// Settings page (/haghs/settings?section=<id>, SPEC item 8, P5): the options form of the entry, one section at a time.
//
// Data: `haghs/options/get` (`haghs-options/1`: values, fields with their selectors, sections) and
// `haghs/options/set` with a partial `changes` dict (the server checks it as the options flow does and saves it; a
// loaded entry reloads). Field names, descriptions and the flow's error texts come from the integration's "options"
// translations, so the panel and the options dialog say the same. Labels come from HA's label registry, entities
// from `hass.states`, the HAGHS entries that are not loaded from `config_entries/get`.
//
// Saving: switches, selects and chips save on change, numbers and text on Enter or when the field is left. One
// request at a time (ChangeQueue): the next change waits for the answer to the one before. The conditional pair
// (labels + helper) is saved together and only when both or neither are set; until then the page holds it with its
// error and sends nothing. The shell draws the page anew on every update, so everything typed or held lives in
// `ctx.state` (pageState). Requests name their entry themselves: a change still waiting when the user picks another
// entry is saved for the entry it was made for.
import { el, icon } from "../dom.js";
import { toError } from "../ws.js";

export const available = true;

export const GET = "haghs/options/get";
export const SET = "haghs/options/set";
export const PAIR = Object.freeze(["conditional_ignore_labels", "conditional_ignore_entity"]);
// Descriptions longer than this start folded to two lines ("More").
export const FOLD_AT = 140;
const PREFIX = "component.haghs.options.";

// --- Pure helpers (node --test covers them) ----------------------------------------------------------------------

// The section a URL asks for, or the first one when it names none or an unknown one.
export function currentSection(payload, wanted) {
  const ids = (payload?.sections ?? []).map((section) => section.id);
  return ids.includes(wanted) ? wanted : (ids[0] ?? null);
}

// The URL of a section: the settings page's own URL (entry kept) with ?section=<id>.
export function sectionHref(settingsHref, id) {
  const [path, query = ""] = String(settingsHref).split("?");
  const params = new URLSearchParams(query);
  params.set("section", id);
  return `${path}?${params.toString()}`;
}

// The fields of one section, in the section's order.
export function sectionFields(payload, id) {
  const section = (payload?.sections ?? []).find((item) => item.id === id);
  const byName = new Map((payload?.schema ?? []).map((field) => [field.name, field]));
  return (section?.keys ?? []).map((key) => byName.get(key)).filter(Boolean);
}

// The control a field gets, from its selector.
export function fieldKind(field) {
  const selector = field?.selector ?? {};
  if ("boolean" in selector) return "switch";
  if ("number" in selector) return "number";
  if ("label" in selector) return "labels";
  if ("entity" in selector) return "entity";
  if ("select" in selector) return selector.select?.multiple ? "chips-select" : "select";
  if ("text" in selector) return selector.text?.multiple ? "chips-text" : "text";
  return "text";
}

export function isEmpty(value) {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}

// What a number field's text means: null (empty), a number, or undefined (not a number).
export function parseNumber(text) {
  const trimmed = String(text ?? "").trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

// The pair's field that shows "both or neither" (the empty one), or null while both or neither are set.
export function pairMissing(labels, entity) {
  if (isEmpty(labels) === isEmpty(entity)) return null;
  return isEmpty(entity) ? PAIR[1] : PAIR[0];
}

// One change to a pair field on top of `values` and what the page holds: `send` (both fields, saved together) when
// both or neither are set afterwards, else the new `held` and the field that shows the pair error.
export function pairChange(values, held, key, value) {
  const merged = { [PAIR[0]]: values?.[PAIR[0]] ?? [], [PAIR[1]]: values?.[PAIR[1]] ?? null, ...held, [key]: value };
  const missing = pairMissing(merged[PAIR[0]], merged[PAIR[1]]);
  if (missing === null) {
    const send = {
      [PAIR[0]]: isEmpty(merged[PAIR[0]]) ? [] : merged[PAIR[0]],
      [PAIR[1]]: isEmpty(merged[PAIR[1]]) ? null : merged[PAIR[1]],
    };
    return { send, held: {}, missing: null };
  }
  return { send: null, held: { ...held, [key]: value }, missing };
}

function matchesFilter(stateObj, filter) {
  const domain = stateObj.entity_id.split(".")[0];
  if (Array.isArray(filter.domain) && !filter.domain.includes(domain)) return false;
  const deviceClass = stateObj.attributes?.device_class;
  if (Array.isArray(filter.device_class) && !filter.device_class.includes(deviceClass)) return false;
  return true;
}

// The entities an entity field offers (its selector's filters, any of them matching, as HA's entity picker applies
// them), sorted by name; the current value stays a choice even when it no longer exists (`missing`).
export function entityChoices(states, selector, current) {
  const filters = Array.isArray(selector?.filter) && selector.filter.length ? selector.filter : [{}];
  const choices = Object.values(states ?? {})
    .filter((stateObj) => filters.some((filter) => matchesFilter(stateObj, filter)))
    .map((stateObj) => ({
      value: stateObj.entity_id,
      label: stateObj.attributes?.friendly_name
        ? `${stateObj.attributes.friendly_name} (${stateObj.entity_id})` : stateObj.entity_id,
      missing: false,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (!isEmpty(current) && !choices.some((choice) => choice.value === current)) {
    choices.unshift({ value: current, label: current, missing: true });
  }
  return choices;
}

// The choices of a select field: plain strings or {value, label}.
export function selectChoices(selector) {
  return (selector?.select?.options ?? []).map((option) => (typeof option === "object" && option !== null
    ? { value: String(option.value), label: String(option.label ?? option.value) }
    : { value: String(option), label: String(option) }));
}

// The options translations of `frontend/get_translations` as {labels, descriptions, errors}.
export function optionTexts(resources) {
  const texts = { labels: {}, descriptions: {}, errors: {} };
  const parts = [["step.init.data.", "labels"], ["step.init.data_description.", "descriptions"], ["error.", "errors"]];
  for (const [key, value] of Object.entries(resources ?? {})) {
    if (!key.startsWith(PREFIX) || typeof value !== "string") continue;
    const rest = key.slice(PREFIX.length);
    for (const [part, name] of parts) {
      const name2 = rest.slice(part.length);
      if (rest.startsWith(part) && name2 && !name2.includes(".")) texts[name][name2] = value;
    }
  }
  return texts;
}

// The text of a field's error code: the flow's own text for its keys, the range for a number, else the panel's.
export function errorText(t, texts, field, code) {
  if (texts?.errors?.[code]) return texts.errors[code];
  if (code === "invalid_format" && field?.selector?.number) {
    const { min, max } = field.selector.number;
    return t("panel_settings_range", { min, max });
  }
  if (code === "invalid_format") return t("panel_settings_invalid");
  return t(`panel_error_${code}`);
}

// The HAGHS entries that are not loaded and not disabled (`config_entries/get`), except the one shown: the panel's
// entry selector lists loaded entries only, the settings work for these too.
export function notLoadedEntries(entries, currentId) {
  return (Array.isArray(entries) ? entries : [])
    .filter((item) => item.domain === "haghs" && item.disabled_by === null && item.state !== "loaded")
    .filter((item) => item.entry_id !== currentId)
    .map((item) => ({ entry_id: item.entry_id, title: item.title || item.entry_id }));
}

// One request at a time: `push` queues a change, `send(changes)` runs after the answer to the one before, and
// `done(item, result, error)` gets every answer (`error` as toError gives it).
export class ChangeQueue {
  constructor(send, done) {
    this._send = send;
    this._done = done;
    this._items = [];
    this.running = null;
  }

  get size() {
    return this._items.length + (this.running ? 1 : 0);
  }

  push(item) {
    this._items.push(item);
    void this._next();
  }

  async _next() {
    if (this.running || this._items.length === 0) return;
    const item = this._items.shift();
    this.running = item;
    let result = null;
    let error = null;
    try {
      result = await this._send(item.changes);
    } catch (caught) {
      error = toError(caught);
    }
    this.running = null;
    this._done(item, result, error);
    void this._next();
  }
}

// --- Page state ---------------------------------------------------------------------------------------------------

// ctx.state (kept per page by the shell). Per entry: the payload, drafts, held pair values, sent changes and the
// status per field; another entry starts afresh. Translations and labels are kept.
export function pageState(ctx) {
  const state = ctx.state;
  const entryId = ctx.entry?.entry_id ?? null;
  state.callWS = (message) => ctx.hass.callWS(message);
  state.redraw = ctx.redraw;
  if (state.entryId !== entryId || !state.queue) {
    state.entryId = entryId;
    state.gen = (state.gen ?? 0) + 1;
    state.payload = null;
    state.loading = false;
    state.loadError = null;
    state.drafts = {}; // key -> text typed in a number or text field, not saved yet
    state.tried = {}; // key -> the draft last sent or refused (Enter and leaving the field do not send it twice)
    state.held = {}; // pair key -> value the page keeps until the pair is complete
    state.pending = {}; // key -> value sent, waiting for the answer
    state.status = {}; // key -> {kind: "saving" | "saved" | "error", code, message}
    state.baseError = null;
    state.open = new Set(); // unfolded descriptions
    state.others = null;
    state.queue = newQueue(state, entryId, state.gen);
  }
  return state;
}

function newQueue(state, entryId, gen) {
  const send = (changes) => state.callWS({ type: SET, entry_id: entryId, changes });
  return new ChangeQueue(send, (item, result, error) => {
    if (state.gen !== gen) return; // another entry meanwhile: the answer belongs to the old one
    settle(state, item, result, error);
    state.redraw?.();
  });
}

// The answer to one change: the new values and "saved", or the errors per field.
export function settle(state, item, result, error) {
  for (const key of item.keys) delete state.pending[key];
  if (error) {
    for (const key of item.keys) state.status[key] = { kind: "error", code: error.code, message: error.message };
    return;
  }
  if (result?.values) state.payload = { ...state.payload, values: result.values };
  if (result?.ok) {
    for (const key of item.keys) {
      delete state.drafts[key];
      delete state.tried[key];
      state.status[key] = { kind: "saved" };
    }
    return;
  }
  const names = new Set((state.payload?.schema ?? []).map((field) => field.name));
  for (const key of item.keys) delete state.status[key];
  for (const [key, code] of Object.entries(result?.errors ?? {})) {
    if (names.has(key)) state.status[key] = { kind: "error", code };
    else state.baseError = code;
  }
}

// After a change by the user: redraw in a task of its own, so the focus move that caused it (Tab out of a field)
// ends first and the shell keeps the newly focused control focused.
function redrawSoon(state) {
  setTimeout(() => state.redraw?.(), 0);
}

// Queue `changes`: "saving" shows next to its fields; "saved" stays only at the latest change.
export function save(state, changes) {
  const keys = Object.keys(changes);
  for (const [key, status] of Object.entries(state.status)) if (status.kind === "saved") delete state.status[key];
  state.baseError = null;
  for (const key of keys) {
    state.pending[key] = changes[key];
    state.status[key] = { kind: "saving" };
  }
  state.queue.push({ changes, keys });
  redrawSoon(state);
}

// The value a control shows: sent and waiting, held (pair), else saved.
export function shownValue(state, key) {
  if (Object.hasOwn(state.pending, key)) return state.pending[key];
  if (Object.hasOwn(state.held, key)) return state.held[key];
  return state.payload?.values?.[key];
}

function same(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// A change from a control. The pair goes through pairChange (nothing is sent while it is incomplete, nor when it
// ends up as saved); every other field is saved unless the value equals the one shown.
export function change(state, key, value) {
  if (PAIR.includes(key)) {
    const result = pairChange({ ...state.payload?.values, ...state.pending }, state.held, key, value);
    state.held = result.held;
    for (const name of PAIR) if (state.status[name]?.kind === "error") delete state.status[name];
    const saved = state.payload?.values ?? {};
    const unchanged = (name) => same(result.send[name], isEmpty(saved[name]) ? (name === PAIR[0] ? [] : null)
      : saved[name]);
    if (result.send && !PAIR.every(unchanged)) save(state, result.send);
    else redrawSoon(state);
    return;
  }
  if (same(shownValue(state, key), value)) return;
  save(state, { [key]: value });
}

// --- Loading -----------------------------------------------------------------------------------------------------

function language(ctx) {
  return ctx.hass?.locale?.language ?? ctx.hass?.language ?? "en";
}

function load(ctx, state) {
  if (!state.payload && !state.loading && !state.loadError && state.entryId) {
    state.loading = true;
    const gen = state.gen;
    state.callWS({ type: GET, entry_id: state.entryId }).then(
      (payload) => {
        if (state.gen !== gen) return;
        state.payload = payload;
        state.loading = false;
        state.redraw?.();
      },
      (error) => {
        if (state.gen !== gen) return;
        state.loadError = toError(error);
        state.loading = false;
        state.redraw?.();
      },
    );
  }
  const lang = language(ctx);
  if (state.textsFor !== lang) {
    state.textsFor = lang;
    state.texts ??= optionTexts({});
    state.callWS({ type: "frontend/get_translations", language: lang, category: "options", integration: ["haghs"] })
      .then((result) => {
        if (state.textsFor !== lang) return;
        state.texts = optionTexts(result?.resources);
        state.redraw?.();
      }, () => {}); // field names stay as keys; saving works all the same
  }
  if (state.labels === undefined) {
    state.labels = null;
    state.callWS({ type: "config/label_registry/list" }).then((labels) => {
      state.labels = Array.isArray(labels) ? labels : [];
      state.redraw?.();
    }, () => {
      state.labels = []; // the chips show label ids
    });
  }
  if (state.others === null) {
    state.others = [];
    const gen = state.gen;
    state.callWS({ type: "config_entries/get", domain: "haghs" }).then((entries) => {
      if (state.gen !== gen) return;
      state.others = Array.isArray(entries) ? entries : [];
      state.redraw?.();
    }, () => {});
  }
}

// --- Drawing -----------------------------------------------------------------------------------------------------

export function render(ctx) {
  const state = pageState(ctx);
  load(ctx, state);
  // The shell swaps the old page for this one right after render, in the same task. Chromium fires `change` and
  // `blur` on a focused field it removes (still connected at that moment): those must not save a half-typed value.
  state.drawing = true;
  queueMicrotask(() => {
    state.drawing = false;
  });
  const page = el("div", "page settings-page");
  const banner = el("div", "banner info settings-banner");
  banner.append(icon("cog"), el("span", null, `${ctx.t("panel_settings_banner")} ${ctx.t("panel_settings_gear")}`));
  page.append(banner);
  if (!ctx.listed) {
    const title = state.others.find((item) => item.entry_id === state.entryId)?.title;
    page.append(el("div", "banner", ctx.t("panel_settings_not_loaded", { title: title || state.entryId })));
  }
  const others = notLoadedEntries(state.others, state.entryId);
  if (others.length) page.append(otherEntries(ctx, others));
  if (state.loadError) {
    const card = el("div", "card empty");
    const retry = el("button", "btn", ctx.t("panel_retry"));
    retry.type = "button";
    retry.dataset.focusKey = "settings-retry";
    retry.addEventListener("click", () => {
      state.loadError = null;
      ctx.redraw();
    });
    card.append(el("p", null, ctx.t(`panel_error_${state.loadError.code}`)), retry);
    page.append(card);
    return page;
  }
  if (!state.payload) {
    page.append(el("div", "card empty", ctx.t("panel_loading")));
    return page;
  }
  const id = currentSection(state.payload, ctx.section);
  const layout = el("div", ctx.narrow ? "settings narrow" : "settings");
  layout.append(sectionNav(ctx, state, id), sectionCard(ctx, state, id));
  page.append(layout);
  return page;
}

function otherEntries(ctx, others) {
  const line = el("div", "settings-others");
  line.append(el("span", null, ctx.t("panel_settings_others")));
  const base = ctx.href("settings").split("?")[0];
  for (const item of others) {
    const link = ctx.link("vchip", `${base}?entry=${encodeURIComponent(item.entry_id)}`, item.title);
    link.dataset.focusKey = `other-${item.entry_id}`;
    afterNavigate(link, ctx);
    line.append(link);
  }
  return line;
}

// The shell's links push the URL; a new ?section= alone is not a new route for Home Assistant, so the page asks for
// its redraw.
function afterNavigate(link, ctx) {
  link.addEventListener("click", (event) => {
    if (event.defaultPrevented) queueMicrotask(() => ctx.redraw());
  });
}

function sectionNav(ctx, state, current) {
  const nav = el("nav", "settings-nav");
  nav.setAttribute("aria-label", ctx.t("panel_settings_sections"));
  const base = ctx.href("settings");
  for (const section of state.payload.sections) {
    const link = ctx.link(section.id === current ? "sec on" : "sec", sectionHref(base, section.id),
      ctx.t(`panel_settings_section_${section.id}`));
    link.dataset.focusKey = `section-${section.id}`;
    if (section.id === current) link.setAttribute("aria-current", "page");
    afterNavigate(link, ctx);
    nav.append(link);
  }
  return nav;
}

function sectionCard(ctx, state, id) {
  const card = el("section", "card settings-card");
  const head = el("div", "card-head");
  head.append(el("span", "t", ctx.t(`panel_settings_section_${id}`)), el("span", "cap", `/haghs/settings?section=${id}`));
  card.append(head);
  if (state.baseError) card.append(el("div", "field-err base", errorText(ctx.t, state.texts, null, state.baseError)));
  const values = { ...state.payload.values, ...state.held, ...state.pending };
  const missing = pairMissing(values[PAIR[0]], values[PAIR[1]]);
  for (const field of sectionFields(state.payload, id)) card.append(fieldRow(ctx, state, field, missing));
  return card;
}

function statusLine(ctx, state, field, pairError) {
  const key = field.name;
  const status = state.status[key];
  const line = el("div", "fs");
  line.id = `hg-${key}-status`;
  line.setAttribute("role", "status");
  if (status?.kind === "saving") line.append(el("span", "saving", ctx.t("panel_settings_saving")));
  else if (status?.kind === "saved") line.append(el("span", "saved", ctx.t("panel_settings_saved")));
  else if (status?.kind === "error") {
    const text = errorText(ctx.t, state.texts, field, status.code);
    line.append(el("span", "field-err",
      status.message ? `${text} ${ctx.t("panel_error_detail", { message: status.message })}` : text));
  } else if (pairError) line.append(el("span", "field-err", ctx.t("panel_settings_pair")));
  return line;
}

function fieldRow(ctx, state, field, missing) {
  const key = field.name;
  const row = el("div", "field");
  row.dataset.key = key;
  const info = el("div", "fi");
  const label = el("label", "fl", state.texts?.labels?.[key] ?? key);
  label.htmlFor = `hg-${key}`;
  info.append(label);
  const description = state.texts?.descriptions?.[key];
  if (description) {
    const open = state.open.has(key);
    const long = description.length > FOLD_AT;
    info.append(el("p", long && !open ? "fd folded" : "fd", description));
    if (long) {
      const more = el("button", "more", ctx.t(open ? "panel_settings_less" : "panel_settings_more"));
      more.type = "button";
      more.dataset.focusKey = `more-${key}`;
      more.setAttribute("aria-expanded", String(open));
      more.addEventListener("click", () => {
        if (open) state.open.delete(key);
        else state.open.add(key);
        ctx.redraw();
      });
      info.append(more);
    }
  }
  const pairError = missing === key && state.status[key]?.kind !== "error";
  const bad = state.status[key]?.kind === "error" || pairError;
  const control = el("div", "fc");
  control.append(fieldControl(ctx, state, field, bad));
  // The status sits under the description on wide screens and under the control on phones (styles).
  row.append(info, control, statusLine(ctx, state, field, pairError));
  return row;
}

function fieldControl(ctx, state, field, bad) {
  switch (fieldKind(field)) {
    case "switch": return switchControl(state, field);
    case "number": return numberControl(state, field, bad);
    case "select": return selectControl(state, field, bad);
    case "entity": return entityControl(ctx, state, field, bad);
    case "labels": return chipsControl(ctx, state, field, bad, labelChoices(state));
    case "chips-select": return chipsControl(ctx, state, field, bad, selectChoices(field.selector));
    case "chips-text": return chipsControl(ctx, state, field, bad, null);
    default: return textControl(state, field, bad);
  }
}

function labelChoices(state) {
  return (state.labels ?? []).map((label) => ({ value: label.label_id, label: label.name || label.label_id }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function described(node, key, bad) {
  node.id = `hg-${key}`;
  node.dataset.focusKey = `field-${key}`;
  node.setAttribute("aria-describedby", `hg-${key}-status`);
  if (bad) {
    node.classList.add("bad");
    node.setAttribute("aria-invalid", "true");
  }
  return node;
}

function switchControl(state, field) {
  const key = field.name;
  const input = described(el("input", "switch"), key, false);
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.checked = shownValue(state, key) === true;
  input.addEventListener("change", () => change(state, key, input.checked));
  return input;
}

function selectControl(state, field, bad) {
  const key = field.name;
  const select = described(el("select", "input"), key, bad);
  const current = String(shownValue(state, key) ?? "");
  for (const choice of selectChoices(field.selector)) {
    const option = el("option", null, choice.label);
    option.value = choice.value;
    option.selected = choice.value === current;
    select.append(option);
  }
  select.addEventListener("change", () => change(state, key, select.value));
  return select;
}

function entityControl(ctx, state, field, bad) {
  const key = field.name;
  const select = described(el("select", "input"), key, bad);
  const current = shownValue(state, key) ?? null;
  const none = el("option", null, ctx.t("panel_settings_none"));
  none.value = "";
  none.selected = isEmpty(current);
  select.append(none);
  for (const choice of entityChoices(ctx.hass?.states, field.selector.entity, current)) {
    const option = el("option", null,
      choice.missing ? ctx.t("panel_settings_missing", { value: choice.label }) : choice.label);
    option.value = choice.value;
    option.selected = choice.value === current;
    select.append(option);
  }
  select.addEventListener("change", () => change(state, key, select.value === "" ? null : select.value));
  return select;
}

// What Enter or leaving a typed field does with its draft: `parse` turns the text into the value to save
// (undefined: refused on the page). The same draft is never sent twice (Enter, then leaving the field); a field the
// shell removes while drawing anew sends nothing, its text stays as a draft in the new field.
export function commitDraft(state, key, input, parse) {
  if (state.drawing || !input.isConnected || !Object.hasOwn(state.drafts, key)) return;
  const draft = state.drafts[key];
  if (state.tried[key] === draft) return;
  state.tried[key] = draft;
  const value = parse(draft);
  if (value === undefined) {
    state.status[key] = { kind: "error", code: "invalid_format" };
    redrawSoon(state);
    return;
  }
  if (same(value, shownValue(state, key))) {
    delete state.drafts[key];
    delete state.tried[key];
    if (state.status[key]?.kind === "error") delete state.status[key];
    redrawSoon(state);
    return;
  }
  change(state, key, value);
}

function typed(state, key, input, parse) {
  input.addEventListener("input", () => {
    state.drafts[key] = input.value;
  });
  const commit = () => commitDraft(state, key, input, parse);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") commit();
  });
  input.addEventListener("change", commit);
  input.addEventListener("blur", commit);
}

function numberControl(state, field, bad) {
  const key = field.name;
  const { min, max, step, unit_of_measurement: unit } = field.selector.number;
  const wrap = el("span", "num-wrap");
  const input = described(el("input", "input number"), key, bad);
  input.type = "number";
  input.inputMode = "numeric";
  if (min !== undefined) input.min = String(min);
  if (max !== undefined) input.max = String(max);
  if (step !== undefined) input.step = String(step);
  input.value = Object.hasOwn(state.drafts, key) ? state.drafts[key] : String(shownValue(state, key) ?? "");
  typed(state, key, input, parseNumber);
  wrap.append(input);
  if (unit) wrap.append(el("span", "unit", unit));
  return wrap;
}

function textControl(state, field, bad) {
  const key = field.name;
  const input = described(el("input", "input"), key, bad);
  input.type = "text";
  input.value = Object.hasOwn(state.drafts, key) ? state.drafts[key] : String(shownValue(state, key) ?? "");
  typed(state, key, input, (text) => (text.trim() === "" ? null : text.trim()));
  return input;
}

// Chips (labels, integration entries, patterns): × removes and saves, the select or the text field adds and saves.
// `choices` null: free text (patterns), added on Enter or when the field is left.
function chipsControl(ctx, state, field, bad, choices) {
  const key = field.name;
  const box = el("div", bad ? "chips-box bad" : "chips-box");
  const current = Array.isArray(shownValue(state, key)) ? shownValue(state, key) : [];
  const names = new Map((choices ?? []).map((choice) => [choice.value, choice.label]));
  current.forEach((value, index) => {
    const name = names.get(value) ?? value;
    const chip = el("span", "vchip");
    const remove = el("button", "x", "×");
    remove.type = "button";
    remove.dataset.focusKey = `remove-${key}-${index}`;
    remove.setAttribute("aria-label", ctx.t("panel_settings_remove", { value: name }));
    remove.addEventListener("click", () => change(state, key, current.filter((item) => item !== value)));
    chip.append(el("span", null, name), remove);
    box.append(chip);
  });
  if (choices === null) {
    const input = described(el("input", "chip-input"), key, false);
    input.type = "text";
    input.placeholder = ctx.t("panel_settings_add_text");
    input.value = state.drafts[key] ?? "";
    // An empty text or a pattern already in the list adds nothing (the draft is dropped).
    typed(state, key, input, (text) => {
      const value = text.trim();
      return value === "" || current.includes(value) ? current : [...current, value];
    });
    box.append(input);
    return box;
  }
  const select = described(el("select", "chip-add"), key, false);
  const prompt = el("option", null, ctx.t("panel_settings_add"));
  prompt.value = "";
  prompt.selected = true;
  select.append(prompt);
  for (const choice of choices) {
    if (current.includes(choice.value)) continue;
    const option = el("option", null, choice.label);
    option.value = choice.value;
    select.append(option);
  }
  select.addEventListener("change", () => {
    if (select.value) change(state, key, [...current, select.value]);
  });
  box.append(select);
  return box;
}
