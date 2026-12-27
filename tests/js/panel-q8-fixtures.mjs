// Shared scaffolding of the Q8 tests (not a test file itself): the action tests' tiny DOM with what the bulk parts
// touch (style, replaceChildren, replaceWith, prepend, a focus record), the page context of the Zombies and Excluded
// pages with bulk actions on, bulk previews that follow the schema Python validates its real previews against, and a
// fake subscription for `haghs/action/bulk`.
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { mock } from "node:test";

import { bulkHooks, resetBulkHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

// Node 18 has no global crypto in ES modules; the browser always has it (row-actions-bulk.js newRunId).
globalThis.crypto ??= webcrypto;
import { fakeDocument, settle } from "./actions-support.mjs";
import { validate } from "./schema.mjs";

const BaseNode = fakeDocument().createElement("div").constructor;
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const PREVIEW_SCHEMA = read("../fixtures/panel/schema/actions_bulk/preview.schema.json");

export const t = (key, values) => format(EN, key, values);

class Node extends BaseNode {
  constructor(tag, doc) {
    super(tag);
    this.style = {};
    this.doc = doc;
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  replaceChildren(...nodes) {
    for (const child of [...this.children]) this._detach(child);
    this._text = "";
    this.append(...nodes.filter(Boolean));
  }

  replaceWith(node) {
    const parent = this.parent;
    if (!parent) return;
    parent.insertBefore(node, this);
    parent._detach(this);
  }

  prepend(...nodes) {
    const first = this.children[0];
    for (const node of nodes) this.insertBefore(node, first);
  }

  querySelector(selector) {
    const key = /data-focus-key="([^"]+)"/.exec(selector)?.[1];
    return find(this, (node) => node.dataset?.focusKey === key)[0] ?? null;
  }

  focus() {
    this.doc.focused = this;
  }
}

// A fake document; `focused` is the node focus went to last.
export function q8Document() {
  const doc = { focused: null, body: null, documentElement: null };
  doc.createElement = (tag) => new Node(tag, doc);
  doc.createElementNS = (_ns, tag) => new Node(tag, doc);
  doc.createTextNode = (value) => Object.assign(new Node("#text", doc), { _text: String(value) });
  doc.body = doc.createElement("body");
  doc.documentElement = doc.createElement("html");
  return doc;
}

// Runs `run(doc)` (sync or async) with a fake document in place.
export async function withDom(run) {
  const saved = globalThis.document;
  const doc = q8Document();
  globalThis.document = doc;
  try {
    return await run(doc);
  } finally {
    globalThis.document = saved;
  }
}

// Depth first, into shadow roots.
export function find(root, test, found = []) {
  if (test(root)) found.push(root);
  if (root.shadowRoot) find(root.shadowRoot, test, found);
  for (const child of root.children ?? []) find(child, test, found);
  return found;
}

export const byClass = (root, name) => find(root, (node) => node.classList?.contains(name));
export const byTag = (root, tag) => find(root, (node) => node.tagName === tag.toUpperCase());
export const byFocus = (root, key) => find(root, (node) => node.dataset?.focusKey === key)[0] ?? null;

export function buttonOf(root, text) {
  const found = byTag(root, "button").find((node) => node.textContent === text);
  assert.ok(found, `no button "${text}"`);
  return found;
}

// The bulk module loaded (or, with `importer`, what it gives) before a page draws.
export async function loadBulk(importer = null) {
  resetBulkHooks();
  bulkHooks(null, importer);
  await settle();
}

const ALL_ON = {
  bulk: true, pause: true, resume: true, ignore_restart: true, count_restart: true, delete_device: true, delete_entity: true, disable: true, enable: true, ignore: true,
  install_update: true, recalculate: true, start_backup: true, unignore: true,
};

// A fixture snapshot with every action on (or `enabled` on top).
export function snapshotOf(name, enabled = {}) {
  const snapshot = read(`../fixtures/panel/${name}.json`);
  snapshot.actions_enabled = { ...ALL_ON, ...enabled };
  return snapshot;
}

// The ctx the shell gives a page (redraw counted).
export function pageCtx(snapshot, state = {}) {
  return {
    snapshot, state, texts: EN, t, redraw: mock.fn(), entry: { entry_id: "e1" },
    hass: { localize: mock.fn(() => ""), locale: { language: "en" }, config: { time_zone: "UTC" } },
    href: (page) => `/haghs/${page}`,
    link: (_icon, href, label) => Object.assign(document.createElement("a"), { href, _text: label ?? "" }),
    moreInfo: (_icon, entityId, label) => Object.assign(document.createElement("a"), { href: entityId, _text: label ?? "" }),
    call: mock.fn(), refresh: mock.fn(),
  };
}

// The element hash the preview gives an entity (any 64 hex digits: the panel only passes it back).
export const expectedOf = (entityId) => createHash("sha256").update(entityId).digest("hex");

// One eligible row of a preview.
export function eligible(entityId, fields = {}) {
  return {
    entity_id: entityId, name: entityId, integration: "zha", area_name: null, reason: "unavailable", since: null,
    action: "disable", label_id: null, expected: expectedOf(entityId), would_count: null, reload_after_s: null,
    config_entry_id: null, ...fields,
  };
}

// A preview as `haghs/action/bulk_preview` answers (checked against the shared JSON Schema).
export function bulkPreview(action, fields = {}) {
  const value = {
    format: "haghs-bulk-preview/1", action, limit: action === "delete_entity" ? 25 : 100,
    confirm: action === "delete_entity" ? "delete" : true, eligible: [], skipped: [], gain: null, label: null,
    labels: [], would_count: null, reload_integrations: 0, restart_needed: false, delete: null, undo_of_bulk: null,
    adds_ignore_label: false,
    ...fields,
  };
  // The subset validator has no `pattern` and `minimum`: those are checked here.
  const errors = validate(PREVIEW_SCHEMA, value)
    .filter((error) => !/unsupported schema keyword (pattern|minimum)$/.test(error));
  assert.deepEqual(errors, []);
  for (const row of value.eligible) assert.match(row.expected, /^[0-9a-f]{64}$/);
  assert.ok(value.reload_integrations >= 0);
  return value;
}

// A subscription the test drives: `messages` it got, `emit(event)`, `unsubscribed` once the panel unsubscribed.
export function fakeSubscription() {
  const feed = { messages: [], listener: null, unsubscribed: 0 };
  feed.subscribe = async (message, onEvent) => {
    feed.messages.push(message);
    feed.listener = onEvent;
    return async () => {
      feed.unsubscribed += 1;
    };
  };
  feed.emit = (event) => feed.listener(event);
  return feed;
}

// The open bulk dialog's shadow root, or null.
export function openDialogRoot(doc) {
  const host = doc.body.children.find((node) => node.className === "haghs-bulk-dialog");
  return host?.shadowRoot ?? null;
}
