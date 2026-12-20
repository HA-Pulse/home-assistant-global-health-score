// HAGHS panel, Q8: the dialog of a bulk run (preview, delete confirmation, progress, result), on the shared dialog
// styles of dialogs.js (DIALOG_STYLES; dialogs.js itself stays as it is). A native <dialog> with `showModal` in its
// own shadow root on document.body, so a redraw of the page on a new result never touches it. Escape closes it like
// Cancel, never while the run works (`handle.busy`). Text goes in through textContent only (names come from users).
import { DIALOG_STYLES } from "./dialogs.js";
import { idText } from "./id-text.js";

export const BULK_DIALOG_STYLES = `
dialog { width: min(560px, calc(100vw - 32px)); }
.list { list-style: none; margin: 0 0 12px; padding: 0; border: 1px solid var(--hg-line); border-radius: 12px;
  max-height: 212px; overflow: auto; }
.list li { display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center; padding: 8px 14px;
  border-top: 1px solid var(--hg-line); }
.list li:first-child { border-top: 0; }
.list .n { color: var(--primary-text-color, #212121); overflow-wrap: anywhere; }
.list .id { display: block; font-family: var(--hg-mono); font-size: 12px; color: var(--secondary-text-color, #5f6368);
  overflow-wrap: anywhere; }
.list .why { display: block; font-size: 12.5px; color: var(--secondary-text-color, #5f6368); }
.list .st { font-family: var(--hg-mono); font-size: 12px; color: var(--secondary-text-color, #5f6368); white-space: nowrap; }
.list .st.ok { color: var(--hg-accent-fg); }
details { margin: 0 0 12px; }
details summary { cursor: pointer; margin: 0 0 8px; color: var(--primary-text-color, #212121); }
.box.remove { background: rgba(219, 68, 55, .08); border-color: rgba(219, 68, 55, .45); color: var(--primary-text-color, #212121); }
.box.remove ul { margin: 6px 0; padding-left: 20px; max-height: 212px; overflow: auto; }
.box.remove li { margin: 4px 0; overflow-wrap: anywhere; }
.box.warn { background: rgba(255, 166, 0, .10); border-color: rgba(255, 166, 0, .55); color: var(--primary-text-color, #212121); }
code { font-family: var(--hg-mono); font-size: .95em; }
.softer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
button.chip { padding: 4px 14px; font-size: 13px; }
label.ack { display: flex; flex-direction: row; gap: 10px; align-items: center; font-size: 14px;
  color: var(--primary-text-color, #212121); cursor: pointer; }
input[type=checkbox] { width: 20px; height: 20px; accent-color: var(--hg-accent); margin: 0; flex: none; }
.counts { display: flex; justify-content: space-between; gap: 12px; margin: 0 0 6px; font-size: 14px;
  color: var(--secondary-text-color, #5f6368); }
.bar { height: 8px; border-radius: 4px; background: var(--hg-line); overflow: hidden; margin: 0 0 12px; }
.bar > div { height: 100%; width: 0; background: var(--hg-accent); }
@media (prefers-reduced-motion: no-preference) { .bar > div { transition: width .3s; } }
.score { font-family: var(--hg-mono); font-size: 13px; }
`;

function node(doc, tag, className, text) {
  const item = doc.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined && text !== null) item.textContent = text;
  return item;
}

// Opens the dialog with a title; the caller fills `body` and `buttons`. Returns the handle {host, dialog, heading,
// body, buttons, busy, closed, close(), node(tag, className, text), idText: id-text.js with this dialog's document};
// `done` resolves when it closes.
export function openBulkDialog(title, { doc = globalThis.document, dark = false } = {}) {
  const host = node(doc, "div", "haghs-bulk-dialog");
  const root = host.attachShadow({ mode: "open" });
  if (dark) host.classList.add("dark");
  const dialog = node(doc, "dialog");
  dialog.setAttribute("aria-labelledby", "haghs-bulk-title");
  const heading = node(doc, "h2", null, title);
  heading.id = "haghs-bulk-title";
  const body = node(doc, "div");
  const buttons = node(doc, "div", "buttons");
  dialog.append(heading, body, buttons);
  root.append(node(doc, "style", null, DIALOG_STYLES + BULK_DIALOG_STYLES), dialog);
  let finish;
  const handle = {
    host, dialog, heading, body, buttons, busy: false, closed: false,
    done: new Promise((resolve) => {
      finish = resolve;
    }),
    node: (tag, className, text) => node(doc, tag, className, text),
    idText: (target, text) => idText(target, text, { doc }),
  };
  handle.close = () => {
    if (handle.closed) return;
    handle.closed = true;
    if (dialog.open && typeof dialog.close === "function") dialog.close();
    host.remove();
    finish();
  };
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault?.(); // Escape: like Cancel, never while the run works
    if (!handle.busy) handle.close();
  });
  // A second Escape without a click in between closes the dialog without a cancelable `cancel` (the browser's close
  // watcher): while the run works the dialog opens again; otherwise it ends as Cancel would.
  dialog.addEventListener("close", () => {
    if (handle.closed) return;
    if (!handle.busy) {
      handle.close();
      return;
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  });
  doc.body.append(host);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  return handle;
}

// A dialog button; `kind` "primary" or "danger" (a destructive button is never focused first).
export function dialogButton(handle, text, kind, onClick) {
  const item = handle.node("button", kind ?? null, text);
  item.type = "button";
  if (kind === "primary") item.autofocus = true;
  item.addEventListener("click", onClick);
  return item;
}
