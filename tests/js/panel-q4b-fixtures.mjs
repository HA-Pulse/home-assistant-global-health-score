// Shared helpers of the Q4b (#290) tests: zombie rows and groups as Python sends them, a localStorage stand-in, and
// the Zombies page drawn with the bulk module ready.
import assert from "node:assert/strict";

import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { bulkHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { settle } from "./actions-support.mjs";
import { loadBulk, pageCtx, withDom } from "./panel-q8-fixtures.mjs";

export function zombie(entityId, name, since, fields = {}) {
  return {
    entity_id: entityId, name, domain: entityId.split(".")[0], integration: "zha", device_id: null, device_name: null,
    area_id: null, area_name: null, reason: "unavailable", since, removable: false, removable_reason: null,
    device_removable: false, ...fields,
  };
}

export function group(key, count, name = key) {
  return { key, name, count, gain: 1, blocked_by: null, blockers: [] };
}

export function installStorage(storage) {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => storage });
}

export function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const calls = [];
  return {
    data, calls,
    getItem(key) {
      calls.push(["get", key]);
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      calls.push(["set", key, value]);
      data.set(key, String(value));
    },
  };
}

// The bulk module, loaded and settled. Imported here first, because on a slow machine its first import takes longer than
// any number of settles.
export async function bulkReady() {
  await import("../../custom_components/haghs/panel/frontend/row-actions-bulk.js");
  await loadBulk();
  for (let round = 0; round < 50 && !bulkHooks(null); round += 1) await settle();
  assert.ok(bulkHooks(null), "the bulk module is loaded");
}

export async function draw(snapshot, state) {
  const ctx = pageCtx(snapshot, state);
  const page = await withDom(() => renderZombies(ctx));
  return { ctx, page };
}
