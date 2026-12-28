// The parts the dialogs of the irreversible actions share: the window, its buttons, links and errors.
import { DIALOG_STYLES, isDark } from "./dialogs.js";
import { el } from "./dom.js";
import { errorText, resultRow, tr } from "./irreversible-model.js";
import { REFRESH_TIMED_OUT, awaitRefresh } from "./ws.js";

// The DOM of `resultRow` for the log page (P3's history), or null.
export function resultNode(ctx, record) {
  const row = resultRow(ctx, record);
  if (row === null) return null;
  const node = el("span", "result-unknown", `${row.text} · `);
  node.append(link(row.link.text, row.link.href, false));
  return node;
}

// --- Dialog (own shadow root, on the styles all dialogs of the panel share: dialogs.js) ------------------------------

const OWN_STYLES = `
.bar.indeterminate > div { width: 30%; animation: slide 1.2s infinite linear; }
@keyframes slide { from { margin-left: -30%; } to { margin-left: 100%; } }
.notes { white-space: pre-wrap; max-height: 220px; overflow: auto; font-size: 13px; }
`;

export const MENU_STYLES = `
.hg-irr-more { position: relative; display: inline-block; }
.hg-irr-more > button { width: 44px; height: 44px; margin-right: -10px; padding: 12px; border: 0; border-radius: 50%; background: none;
  color: var(--secondary-text-color, #5f6368); font: inherit; cursor: pointer; display: inline-grid; place-items: center; }
.hg-irr-more > button svg { width: 20px; height: 20px; }
.hg-irr-more > button:hover, .hg-irr-more > button:focus-visible { background: var(--secondary-background-color, #f3f4f5);
  outline: none; }
.hg-irr-menu { position: absolute; right: 0; top: 100%; z-index: 5; min-width: 240px; max-width: min(320px, calc(100vw - 16px));
  padding: 6px 0; overflow-y: auto; border-radius: 16px; background: var(--card-background-color, #fff);
  color: var(--primary-text-color, #212121); box-shadow: 0 8px 28px rgba(0, 0, 0, .28); }
.hg-irr-menu button { display: block; width: 100%; min-height: 48px; padding: 12px 18px; border: 0; background: none;
  color: inherit; font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.hg-irr-menu button.danger:not(:disabled) { color: var(--error-color, #db4437); }
.hg-irr-menu button:hover:not(:disabled), .hg-irr-menu button:focus-visible { background: var(--secondary-background-color, #f3f4f5); outline: none; }
.hg-irr-menu button:disabled { cursor: default; opacity: .6; }
.hg-irr-menu small, .hg-irr-menu .eid-item .eid { display: block; margin-top: 2px; font-size: 12px; line-height: 1.4;
  color: var(--secondary-text-color, #5f6368); white-space: normal; overflow-wrap: anywhere; user-select: text; }
.hg-irr-menu .eid-item.failed .eid-label { color: var(--hg-warn-fg, #9a4507); }
`;

export function openDialog(title) {
  const host = document.createElement("div");
  host.className = "haghs-irreversible-dialog";
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = DIALOG_STYLES + OWN_STYLES;
  if (isDark()) host.classList.add("dark");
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

export function button(text, className, onClick) {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

export function link(text, href, external) {
  const node = el("a", null, text);
  node.href = href;
  if (external) {
    node.target = "_blank";
    node.rel = "noopener";
  }
  return node;
}

// A day in Home Assistant's time zone, as on every page: the browser can be in another one.
export function dateText(ctx, iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const language = ctx?.hass?.locale?.language ?? ctx?.hass?.language ?? "en";
  const options = { year: "numeric", month: "short", day: "numeric" };
  try {
    return date.toLocaleDateString(language, { ...options, timeZone: ctx?.hass?.config?.time_zone });
  } catch {
    return date.toLocaleDateString(language, options); // a time zone the browser does not know
  }
}

export function showError(handle, ctx, error, values) {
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
export async function refreshInto(ctx, node, done = true) {
  const shown = node.textContent;
  const failed = await awaitRefresh(ctx);
  // Z-20261220-01: Home Assistant's message can name an entity ID; through el, it breaks only after "." and "_".
  if (failed && node.textContent === shown) node.append(" ", el("span", null, refreshFailedText(ctx, failed, done)));
}

export function cancelButton(handle, ctx, key = "panel_cancel") {
  return button(tr(ctx, key), null, () => handle.close());
}
