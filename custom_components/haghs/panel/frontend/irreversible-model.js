// What deleting, installing and backing up offer and say. Pure functions, no DOM.
import { EN } from "./texts.js";
import { format } from "./view-model.js";

export const BACKUP_SETTINGS = "/config/backup/settings";
export const BACKUP_PAGE = "/config/backup";
export const UPDATES_PAGE = "/config/updates";
export const CONFIRM_DELETE = "delete";
const CONFIRM_CORE = "core";
// Backup states that need no "Back up now" (Backup Health is fine, or the user confirmed external backups).
const BACKUP_FINE = new Set(["ok", "user_confirmed"]);
// not_removable reasons from the server -> text key.
const NOT_REMOVABLE = {
  still_provided: "panel_cannot_delete",
  working_entities: "panel_cannot_delete_working",
  integration_unsupported: "panel_cannot_delete_device",
  integration_refused: "panel_cannot_delete_device",
  integration_missing: "panel_cannot_delete_device",
  several_integrations: "panel_cannot_delete_device_page",
  no_integration: "panel_cannot_delete_device_page",
  composite: "panel_cannot_delete_device_page",
};

// --- Pure parts (node --test) ---------------------------------------------------------------------------------

export function tr(ctx, key, values) {
  if (typeof ctx?.t === "function") return ctx.t(key, values);
  if (typeof ctx?.texts === "function") return ctx.texts(key, values);
  return format(ctx?.texts ?? EN, key, values);
}

export function enabled(snapshot, action) {
  return snapshot?.actions_enabled?.[action] === true;
}

// The ways out for one zombie row: Disable always first (the softer way), then the deletes Home Assistant allows;
// a delete HA does not allow shows as a disabled entry with the reason.
export function menuEntries(item, snapshot) {
  const entries = [{ key: "disable", enabled: true }];
  if (item.removable && enabled(snapshot, "delete_entity")) {
    entries.push({ key: "delete_entity", enabled: true });
  } else if (!item.removable && item.removable_reason === "still_provided") {
    entries.push({
      key: "delete_entity", enabled: false, note: "panel_cannot_delete",
      values: { integration: item.integration ?? "" },
    });
  }
  if (item.device_id && item.device_removable && enabled(snapshot, "delete_device")) {
    entries.push({ key: "delete_device", enabled: true });
  } else if (item.device_id && !item.device_removable) {
    // The snapshot has no device reason (its schema is fixed): a text that is true for every cause; the dialog
    // names the exact one.
    entries.push({ key: "delete_device", enabled: false, note: "panel_cannot_delete_device_here", values: {} });
  }
  return entries;
}

// Where the "More" menu opens (#290): below the button, or above it when the room below is smaller than the menu
// and the room above is larger; its right edge on the button's, kept inside the viewport. The menu is fixed to the
// viewport, so the card's `overflow: hidden` no longer cuts it on the last rows. anchor: the button's rect
// {top, bottom, right}; menu: {width, height}; viewport: {top, bottom, width} (bottom = above the phone's tab bar).
// `maxHeight`: the room on the chosen side (the menu scrolls if it is taller).
export function menuPlacement(anchor, menu, viewport, { gap = 4, margin = 8 } = {}) {
  const below = viewport.bottom - margin - anchor.bottom - gap;
  const above = anchor.top - viewport.top - margin - gap;
  const up = menu.height > below && above > below;
  const room = Math.max(0, up ? above : below);
  const height = Math.min(menu.height, room);
  const top = up ? anchor.top - gap - height : anchor.bottom + gap;
  const left = Math.max(margin, Math.min(anchor.right - menu.width, viewport.width - margin - menu.width));
  return { up, top, left, maxHeight: room };
}

// What the ⋯ menu of an entry without a value lists, the gentlest first: Ignore, Disable, the deletes, and Open in Home
// Assistant (the entity's dialog there).
export function moreEntries(item, snapshot) {
  return [...(enabled(snapshot, "ignore") ? [{ key: "ignore", enabled: true }] : []), ...menuEntries(item, snapshot),
    { key: "open", enabled: true }];
}

export function offersInstall(update, snapshot) {
  return Boolean(update?.entity_id) && enabled(snapshot, "install_update");
}

export function offersBackup(backup, snapshot) {
  return enabled(snapshot, "start_backup") && backup?.can_start === true && !BACKUP_FINE.has(backup?.status);
}

// The text of a refusal: the panel's own words per code; for not_removable the reason's text, for ha_refused and for
// a failure after the start Home Assistant's message as well.
export function errorText(ctx, error, values = {}) {
  if (error?.code === "not_removable" && NOT_REMOVABLE[error.message]) {
    return tr(ctx, NOT_REMOVABLE[error.message], { integration: "", ...values });
  }
  const text = tr(ctx, `panel_error_${error?.code ?? "error"}`);
  // The server also says what went wrong after the start of an action (code `error`, 7-6).
  const said = ["ha_refused", "error"].includes(error?.code) && error.message !== error.code ? error.message : null;
  if (said) return `${text} ${tr(ctx, "panel_error_detail", { message: said })}`;
  return text;
}

export function deleteButtonText(ctx, preview) {
  if (preview.action === "delete_entity") return tr(ctx, "panel_dialog_delete_entity_button");
  const count = preview.count;
  return tr(ctx, count === 1 ? "panel_dialog_delete_device_button_one" : "panel_dialog_delete_device_button_other", { count });
}

// Home Assistant's `subscribe_entities` messages: a = added (full), c = changed (+ / -), r = removed.
export function applyEntityMessage(states, message) {
  const next = { ...states };
  for (const [id, compressed] of Object.entries(message?.a ?? {})) {
    next[id] = { state: compressed.s, attributes: { ...(compressed.a ?? {}) } };
  }
  for (const [id, change] of Object.entries(message?.c ?? {})) {
    const current = next[id];
    if (!current) continue;
    const attributes = { ...current.attributes, ...(change["+"]?.a ?? {}) };
    for (const key of change["-"]?.a ?? []) delete attributes[key];
    next[id] = { state: change["+"]?.s ?? current.state, attributes };
  }
  for (const id of message?.r ?? []) delete next[id];
  return next;
}

// Where an install stands, from the update entity as HA reports it: running (percent or null), done, unknown.
// `seen` = the entity reported in_progress since the install started (before that a finished-looking state is
// the old one). An entity that is gone or unavailable says nothing about the result (a Core update restarts Home
// Assistant, and the entity comes back without attributes or not at all for a while): still running. Finished
// without the new version is unknown, never a failure: the entity does not say whether HA reported an error, and
// the version may still show (then the phase turns done).
export function installPhase(state, target, seen) {
  if (!state || state.state === "unavailable" || state.state === "unknown") {
    return { phase: seen ? "running" : "starting", percent: null };
  }
  const attributes = state.attributes ?? {};
  const running = attributes.in_progress !== undefined && attributes.in_progress !== false && attributes.in_progress !== null;
  if (running) {
    const percent = typeof attributes.update_percentage === "number" ? attributes.update_percentage
      : typeof attributes.in_progress === "number" ? attributes.in_progress : null;
    return { phase: "running", percent };
  }
  if (attributes.installed_version === target) return { phase: "done", percent: 100 };
  return { phase: seen ? "unknown" : "starting", percent: null };
}

// The backup integration's event entity (`event_type` completed / failed), found by its platform, not a fixed ID.
export function backupEventEntity(hass) {
  for (const [id, entity] of Object.entries(hass?.entities ?? {})) {
    if (entity?.platform === "backup" && id.startsWith("event.")) return id;
  }
  return null;
}

export function backupResult(state, startedState) {
  if (!state || state.state === startedState) return null; // no new event since the start
  const type = state.attributes?.event_type;
  return type === "completed" || type === "failed" ? type : null;
}

// "Back up before updating": shown only where the update entity supports a backup, and then ticked by default.
export function backupOption(preview) {
  const show = preview?.installable === true && preview?.supports_backup === true;
  return { show, checked: show };
}

// What the install dialog sends: `backup` only as ticked (no box, no backup).
// Install is on only for an update HA can install and, for a Core update, once its own box is ticked (7-1; the
// server still asks for the Core token, as it asks for "delete" with the list).
export function installReady(preview, coreTicked) {
  return preview?.installable === true && (preview.core !== true || coreTicked === true);
}

export function installParams(update, preview, ticked) {
  return {
    entity_id: update.entity_id,
    version: preview.latest,
    backup: backupOption(preview).show && ticked === true,
    confirm: preview.core ? CONFIRM_CORE : true,
  };
}

// Where "Result unknown" links: an install to HA's updates page, a backup to its backup page.
export function unknownLink(ctx, action) {
  return action === "install_update"
    ? { text: tr(ctx, "panel_result_unknown_update_link"), href: UPDATES_PAGE }
    : { text: tr(ctx, "panel_result_unknown_link"), href: BACKUP_PAGE };
}

// An action-log entry whose outcome nobody could follow and HA did not report (a backup the panel started while
// Home Assistant restarted, an update whose new version did not show): "Result unknown" with a link to HA's page
// for it, never shown as a failure.
// `{text, link: {text, href}}` for such an entry, null for every other one (the log page draws those itself).
export function resultRow(ctx, record) {
  if (record?.result !== "unknown") return null;
  return { text: tr(ctx, "panel_result_unknown"), link: unknownLink(ctx, record.action) };
}
