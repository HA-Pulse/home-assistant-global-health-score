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
.info-title { margin: 0; font-size: inherit; font-weight: 600; color: var(--primary-text-color); }
.info-lines { margin: 4px 0 0; padding-left: 18px; display: grid; gap: 2px; }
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
// The note drawn last per key. After a redraw the one before it is gone from the page.
const drawn = new Map();
// The notes that follow the document right now (open or under the mouse: Escape, a tap outside). They share one pair
// of capture listeners, on the document while at least one note follows it. A tap outside is a click: a finger that
// starts to scroll the page sends pointerdown but no click, so an opened note stays open while it is read.
const following = new Set();
let listened = null;

function onDocumentKey(event) {
  for (const note of [...following]) note.onKey(event);
}

function onDocumentClick(event) {
  for (const note of [...following]) note.onOutside(event);
}

function listenTo(doc) {
  const target = typeof doc?.addEventListener === "function" ? doc : null;
  if (target === listened) return;
  if (listened) {
    listened.removeEventListener("keydown", onDocumentKey, true);
    listened.removeEventListener("click", onDocumentClick, true);
  }
  listened = target;
  if (target) {
    target.addEventListener("keydown", onDocumentKey, true);
    target.addEventListener("click", onDocumentClick, true);
  }
}

function follow(note, on) {
  if (on) following.add(note);
  else following.delete(note);
  listenTo(following.size ? note.doc : null);
}

// After the panel drew a page (haghs-panel.js): a key whose last note is not on the page (another page, the card
// without it) loses its pin, so it does not open somewhere later; notes that left the page stop following the
// document.
export function infoNotesDrawn() {
  for (const [key, note] of drawn) {
    if (note.wrap.isConnected !== false) continue;
    drawn.delete(key);
    pinnedKeys.delete(key);
  }
  for (const note of [...following]) {
    if (note.wrap.isConnected === false) follow(note, false);
  }
}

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
// and the focus on its button across a redraw of the page. `lines` (b6, Z-20261216-03): short lines that stay in sight
// under `short`, which then is their title (a heading, the lines a list); the (i) keeps the rest.
export function infoNote(short, text, label, { className = "note", key = null, lines = [] } = {}) {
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
  const shown = lines.filter(Boolean);
  // The title is a level-2 heading: the list pages' title is their h1 (list-pages.js, pageHead).
  line.append(shown.length ? el("h2", "info-title", short) : el("span", null, short), button);
  const pop = el("div", "info-pop", text);
  pop.id = id;
  pop.setAttribute("role", "tooltip");
  wrap.append(style, line);
  if (shown.length) {
    const list = el("ul", "info-lines");
    list.append(...shown.map((item) => el("li", null, item)));
    wrap.append(list);
  }
  wrap.append(pop);

  let pinned = key !== null && pinnedKeys.has(key); // clicked or tapped open
  let focused = false; // keyboard focus
  let hovered = false;

  // A note the page has drawn again is gone from the page: it stops following the document.
  const gone = () => {
    if (wrap.isConnected !== false) return false;
    follow(note, false);
    return true;
  };
  const note = {
    wrap,
    doc,
    onKey(event) {
      if (!gone() && event.key === "Escape") close();
    },
    onOutside(event) {
      if (gone()) return;
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      if (!path.includes(wrap)) {
        pinned = false;
        sync();
      }
    },
  };
  if (key !== null) {
    // This note takes over its key: the one drawn before it (the same note on the last page) lets go.
    const before = drawn.get(key);
    if (before) follow(before, false);
    drawn.set(key, note);
  }
  function sync() {
    const open = pinned || focused;
    if (key !== null && drawn.get(key) === note) {
      if (pinned) pinnedKeys.add(key);
      else pinnedKeys.delete(key);
    }
    wrap.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open || (hovered && !wrap.classList.contains("esc"))));
    follow(note, open || hovered);
  }
  // Whether the pointer is over the note right now: after a mouseenter, or by :hover for a note drawn under a pointer
  // that has not moved since (mouseenter fires only on a move). Only where the device hovers; a throwing matches: no.
  function pointerOver() {
    if (!hovers(doc?.defaultView)) return false;
    try {
      return hovered || wrap.matches?.(":hover") === true;
    } catch {
      return false;
    }
  }
  function close() {
    pinned = false;
    focused = false;
    // Under the pointer also over the hover, until the pointer leaves or the button is used again; away from it the
    // next hover opens the text.
    wrap.classList.toggle("esc", pointerOver());
    sync();
  }

  // A click or tap (also Enter or Space on the focused button) toggles; over a hover it pins the text open.
  button.addEventListener("click", () => {
    wrap.classList.remove("esc");
    if (pinned || focused) {
      pinned = false;
      focused = false;
      // Under the pointer the hover would keep it open: closed, as with Escape, until the pointer leaves.
      if (pointerOver()) wrap.classList.add("esc");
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
  wrap.addEventListener("keydown", (event) => note.onKey(event));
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

// Tests only: forget the pinned and drawn notes and let go of the document.
export function resetInfoNotes() {
  pinnedKeys.clear();
  drawn.clear();
  following.clear();
  listenTo(null);
}
