// Shared scaffolding of the panel-q2 tests (not a test file itself): the fake DOM of actions-support.mjs with what
// the irreversible dialogs and the (i) notes touch, a hook ctx that answers from a table, the zombie row, the delete
// and install previews, an entity feed for the install progress and timers fired by hand.
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { fakeDocument } from "./actions-support.mjs";

export const HOVER_QUERY = "(hover: hover) and (pointer: fine)";

// The panel's English text for a key, as the hooks write it.
export const text = (key, values) => P7.tr({ texts: EN }, key, values);

// A zombie row of the snapshot that HA lets delete (entity and device).
const ZOMBIE = Object.freeze({
  entity_id: "switch.old_plug", name: "Old plug", integration: "zha", device_id: "d1", device_name: "Old plug",
  removable: true, removable_reason: null, device_removable: true, reason: "not_provided", since: null,
});

export const zombie = (overrides = {}) => ({ ...ZOMBIE, ...overrides });

// actions-support's fake document plus: style, firstChild, childNodes and replaceChildren on every element, text nodes,
// document listeners (recorded in `listeners`), matchMedia (`hover`, or a function of its own) and Home Assistant's
// root element, which records the events it gets in `events` (hass-more-info opens HA's entity settings).
export function richDocument({ hover = false, matchMedia = null } = {}) {
  const doc = fakeDocument();
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const node = Object.assign(create(tag), { style: {} });
    Object.defineProperty(node, "firstChild", { get: () => node.children[0] ?? null });
    // The shell draws with dom.js patchChildren (Q7), which reads childNodes.
    Object.defineProperty(node, "childNodes", { get: () => node.children });
    node.replaceChildren = (...nodes) => {
      for (const child of [...node.children]) node._detach(child);
      node._text = "";
      node.append(...nodes);
    };
    return node;
  };
  doc.createTextNode = (value) => Object.assign(create("#text"), { _text: String(value) });
  doc.events = [];
  doc.listeners = {};
  doc.addEventListener = (type, listener) => (doc.listeners[type] ??= new Set()).add(listener);
  doc.removeEventListener = (type, listener) => doc.listeners[type]?.delete(listener);
  doc.querySelector = () => ({ dispatchEvent: (event) => doc.events.push(event) });
  doc.defaultView = { matchMedia: matchMedia ?? ((query) => ({ matches: hover && query === HOVER_QUERY })) };
  return doc;
}

class FakeCustomEvent {
  constructor(type, init) {
    this.type = type;
    this.detail = init?.detail;
  }
}

// Runs `run(doc)` with a rich fake document (and CustomEvent) in place; `options` as richDocument, or left out.
export async function withDocument(options, run) {
  const [settings, body] = typeof options === "function" ? [{}, options] : [options, run];
  const saved = { document: globalThis.document, CustomEvent: globalThis.CustomEvent };
  const doc = richDocument(settings);
  Object.assign(globalThis, { document: doc, CustomEvent: FakeCustomEvent });
  try {
    return await body(doc);
  } finally {
    Object.assign(globalThis, saved);
  }
}

// A hook ctx whose `call` answers from a table, "<type> <confirm>" -> result ({error} rejects); `refreshed` counts
// the refreshes. `actions` is the snapshot's actions_enabled; `extra` overrides any field.
export function answerContext(answers, actions, extra = {}) {
  const ctx = {
    calls: [],
    refreshed: 0,
    t: text,
    snapshot: { actions_enabled: actions },
    hass: { themes: { darkMode: false } },
  };
  ctx.refresh = () => {
    ctx.refreshed += 1;
  };
  ctx.call = async (type, params) => {
    ctx.calls.push({ type, params });
    const answer = answers[`${type} ${params.confirm ?? "none"}`];
    if (answer?.error) throw answer.error;
    return answer;
  };
  return Object.assign(ctx, extra);
}

// The delete preview of the zombie above, as the server answers without the confirmation.
export function deletePreview() {
  return {
    action: "delete_entity", expected: "abc", unlinked: [],
    items: [{ kind: "entity", entity_id: "switch.old_plug", zombie: true, reason: "not_provided", since: null }],
  };
}

export const CORE_UPDATE = {
  entity_id: "update.home_assistant_core_update", title: "Home Assistant Core", latest: "2026.12.1",
};

// An install preview (the Core update unless `fields` say otherwise).
export function updatePreview(fields = {}) {
  return {
    action: "install_update", target: CORE_UPDATE.entity_id, title: CORE_UPDATE.title, installed: "2026.12.0",
    latest: "2026.12.1", core: true, installable: true, supports_backup: false, supports_progress: false,
    has_release_notes: false, confirm: "core", backup: false, ...fields,
  };
}

// Home Assistant's `subscribe_entities` by hand: `send(message)` passes a message, `unsubscribed` counts the stops.
export function entityFeed() {
  const feed = { callback: null, unsubscribed: 0 };
  feed.connection = {
    subscribeMessage: (callback) => {
      feed.callback = callback;
      return Promise.resolve(() => {
        feed.unsubscribed += 1;
      });
    },
  };
  feed.send = (message) => feed.callback(message);
  return feed;
}

// setTimer / clearTimer for the install follower, fired by the test.
export function manualTimers() {
  const pending = new Map();
  let last = 0;
  const setTimer = (fn, ms) => {
    last += 1;
    pending.set(last, { fn, ms });
    return last;
  };
  const clearTimer = (id) => pending.delete(id);
  const fire = () => {
    const due = [...pending.values()];
    pending.clear();
    due.forEach(({ fn }) => fn());
  };
  return { pending, setTimer, clearTimer, fire };
}
