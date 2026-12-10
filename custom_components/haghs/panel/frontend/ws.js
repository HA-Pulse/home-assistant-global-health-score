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
  "unauthorized",
]);
// Codes whose message comes from Home Assistant and is shown next to the panel's own text.
export const HA_MESSAGE_CODES = Object.freeze(["not_removable", "ha_refused"]);

export function toError(error) {
  const code = ERROR_CODES.includes(error?.code) ? error.code : "error";
  const message = typeof error?.message === "string" && HA_MESSAGE_CODES.includes(code) ? error.message : null;
  return { code, message };
}

// status: "idle" (no entry), "loading" (no snapshot yet), "ok", "reloading" (the entry reloads; the last snapshot
// stays), "error" (`error` says why; a snapshot read before stays). `offline` while the connection is lost.
export class SnapshotSource {
  constructor(onChange = () => {}) {
    this._onChange = onChange;
    this._hass = null;
    this._connection = null;
    this._entryId = null;
    this._generation = 0;
    this._unsubscribe = null;
    this._reading = false;
    this._again = false;
    this._offlineListeners = null;
    this.state = { status: "idle", snapshot: null, error: null, offline: false };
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
    this._set({ status: "loading", snapshot: null, error: null, offline: false });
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
        if (generation === this._generation) this._unsubscribe = unsubscribe;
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
    this._reading = false;
    this._again = false;
  }

  // Read the snapshot now (after an action, or the "try again" button).
  refresh() {
    if (this._entryId) void this._read(this._generation);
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
    const up = () => this._set({ offline: false }); // the re-subscription brings the current rev
    connection.addEventListener("disconnected", down);
    connection.addEventListener("ready", up);
    this._offlineListeners = [connection, down, up];
  }

  _onEvent(generation, event) {
    if (generation !== this._generation) return;
    if (event?.rev === null || event?.rev === undefined) {
      this._set({ status: this.state.snapshot ? "reloading" : "loading", error: null });
      return;
    }
    void this._read(generation);
  }

  async _read(generation) {
    if (this._reading) {
      this._again = true; // one more read after the running one, never two at a time
      return;
    }
    this._reading = true;
    try {
      const snapshot = await this._hass.callWS({ type: SNAPSHOT, entry_id: this._entryId });
      if (generation === this._generation) this._set({ status: "ok", snapshot, error: null });
    } catch (error) {
      if (generation !== this._generation) return;
      const found = toError(error);
      // Read while the entry reloads: keep the last snapshot, the next rev brings the new one.
      if (found.code === "not_loaded" && this.state.status === "reloading") return;
      this._set({ status: "error", error: found });
    } finally {
      if (generation === this._generation) {
        this._reading = false;
        if (this._again) {
          this._again = false;
          void this._read(generation);
        }
      }
    }
  }

  _set(changes) {
    this.state = { ...this.state, ...changes };
    this._onChange(this.state);
  }
}
