// HAGHS panel data: the snapshot of one entry over Home Assistant's WebSocket. It subscribes to
// `haghs/panel/subscribe` and reads `haghs/panel/snapshot` again after every event (one read per cycle, only while
// the page is open). `{rev: null}` means the entry is reloading: the last snapshot stays on screen. Home Assistant's
// connection re-subscribes by itself after a reconnect; the server then sends the current rev and the page reads
// again. No DOM here, so `node --test` covers it with a fake connection.

export const SUBSCRIBE = "haghs/panel/subscribe";
export const SNAPSHOT = "haghs/panel/snapshot";

// The fixed error codes of SPEC D.2 and HA's own `unauthorized` (a non-admin; tests/fixtures/panel/errors-all-codes);
// anything else (a lost connection, an unknown command) shows as "error".
export const ERROR_CODES = Object.freeze([
  "not_found", "not_loaded", "incomplete", "invalid_format", "confirm_required", "not_a_zombie", "not_excluded",
  "not_removable", "device_disabled", "no_ignore_label", "changed", "rate_limited", "busy", "ha_refused", "error",
  "unauthorized", "log_unreadable",
]);
// Codes whose message comes from Home Assistant and is shown next to the panel's own text.
export const HA_MESSAGE_CODES = Object.freeze(["not_removable", "ha_refused"]);

export function toError(error) {
  const code = ERROR_CODES.includes(error?.code) ? error.code : "error";
  const message = typeof error?.message === "string" && HA_MESSAGE_CODES.includes(code) ? error.message : null;
  return { code, message };
}

// How long a dialog waits for the snapshot read after its action before it says so and can be closed.
export const REFRESH_TIMEOUT_MS = 15_000;
// What `awaitRefresh` resolves with when that time ran out (the read goes on and updates the page when it ends).
export const REFRESH_TIMED_OUT = Object.freeze({ code: "timeout", message: null });

// After an action: read the snapshot and wait for it, so a dialog or a row button never races the new result.
// Resolves with null, or with the error (`{code, message}`) when the read failed: `ctx.refresh()` resolves with it
// (SnapshotSource.refresh) or throws it. With `timeoutMs`, at most that long: then REFRESH_TIMED_OUT. Never rejects.
export async function awaitRefresh(ctx, timeoutMs = null) {
  const read = (async () => {
    try {
      const failed = await ctx?.refresh?.();
      return typeof failed?.code === "string" ? failed : null;
    } catch (error) {
      return toError(error);
    }
  })();
  if (timeoutMs === null) return read;
  let timer = null;
  const expired = new Promise((resolve) => {
    timer = setTimeout(() => resolve(REFRESH_TIMED_OUT), timeoutMs);
  });
  try {
    return await Promise.race([read, expired]);
  } finally {
    clearTimeout(timer);
  }
}

// The limit a dialog uses: REFRESH_TIMEOUT_MS, or `ctx.refreshTimeoutMs` where the caller sets one (the tests).
export function refreshTimeout(ctx) {
  return typeof ctx?.refreshTimeoutMs === "number" ? ctx.refreshTimeoutMs : REFRESH_TIMEOUT_MS;
}

// An action's error banner (`{error, rev}`, rev = the snapshot's rev when it failed) holds only while the page
// shows that snapshot: a newer result clears it.
export function keepActionError(actionError, snapshot) {
  if (!actionError) return null;
  return (snapshot?.rev ?? null) === actionError.rev ? actionError : null;
}

// What a running recalculation (the rev it started from) and a failed action keep after the source changed: a
// newer snapshot rev ends both, and so does a reload (`{rev: null}`): the new coordinator counts its revs from 1
// again, so an old number could match a new result by chance.
export function settleActions({ recalculating, actionError }, state) {
  if (state?.status === "reloading") return { recalculating: null, actionError: null };
  const rev = state?.snapshot?.rev ?? null;
  return {
    recalculating: recalculating !== null && rev === recalculating ? recalculating : null,
    actionError: keepActionError(actionError, state?.snapshot),
  };
}

// How long `{rev: null}` may last before the page says the entry is not loaded (the shell holds an entry that left
// its list through a reload just as long): a reload is back within seconds, an entry in setup retry or whose
// reload failed stays away, and the page must not show "Loading…" for it forever (P3 must item, #278 review).
export const NOT_LOADED_AFTER_MS = 60_000;

// status: "idle" (no entry), "loading" (no snapshot yet), "ok", "reloading" (the entry reloads; the last snapshot
// stays), "error" (`error` says why; a snapshot read before stays). `offline` while the connection is lost.
// `reloads` only grows: one for each reload event (`{rev: null}`), each new subscription and each reconnect (a reload
// may have passed unseen meanwhile). The shell draws only the page shown; a page that must know of a reload that
// passed while another page was shown compares it (Settings, followSource).
// `timers` (tests): {set(fn, ms) -> handle, clear(handle)} for the not-loaded timeout.
export class SnapshotSource {
  constructor(onChange = () => {}, timers = null) {
    this._timers = timers ?? {
      set: (fn, ms) => {
        const handle = setTimeout(fn, ms);
        handle?.unref?.(); // Node (the tests) need not wait for it; browsers return a number
        return handle;
      },
      clear: (handle) => clearTimeout(handle),
    };
    this._notLoadedTimer = null;
    this._onChange = onChange;
    this._hass = null;
    this._connection = null;
    this._entryId = null;
    this._generation = 0;
    this._unsubscribe = null;
    this._subscribed = false; // the server accepted the subscription (Retry subscribes again until it does)
    this._eventRev = undefined; // the rev of the latest event; null while the entry reloads
    this._reading = false;
    this._again = false;
    this._againWaiting = null; // {promise, resolve} of the callers waiting for that one more read
    this._offlineListeners = null;
    this.state = { status: "idle", snapshot: null, error: null, offline: false, reloads: 0 };
  }

  // Follow `hass` (a new object on every state change) and the entry; a new entry or connection subscribes anew.
  connect(hass, entryId) {
    this._hass = hass;
    const connection = hass?.connection ?? null;
    if (entryId === this._entryId && connection === this._connection) return;
    this.close();
    this._entryId = entryId ?? null;
    this._connection = connection;
    if (!this._entryId || !connection) {
      this._set({ status: "idle", snapshot: null, error: null, offline: false });
      return;
    }
    this._set({ status: "loading", snapshot: null, error: null, offline: false, reloads: this.state.reloads + 1 });
    this._watchConnection(connection);
    const generation = this._generation;
    let subscribed;
    try {
      subscribed = connection.subscribeMessage(
        (event) => this._onEvent(generation, event),
        { type: SUBSCRIBE, entry_id: this._entryId },
        { resubscribe: true },
      );
    } catch (error) {
      subscribed = Promise.reject(error);
    }
    Promise.resolve(subscribed).then(
      (unsubscribe) => {
        if (generation === this._generation) {
          this._unsubscribe = unsubscribe;
          this._subscribed = true;
        }
        else void Promise.resolve(unsubscribe?.()).catch(() => {}); // the page moved on meanwhile
      },
      (error) => {
        if (generation === this._generation) this._set({ status: "error", error: toError(error) });
      },
    );
  }

  close() {
    this._generation += 1;
    const unsubscribe = this._unsubscribe;
    this._unsubscribe = null;
    if (unsubscribe) void Promise.resolve().then(unsubscribe).catch(() => {}); // a closed connection is fine
    if (this._offlineListeners) {
      const [connection, down, up] = this._offlineListeners;
      connection.removeEventListener?.("disconnected", down);
      connection.removeEventListener?.("ready", up);
      this._offlineListeners = null;
    }
    this._entryId = null;
    this._connection = null;
    this._subscribed = false;
    this._eventRev = undefined;
    this._reading = false;
    this._again = false;
    this._againWaiting?.resolve(null); // the page moved on: nobody waits for that read any more
    this._againWaiting = null;
    this._stopNotLoaded();
  }

  // `{rev: null}` (or a not_loaded read after it) starts the timeout once; a real rev or another entry stops it.
  // Only a page without any snapshot turns into the error; one with a snapshot keeps it as "reloading" (the shell's
  // own reload hold decides when to move on).
  _startNotLoaded(generation) {
    if (this._notLoadedTimer !== null) return;
    this._notLoadedTimer = this._timers.set(() => {
      this._notLoadedTimer = null;
      if (generation !== this._generation || this._eventRev !== null || this.state.snapshot) return;
      this._set({ status: "error", error: { code: "not_loaded", message: null } });
    }, NOT_LOADED_AFTER_MS);
  }

  _stopNotLoaded() {
    if (this._notLoadedTimer === null) return;
    this._timers.clear(this._notLoadedTimer);
    this._notLoadedTimer = null;
  }

  // Read the snapshot now (after an action). Resolves once a read that started after this call has ended: with null,
  // or with the error (`{code, message}`) when that read failed (the page shows it as before; `not_loaded` while the
  // entry reloads shows no error, but brought no snapshot either). Never rejects.
  refresh() {
    if (!this._entryId) return Promise.resolve(null);
    return this._read(this._generation);
  }

  // The "try again" button: without an accepted subscription (it was refused or failed) subscribe again for the
  // same entry, which reads at its first event; with one, read again.
  retry() {
    if (!this._entryId) return;
    if (this._subscribed) {
      void this.refresh(); // never rejects (see refresh)
      return;
    }
    const hass = this._hass;
    const entryId = this._entryId;
    this.close();
    this.connect(hass, entryId);
  }

  // A command of this entry (`entry_id` added); rejects with `{code, message}` as toError gives it.
  async call(type, params = {}) {
    if (!this._hass || !this._entryId) throw toError({ code: "not_found" });
    try {
      return await this._hass.callWS({ type, entry_id: this._entryId, ...params });
    } catch (error) {
      throw toError(error);
    }
  }

  _watchConnection(connection) {
    if (typeof connection.addEventListener !== "function") return;
    const down = () => this._set({ offline: true });
    // The re-subscription brings the current rev; a reload while offline sent no `{rev: null}` here.
    const up = () => this._set({ offline: false, reloads: this.state.reloads + 1 });
    connection.addEventListener("disconnected", down);
    connection.addEventListener("ready", up);
    this._offlineListeners = [connection, down, up];
  }

  _onEvent(generation, event) {
    if (generation !== this._generation) return;
    this._eventRev = event?.rev ?? null;
    if (this._eventRev === null) {
      const status = this.state.snapshot ? "reloading" : "loading";
      this._set({ status, error: null, reloads: this.state.reloads + 1 });
      this._startNotLoaded(generation);
      return;
    }
    this._stopNotLoaded();
    void this._read(generation);
  }

  // Resolves with null, or with the error of a failed read. A call while a read runs waits for the one more read
  // after it (a read that started before the call may answer from an older result).
  async _read(generation) {
    if (this._reading) {
      this._again = true; // one more read after the running one, never two at a time
      if (!this._againWaiting) {
        let resolve;
        const promise = new Promise((done) => {
          resolve = done;
        });
        this._againWaiting = { promise, resolve };
      }
      return this._againWaiting.promise;
    }
    this._reading = true;
    let failed = null;
    try {
      const snapshot = await this._hass.callWS({ type: SNAPSHOT, entry_id: this._entryId });
      // A read that started before a `{rev: null}` answers from the old result: the entry still reloads.
      if (generation === this._generation) {
        this._set({ status: this._eventRev === null ? "reloading" : "ok", snapshot, error: null });
      }
    } catch (error) {
      if (generation !== this._generation) return null;
      const found = toError(error);
      // Read while the entry reloads (the latest event was `{rev: null}`): no error, the last snapshot (if any)
      // stays and the next rev brings the new one. Also on first open, before any snapshot.
      if (found.code === "not_loaded" && this._eventRev === null) {
        this._set({ status: "reloading", error: null });
        this._startNotLoaded(generation); // after Retry too: a lasting not-loaded state says so again
        // No error on the page, but no new snapshot either: a refresh that waits for this read did not get one.
        return found;
      }
      this._set({ status: "error", error: found });
      failed = found;
    } finally {
      if (generation === this._generation) {
        this._reading = false;
        if (this._again) {
          this._again = false;
          const waiting = this._againWaiting;
          this._againWaiting = null;
          const next = this._read(generation);
          if (waiting) void next.then(waiting.resolve);
        }
      }
    }
    return failed;
  }

  _set(changes) {
    this.state = { ...this.state, ...changes };
    this._onChange(this.state);
  }
}
