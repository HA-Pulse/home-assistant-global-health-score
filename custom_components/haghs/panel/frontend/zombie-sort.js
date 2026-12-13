// HAGHS panel, #290 (Q4b): the sort order of the Zombies page. Pure functions, no DOM, so `node --test` covers them.
// Rows: "name" keeps the snapshot's order (Python sorts by name, then entity ID); "newest" and "oldest" sort by
// `since` (ISO 8601, the coordinator's machine time), rows without a readable time last in both, ties by name. The
// row order applies inside each group and to the list without groups. Groups: "size" keeps their order by size (the
// default), "name" orders them by the name shown, case-insensitive, ties by key. Both choices are kept per browser in
// localStorage (one key each); any storage error falls back to the default without breaking the page.

export const SORT_ORDERS = Object.freeze(["name", "newest", "oldest"]);
export const DEFAULT_SORT = "name";
export const SORT_STORAGE_KEY = "haghs-zombies-sort";
const SORT_LABEL = { name: "panel_sort_name", newest: "panel_sort_newest", oldest: "panel_sort_oldest" };

export const GROUP_ORDERS = Object.freeze(["size", "name"]);
export const DEFAULT_GROUP_ORDER = "size";
export const GROUP_ORDER_STORAGE_KEY = "haghs-zombies-group-order";
const GROUP_ORDER_LABEL = { size: "panel_group_order_size", name: "panel_group_order_name" };

export function sortLabelKey(order) {
  return SORT_LABEL[order];
}

export function groupOrderLabelKey(order) {
  return GROUP_ORDER_LABEL[order];
}

export function validSort(order) {
  return SORT_ORDERS.includes(order) ? order : DEFAULT_SORT;
}

export function validGroupOrder(order) {
  return GROUP_ORDERS.includes(order) ? order : DEFAULT_GROUP_ORDER;
}

// The browser's localStorage; reading the property itself can throw (blocked storage, sandboxed frames).
function browserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// The stored choice of `key`, or `fallback` when storage is missing, throws or holds anything but one of `allowed`.
function readChoice(storage, key, allowed, fallback) {
  try {
    const value = storage?.getItem?.(key);
    return typeof value === "string" && allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

// Keep a choice for the next visit; returns whether it was stored (quota, private mode and blocked storage: false).
function writeChoice(storage, key, allowed, value) {
  if (!allowed.includes(value) || typeof storage?.setItem !== "function") return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function readSortOrder(storage = browserStorage()) {
  return readChoice(storage, SORT_STORAGE_KEY, SORT_ORDERS, DEFAULT_SORT);
}

export function writeSortOrder(order, storage = browserStorage()) {
  return writeChoice(storage, SORT_STORAGE_KEY, SORT_ORDERS, order);
}

export function readGroupOrder(storage = browserStorage()) {
  return readChoice(storage, GROUP_ORDER_STORAGE_KEY, GROUP_ORDERS, DEFAULT_GROUP_ORDER);
}

export function writeGroupOrder(order, storage = browserStorage()) {
  return writeChoice(storage, GROUP_ORDER_STORAGE_KEY, GROUP_ORDERS, order);
}

function sinceTime(item) {
  if (typeof item?.since !== "string") return null;
  const time = Date.parse(item.since);
  return Number.isNaN(time) ? null : time;
}

function nameKey(item) {
  return String(item?.name ?? item?.entity_id ?? "").toLowerCase();
}

function byName(a, b) {
  const nameA = nameKey(a.item);
  const nameB = nameKey(b.item);
  if (nameA !== nameB) return nameA < nameB ? -1 : 1;
  const idA = String(a.item?.entity_id ?? "");
  const idB = String(b.item?.entity_id ?? "");
  if (idA !== idB) return idA < idB ? -1 : 1;
  return a.index - b.index;
}

// The zombies in the chosen order (a new array; "name" returns them as sent).
export function sortZombies(items, order = DEFAULT_SORT) {
  const list = Array.isArray(items) ? items : [];
  const chosen = validSort(order);
  if (chosen === "name") return [...list];
  const newest = chosen === "newest";
  return list
    .map((item, index) => ({ item, index, time: sinceTime(item) }))
    .sort((a, b) => {
      if (a.time === null || b.time === null) {
        if (a.time !== b.time) return a.time === null ? 1 : -1;
        return byName(a, b);
      }
      if (a.time !== b.time) return newest ? b.time - a.time : a.time - b.time;
      return byName(a, b);
    })
    .map((entry) => entry.item);
}

// The groups in the chosen order: "size" as given (already by size), "name" by `nameOf(group)` (the name the page
// shows), case-insensitive in the panel's language, ties by key (the group without a key first among equals).
export function orderGroups(groups, order, nameOf, locale = undefined) {
  const list = Array.isArray(groups) ? groups : [];
  if (validGroupOrder(order) !== "name") return [...list];
  return list
    .map((group, index) => ({ group, index, name: String(nameOf(group) ?? "") }))
    .sort((a, b) => {
      const byShown = a.name.localeCompare(b.name, locale, { sensitivity: "base" });
      if (byShown) return byShown;
      const keyA = String(a.group?.key ?? "");
      const keyB = String(b.group?.key ?? "");
      if (keyA !== keyB) return keyA < keyB ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.group);
}
