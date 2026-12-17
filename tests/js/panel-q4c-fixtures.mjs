// Shared scaffolding of the Q4c tests (not a test file itself): the snapshot parts behind the list pages (repairs,
// counted updates, dead and empty devices) in the shape Python sends (checked against the snapshot schema), the
// page context with Back and the link's history state, and the P7 module loaded through the row hooks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { BACK_STATE } from "../../custom_components/haghs/panel/frontend/router.js";
import { pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";
import { settle } from "./actions-support.mjs";
import { validate } from "./schema.mjs";

export { P7 };

const SNAPSHOT_SCHEMA = JSON.parse(readFileSync(new URL("../fixtures/panel/schema/snapshot.schema.json", import.meta.url)));

export const REPAIRS = Object.freeze({
  total: 3,
  truncated: false,
  items: [
    { domain: "hue", issue_id: "bridge_offline", translation_key: "bridge_offline",
      translation_placeholders: { name: "Living room" }, severity: "critical" },
    { domain: "zha", issue_id: "old_firmware/1", translation_key: null, translation_placeholders: {}, severity: "error" },
    { domain: "met", issue_id: "gone", translation_key: null, translation_placeholders: {}, severity: null },
  ],
});

export const DEVICES = Object.freeze({
  dead: { total: 2, truncated: false, items: [
    { device_id: "dev_plug", name: "Smart Plug", area_id: "kitchen", area_name: "Kitchen" },
    { device_id: "dev_lamp", name: "Desk Lamp", area_id: null, area_name: null },
  ] },
  empty: { total: 1, truncated: false, items: [
    { device_id: "dev_bridge", name: "Old Bridge", area_id: null, area_name: null },
  ] },
});

export function update(entityId, fields = {}) {
  return {
    entity_id: entityId, title: entityId.split(".")[1].replaceAll("_", " "), installed: "1.0", latest: "1.1",
    counted: true, counts_from: null, core: false, installable: true, supports_backup: true, supports_progress: true,
    release_url: null, has_release_notes: false, ...fields,
  };
}

// The sample fixture with the Q4c parts set (and validated against the snapshot schema, so the tests draw what
// Python may send).
export function q4cSnapshot({ repairs = REPAIRS, devices = DEVICES, updates = null, enabled = {} } = {}) {
  const snapshot = snapshotOf("snapshot-sample", enabled);
  snapshot.repairs = structuredClone(repairs);
  snapshot.devices = structuredClone(devices);
  if (updates) snapshot.updates = structuredClone(updates);
  assert.deepEqual(validate(SNAPSHOT_SCHEMA, snapshot), []);
  return snapshot;
}

// The ctx the shell gives a page: Back, the entry's search, links that keep their history state (`back` on the link
// node: the page the list was opened from, BACK_STATE of router.js).
export function listCtx(snapshot, { state = {}, states = {}, callWS = null } = {}) {
  const ctx = pageCtx(snapshot, state);
  ctx.search = "?entry=e1";
  ctx.href = (page) => (page === "overview" ? "/haghs?entry=e1" : "/haghs/" + page + "?entry=e1");
  ctx.back = { href: "/haghs?entry=e1", follow: mock.fn() };
  ctx.link = (className, href, label, historyState = null) => {
    const node = document.createElement("a");
    node.className = className ?? "";
    node.href = href;
    node._text = label ?? "";
    node.back = historyState?.[BACK_STATE] ?? null;
    return node;
  };
  ctx.hass.states = states;
  if (callWS) ctx.hass.callWS = callWS;
  return ctx;
}

// P7's module (or `module`) as the irreversible row hook, the reversible one missing.
export async function loadP7(module = P7) {
  resetRowHooks();
  rowHooks(null, { reversible: async () => null, irreversible: async () => module });
  await settle();
}

// The Q8 test document, with the `style.setProperty` and `lastChild` the overview's cards use.
export async function withPageDom(run) {
  return withDom(async (doc) => {
    for (const name of ["createElement", "createElementNS"]) {
      const create = doc[name];
      doc[name] = (...args) => {
        const node = create(...args);
        node.style.setProperty = (key, value) => {
          node.style[key] = value;
        };
        Object.defineProperty(node, "lastChild", { get: () => node.children.at(-1) ?? null });
        return node;
      };
    }
    return run(doc);
  });
}
