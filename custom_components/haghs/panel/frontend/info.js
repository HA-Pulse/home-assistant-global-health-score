// HAGHS panel: the (i) building block for a long explanation. A short line stays visible; the (i) button next to it
// opens the full text below the line. Where the pointer can hover (a mouse or trackpad: `@media (hover: hover) and
// (pointer: fine)`) the text opens on hover; a click or a tap toggles it on every device, keyboard focus opens it and
// Escape closes it. The button says whether the text is open (aria-expanded) and which element it opens
// (aria-controls); the text also describes the button, so a screen reader reads it on focus. Text goes in through
// textContent only.
import { el } from "./dom.js";

// A mouse hovers; on touch, hover and focus would fight the tap.
export const HOVER_QUERY = "(hover: hover) and (pointer: fine)";

export const INFO_STYLES = `
.info-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.info-btn { flex: none; width: 24px; height: 24px; padding: 0; border-radius: 50%; cursor: pointer;
            display: inline-grid; place-items: center; font: italic 600 13px/1 Georgia, "Times New Roman", serif;
            border: 1px solid var(--hg-line); background: transparent; color: var(--hg-fg-2); }
.info-btn:hover, .info.open .info-btn { color: var(--hg-accent-fg); border-color: var(--hg-accent-line);
                                        background: var(--hg-accent-soft); }
.info-btn:focus-visible { outline: 2px solid var(--hg-accent); outline-offset: 2px; }
.info-pop { display: none; margin-top: 8px; padding: 10px 12px; border-radius: 10px; background: var(--hg-bg-2);
            border: 1px solid var(--hg-line); color: var(--hg-fg); font-size: 12.5px; line-height: 1.5; }
.info.open .info-pop { display: block; }
@media ${HOVER_QUERY} {
  .info:hover .info-pop { display: block; }
}
.info.esc .info-pop { display: none; }
`;

let counter = 0;
// The notes pinned open, by key: the page draws itself again on every new result, and an open text stays open.
const pinnedKeys = new Set();

// Whether this device hovers (the same query as the CSS). Without matchMedia (tests): no.
function hovers(win) {
  try {
    return win?.matchMedia?.(HOVER_QUERY)?.matches === true;
  } catch {
    return false;
  }
}

// Whether the button has the focus from the keyboard (a tap or click focuses without :focus-visible).
function keyboardFocus(button) {
  try {
    return button.matches?.(":focus-visible") === true;
  } catch {
    return false;
  }
}

// One note with its (i): `short` stays visible, `text` opens; `label` names the button ("More information").
// Returns the element; `className` adds the classes of the place (for example "note"); `key` keeps a pinned text open
// and the focus on its button across a redraw of the page.
export function infoNote(short, text, label, { className = "note", key = null } = {}) {
  counter += 1;
  const id = `haghs-info-${counter}`;
  const doc = globalThis.document;
  const wrap = el("div", className ? `${className} info` : "info");
  const style = el("style", null, INFO_STYLES);
  const line = el("div", "info-line");
  const button = el("button", "info-btn", "i");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", id);
  button.setAttribute("aria-describedby", id);
  if (key) button.dataset.focusKey = `info-${key}`;
  line.append(el("span", null, short), button);
  const pop = el("div", "info-pop", text);
  pop.id = id;
  pop.setAttribute("role", "tooltip");
  wrap.append(style, line, pop);

  let pinned = key !== null && pinnedKeys.has(key); // clicked or tapped open
  let focused = false; // keyboard focus
  let hovered = false;
  let listening = false;

  // A note the page has drawn again is gone from the page: it lets go of the document and leaves the key alone.
  const gone = () => {
    if (wrap.isConnected !== false) return false;
    listen(false);
    return true;
  };
  const onKey = (event) => {
    if (!gone() && event.key === "Escape") close();
  };
  const onOutside = (event) => {
    if (gone()) return;
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    if (!path.includes(wrap)) {
      pinned = false;
      sync();
    }
  };
  function listen(on) {
    if (on === listening || typeof doc?.addEventListener !== "function") return;
    listening = on;
    const method = on ? "addEventListener" : "removeEventListener";
    doc[method]("keydown", onKey, true);
    doc[method]("pointerdown", onOutside, true);
  }
  function sync() {
    const open = pinned || focused;
    if (key !== null) {
      if (pinned) pinnedKeys.add(key);
      else pinnedKeys.delete(key);
    }
    wrap.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open || (hovered && !wrap.classList.contains("esc"))));
    listen(open || hovered);
  }
  function close() {
    pinned = false;
    focused = false;
    wrap.classList.add("esc"); // also over the hover, until the pointer leaves or the button is used again
    sync();
  }

  // A click or tap (also Enter or Space on the focused button) toggles; over a hover it pins the text open.
  button.addEventListener("click", () => {
    wrap.classList.remove("esc");
    if (pinned || focused) {
      pinned = false;
      focused = false;
      // Under the pointer the hover would keep it open: closed, as with Escape, until the pointer leaves.
      if (hovered) wrap.classList.add("esc");
    } else {
      pinned = true;
    }
    sync();
  });
  button.addEventListener("focus", () => {
    if (!keyboardFocus(button)) return;
    wrap.classList.remove("esc");
    focused = true;
    sync();
  });
  button.addEventListener("blur", () => {
    focused = false;
    sync();
  });
  wrap.addEventListener("keydown", onKey);
  wrap.addEventListener("mouseenter", () => {
    if (!hovers(doc?.defaultView)) return;
    hovered = true;
    sync();
  });
  wrap.addEventListener("mouseleave", () => {
    hovered = false;
    wrap.classList.remove("esc");
    sync();
  });
  sync();
  return wrap;
}

// Tests only: forget the pinned notes.
export function resetInfoNotes() {
  pinnedKeys.clear();
}
