// What the settings page holds while it is open: the values, what is on its way to Home Assistant and how it came
// back.
import {
  ChangeQueue, GET, PAIR, SET, applyOp, applyOps, itemChanges, pairMissing, pairValue,
} from "./settings-model.js";

// How long "Saved" stays next to a field.
export const SAVED_MS = 4_000;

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
export function redrawSoon(state) {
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

export function same(a, b) {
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

// Whether the page drawn last is still on screen. The shell has no hook for leaving a page: it removes the page's node
// when another page (or none) shows, so a node that is no longer connected means Settings was left.
export function shown(state) {
  return state.node?.isConnected !== false;
}
