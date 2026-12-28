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
// `ctx.state` (pageState). Each change is an operation (set, add, remove) applied to the saved values when its request
// is sent; after a reload of the entry (every save reloads it), also one that passed while another page was shown, the
// page reads the saved values again first, so a change made elsewhere is never undone. Requests name their entry
// themselves: a change still waiting when the user picks another entry is saved for the entry it was made for, by that
// entry's one queue.
import { el } from "../dom.js";
import { pageHead } from "../list-pages.js";
import { timeLeft } from "../timed.js";
import { toError } from "../ws.js";
import {
  FOLD_AT, GET, OTHERS_FOR_MS, PAIR, TRANSIENT, applyOp, currentSection, entityChoices, errorText, errorsElsewhere,
  fieldKind, isEmpty, notLoadedEntries, optionTexts, othersWait, pairMissing, parseNumber, sectionFields, sectionHref,
  sectionOf, selectChoices,
} from "./settings-model.js";
import {
  SAVED_MS, change, followSource, pageState, redrawSoon, refresh, same, shown, shownValue, shownValues,
} from "./settings-state.js";

export const available = true;

function language(ctx) {
  return ctx.hass?.locale?.language ?? ctx.hass?.language ?? "en";
}

function load(ctx, state) {
  followSource(ctx, state);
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
  } else if (state.payload && state.stale && !state.refreshing && !state.readError) {
    // After a failed re-read nothing reads again by itself (no loop while the error lasts): the banner's Retry or
    // the next change reads first.
    void refresh(state);
  }
  const lang = language(ctx);
  if (state.textsFor !== lang) {
    state.textsFor = lang;
    state.texts ??= optionTexts({});
    const read = (category) =>
      state.callWS({ type: "frontend/get_translations", language: lang, category, integration: ["haghs"] });
    // Without the words for the choices they stay as their values.
    Promise.all([read("options"), read("selector").catch(() => null)])
      .then(([result, choices]) => {
        if (state.textsFor !== lang) return;
        state.texts = optionTexts({ ...result?.resources, ...choices?.resources });
        state.redraw?.();
      }, () => {
        // Field names stay as keys and saving works all the same; the next drawing of the page tries again.
        if (state.textsFor === lang) state.textsFor = undefined;
      });
  }
  if (state.labels === undefined) {
    state.labels = null;
    state.callWS({ type: "config/label_registry/list" }).then((labels) => {
      state.labels = Array.isArray(labels) ? labels : [];
      state.redraw?.();
    }, () => {
      state.labels = []; // the chips show label ids
      state.redraw?.();
    });
  }
  // The "Not loaded" list: read for each entry shown and again after each reload of that entry.
  if (state.others === null || state.othersStale) {
    state.others ??= [];
    state.othersStale = false;
    state.othersAgain = 0;
    state.othersWaited = 0;
    readOthers(state);
  }
}

// Read the "Not loaded" list. Seen an entry setting up or unloading: read again after a growing wait (othersWait; a
// new read the page starts takes its place), for at most OTHERS_FOR_MS. Another entry shown meanwhile stops it; so
// does leaving Settings, which then reads the list again when it is drawn next (nothing redraws another page).
function readOthers(state) {
  const gen = state.gen;
  state.othersSeq += 1;
  const seq = state.othersSeq;
  if (state.othersTimer != null) state.timers.clearTimer(state.othersTimer);
  state.othersTimer = null;
  state.callWS({ type: "config_entries/get", domain: "haghs" }).then((entries) => {
    if (state.gen !== gen || state.othersSeq !== seq) return;
    state.others = Array.isArray(entries) ? entries : [];
    const passing = state.others.some((item) => item.domain === "haghs" && TRANSIENT.has(item.state));
    const wait = othersWait(state.othersAgain);
    if (passing && state.othersWaited + wait <= OTHERS_FOR_MS) {
      state.othersAgain += 1;
      state.othersWaited += wait;
      state.othersTimer = state.timers.setTimer(() => {
        state.othersTimer = null;
        if (state.gen !== gen || state.othersSeq !== seq) return;
        if (shown(state)) readOthers(state);
        else state.othersStale = true;
      }, wait);
    }
    if (shown(state)) state.redraw?.();
  }, () => {});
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
  state.node = page; // the shell shows this node until it draws the page again or another page (shown)
  // The gear of the integration opens this page only for a loaded entry; for one that is not loaded Home Assistant
  // keeps the options dialog behind it. Saving recalculates only a loaded entry; the others use the change at their
  // next setup.
  page.append(pageHead(ctx.t("panel_tab_settings"),
    ctx.t(ctx.listed ? "panel_settings_banner" : "panel_settings_banner_not_loaded")));
  if (!ctx.listed) {
    const title = state.others.find((item) => item.entry_id === state.entryId)?.title;
    page.append(el("div", "banner", ctx.t("panel_settings_not_loaded", { title: title || state.entryId })));
  }
  const others = notLoadedEntries(state.others, state.entryId);
  if (others.length) page.append(otherEntries(ctx, others));
  if (state.payload && state.readError) {
    // The saved values could not be read again: say so and let the user try again.
    const readBanner = el("div", "banner crit settings-read-error");
    const again = el("button", "btn", ctx.t("panel_retry"));
    again.type = "button";
    again.dataset.focusKey = "settings-read-retry";
    again.addEventListener("click", () => {
      void refresh(state);
      ctx.redraw();
    });
    readBanner.append(el("span", null, ctx.t(`panel_error_${toError(state.readError).code}`)), again);
    page.append(readBanner);
  }
  if (state.loadError) {
    const card = el("div", "empty");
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
    page.append(el("p", "empty", ctx.t("panel_loading")));
    return page;
  }
  const id = currentSection(state.payload, ctx.section);
  const away = errorsElsewhere(state, id);
  if (away.length) page.append(elsewhereBanner(ctx, state, away));
  const layout = el("div", ctx.narrow ? "settings narrow" : "settings");
  layout.append(sectionNav(ctx, state, id), sectionCard(ctx, state, id));
  page.append(layout);
  return page;
}

// A setting's name in the panel: the panel's own short one, else the label of the options dialog.
function fieldLabel(ctx, state, key) {
  const own = `panel_set_${key}`;
  return Object.hasOwn(ctx.texts ?? {}, own) ? ctx.t(own) : state.texts?.labels?.[key] ?? key;
}

function sectionLabel(ctx, id) {
  return id ? ctx.t(`panel_settings_section_${id}`) : "";
}

// Refused fields in other sections: their error, their section and a link to it (else the user would only see the
// changed field go back).
function elsewhereBanner(ctx, state, away) {
  const banner = el("div", "banner crit settings-elsewhere");
  banner.setAttribute("role", "alert");
  const base = ctx.href("settings");
  for (const item of away) {
    const field = (state.payload.schema ?? []).find((entry) => entry.name === item.key);
    const section = sectionLabel(ctx, item.section);
    const line = el("div", "line");
    line.append(el("span", null, ctx.t("panel_settings_elsewhere", {
      field: fieldLabel(ctx, state, item.key), section, error: errorText(ctx.t, state.texts, field, item.code),
    })));
    if (item.section) {
      const link = ctx.link("sec-link", sectionHref(base, item.section), ctx.t("panel_settings_open_section", { section }));
      link.dataset.focusKey = `open-${item.key}`;
      afterNavigate(link, ctx);
      line.append(link);
    }
    banner.append(line);
  }
  return banner;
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
  // On a phone the pills scroll: the chosen one comes into view, also when its address was opened directly.
  if (ctx.narrow) {
    queueMicrotask(() => {
      const on = nav.querySelector?.(".on");
      if (on && nav.clientWidth) nav.scrollLeft = on.offsetLeft - nav.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
    });
  }
  return nav;
}

function sectionCard(ctx, state, id) {
  const card = el("section", "settings-card");
  card.setAttribute("aria-label", ctx.t(`panel_settings_section_${id}`));
  if (state.baseError) card.append(el("div", "field-err base", errorText(ctx.t, state.texts, null, state.baseError)));
  const values = shownValues(state);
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
  else if (status?.kind === "saved") {
    if (timeLeft(ctx, status, SAVED_MS)) line.append(el("span", "saved", ctx.t("panel_settings_saved")));
  }
  else if (status?.kind === "error") {
    const text = status.code === "blocked"
      ? ctx.t("panel_settings_blocked", {
        field: fieldLabel(ctx, state, status.field), section: sectionLabel(ctx, sectionOf(state.payload, status.field)),
      })
      : errorText(ctx.t, state.texts, field, status.code);
    line.append(el("span", "field-err",
      status.message ? `${text} ${ctx.t("panel_error_detail", { message: status.message })}` : text));
  } else if (pairError) line.append(el("span", "field-err", ctx.t("panel_settings_pair")));
  return line;
}

function fieldRow(ctx, state, field, missing) {
  const key = field.name;
  const row = el("div", fieldKind(field) === "switch" ? "field inline" : "field");
  row.dataset.key = key;
  const info = el("div", "fi");
  const label = el("label", "fl", fieldLabel(ctx, state, key));
  label.htmlFor = `hg-${key}`;
  info.append(label);
  // One short sentence; the long text of the options dialog opens below it. Without a sentence of its own the long
  // text stands there, folded.
  const description = state.texts?.descriptions?.[key];
  const own = `panel_set_${key}_sub`;
  const short = Object.hasOwn(ctx.texts ?? {}, own) ? ctx.t(own) : null;
  const open = state.open.has(key);
  if (short) info.append(el("p", "fd", short));
  if (description && (open || !short)) {
    info.append(el("p", !open && description.length > FOLD_AT ? "fd folded" : short ? "fd long" : "fd", description));
  }
  if (description && (short || description.length > FOLD_AT)) {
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
    case "number": return numberControl(ctx, state, field, bad);
    case "select": return selectControl(ctx, state, field, bad);
    case "entity": return entityControl(ctx, state, field, bad);
    case "labels": return chipsControl(ctx, state, field, bad, labelChoices(state));
    case "chips-select": return chipsControl(ctx, state, field, bad, selectChoices(field.selector, state.texts));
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

// A stored value that is not one of the choices shows as such and stays selected (the browser would show the first
// choice instead, and picking that one would send nothing). That extra option cannot be picked (disabled), and only
// a value of the list is ever sent: the stored value as text would be refused as a value of the wrong kind.
function selectControl(ctx, state, field, bad) {
  const key = field.name;
  const select = described(el("select", "input"), key, bad);
  const current = String(shownValue(state, key) ?? "");
  const choices = selectChoices(field.selector, state.texts);
  if (!choices.some((choice) => choice.value === current)) {
    const option = el("option", null, current === ""
      ? ctx.t("panel_settings_none") : ctx.t("panel_settings_not_listed", { value: current }));
    option.value = current;
    option.selected = true;
    option.disabled = true;
    select.append(option);
  }
  for (const choice of choices) {
    const words = `panel_choice_${choice.value.replaceAll("-", "_")}`;
    const option = el("option", null, Object.hasOwn(ctx.texts ?? {}, words) ? ctx.t(words) : choice.label);
    option.value = choice.value;
    option.selected = choice.value === current;
    select.append(option);
  }
  select.addEventListener("change", () => {
    if (choices.some((choice) => choice.value === select.value)) change(state, key, select.value);
  });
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

// What Enter or leaving a typed field does with its draft: `parse` turns the text into the value (undefined: refused
// on the page), `kind` says how it changes the field (set, or add to a list). The same draft is not sent twice
// (Enter, then leaving the field) unless its request failed as a command (settle clears `tried` then); a field the
// shell removes while drawing anew sends nothing, its text stays as a draft in the new field.
export function commitDraft(state, key, input, parse, kind = "set") {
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
  const before = shownValues(state);
  if (same(applyOp(before, { key, kind, value }), before[key])) {
    delete state.drafts[key];
    delete state.tried[key];
    if (state.status[key]?.kind === "error") delete state.status[key];
    redrawSoon(state);
    return;
  }
  change(state, key, value, kind, draft);
}

function typed(state, key, input, parse, kind = "set") {
  input.addEventListener("input", () => {
    state.drafts[key] = input.value;
  });
  const commit = () => commitDraft(state, key, input, parse, kind);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") commit();
  });
  input.addEventListener("change", commit);
  input.addEventListener("blur", commit);
}

function numberControl(ctx, state, field, bad) {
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
  const words = `panel_unit_${unit}`;
  if (unit) wrap.append(el("span", "unit", Object.hasOwn(ctx.texts ?? {}, words) ? ctx.t(words) : unit));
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
    remove.addEventListener("click", () => change(state, key, value, "remove"));
    chip.append(el("span", null, name), remove);
    box.append(chip);
  });
  if (choices === null) {
    const input = described(el("input", "chip-input"), key, false);
    input.type = "text";
    input.placeholder = ctx.t("panel_settings_add_text");
    input.value = state.drafts[key] ?? "";
    // An empty text or a pattern already in the list adds nothing (the draft is dropped).
    typed(state, key, input, (text) => text.trim() || null, "add");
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
    if (select.value) change(state, key, select.value, "add");
  });
  box.append(select);
  return box;
}
