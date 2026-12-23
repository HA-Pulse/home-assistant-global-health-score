// HAGHS panel (v2.6): who uses an entity or a device, asked from Home Assistant's own search (`search/related`), so a
// person can tell whether a missing value matters: automations, scripts, scenes, groups and persons. The dashboards
// are not part of that search, so their stored configurations are read once and searched for the entity IDs; one that
// Home Assistant builds by itself has none and is not covered. Read-only; an answer is kept for a few minutes, and a
// page draws again when it is there.
export const RELATED = "search/related";
export const USED_KINDS = Object.freeze(["automation", "script", "scene", "group", "person"]);
const KEEP_MS = 300_000;
// Questions per cause: a few entities or devices tell enough, and a stick with 60 devices must not ask 60 times.
const LIMIT = 8;
const cache = new Map();
let boards = null; // {at, read}: the dashboards' configurations, read once for every cause

export function resetUsage() {
  cache.clear();
  boards = null;
}

// Every dashboard with its configuration as text: {ok, list: [{id, name, text}]}. `ok` false: not all could be read.
async function readBoards(hass) {
  const result = { ok: true, list: [] };
  let named = [];
  try {
    named = await hass.callWS({ type: "lovelace/dashboards/list" });
  } catch {
    result.ok = false;
  }
  const all = [{ url_path: null, title: null }, ...(Array.isArray(named) ? named : [])];
  await Promise.all(all.map(async ({ url_path: path, title }) => {
    try {
      const config = await hass.callWS({ type: "lovelace/config", url_path: path ?? null, force: false });
      const id = path ?? "lovelace";
      if (!result.list.some((board) => board.id === id)) result.list.push({ id, name: title || config?.title || id, text: JSON.stringify(config) });
    } catch (error) {
      if (error?.code !== "config_not_found") result.ok = false; // built by Home Assistant itself: nothing stored
    }
  }));
  return result;
}

// Whether the text names the entity, not only a longer ID that starts or ends like it.
export function names(text, entityId) {
  for (let at = text.indexOf(entityId); at >= 0; at = text.indexOf(entityId, at + 1)) {
    const before = text[at - 1] ?? "";
    const after = text[at + entityId.length] ?? "";
    if (!/[a-z0-9_.]/.test(before) && !/[a-z0-9_]/.test(after)) return true;
  }
  return false;
}

// What to ask for a cause: its devices when they are gone as a whole, else the missing entities themselves (another
// value of the same device being used says nothing about this one).
function usageIds(cause) {
  const devices = Array.isArray(cause?.device_ids) ? cause.device_ids : [];
  const whole = ["integration", "network", "device"].includes(cause?.kind) && devices.length > 0;
  const ids = whole ? devices : Array.isArray(cause?.entity_ids) ? cause.entity_ids : [];
  return { type: whole ? "device" : "entity", ids };
}

export function usageTargets(cause) {
  const { type, ids } = usageIds(cause);
  return ids.slice(0, LIMIT).map((id) => ({ item_type: type, item_id: id }));
}

// {status: "reading"} until the answers are there, then {status: "ok", items: [{kind, id, name?}], dashboards: all
// of them read}; {status: "none"} for a cause without a target, when Home Assistant does not answer, or when nothing
// was found but not all of it was asked for (LIMIT): then the page says nothing rather than "unused".
export function usageOf(ctx, cause, now = Date.now()) {
  const targets = usageTargets(cause);
  if (!targets.length || typeof ctx.hass?.callWS !== "function") return { status: "none" };
  const key = targets.map((target) => target.item_id).join("\n");
  const known = cache.get(key);
  if (known && now - known.at < KEEP_MS) return known;
  const entry = { at: now, status: "reading" };
  cache.set(key, entry);
  if (!boards || now - boards.at >= KEEP_MS) boards = { at: now, read: readBoards(ctx.hass) };
  const searches = Promise.all(targets.map((target) => ctx.hass.callWS({ type: RELATED, ...target })));
  Promise.all([searches, boards.read]).then(([answers, dashboards]) => {
    const items = new Map();
    for (const answer of answers) {
      for (const kind of USED_KINDS) {
        for (const id of Array.isArray(answer?.[kind]) ? answer[kind] : []) items.set(id, { kind, id });
      }
    }
    for (const board of dashboards.list) {
      if (cause.entity_ids.some((id) => names(board.text, id))) {
        items.set(`/${board.id}`, { kind: "dashboard", id: `/${board.id}`, name: board.name });
      }
    }
    const all = usageIds(cause).ids.length <= targets.length;
    Object.assign(entry, { status: items.size || all ? "ok" : "none", items: [...items.values()], dashboards: dashboards.ok });
    ctx.redraw?.();
  }, (error) => {
    console.warn("HAGHS: Home Assistant did not say who uses this", error);
    entry.status = "none";
    ctx.redraw?.();
  });
  return entry;
}

// Where the thing is and what it is: area, maker and model, integration; from what the frontend already knows.
export function placeOf(hass, cause, integration) {
  const device = cause.device_ids?.length === 1 ? hass?.devices?.[cause.device_ids[0]] : null;
  const areaId = (cause.entity_ids?.length === 1 ? hass?.entities?.[cause.entity_ids[0]]?.area_id : null) ?? device?.area_id;
  const make = [device?.manufacturer, device?.model].filter((part) => typeof part === "string" && part).join(" ");
  const parts = [hass?.areas?.[areaId]?.name, make, integration].filter((part) => typeof part === "string" && part);
  return [...new Set(parts)].join(" · ") || null;
}
