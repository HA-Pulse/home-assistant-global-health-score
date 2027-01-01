// HAGHS panel dialogs (P4; P7 uses the same component): confirmation with a preview, progress, error and a final
// note, in a native <dialog> with its own shadow root on document.body. The panel redraws its whole page on every
// new result; a dialog outside it stays open meanwhile. Colours come from the Home Assistant theme on the document
// (HAGHS adds only its emerald accent); a destructive confirmation uses the theme's --error-color. Text goes in
// through textContent only (names come from users).

import { PRESS_STYLES } from "./feel-styles.js";
import { idText } from "./id-text.js";
import { isDarkColor } from "./view-model.js";

export const DIALOG_STYLES = `
:host {
  --hg-accent: #059669;
  --hg-accent-fg: #046c4e;
  /* White on the main button: emerald 700 (5.5:1, WCAG AA); in dark a dark text on the light green, as in the panel. */
  --hg-go: #047857;
  --hg-go-fg: #fff;
  --hg-line: var(--divider-color, rgba(0, 0, 0, .12));
  --hg-bg-2: var(--secondary-background-color, #f3f4f5);
  --hg-fg-2: var(--secondary-text-color, #5f6368);
}
:host(.dark) { --hg-accent: #10b981; --hg-accent-fg: #34d399; --hg-go: #34d399; --hg-go-fg: #06281c; }
* { box-sizing: border-box; }
dialog {
  width: min(480px, calc(100vw - 32px)); max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); overflow: auto;
  padding: 24px; border: 0;
  border-radius: 24px; font-family: var(--paper-font-body1_-_font-family, inherit); font-size: 14px; line-height: 1.5;
  background: var(--card-background-color, #fff); color: var(--primary-text-color, #212121);
  box-shadow: 0 12px 40px rgba(0, 0, 0, .28);
}
dialog::backdrop { background: rgba(0, 0, 0, .5); }
h2 { margin: 0 0 12px; font-size: 19px; font-weight: 500; line-height: 1.25; letter-spacing: -.2px; text-wrap: balance;
     overflow-wrap: anywhere; }
p { margin: 0 0 12px; }
a { color: var(--hg-accent-fg); }
.sub, .note { color: var(--hg-fg-2); font-size: 13px; }
.box { margin: 0 0 14px; padding: 14px 16px; border-radius: 16px; background: var(--hg-bg-2); }
.box .main { margin: 0; font-weight: 500; }
.box .mono { margin: 2px 0 0; font-size: 13px; color: var(--hg-fg-2); overflow-wrap: anywhere; }
/* A list has no height of its own: cut off without a hint it hid what a delete takes along. The dialog scrolls. */
.box ul { margin: 6px 0; padding-left: 20px; }
.box li { margin: 4px 0; overflow-wrap: anywhere; }
label { display: grid; gap: 6px; margin: 0 0 14px; font-size: 13px; color: var(--hg-fg-2); }
label.ack { display: flex; gap: 12px; align-items: center; min-height: 44px; font-size: 14px; line-height: 1.35;
            color: var(--primary-text-color, #212121); cursor: pointer; }
input[type=checkbox] { width: 22px; height: 22px; flex: none; margin: 0; accent-color: var(--hg-accent); }
select {
  width: 100%; min-height: 48px; padding: 8px 12px; border: 1px solid var(--hg-line); border-radius: 14px;
  background: transparent; color: var(--primary-text-color, #212121); font: inherit;
}
.error { color: var(--error-color, #db4437); font-size: 13px; }
.error:empty { display: none; }
/* The buttons stay in view while a long dialog scrolls; a line above them shows that it goes on. */
.buttons { display: flex; gap: 10px; flex-wrap: wrap; position: sticky; bottom: -24px; margin: 6px -24px -24px; padding: 12px 24px 24px;
           background: var(--card-background-color, #fff); }
@supports (animation-timeline: scroll()) {
  .buttons { border-top: 1px solid transparent; animation: more-below linear; animation-timeline: scroll(); }
  @keyframes more-below { from, 95% { border-top-color: var(--hg-line); } to { border-top-color: transparent; } }
}
button {
  min-height: 48px; padding: 8px 18px; border: 0; border-radius: 14px; background: var(--hg-bg-2);
  color: var(--primary-text-color, #212121); font: inherit; font-weight: 500; cursor: pointer;
}
.buttons button { flex: 1 1 auto; }
button:focus-visible { outline: 3px solid var(--hg-accent); outline-offset: 2px; }
button.primary { background: var(--hg-go); color: var(--hg-go-fg); }
button.danger { background: var(--error-color, #db4437); color: #fff; }
button.chip { display: inline-flex; align-items: center; min-height: 44px; padding: 0; background: none; color: var(--hg-accent-fg); }
button:disabled { opacity: .5; cursor: default; }
.bar { height: 8px; margin: 0 0 12px; border-radius: 4px; background: var(--hg-line); overflow: hidden; }
.bar > div { width: 0; height: 100%; background: var(--hg-accent); }
@media (prefers-reduced-motion: no-preference) {
  .bar > div { transition: width .3s; }
  dialog[open] { animation: rise .26s cubic-bezier(.2, .8, .2, 1); }
  dialog[open]::backdrop { animation: dim .2s ease-out; }
  @keyframes rise { from { opacity: 0; transform: translateY(24px) scale(.97); } }
  @keyframes dim { from { opacity: 0; } }
}
${PRESS_STYLES}`;

// What `onConfirm` throws to show a text in the dialog (the action was refused or failed).
export class DialogError extends Error {
  constructor(text) {
    super(text);
    this.name = "DialogError";
    this.text = text;
  }
}

// Z-20261220-01: every text through id-text.js, so an ID anywhere in it breaks only after "." and "_".
function node(doc, tag, className, text) {
  const item = doc.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined && text !== null) idText(item, text, { doc });
  return item;
}

export function isDark(doc = globalThis.document, dark = undefined) {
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
  const title = node(doc, "h2", null, content.title);
  title.id = "haghs-dialog-title";
  dialog.append(title);
  for (const line of content.lines ?? []) dialog.append(node(doc, "p", null, line));
  if (content.box) {
    const box = node(doc, "div", "box");
    if (content.box.main) box.append(node(doc, "p", "main", content.box.main));
    if (content.box.mono) box.append(node(doc, "p", "mono", content.box.mono));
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
      idText(error, failure instanceof DialogError ? failure.text : String(failure?.message ?? failure), { doc });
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
