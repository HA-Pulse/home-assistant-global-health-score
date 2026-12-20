// HAGHS panel dialogs (P4; P7 uses the same component): confirmation with a preview, progress, error and a final
// note, in a native <dialog> with its own shadow root on document.body. The panel redraws its whole page on every
// new result; a dialog outside it stays open meanwhile. Colours come from the Home Assistant theme on the document
// (HAGHS adds only its emerald accent); a destructive confirmation uses the theme's --error-color. Text goes in
// through textContent only (names come from users).

import { ID_STYLES, idText } from "./id-text.js";
import { isDarkColor } from "./view-model.js";

export const DIALOG_STYLES = `
:host {
  --hg-accent: #059669;
  --hg-accent-fg: #047857;
  /* White text on the primary button: emerald 700 in both themes (5.5:1, WCAG AA; #059669 is 3.8:1). */
  --hg-accent-button: #047857;
  --hg-line: var(--divider-color, rgba(0, 0, 0, .12));
  --hg-bg-2: var(--secondary-background-color, #f3f4f5);
  --hg-mono: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
}
:host(.dark) { --hg-accent: #10b981; --hg-accent-fg: #34d399; }
* { box-sizing: border-box; }
dialog {
  width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto; padding: 24px; border: 0;
  border-radius: var(--ha-dialog-border-radius, 28px); font-family: var(--paper-font-body1_-_font-family, inherit);
  background: var(--card-background-color, #fff); color: var(--primary-text-color, #212121);
  box-shadow: 0 12px 40px rgba(0, 0, 0, .28);
}
dialog::backdrop { background: rgba(0, 0, 0, .32); }
h2 { margin: 0 0 8px; font-size: 22px; font-weight: 400; line-height: 1.3; overflow-wrap: anywhere; }
p { margin: 0 0 12px; line-height: 1.5; color: var(--secondary-text-color, #5f6368); }
.box { border: 1px solid var(--hg-line); border-radius: 12px; padding: 12px 16px; margin: 0 0 12px; }
.box .main { color: var(--primary-text-color, #212121); margin: 0 0 4px; }
.box .mono { font-family: var(--hg-mono); font-size: 12px; margin: 0; overflow-wrap: anywhere; }
.note { font-size: 13px; }
label { display: grid; gap: 4px; margin: 0 0 12px; font-size: 13px; color: var(--secondary-text-color, #5f6368); }
select {
  font: inherit; color: inherit; background: transparent; border: 1px solid var(--hg-line); border-radius: 8px;
  padding: 6px 8px;
}
.error { color: var(--error-color, #db4437); font-size: 13px; }
.error:empty { display: none; }
.buttons { display: flex; justify-content: flex-end; gap: 12px; margin-top: 8px; flex-wrap: wrap; }
button {
  font: inherit; font-size: 14px; border-radius: 999px; padding: 9px 20px; cursor: pointer;
  border: 1px solid var(--hg-line); background: transparent; color: var(--primary-text-color, #212121);
}
button:focus-visible { outline: 2px solid var(--hg-accent); outline-offset: 2px; }
button.primary { border-color: transparent; background: var(--hg-accent-button); color: #fff; }
button.danger { border-color: transparent; background: var(--error-color, #db4437); color: #fff; }
button:disabled { opacity: .5; cursor: default; }
` + ID_STYLES;

// What `onConfirm` throws to show a text in the dialog (the action was refused or failed).
export class DialogError extends Error {
  constructor(text) {
    super(text);
    this.name = "DialogError";
    this.text = text;
  }
}

function node(doc, tag, className, text) {
  const item = doc.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined && text !== null) item.textContent = text;
  return item;
}

function isDark(doc, dark) {
  if (typeof dark === "boolean") return dark;
  try {
    return isDarkColor(doc.defaultView?.getComputedStyle?.(doc.documentElement)
      ?.getPropertyValue("--primary-background-color") ?? "");
  } catch {
    return false;
  }
}

// Opens a dialog. `content`: {title, lines[], box: {main, mono}|null, notes[], choice: {label, options[{value,
// label}], value}|null, confirm, cancel (null: no Cancel button), destructive, working, close}.
// `onConfirm(choice)` runs the action: it may return a text (shown with a Close button: the action is done and says
// what follows), or nothing (the dialog closes), or throw a DialogError (its text is shown; the dialog stays for
// another try or Cancel). Returns {host, dialog, done}; `done` resolves with true when the action ran, false when
// the dialog was cancelled.
export function openDialog(content, onConfirm, { doc = globalThis.document, dark } = {}) {
  const host = node(doc, "div", "haghs-dialog-host");
  const root = host.attachShadow({ mode: "open" });
  if (isDark(doc, dark)) host.classList.add("dark");
  const dialog = node(doc, "dialog");
  dialog.setAttribute("aria-labelledby", "haghs-dialog-title");
  // Z-20261220-01: the title names an entity, often by its ID, and the box's mono line starts with the ID; both
  // break only after "." and "_" (id-text.js).
  const title = idText(node(doc, "h2"), content.title, { doc });
  title.id = "haghs-dialog-title";
  dialog.append(title);
  for (const line of content.lines ?? []) dialog.append(node(doc, "p", null, line));
  if (content.box) {
    const box = node(doc, "div", "box");
    if (content.box.main) box.append(node(doc, "p", "main", content.box.main));
    if (content.box.mono) box.append(idText(node(doc, "p", "mono"), content.box.mono, { doc }));
    dialog.append(box);
  }
  let select = null;
  if (content.choice) {
    const label = node(doc, "label", null, content.choice.label);
    select = node(doc, "select");
    for (const item of content.choice.options) {
      const option = node(doc, "option", null, item.label);
      option.value = item.value;
      option.selected = item.value === content.choice.value;
      select.append(option);
    }
    label.append(select);
    dialog.append(label);
  }
  for (const line of content.notes ?? []) dialog.append(node(doc, "p", "note", line));
  const error = node(doc, "p", "error");
  error.setAttribute("role", "alert");
  dialog.append(error);
  const buttons = node(doc, "div", "buttons");
  const cancel = content.cancel ? node(doc, "button", null, content.cancel) : null;
  if (cancel) cancel.type = "button";
  const confirm = node(doc, "button", content.destructive ? "danger" : "primary", content.confirm);
  confirm.type = "button";
  if (!content.destructive) confirm.autofocus = true; // a destructive action never has the focus first
  if (cancel) buttons.append(cancel);
  buttons.append(confirm);
  dialog.append(buttons);
  const style = node(doc, "style", null, DIALOG_STYLES);
  root.append(style, dialog);

  let busy = false;
  let finish;
  const done = new Promise((resolve) => {
    finish = resolve;
  });
  let ran = false;
  let closed = false;
  const close = () => {
    closed = true;
    if (dialog.open && typeof dialog.close === "function") dialog.close();
    host.remove();
    finish(ran);
  };
  cancel?.addEventListener("click", () => {
    if (!busy) close();
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault?.(); // Escape: closes like Cancel, never while the action runs
    if (!busy) close();
  });
  // A second Escape without a click in between closes the dialog without a cancelable `cancel` (the browser's close
  // watcher): while the action runs the dialog opens again; otherwise it ends as Cancel or Close would.
  dialog.addEventListener("close", () => {
    if (closed) return;
    if (!busy) {
      close();
      return;
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  });
  confirm.addEventListener("click", async () => {
    if (busy) return;
    if (ran) {
      close(); // the final note's Close button
      return;
    }
    busy = true;
    error.textContent = "";
    const label = confirm.textContent;
    confirm.textContent = content.working ?? label;
    confirm.disabled = true;
    if (cancel) cancel.disabled = true;
    try {
      const note = await onConfirm(select ? { value: select.value } : {});
      ran = true;
      if (typeof note === "string" && note) {
        // Done, with what happens next: one note and a Close button.
        for (const child of [...dialog.children]) {
          if (child !== title && child !== buttons) child.remove();
        }
        dialog.insertBefore(node(doc, "p", null, note), buttons);
        cancel?.remove();
        confirm.className = "primary";
        confirm.textContent = content.close;
        confirm.disabled = false;
        busy = false;
        confirm.focus?.();
        return;
      }
      busy = false;
      close();
    } catch (failure) {
      busy = false;
      error.textContent = failure instanceof DialogError ? failure.text : String(failure?.message ?? failure);
      confirm.textContent = label;
      confirm.disabled = false;
      if (cancel) cancel.disabled = false;
    }
  });

  doc.body.append(host);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
  return { host, dialog, done };
}

// A dialog that only says why something did not work (e.g. the preview was refused): the text and a Close button.
export function openErrorDialog(title, text, closeLabel, options) {
  return openDialog(
    { title, lines: [text], confirm: closeLabel, cancel: null, close: closeLabel }, () => undefined, options,
  );
}
