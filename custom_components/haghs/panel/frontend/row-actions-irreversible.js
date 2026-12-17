// HAGHS panel, package P7: the irreversible actions (SPEC items 11 to 13). The pages call these hooks through a
// dynamic import (a missing module means no buttons): `zombieMoreMenu(item, ctx)` for a zombie row (the ⋯ menu, b4:
// Disable, Delete entity / Delete device where Home Assistant allows it, Open in Home Assistant),
// `updateActions(update, ctx)` for a pending update ("Install…"), `backupActions(backup, ctx)` for the backup row
// ("Back up now"). Each returns an
// array of DOM nodes (empty when there is nothing to offer). `resultNode(ctx, record)` draws an action-log entry
// with the result `unknown` ("Result unknown" and a link to HA's updates page for an install, to its backup page for
// a backup; null for every other entry).
//
// Python decides, the panel draws: every dialog first asks the server for its preview (the exact list, what HA
// offers) and sends back what it showed; the server checks everything again. The dialogs live in their own shadow
// root on document.body, so a redraw of the page never closes one. Until P4's shared dialog component is merged this
// module has its own minimal dialog.
import { anchorMoved, el, entityIdItem, icon, scrollMovesAnchor, scrollRoots } from "./dom.js";
import { EN } from "./texts.js";
import { format } from "./view-model.js";
import { REFRESH_TIMED_OUT, awaitRefresh, refreshTimeout } from "./ws.js";

export const BACKUP_SETTINGS = "/config/backup/settings";
export const BACKUP_PAGE = "/config/backup";
export const UPDATES_PAGE = "/config/updates";
const CONFIRM_DELETE = "delete";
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

function enabled(snapshot, action) {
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

// What the ⋯ menu of a zombie row lists (b4, U2): Disable (the row's one button is Ignore), the deletes, and Open in
// Home Assistant (the entity's dialog there).
export function moreEntries(item, snapshot) {
  return [...menuEntries(item, snapshot), { key: "open", enabled: true }];
}

export function offersInstall(update, snapshot) {
  return Boolean(update?.entity_id) && enabled(snapshot, "install_update");
}

export function offersBackup(backup, snapshot) {
  return enabled(snapshot, "start_backup") && backup?.can_start === true && !BACKUP_FINE.has(backup?.status);
}

// The text of a refusal: the panel's own words per code; for not_removable the reason's text, for ha_refused HA's
// message as well.
export function errorText(ctx, error, values = {}) {
  if (error?.code === "not_removable" && NOT_REMOVABLE[error.message]) {
    return tr(ctx, NOT_REMOVABLE[error.message], { integration: "", ...values });
  }
  const text = tr(ctx, `panel_error_${error?.code ?? "error"}`);
  if (error?.code === "ha_refused" && error.message) return `${text} ${tr(ctx, "panel_error_detail", { message: error.message })}`;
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

// The DOM of `resultRow` for the log page (P3's history), or null.
export function resultNode(ctx, record) {
  const row = resultRow(ctx, record);
  if (row === null) return null;
  const node = el("span", "result-unknown", `${row.text} · `);
  node.append(link(row.link.text, row.link.href, false));
  return node;
}

// --- Dialog (minimal, own shadow root; replaced by P4's dialogs.js at the rebase) -------------------------------

const DIALOG_STYLES = `
* { box-sizing: border-box; }
dialog { border: 0; border-radius: 24px; padding: 24px; width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 48px);
  background: var(--card-background-color, #fff); color: var(--primary-text-color, #212121);
  font-family: var(--paper-font-body1_-_font-family, inherit); box-shadow: 0 8px 32px rgba(0,0,0,.3); }
dialog::backdrop { background: rgba(0,0,0,.42); }
h2 { font-size: 24px; font-weight: 400; margin: 0 0 8px; line-height: 1.3; }
p { margin: 0 0 12px; line-height: 1.45; }
.sub { color: var(--secondary-text-color, #5f6368); }
.box { border-radius: 12px; padding: 12px 16px; margin: 12px 0; line-height: 1.45; }
.box ul { margin: 6px 0; padding-left: 20px; } .box li { margin: 4px 0; }
.remove { background: rgba(219, 68, 55, .08); border: 1px solid rgba(219, 68, 55, .45); }
.warn { background: rgba(255, 166, 0, .10); border: 1px solid rgba(255, 166, 0, .55); }
.plain { border: 1px solid var(--divider-color, rgba(0,0,0,.12)); }
.error { color: var(--error-color, #db4437); }
code { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-size: .95em; overflow-wrap: anywhere; }
label.ack { display: flex; gap: 10px; align-items: center; margin: 12px 0; cursor: pointer; }
input[type=checkbox] { width: 20px; height: 20px; accent-color: #059669; margin: 0; }
.buttons { display: flex; gap: 12px; justify-content: flex-end; flex-wrap: wrap; margin-top: 16px; }
button { font: inherit; font-size: 15px; border-radius: 999px; padding: 9px 22px; cursor: pointer;
  border: 1px solid var(--divider-color, rgba(0,0,0,.2)); background: transparent; color: inherit; }
button.chip { padding: 4px 14px; font-size: 14px; }
button.primary { background: #047857; border-color: #047857; color: #fff; } /* white on emerald 700: WCAG AA */
button.danger { background: var(--error-color, #db4437); border-color: var(--error-color, #db4437); color: #fff; }
button:disabled { opacity: .45; cursor: default; }
a { color: var(--primary-color, #047857); }
.bar { height: 8px; border-radius: 4px; background: var(--divider-color, #e6e8ea); overflow: hidden; margin: 10px 0 6px; }
.bar > div { height: 100%; background: #059669; width: 0; transition: width .3s; }
.bar.indeterminate > div { width: 30%; animation: slide 1.2s infinite linear; }
@keyframes slide { from { margin-left: -30%; } to { margin-left: 100%; } }
.notes { white-space: pre-wrap; max-height: 220px; overflow: auto; font-size: 13px; }
`;

const MENU_STYLES = `
.hg-irr-more { position: relative; display: inline-block; }
.hg-irr-act > button { font: inherit; font-size: 14px; border-radius: 999px; padding: 6px 16px; cursor: pointer;
  border: 1px solid var(--divider-color, rgba(0,0,0,.2)); background: transparent; color: var(--primary-text-color, #212121); }
.hg-irr-act > button:hover, .hg-irr-act > button:focus-visible { background: var(--secondary-background-color, #f3f4f5); }
.hg-irr-more > button { font: inherit; border: 0; background: none; color: var(--secondary-text-color, #5f6368);
  cursor: pointer; width: 44px; height: 44px; padding: 12px; border-radius: 50%; display: inline-grid; place-items: center; }
.hg-irr-more > button svg { width: 20px; height: 20px; }
.hg-irr-more > button:hover, .hg-irr-more > button:focus-visible { background: var(--secondary-background-color, #f3f4f5);
  outline: none; }
.hg-irr-menu { position: absolute; right: 0; top: 100%; z-index: 5; min-width: 240px; max-width: min(320px, calc(100vw - 16px));
  padding: 6px 0; overflow-y: auto;
  background: var(--card-background-color, #fff); color: var(--primary-text-color, #212121); border-radius: 12px;
  box-shadow: 0 4px 18px rgba(0,0,0,.25); }
.hg-irr-menu button { display: block; width: 100%; text-align: left; font: inherit; border: 0; background: none;
  color: inherit; padding: 10px 16px; cursor: pointer; }
.hg-irr-menu button.danger { color: var(--error-color, #db4437); }
.hg-irr-menu button:hover:not(:disabled), .hg-irr-menu button:focus-visible { background: var(--secondary-background-color, #f3f4f5); outline: none; }
.hg-irr-menu button:disabled { cursor: default; opacity: .6; }
.hg-irr-menu small { display: block; font-size: 12px; color: var(--secondary-text-color, #5f6368); margin-top: 2px; white-space: normal; }
.hg-irr-menu .eid-item { border-top: 1px solid var(--divider-color, rgba(0,0,0,.12)); }
.hg-irr-menu .eid-item .eid { display: block; margin-top: 2px; font-size: 12px; overflow-wrap: anywhere;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace; color: var(--secondary-text-color, #5f6368);
  user-select: text; }
.hg-irr-menu .eid-item.failed .eid-label { color: var(--hg-warn-fg, #9a4507); }
`;

export function openDialog(title) {
  const host = document.createElement("div");
  host.className = "haghs-irreversible-dialog";
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = DIALOG_STYLES;
  const dialog = document.createElement("dialog");
  const heading = el("h2", null, title);
  const body = el("div");
  const buttons = el("div", "buttons");
  dialog.append(heading, body, buttons);
  root.append(style, dialog);
  document.body.append(host);
  const handle = { host, dialog, heading, body, buttons, closed: false, onClose: [] };
  handle.close = () => {
    if (handle.closed) return;
    handle.closed = true;
    for (const callback of handle.onClose) callback();
    if (dialog.open) dialog.close();
    host.remove();
  };
  dialog.addEventListener("close", handle.close);
  dialog.addEventListener("cancel", handle.close);
  dialog.showModal();
  return handle;
}

function button(text, className, onClick) {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

// A row button for the page (inside the panel's shadow root, with the few styles it needs).
function rowButton(text, onClick) {
  const wrap = el("span", "hg-irr-act");
  const style = document.createElement("style");
  style.textContent = MENU_STYLES;
  wrap.append(style, button(text, null, onClick));
  return wrap;
}

function link(text, href, external) {
  const node = el("a", null, text);
  node.href = href;
  if (external) {
    node.target = "_blank";
    node.rel = "noopener";
  }
  return node;
}

function dateText(ctx, iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const language = ctx?.hass?.locale?.language ?? ctx?.hass?.language ?? "en";
  return date.toLocaleDateString(language, { year: "numeric", month: "short", day: "numeric" });
}

function showError(handle, ctx, error, values) {
  handle.body.replaceChildren(el("p", "error", errorText(ctx, error, values)));
}

// The snapshot read after an action failed. `done`: the action succeeded ("Done, but …"); otherwise the neutral
// text (a backup HA reported as failed is not done).
export function refreshFailedText(ctx, error, done = true) {
  const text = tr(ctx, done ? "panel_action_refresh_failed" : "panel_refresh_failed");
  // A read that did not end within the limit has no error text of its own.
  return error === REFRESH_TIMED_OUT ? text : `${text} ${errorText(ctx, error)}`;
}

// After an action: wait for the snapshot read; when it fails, say so after `node`'s text, but only while the node
// still shows the text it had when the read started (a later state change rewrote it, or another read said it).
async function refreshInto(ctx, node, done = true) {
  const shown = node.textContent;
  const failed = await awaitRefresh(ctx);
  if (failed && node.textContent === shown) node.append(` ${refreshFailedText(ctx, failed, done)}`);
}

function cancelButton(handle, ctx, key = "panel_cancel") {
  return button(tr(ctx, key), null, () => handle.close());
}

// "Disable" and "Disable instead": P4's Disable dialog, the same as the row's Disable button (its preview with the
// gain, the confirmation and the action-log entry; 7-2), while the snapshot turns `disable` on and P4's module is
// there. Otherwise Home Assistant's own entity settings, so a zombie always keeps a way to be disabled.
async function openDisable(item, ctx, anchor) {
  const acts = enabled(ctx?.snapshot, "disable") ? await import("./row-actions.js").catch(() => null) : null;
  if (typeof acts?.runAction === "function") {
    // P4 does nothing when its first answer is no preview to confirm; here the delete dialog is already closed, so
    // the panel says why instead (never silent). A refusal P4 already showed (a rejected call) is not shown twice.
    let first;
    const watched = {
      ...ctx,
      call: async (type, params) => {
        const answer = await ctx.call(type, params);
        if (first === undefined) first = answer ?? null;
        return answer;
      },
    };
    const result = await acts.runAction(watched, "disable", { entity_id: item.entity_id });
    if (first !== undefined && !(first?.code === "confirm_required" && first.preview)) {
      await disableRefused(item, ctx, acts, first, anchor);
    }
    return result;
  }
  return openEntitySettings(item, anchor);
}

// The refusal of a Disable that had no preview: P4's error dialog with P4's text for the code (an unknown or missing
// code: the general error); without P4's dialog module, Home Assistant's own entity settings.
export async function disableRefused(item, ctx, acts, answer, anchor) {
  const dialogs = await import("./dialogs.js").catch(() => null);
  if (typeof dialogs?.openErrorDialog !== "function" || typeof acts.errorText !== "function") {
    openEntitySettings(item, anchor);
    return;
  }
  const code = typeof answer?.code === "string" && answer.code !== "confirm_required"
    && `panel_error_${answer.code}` in EN ? answer.code : "error";
  const t = (key, values) => tr(ctx, key, values);
  const text = acts.errorText({ code, message: answer?.message ?? code }, t);
  await dialogs.openErrorDialog(t("panel_action_disable"), text, t("panel_close"), { doc: document }).done;
}

function openEntitySettings(item, anchor) {
  return openMoreInfo(item, anchor, "settings");
}

// Home Assistant's dialog of the entity (`view` "settings": its settings), from the button or HA's root element.
function openMoreInfo(item, anchor, view = null) {
  const target = anchor?.isConnected ? anchor : document.querySelector("home-assistant");
  const detail = view ? { entityId: item.entity_id, view } : { entityId: item.entity_id };
  target?.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail }));
  return undefined;
}

// --- Delete -------------------------------------------------------------------------------------------------------

export function removedList(ctx, preview) {
  const list = el("ul");
  for (const row of preview.items) {
    const li = el("li");
    if (row.kind === "device") {
      li.append(tr(ctx, "panel_dialog_delete_device_item", { name: `${row.name ?? row.device_id} (${row.integration_title || row.integration})` }));
    } else {
      // A disabled entity goes with its device too: named so explicitly (Deniz 2026-12-11, round 4).
      const key = row.disabled ? "panel_dialog_delete_disabled_item" : "panel_dialog_delete_entity_item";
      const [before, after] = tr(ctx, key, { entity_id: "\u0000" }).split("\u0000");
      li.append(before ?? "", el("code", null, row.entity_id), after ?? "");
    }
    list.append(li);
  }
  return list;
}

export function whyLines(ctx, preview) {
  const seen = new Map();
  for (const row of preview.items) {
    if (row.kind !== "entity" || !row.zombie || !row.reason) continue;
    const since = dateText(ctx, row.since);
    const text = since ? `${tr(ctx, `panel_reason_${row.reason}`)} (${tr(ctx, "panel_zombie_since", { date: since })})`
      : tr(ctx, `panel_reason_${row.reason}`);
    seen.set(text, true);
  }
  return [...seen.keys()];
}

export async function openDeleteDialog(item, ctx, kind, anchor) {
  const isDevice = kind === "delete_device";
  const title = isDevice
    ? tr(ctx, "panel_dialog_delete_device_title", { name: item.device_name ?? item.device_id })
    : tr(ctx, "panel_dialog_delete_entity_title", { name: item.name ?? item.entity_id });
  const handle = openDialog(title);
  const params = isDevice ? { device_id: item.device_id } : { entity_id: item.entity_id };
  const errorValues = { integration: item.integration ?? "" };

  async function load(notice) {
    let answer;
    try {
      answer = await ctx.call(`haghs/action/${kind}`, params);
    } catch (error) {
      showError(handle, ctx, error, errorValues);
      handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
      if (isDevice && item.device_id) {
        handle.body.append(el("p", null, ""));
        handle.body.lastChild.append(link(tr(ctx, "panel_undo_open_device"), `/config/devices/device/${item.device_id}`));
      }
      return;
    }
    draw(answer.preview, notice);
  }

  function draw(preview, notice) {
    const softer = el("p", "sub", `${tr(ctx, "panel_dialog_delete_softer")} `);
    softer.append(button(tr(ctx, "panel_action_disable_instead"), "chip", () => {
      handle.close();
      void openDisable(item, ctx, anchor);
    }));
    const removed = el("div", "box remove");
    removed.append(el("div", null, tr(ctx, "panel_dialog_delete_list")), removedList(ctx, preview));
    if (preview.unlinked?.length) {
      const kept = el("ul");
      for (const row of preview.unlinked) kept.append(el("li", null, row.entity_id));
      removed.append(el("div", null, tr(ctx, "panel_dialog_delete_unlinked")), kept);
    }
    const why = whyLines(ctx, preview);
    if (why.length) removed.append(el("div", null, `${tr(ctx, "panel_dialog_delete_why")} ${why.join("; ")}.`));
    const warning = el("div", "box warn", tr(ctx, "panel_dialog_delete_warning"));
    const ack = el("label", "ack");
    const box = document.createElement("input");
    box.type = "checkbox";
    ack.append(box, el("span", null, tr(ctx, "panel_dialog_delete_ack")));
    const nodes = [softer];
    if (notice) nodes.push(el("p", "error", notice));
    nodes.push(removed, warning, ack);
    handle.body.replaceChildren(...nodes);
    const go = button(deleteButtonText(ctx, preview), "danger", async () => {
      go.disabled = true;
      try {
        await ctx.call(`haghs/action/${kind}`, { ...params, confirm: CONFIRM_DELETE, expected: preview.expected });
      } catch (error) {
        if (error?.code === "changed") {
          await load(errorText(ctx, error));
          return;
        }
        showError(handle, ctx, error, errorValues);
        handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
        return;
      }
      // Deleted: no way back (no Cancel), the dialog says it works and closes once the snapshot after the delete is
      // read (the row is gone by then). Closed meanwhile (Escape): nothing more to say.
      const working = button(tr(ctx, "panel_dialog_working"), "danger", () => {});
      working.disabled = true;
      handle.buttons.replaceChildren(working);
      const failed = await awaitRefresh(ctx, refreshTimeout(ctx)); // at most REFRESH_TIMEOUT_MS
      if (handle.closed) return;
      if (failed) {
        handle.body.replaceChildren(el("p", "error", refreshFailedText(ctx, failed)));
        handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
        return;
      }
      handle.close();
    });
    go.disabled = true;
    box.addEventListener("change", () => {
      go.disabled = !box.checked;
    });
    handle.buttons.replaceChildren(cancelButton(handle, ctx), go);
  }

  handle.body.replaceChildren(el("p", "sub", "…"));
  await load(null);
  return handle;
}

// The ⋯ button of a zombie row (b4, U2) and its menu; Escape closes it and gives the focus back to the button.
export function zombieMoreMenu(item, ctx) {
  if (!item?.entity_id) return [];
  const entries = moreEntries(item, ctx.snapshot);
  const wrap = el("span", "hg-irr-more");
  const style = document.createElement("style");
  style.textContent = MENU_STYLES;
  const more = button("", null, () => toggle());
  more.append(icon("dots"));
  more.dataset.focusKey = `more-${item.entity_id}`;
  more.setAttribute("aria-label", tr(ctx, "panel_action_more"));
  more.title = tr(ctx, "panel_action_more");
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  wrap.append(style, more);
  wrap.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu) return;
    event.stopPropagation?.();
    close();
    more.focus?.();
  });
  let menu = null;
  const outside = (event) => {
    if (!event.composedPath().includes(wrap)) close();
  };
  // The menu is fixed to the viewport: scrolling the page or resizing the window closes it (not a scroll inside it).
  // A scroll event does not leave its shadow root, so every root up from the button listens too; and a button that
  // moves or leaves the page (a scrollbar drag, keys, a redraw) closes the menu as well. A scroll that cannot move the
  // button (the search field's own text, b6) leaves it open (scrollMovesAnchor).
  const moved = (event) => {
    if (menu && event?.composedPath?.().includes(menu)) return;
    if (event?.type === "scroll" && !scrollMovesAnchor(event, more)) return;
    close();
  };
  const MOVES = ["scroll", "wheel", "touchmove", "resize"];
  let roots = [];
  let frame = null;
  function watch(start) {
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== "function" || !start) return;
    frame = raf(() => {
      frame = null;
      if (!menu) return;
      if (more.isConnected === false || anchorMoved(start, more.getBoundingClientRect())) close();
      else watch(start);
    });
  }
  function close() {
    menu?.remove();
    menu = null;
    more.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", outside, true);
    for (const type of MOVES) globalThis.removeEventListener?.(type, moved, true);
    for (const root of roots) root.removeEventListener?.("scroll", moved, true);
    roots = [];
    if (frame !== null) globalThis.cancelAnimationFrame?.(frame);
    frame = null;
  }
  function toggle() {
    if (menu) {
      close();
      return;
    }
    menu = el("div", "hg-irr-menu");
    menu.setAttribute("role", "menu");
    for (const entry of entries) {
      const disable = entry.key === "disable";
      const open = entry.key === "open";
      const label = open ? "panel_fix_open" : `panel_action_${entry.key}`;
      const node = button(tr(ctx, label), disable || open ? null : "danger", () => {
        close();
        if (disable) void openDisable(item, ctx, more);
        else if (open) openMoreInfo(item, more);
        else void openDeleteDialog(item, ctx, entry.key, more);
      });
      node.setAttribute("role", "menuitem");
      node.disabled = !entry.enabled;
      if (entry.note) node.append(el("small", null, tr(ctx, entry.note, entry.values)));
      menu.append(node);
    }
    // b5 (Z-20261214-14): the entity ID, out of the row, as the menu's last entry ("Copy entity ID").
    const copy = entityIdItem(tr(ctx, "panel_action_copy_id"), item.entity_id, { failed: tr(ctx, "panel_copy_failed") });
    copy.setAttribute("role", "menuitem");
    // Closed by the entry itself once the copy worked, with the focus back on ⋯; a failed copy keeps the menu open.
    const own = menu;
    copy.closeMenu = () => {
      // Closed meanwhile (a click elsewhere), or opened anew while the copy ran: the focus stays where the user put it.
      if (menu !== own) return;
      close();
      more.focus?.();
    };
    menu.append(copy);
    wrap.append(menu);
    placeMenu(menu, more);
    more.setAttribute("aria-expanded", "true");
    document.addEventListener("click", outside, true);
    for (const type of MOVES) globalThis.addEventListener?.(type, moved, { capture: true, passive: true });
    roots = scrollRoots(more);
    for (const root of roots) root.addEventListener?.("scroll", moved, { capture: true, passive: true });
    watch(typeof more.getBoundingClientRect === "function" ? more.getBoundingClientRect() : null);
    [...menu.children].find((node) => !node.disabled)?.focus?.(); // the keyboard goes on in the menu
  }
  return [wrap];
}

// scrollRoots and anchorMoved live in dom.js since b4 (the updates row's ⋯ menu uses them too), exported here as
// before.
export { anchorMoved, scrollRoots };

// The viewport the menu may use: the layout viewport without the scrollbars (the root element's client size, the
// window's inner size where there is none), above the phone's bottom tab bar (the shell's `nav.bottom`, fixed).
export function menuViewport(anchor, win, doc) {
  const page = doc?.documentElement;
  let bottom = page?.clientHeight || win?.innerHeight || 0;
  const bar = anchor.getRootNode?.()?.querySelector?.("nav.bottom");
  const barTop = bar?.getBoundingClientRect?.().top;
  if (typeof barTop === "number" && barTop > 0 && barTop < bottom) bottom = barTop;
  return { top: 0, bottom, width: page?.clientWidth || win?.innerWidth || 0 };
}

// Puts the open menu next to its button (menuPlacement). It is measured at the fixed origin first: that gives its size
// and corrects for a container that moves the origin of fixed elements (a transform). Without layout (no
// getBoundingClientRect) it stays where the style puts it, under the button.
export function placeMenu(menu, anchor, win = globalThis, doc = win?.document ?? globalThis.document) {
  if (typeof anchor?.getBoundingClientRect !== "function" || typeof menu?.getBoundingClientRect !== "function") return null;
  Object.assign(menu.style, { position: "fixed", top: "0px", left: "0px", right: "auto", maxHeight: "" });
  const origin = menu.getBoundingClientRect();
  const place = menuPlacement(anchor.getBoundingClientRect(), origin, menuViewport(anchor, win, doc));
  Object.assign(menu.style, {
    top: `${place.top - origin.top}px`, left: `${place.left - origin.left}px`, maxHeight: `${place.maxHeight}px`,
  });
  menu.dataset.side = place.up ? "up" : "down";
  return place;
}

// --- Install --------------------------------------------------------------------------------------------------------

function watchEntity(ctx, entityId, onState) {
  const connection = ctx?.hass?.connection;
  if (typeof connection?.subscribeMessage !== "function") return () => {};
  let states = {};
  let unsubscribe = null;
  let stopped = false;
  Promise.resolve(connection.subscribeMessage((message) => {
    states = applyEntityMessage(states, message);
    if (!stopped) onState(states[entityId] ?? null);
  }, { type: "subscribe_entities", entity_ids: [entityId] })).then((unsub) => {
    if (stopped) void Promise.resolve(unsub?.()).catch(() => {});
    else unsubscribe = unsub;
  }, () => {});
  return () => {
    stopped = true;
    const unsub = unsubscribe;
    unsubscribe = null; // once: "done" stops the watch, closing the dialog calls this again
    if (unsub) void Promise.resolve(unsub()).catch(() => {});
  };
}

export async function openUpdateDialog(update, ctx) {
  const handle = openDialog(tr(ctx, "panel_dialog_update_title", { title: update.title ?? update.entity_id, version: update.latest ?? "" }));
  handle.body.replaceChildren(el("p", "sub", "…"));
  let preview;
  try {
    preview = (await ctx.call("haghs/action/install_update", { entity_id: update.entity_id, version: update.latest ?? "" })).preview;
  } catch (error) {
    showError(handle, ctx, error);
    handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
    return handle;
  }
  const head = el("p", "sub", tr(ctx, "panel_dialog_update_installed", { version: preview.installed ?? "?" }));
  const notesBox = el("div", "box plain notes");
  notesBox.hidden = true;
  if (preview.has_release_notes) {
    head.append(" · ");
    const notes = link(tr(ctx, "panel_dialog_release_notes"), "#", false);
    notes.addEventListener("click", async (event) => {
      event.preventDefault();
      notesBox.hidden = !notesBox.hidden;
      if (notesBox.hidden || notesBox.dataset.loaded) return;
      notesBox.textContent = "…";
      try {
        const text = await ctx.hass.callWS({ type: "update/release_notes", entity_id: update.entity_id });
        notesBox.textContent = text ?? ""; // plain text, never HTML
        notesBox.dataset.loaded = "1";
      } catch (error) {
        notesBox.textContent = errorText(ctx, { code: "ha_refused", message: error?.message });
      }
    });
    head.append(notes);
  } else if (update.release_url) {
    head.append(" · ", link(tr(ctx, "panel_dialog_release_notes"), update.release_url, true));
  }
  const nodes = [head, notesBox];
  let coreBox = null;
  if (preview.core) {
    nodes.push(el("div", "box warn", tr(ctx, "panel_dialog_update_core")));
    if (preview.installable) {
      // Core restarts Home Assistant: its own tick, as a delete has one (7-1).
      const label = el("label", "ack");
      coreBox = document.createElement("input");
      coreBox.type = "checkbox";
      label.append(coreBox, el("span", null, tr(ctx, "panel_dialog_update_core_ack")));
      nodes.push(label);
    }
  }
  let backupBox = null;
  const option = backupOption(preview);
  if (!preview.installable) {
    nodes.push(el("p", "error", tr(ctx, "panel_dialog_update_not_installable")));
  } else if (option.show) {
    const label = el("label", "ack");
    backupBox = document.createElement("input");
    backupBox.type = "checkbox";
    backupBox.checked = option.checked;
    label.append(backupBox, el("span", null, tr(ctx, "panel_dialog_update_backup")));
    nodes.push(label);
  } else {
    nodes.push(el("p", "sub", tr(ctx, "panel_dialog_update_no_backup")));
  }
  const progress = el("div", "box plain");
  progress.hidden = true;
  nodes.push(progress);
  handle.body.replaceChildren(...nodes);
  const ready = () => installReady(preview, coreBox?.checked === true);
  const install = button(tr(ctx, "panel_dialog_update_button"), "primary", async () => {
    if (!ready()) return;
    install.disabled = true;
    for (const box of [backupBox, coreBox]) if (box) box.disabled = true;
    try {
      await ctx.call("haghs/action/install_update", installParams(update, preview, backupBox?.checked));
    } catch (error) {
      progress.hidden = false;
      progress.replaceChildren(el("p", "error", errorText(ctx, error)));
      install.disabled = !ready();
      for (const box of [backupBox, coreBox]) if (box) box.disabled = false;
      return;
    }
    install.remove();
    showProgress(handle, ctx, progress, update.entity_id, preview.latest);
  });
  install.disabled = !ready();
  coreBox?.addEventListener("change", () => {
    install.disabled = !ready();
  });
  handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"), install);
  return handle;
}

// How long an install that ended may take to show its new version before the dialog says "Result unknown" (the
// server's VERSION_GRACE): an update entity often reports the end of the install before the new version.
export const UNKNOWN_GRACE_MS = 60_000;

// Follows one install for the dialog (7-7, 7-9). The server answers `pending` only once Home Assistant started the
// install, so every state counts from the first one on: a fast install can be over before the first message, and
// "starting" never shows. `show(phase, percent)` draws "running", "done" or "unknown". "done" comes once and ends the
// follow (`finish`: stop watching, refresh once). An ended install without the new version shows "unknown" only when
// neither the version nor a new progress came within the grace; the follow goes on (the version may still show).
export function installFollower(target, { show, finish, setTimer = setTimeout, clearTimer = clearTimeout,
  grace = UNKNOWN_GRACE_MS } = {}) {
  let timer = null;
  let ended = false;
  let unknownShown = false;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  return {
    update(state) {
      if (ended) return;
      const { phase, percent } = installPhase(state, target, true);
      if (phase === "unknown") {
        if (timer !== null || unknownShown) return;
        timer = setTimer(() => {
          timer = null;
          if (ended) return;
          unknownShown = true;
          show("unknown", null);
        }, grace);
        return;
      }
      cancel();
      if (phase === "done") {
        ended = true;
        show("done", 100);
        finish?.();
        return;
      }
      unknownShown = false;
      show(phase, percent);
    },
    stop() {
      ended = true;
      cancel();
    },
  };
}

function showProgress(handle, ctx, box, entityId, target) {
  box.hidden = false;
  const bar = el("div", "bar indeterminate");
  const fill = el("div");
  bar.append(fill);
  const line = el("p", "sub", tr(ctx, "panel_dialog_update_started"));
  box.replaceChildren(bar, line);
  let stopWatch = () => {};
  const follower = installFollower(target, {
    show(phase, percent) {
      if (phase === "unknown") {
        bar.hidden = true;
        const where = unknownLink(ctx, "install_update");
        line.replaceChildren(`${tr(ctx, "panel_result_unknown")} · `, link(where.text, where.href, false));
        return;
      }
      bar.hidden = false;
      bar.classList.toggle("indeterminate", percent === null);
      fill.style.width = percent === null ? "" : `${percent}%`;
      if (phase === "done") line.textContent = tr(ctx, "panel_dialog_update_done", { version: target });
      else if (percent === null) line.textContent = tr(ctx, "panel_dialog_update_started");
      else line.textContent = tr(ctx, "panel_dialog_update_progress", { percent });
    },
    finish() {
      stopWatch();
      // One refresh after "done" (7-7); a refresh that fails is said under the line (4-5).
      void refreshInto(ctx, line);
    },
  });
  stopWatch = watchEntity(ctx, entityId, (state) => follower.update(state));
  handle.onClose.push(() => {
    follower.stop();
    stopWatch();
  });
}

export function updateActions(update, ctx) {
  if (!offersInstall(update, ctx?.snapshot)) return [];
  return [rowButton(tr(ctx, "panel_action_install"), () => void openUpdateDialog(update, ctx))];
}

// --- Backup ---------------------------------------------------------------------------------------------------------

export function openBackupDialog(ctx) {
  const handle = openDialog(tr(ctx, "panel_dialog_backup_title"));
  const body = el("p", null, `${tr(ctx, "panel_dialog_backup_body")} `);
  body.append(link(tr(ctx, "panel_dialog_backup_settings"), BACKUP_SETTINGS, false));
  const result = el("p", "sub");
  result.hidden = true;
  handle.body.replaceChildren(body, result);
  const start = button(tr(ctx, "panel_action_backup"), "primary", async () => {
    start.disabled = true;
    const eventId = backupEventEntity(ctx.hass);
    const before = eventId ? ctx.hass.states?.[eventId]?.state ?? null : null;
    try {
      await ctx.call("haghs/action/start_backup", { confirm: true });
    } catch (error) {
      result.hidden = false;
      result.className = "error";
      result.textContent = errorText(ctx, error);
      if (error?.code === "ha_refused") {
        result.append(" ", link(tr(ctx, "panel_dialog_backup_settings"), BACKUP_SETTINGS, false));
      }
      start.disabled = false;
      return;
    }
    start.remove();
    result.hidden = false;
    result.textContent = tr(ctx, "panel_backup_started");
    if (!eventId) return;
    const stop = watchEntity(ctx, eventId, (state) => {
      const outcome = backupResult(state, before);
      if (outcome === null) return;
      result.className = outcome === "completed" ? "sub" : "error";
      result.textContent = tr(ctx, outcome === "completed" ? "panel_backup_ok" : "panel_backup_failed");
      void refreshInto(ctx, result, outcome === "completed");
    });
    handle.onClose.push(stop);
  });
  handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"), start);
  return handle;
}

export function backupActions(backup, ctx) {
  if (!offersBackup(backup, ctx?.snapshot)) return [];
  return [rowButton(tr(ctx, "panel_action_backup"), () => void openBackupDialog(ctx))];
}
