// The settings without a page: sections, fields, choices, the queue of changes and what a change does to the values.
// Pure functions, no DOM.
import { toError } from "../ws.js";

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

// The choices of a select field: plain strings (with the words the setup has for them, `optionTexts`) or {value, label}.
export function selectChoices(selector, texts) {
  const words = texts?.choices?.[selector?.select?.translation_key] ?? {};
  return (selector?.select?.options ?? []).map((option) => (typeof option === "object" && option !== null
    ? { value: String(option.value), label: String(option.label ?? option.value) }
    : { value: String(option), label: words[option] ?? String(option) }));
}

// The options and selector translations of `frontend/get_translations` as {labels, descriptions, errors, choices}.
export function optionTexts(resources) {
  const texts = { labels: {}, descriptions: {}, errors: {}, choices: {} };
  const parts = [["step.init.data.", "labels"], ["step.init.data_description.", "descriptions"], ["error.", "errors"]];
  for (const [key, value] of Object.entries(resources ?? {})) {
    if (typeof value !== "string") continue;
    const [, field, choice] = key.match(/^component\.haghs\.selector\.([^.]+)\.options\.([^.]+)$/) ?? [];
    if (field) (texts.choices[field] ??= {})[choice] = value;
    if (!key.startsWith(PREFIX)) continue;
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
export const TRANSIENT = new Set(["setup_in_progress", "unload_in_progress"]);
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

export function pairValue(key, value) {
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
