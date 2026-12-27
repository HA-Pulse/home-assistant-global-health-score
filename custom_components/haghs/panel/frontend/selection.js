// HAGHS panel, Q8: the selection of the Zombies and Excluded pages (several rows, one bulk action). Pure functions,
// no DOM, so `node --test` covers them. What you act on is what you see: the selection is always a part of the
// filtered rows (`zombieView(...).matching`, `excludedView(...).matching`, in display order), "Select all" takes those
// rows up to the run limit, and a filter, a search or a new snapshot drops selected rows that no longer match.
import { BUTTON_UNDO } from "./excluded-model.js";

// Elements per run (the server's limits, `actions_bulk.LIMIT` and `DELETE_LIMIT`).
export const BULK_LIMIT = 100;
export const DELETE_LIMIT = 25;
// The bulk actions each page offers, in the bar's order; each needs `actions_enabled.bulk` and its single action.
const PAGE_ACTIONS = {
  zombies: [
    { action: "ignore", needs: ["ignore"] },
    { action: "disable", needs: ["disable"] },
    { action: "delete_entity", needs: ["delete_entity"] },
  ],
  excluded: [{ action: "undo", needs: ["unignore", "enable"], any: true }],
};

// The bulk actions offered on a page: none without `actions_enabled.bulk` (no bar, no Select button).
export function offeredActions(snapshot, page) {
  const enabled = snapshot?.actions_enabled ?? {};
  if (enabled.bulk !== true) return [];
  return (PAGE_ACTIONS[page] ?? [])
    .filter((entry) => (entry.any ? entry.needs.some((key) => enabled[key] === true)
      : entry.needs.every((key) => enabled[key] === true)))
    .map((entry) => entry.action);
}

export function limitOf(action) {
  return action === "delete_entity" ? DELETE_LIMIT : BULK_LIMIT;
}

// A zombie row is always selectable; an Excluded row only with a button undo of exactly one entity (SPEC §14
// decision 3: labels on a device or area, patterns, disabled devices and entries keep their link, no checkbox).
export function selectable(page, row) {
  if (!row?.entity_id) return false;
  if (page === "zombies") return true;
  return (row.entity_ids?.length ?? 1) === 1 && BUTTON_UNDO.has(row.undo?.kind);
}

// The keys of the selectable filtered rows, in display order.
export function matchingKeys(page, rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => selectable(page, row)).map((row) => row.entity_id);
}

// A fresh selection: off, nothing selected.
export function createSelection() {
  return { on: false, ids: new Set(), anchor: null, query: null };
}

export function setMode(selection, on) {
  selection.on = Boolean(on);
  selection.ids = new Set();
  selection.anchor = null;
}

// Toggle one row; within the limit only (a row beyond it stays unselected). Returns whether it is selected now.
export function toggle(selection, key, limit = BULK_LIMIT) {
  if (selection.ids.has(key)) {
    selection.ids.delete(key);
  } else if (selection.ids.size < limit) {
    selection.ids.add(key);
  }
  selection.anchor = key;
  return selection.ids.has(key);
}

// "Select all filtered": the first `limit` matching keys in display order. {ids, total, capped}.
export function selectFiltered(keys, limit = BULK_LIMIT) {
  const list = Array.isArray(keys) ? keys : [];
  return { ids: list.slice(0, limit), total: list.length, capped: list.length > limit };
}

// Select all filtered rows (the bar's checkbox): none selected or some -> the first `limit`; all -> none.
export function toggleAll(selection, keys, limit = BULK_LIMIT) {
  const found = selectFiltered(keys, limit);
  const state = groupState(selection, found.ids);
  selection.ids = state === "all" ? new Set() : new Set(found.ids);
  return found;
}

// Drop every selected key that is no longer among the matching ones; returns how many went.
export function prune(selection, keys) {
  const keep = new Set(keys);
  let removed = 0;
  for (const key of [...selection.ids]) {
    if (!keep.has(key)) {
      selection.ids.delete(key);
      removed += 1;
    }
  }
  return removed;
}

// "all", "some" or "none" of `keys` are selected (a group's or the bar's tri-state checkbox).
export function groupState(selection, keys) {
  const list = Array.isArray(keys) ? keys : [];
  const count = list.filter((key) => selection.ids.has(key)).length;
  if (count === 0 || list.length === 0) return "none";
  return count === list.length ? "all" : "some";
}

// A group's checkbox: all of it selected -> none of it; otherwise all of it, as far as the limit allows.
export function toggleGroup(selection, keys, limit = BULK_LIMIT) {
  if (groupState(selection, keys) === "all") {
    for (const key of keys) selection.ids.delete(key);
    return;
  }
  for (const key of keys) {
    if (selection.ids.size >= limit) break;
    selection.ids.add(key);
  }
}

// Shift+click: every key between the anchor and `key` in display order takes the state of `key`'s click.
export function selectRange(selection, keys, key, limit = BULK_LIMIT) {
  const from = keys.indexOf(selection.anchor);
  const to = keys.indexOf(key);
  if (from < 0 || to < 0) return toggle(selection, key, limit);
  const on = !selection.ids.has(key);
  const [start, end] = from < to ? [from, to] : [to, from];
  for (const item of keys.slice(start, end + 1)) {
    if (!on) selection.ids.delete(item);
    else if (selection.ids.size < limit) selection.ids.add(item);
  }
  selection.anchor = key;
  return selection.ids.has(key);
}

// The selected keys in display order (what a run acts on, in the order shown).
export function selectedInOrder(selection, keys) {
  return (Array.isArray(keys) ? keys : []).filter((key) => selection.ids.has(key));
}
