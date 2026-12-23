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

export const available = true;

export const GET = "haghs/options/get";
export const SET = "haghs/options/set";
export const PAIR = Object.freeze(["conditional_ignore_labels", "conditional_ignore_entity"]);
// Descriptions longer than this start folded to two lines ("More").
export const FOLD_AT = 140;
// How long "Saved" stays next to a field.
export const SAVED_MS = 4_000;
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
// The order the settings read best in: what decides first, what refines it after. Options not named here follow as sent.
const ORDER = Object.freeze([
  "zombie_grace_minutes", "battery_grace_minutes", "stale_watch_labels", "stale_threshold_hours",
  "update_interval", "storage_type", "db_sensor", "cpu_sensor", "ram_sensor",
]);

export function sectionFields(payload, id) {
  const place = (field) => (ORDER.includes(field.name) ? ORDER.indexOf(field.name) : ORDER.length);
  return fieldsOf(payload, id).sort((a, b) => place(a) - place(b));
}

function fieldsOf(payload, id) {
  const section = (payload?.sections ?? []).find((item) => item.id === id);
  const byName = new Map((payload?.schema ?? []).map((field) => [field.name, field]));
  return (section?.keys ?? []).map((key) => byName.get(key)).filter(Boolean);
}

// The section a field belongs to (null when none lists it).
export function sectionOf(payload, key) {
  return (payload?.sections ?? []).find((section) => section.keys.includes(key))?.id ?? null;
}

// The refused fields outside the section shown, with their section: the page names them above the section.
export function errorsElsewhere(state, sectionId) {
  return Object.entries(state.status ?? {})
    .filter(([, status]) => status.kind === "error" && status.code !== "blocked")
    .map(([key, status]) => ({ key, section: sectionOf(state.payload, key), code: status.code }))
    .filter((item) => item.section !== sectionId);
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
// entry selector lists loaded entries only, the settings work for these too. An entry that is just setting up or
// unloading (a reload passes through both) is not counted.
const PASSING = new Set(["loaded", "setup_in_progress", "unload_in_progress"]);
// While an entry is setting up or unloading, the list is read again: an entry in setup_retry that was read during its
// retry would else stay off the list, and so would one whose setup hangs. The waits grow (OTHERS_WAITS, then every
// OTHERS_EVERY_MS) for at most OTHERS_FOR_MS after each read the page started; OTHERS_AGAIN reads fit in that time.
const TRANSIENT = new Set(["setup_in_progress", "unload_in_progress"]);
export const OTHERS_WAITS = Object.freeze([5_000, 10_000, 20_000]);
export const OTHERS_AGAIN_MS = OTHERS_WAITS[0];
export const OTHERS_EVERY_MS = 60_000;
export const OTHERS_FOR_MS = 600_000;
export const othersWait = (round) => OTHERS_WAITS[round] ?? OTHERS_EVERY_MS;
export const OTHERS_AGAIN = (() => {
  let round = 0;
  for (let waited = othersWait(0); waited <= OTHERS_FOR_MS; waited += othersWait(round)) round += 1;
  return round;
})();

export function notLoadedEntries(entries, currentId) {
  return (Array.isArray(entries) ? entries : [])
    .filter((item) => item.domain === "haghs" && item.disabled_by === null && !PASSING.has(item.state))
    .filter((item) => item.entry_id !== currentId)
    .map((item) => ({ entry_id: item.entry_id, title: item.title || item.entry_id }));
}

// One request at a time: `push` queues an item, `send(item)` runs after the answer to the one before, and
// `done(item, result, error)` gets every answer (`error` as toError gives it). An exception in `done` never stops
// the queue: it is logged, `failed(item, caught)` shows it, and the next item is sent.
export class ChangeQueue {
  constructor(send, done, failed = () => {}) {
    this._send = send;
    this._done = done;
    this._failed = failed;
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
      result = await this._send(item);
    } catch (caught) {
      error = toError(caught);
    }
    this.running = null;
    try {
      this._done(item, result, error);
    } catch (caught) {
      console.error("HAGHS settings: handling the answer to a save failed", caught);
      try {
        this._failed(item, caught);
      } catch (again) {
        console.error("HAGHS settings: showing that failure failed as well", again);
      }
    } finally {
      void this._next();
    }
  }
}

// --- Changes as operations ---------------------------------------------------------------------------------------

// One user action on one field: `set` a value, `add` an item to a list or `remove` one. A request applies its own
// operations to the saved values when it is sent (not when the user acted), so a chip or the pair never sends a list
// built from an old copy, and a change queued behind a refused one carries only its own delta.
export function applyOp(values, op) {
  const current = values?.[op.key];
  const list = Array.isArray(current) ? current : [];
  if (op.kind === "add") return op.value === null || list.includes(op.value) ? list : [...list, op.value];
  if (op.kind === "remove") return list.filter((item) => item !== op.value);
  return op.value;
}

export function applyOps(values, ops) {
  const out = { ...values };
  for (const op of ops) out[op.key] = applyOp(out, op);
  return out;
}

function pairValue(key, value) {
  if (isEmpty(value)) return key === PAIR[0] ? [] : null;
  return value;
}

// What one queued item sends: its operations on top of `values` (the saved values when it is sent); a pair item
// always sends both pair fields.
export function itemChanges(values, item) {
  const after = applyOps(values, item.ops);
  if (item.pair) return Object.fromEntries(PAIR.map((key) => [key, pairValue(key, after[key])]));
  return Object.fromEntries([...new Set(item.ops.map((op) => op.key))].map((key) => [key, after[key]]));
}

// --- Page state ---------------------------------------------------------------------------------------------------

// ctx.state (kept per page by the shell). Per entry: the payload, drafts, held pair operations, the items sent or
// waiting and the status per field; another entry starts afresh. Translations, labels and the save queue of each
// entry are kept: an entry picked again sends through its own queue, behind a save still running from before.
export function pageState(ctx) {
  const state = ctx.state;
  const entryId = ctx.entry?.entry_id ?? null;
  state.callWS = (message) => ctx.hass.callWS(message);
  state.redraw = ctx.redraw;
  state.timers = ctx.timers ?? TIMERS;
  if (state.entryId !== entryId || !state.queue) {
    state.entryId = entryId;
    state.gen = (state.gen ?? 0) + 1;
    state.payload = null;
    state.loading = false;
    state.loadError = null;
    state.drafts = {}; // key -> text typed in a number or text field, not saved yet
    state.tried = {}; // key -> the draft last sent or refused (Enter and leaving the field do not send it twice)
    state.held = []; // operations on the pair, kept until the pair is complete
    state.items = []; // items sent or waiting, oldest first (what the fields show until their answer)
    state.status = {}; // key -> {kind: "saving" | "saved" | "error", code, message, field, server}
    state.baseError = null;
    state.open = new Set(); // unfolded descriptions
    state.others = null;
    state.othersStale = false;
    if (state.othersTimer != null) state.timers.clearTimer(state.othersTimer);
    state.othersTimer = null; // the next read of the list while an entry sets up or unloads
    state.othersAgain = 0; // reads of the list since the page last started one
    state.othersWaited = 0; // the time those reads waited
    state.othersSeq = 0; // only the latest read of the list writes it
    state.stale = false; // the payload may be older than the entry's last reload or save
    state.readError = null; // a failed re-read belongs to the entry it was made for
    state.refreshing = null;
    state.seq = 0; // counts the answers that brought saved values (a read sent before one of them is older)
    state.sawReload = false;
    state.reloads = undefined; // ctx.reloads at the last drawing
    state.queues ??= new Map(); // entry id -> its ChangeQueue (one request at a time per entry)
    if (!state.queues.has(entryId)) state.queues.set(entryId, newQueue(state, entryId));
    state.queue = state.queues.get(entryId);
  }
  return state;
}

// Follow the entry's reloads (ctx.status): the options change only through a save, and every save reloads a loaded
// entry, so after a reload the saved values may have changed elsewhere (another tab, the options dialog, an Ignore
// that created the ignore label) and the payload and the "Not loaded" list are read again. A new result without a
// reload reads nothing.
// The shell draws this page only while it is shown, so a reload that starts and ends on another page never shows
// here as "reloading". `ctx.reloads` (ws.js, SnapshotSource) counts the reloads the source saw on any page, plus each
// new subscription and reconnect (a reload may have passed unseen then): a count other than the one at the last
// drawing is a reload too. A count, not the result's rev, so that new results alone still read nothing.
export function followSource(ctx, state) {
  const reloading = ctx.status === "reloading";
  const reloads = ctx.reloads ?? null;
  if (reloading) state.sawReload = true;
  if (reloads !== null) {
    if (state.reloads !== undefined && reloads !== state.reloads) state.sawReload = true;
    state.reloads = reloads;
  }
  if (state.sawReload && !reloading && state.payload) {
    state.stale = true;
    state.othersStale = true;
    state.sawReload = false;
  }
}

// Read the payload again (one read at a time). A read that started before an answer with saved values is older
// than those values: it is dropped and the payload stays stale for the next read. A read that fails keeps the
// payload stale and remembers the error (`readError`), so the next change is not built from the old values.
export function refresh(state, gen = state.gen) {
  if (state.refreshing) return state.refreshing;
  const seq = state.seq;
  state.stale = false;
  state.readError = null;
  state.refreshing = Promise.resolve(state.callWS({ type: GET, entry_id: state.entryId })).then((payload) => {
    if (state.gen !== gen) return;
    if (state.seq === seq && payload) state.payload = payload;
    else state.stale = true;
  }, (error) => {
    if (state.gen !== gen) return;
    state.stale = true;
    state.readError = error?.code ? error : { code: "error", message: String(error?.message ?? error) };
  }).finally(() => {
    if (state.gen !== gen) return;
    state.refreshing = null;
    state.redraw?.();
  });
  return state.refreshing;
}

// An answer for this entry that belongs to an earlier visit of it (the user left the entry and picked it again while
// the save ran): the saved values may have changed, so a read sent before it is dropped and the next send reads
// first. A change that was not saved says so at its fields in this visit (or above them for a field the form does
// not show), as settle does, so the user never takes it as saved; a field this visit is saving again keeps "saving"
// and gets the answer of its own change, and a field holding a text typed in this visit and not sent yet keeps that
// text without an error (the old change's error is not about it).
function earlierVisit(state, item, result, error) {
  state.seq += 1;
  state.stale = true;
  if (error || !result?.ok) {
    const busy = new Set(state.items.flatMap((other) => other.keys));
    const free = (key) => !busy.has(key) && !Object.hasOwn(state.drafts, key);
    const keys = item.keys.filter(free);
    if (error) {
      for (const key of keys) {
        state.status[key] = { kind: "error", code: error.code, message: error.message };
        delete state.tried[key];
      }
    } else {
      const names = new Set([...(state.payload?.schema ?? []).map((field) => field.name), ...item.keys]);
      const refused = [];
      for (const [key, code] of Object.entries(result?.errors ?? {})) {
        if (!names.has(key)) state.baseError = code;
        else {
          refused.push(key);
          if (free(key)) state.status[key] = { kind: "error", code, server: true };
        }
      }
      for (const key of keys) {
        if (refused.includes(key)) continue;
        state.status[key] = refused.length
          ? { kind: "error", code: "blocked", field: refused[0], server: true }
          : { kind: "error", code: state.baseError ?? "invalid_format", server: true };
      }
    }
  }
  state.redraw?.();
}

// The one queue of an entry. Items carry the visit (`gen`) they were made in. A send uses the page's payload only
// while the page shows this entry, in the visit the item was made in, before and after the read, with a payload (an
// entry picked again may still be loading it); otherwise it reads the entry's saved values itself. An item of an
// earlier visit never waits for or fails with this visit's re-read: its change is sent on what its own read finds.
function newQueue(state, entryId) {
  const send = async (item) => {
    let values;
    const gen = state.entryId === entryId && state.payload && state.gen === item.gen ? state.gen : null;
    if (gen !== null && (state.stale || state.refreshing)) await refresh(state, gen);
    // Checked after the read: another entry may have been picked while it ran, and its payload is not this one's.
    if (gen !== null && state.gen === gen) {
      // The saved values could not be read again: never send a change built from the old ones (it could undo a
      // change made meanwhile in another tab or the options dialog). The item fails like a command error and can
      // be sent again; the next send reads first.
      if (state.readError) throw state.readError;
      values = state.payload?.values ?? {};
    } else {
      // Another entry or visit shows meanwhile: read this entry's saved values for its own change.
      values = (await state.callWS({ type: GET, entry_id: entryId }))?.values ?? {};
    }
    return state.callWS({ type: SET, entry_id: entryId, changes: itemChanges(values, item) });
  };
  return new ChangeQueue(send, (item, result, error) => {
    if (state.entryId !== entryId) return; // another entry meanwhile: it reads its own saved values
    if (state.gen !== item.gen) {
      earlierVisit(state, item, result, error);
      return;
    }
    settle(state, item, result, error);
    state.redraw?.();
  }, (item) => {
    // Handling the answer failed on the page: the item's fields say so, and the next send reads the saved values
    // again (the answer may have saved them).
    if (state.entryId !== entryId) return;
    if (state.gen !== item.gen) {
      earlierVisit(state, item, null, { code: "page" });
      return;
    }
    state.items = state.items.filter((other) => other !== item);
    state.stale = true;
    for (const key of item.keys) {
      state.status[key] = { kind: "error", code: "page" };
      delete state.tried[key];
    }
    state.redraw?.();
  });
}

// The answer to one item: the new values and "saved", or the errors per field. A refused field outside the item
// gets its error (shown above the section when it is in another one), and the item's own fields say why they were
// not saved. A refused command (busy, lost connection, Home Assistant's refusal) may be sent again with the same
// draft; a field the checks refused may not.
export function settle(state, item, result, error) {
  state.items = state.items.filter((other) => other !== item);
  if (error) {
    for (const key of item.keys) {
      state.status[key] = { kind: "error", code: error.code, message: error.message };
      delete state.tried[key];
    }
    return;
  }
  if (result?.values) {
    state.payload = { ...state.payload, values: result.values };
    state.seq += 1;
  }
  if (result?.ok) {
    // The whole form passed the checks and was saved: no field error from before stands any more (a refusal, a
    // failed command, a failure on the page); a refused text still in its field keeps its error.
    for (const [key, status] of Object.entries(state.status)) {
      if (status.kind === "error" && !Object.hasOwn(state.drafts, key)) delete state.status[key];
    }
    for (const key of item.keys) applySaved(state, item, key);
    return;
  }
  const names = new Set((state.payload?.schema ?? []).map((field) => field.name));
  for (const key of item.keys) delete state.status[key];
  const refused = [];
  for (const [key, code] of Object.entries(result?.errors ?? {})) {
    if (names.has(key)) {
      state.status[key] = { kind: "error", code, server: true };
      refused.push(key);
    } else {
      state.baseError = code;
    }
  }
  for (const key of item.keys) {
    if (state.status[key]) continue;
    state.status[key] = refused.length
      ? { kind: "error", code: "blocked", field: refused[0], server: true }
      : { kind: "error", code: state.baseError ?? "invalid_format", server: true };
  }
}

// What a saved answer does at one field of its item, from five facts: `later` (an item queued after it carries the
// field too), `laterText` (one of those sends a typed text of the field), `fromText` (this item sent the field's typed
// text), `typed` (the field holds a typed text now) and `same` (that text is the one this item sent). Returns whether
// the text and the "already tried" mark go (`clearDraft`, `clearTried`), the status (`keep`: the later item's
// "saving" stays; `saved`; `none`) and `keepTextError` (an error of the text still in the field stays instead).
//   later, the text is the one sent and no later item sends a text: the text goes, "saving" stays
//   later, otherwise: text, mark and "saving" stay (the last typed text is never lost)
//   nothing typed (also a text removed meanwhile): "saved"
//   the text is the one sent: the text goes, "saved"
//   this item sent a text, the field holds another one: the text stays unsaved, no status, the mark goes (the text
//     can be sent, also when edited back to the sent one); an error of that text stays
//   not sent from a text (a switch, a chip's ×), a text in the field: the text stays, "saved"; an error of it stays
export function savedField({ later, laterText, fromText, typed, same }) {
  const sent = fromText && typed && same && !laterText;
  if (later) return { clearDraft: sent, clearTried: sent, status: "keep", keepTextError: false };
  if (!typed) return { clearDraft: false, clearTried: true, status: "saved", keepTextError: false };
  if (sent) return { clearDraft: true, clearTried: true, status: "saved", keepTextError: false };
  if (fromText) return { clearDraft: false, clearTried: true, status: "none", keepTextError: true };
  return { clearDraft: false, clearTried: false, status: "saved", keepTextError: true };
}

function applySaved(state, item, key) {
  const later = state.items.filter((other) => other.keys.includes(key));
  const fromText = Object.hasOwn(item.sent ?? {}, key);
  const typed = Object.hasOwn(state.drafts, key);
  const outcome = savedField({
    later: later.length > 0,
    laterText: later.some((other) => Object.hasOwn(other.sent ?? {}, key)),
    fromText,
    typed,
    same: fromText && typed && state.drafts[key] === item.sent[key],
  });
  if (outcome.clearDraft) delete state.drafts[key];
  if (outcome.clearTried) delete state.tried[key];
  if (outcome.status === "keep" || (outcome.keepTextError && state.status[key]?.kind === "error")) return;
  if (outcome.status === "saved") state.status[key] = { kind: "saved" };
  else delete state.status[key];
}

// After a change by the user: redraw in a task of its own, so the focus move that caused it (Tab out of a field)
// ends first and the shell keeps the newly focused control focused.
function redrawSoon(state) {
  setTimeout(() => state.redraw?.(), 0);
}

// Queue an item (`ops`, `pair`, `sent`): "saving" shows next to its fields; "saved" stays only at the latest change.
// `sent` names the field whose typed text the item carries, with that text, so the answer clears only that text from
// the field (`change` always says it; without it, the text each field holds now counts as sent).
export function save(state, item) {
  const keys = item.pair ? [...PAIR] : [...new Set(item.ops.map((op) => op.key))];
  const sent = item.sent ?? Object.fromEntries(keys.filter((key) => Object.hasOwn(state.drafts, key))
    .map((key) => [key, state.drafts[key]]));
  const queued = { ...item, keys, sent, gen: state.gen };
  for (const [key, status] of Object.entries(state.status)) if (status.kind === "saved") delete state.status[key];
  state.baseError = null;
  for (const key of keys) state.status[key] = { kind: "saving" };
  state.items.push(queued);
  state.queue.push(queued);
  redrawSoon(state);
}

function pendingOps(state) {
  return state.items.flatMap((item) => item.ops);
}

// What the fields show: the saved values, then the items sent or waiting, then the held pair operations.
export function shownValues(state) {
  return applyOps(applyOps(state.payload?.values ?? {}, pendingOps(state)), state.held);
}

export function shownValue(state, key) {
  return shownValues(state)[key];
}

function same(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// A change from a control (`kind`: set, add, remove). The pair is held until both or neither are set and is not
// sent when it ends up as the fields already show it (saved plus what is on its way); every other field is saved
// unless the change leaves the shown value as it is. `text`: the typed text the value comes from (commitDraft).
export function change(state, key, value, kind = "set", text = undefined) {
  const op = { key, kind, value };
  if (PAIR.includes(key)) {
    const base = applyOps(state.payload?.values ?? {}, pendingOps(state));
    const held = [...state.held, op];
    const after = applyOps(base, held);
    for (const name of PAIR) if (state.status[name]?.kind === "error") delete state.status[name];
    if (pairMissing(after[PAIR[0]], after[PAIR[1]]) !== null) {
      state.held = held;
      redrawSoon(state);
      return;
    }
    state.held = [];
    if (PAIR.every((name) => same(pairValue(name, after[name]), pairValue(name, base[name])))) redrawSoon(state);
    else save(state, { ops: held, pair: true, sent: {} });
    return;
  }
  const before = shownValues(state);
  if (same(applyOp(before, op), before[key])) return;
  save(state, { ops: [op], pair: false, sent: text === undefined ? {} : { [key]: text } });
}

// --- Loading -----------------------------------------------------------------------------------------------------

// `ctx.timers` (tests): {setTimer(fn, ms) -> handle, clearTimer(handle)}.
const TIMERS = Object.freeze({
  setTimer: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle?.unref?.(); // Node (the tests) need not wait for it; browsers return a number
    return handle;
  },
  clearTimer: (handle) => clearTimeout(handle),
});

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
    state.callWS({ type: "frontend/get_translations", language: lang, category: "options", integration: ["haghs"] })
      .then((result) => {
        if (state.textsFor !== lang) return;
        state.texts = optionTexts(result?.resources);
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

// Whether the page drawn last is still on screen. The shell has no hook for leaving a page: it removes the page's node
// when another page (or none) shows, so a node that is no longer connected means Settings was left.
function shown(state) {
  return state.node?.isConnected !== false;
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

// A stored value that is not one of the choices shows as such and stays selected (the browser would show the first
// choice instead, and picking that one would send nothing). That extra option cannot be picked (disabled), and only
// a value of the list is ever sent: the stored value as text would be refused as a value of the wrong kind.
function selectControl(ctx, state, field, bad) {
  const key = field.name;
  const select = described(el("select", "input"), key, bad);
  const current = String(shownValue(state, key) ?? "");
  const choices = selectChoices(field.selector);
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
