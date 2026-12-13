// HAGHS panel, #290 (Q4b): the sort order of the Zombies page. Pure functions, no DOM, so `node --test` covers them.
// "name" keeps the snapshot's order (Python sorts by name, then entity ID); "newest" and "oldest" sort by `since`
// (ISO 8601, the coordinator's machine time), rows without a readable time last in both, ties by name. The order
// applies inside each group and to the list without groups; the groups keep their own order (by size). The choice
// is kept per browser in localStorage; any storage error falls back to the default without breaking the page.

export const SORT_ORDERS = Object.freeze(["name", "newest", "oldest"]);
export const DEFAULT_SORT = "name";
export const SORT_STORAGE_KEY = "haghs-zombies-sort";
const SORT_LABEL = { name: "panel_sort_name", newest: "panel_sort_newest", oldest: "panel_sort_oldest" };

export function sortLabelKey(order) {
  return SORT_LABEL[order];
}

export function validSort(order) {
  return SORT_ORDERS.includes(order) ? order : DEFAULT_SORT;
}

// The browser's localStorage; reading the property itself can throw (blocked storage, sandboxed frames).
function browserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// The stored order, or the default when storage is missing, throws or holds anything else.
export function readSortOrder(storage = browserStorage()) {
  try {
    const value = storage?.getItem?.(SORT_STORAGE_KEY);
    return typeof value === "string" ? validSort(value) : DEFAULT_SORT;
  } catch {
    return DEFAULT_SORT;
  }
}

// Keep the order for the next visit; returns whether it was stored (quota, private mode and blocked storage: false).
export function writeSortOrder(order, storage = browserStorage()) {
  if (!SORT_ORDERS.includes(order) || typeof storage?.setItem !== "function") return false;
  try {
    storage.setItem(SORT_STORAGE_KEY, order);
    return true;
  } catch {
    return false;
  }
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
