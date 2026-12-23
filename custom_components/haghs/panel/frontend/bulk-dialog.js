// HAGHS panel, Q8: the dialog of a bulk run (preview, delete confirmation, progress, result), on the shared dialog
// styles of dialogs.js (DIALOG_STYLES; dialogs.js itself stays as it is). A native <dialog> with `showModal` in its
// own shadow root on document.body, so a redraw of the page on a new result never touches it. Escape closes it like
// Cancel, never while the run works (`handle.busy`). Text goes in through textContent only (names come from users).
import { DIALOG_STYLES } from "./dialogs.js";
import { idText } from "./id-text.js";

export const BULK_DIALOG_STYLES = `
dialog { width: min(520px, calc(100vw - 32px)); }
.list { list-style: none; margin: 0 0 14px; padding: 0 16px; border-radius: 16px; background: var(--hg-bg-2);
  max-height: 212px; overflow: auto; }
.list li { display: grid; grid-template-columns: 1fr auto; gap: 12px; align-items: center; padding: 10px 0;
  border-top: 1px solid var(--hg-line); }
.list li:first-child { border-top: 0; }
.list .n { overflow-wrap: anywhere; line-height: 1.35; }
.list .id, .list .why { display: block; font-size: 14px; color: var(--hg-fg-2); overflow-wrap: anywhere; }
.list .st { font-size: 14px; color: var(--hg-fg-2); white-space: nowrap; }
.list .st.ok { color: var(--hg-accent-fg); }
details { margin: 0 0 14px; }
details summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; font-weight: 500; }
.softer { display: flex; align-items: center; gap: 0 8px; flex-wrap: wrap; }
.counts { display: flex; justify-content: space-between; gap: 12px; margin: 0 0 6px; font-size: 15px; color: var(--hg-fg-2); }
.score { font-weight: 500; }
`;

// Z-20261220-01: every text through id-text.js, so an ID anywhere in it breaks only after "." and "_".
function node(doc, tag, className, text) {
  const item = doc.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined && text !== null) idText(item, text, { doc });
  return item;
}

// Opens the dialog with a title; the caller fills `body` and `buttons`. Returns the handle {host, dialog, heading,
// body, buttons, busy, closed, close(), node(tag, className, text)}; `done` resolves when it closes.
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
