// HAGHS panel: small DOM helpers shared by the shell and the pages. Text always goes in through textContent
// (entity and entry names come from users), never as HTML.
import { idText } from "./id-text.js";
import { copyText } from "./pages/export-model.js";

const SVG_NS = "http://www.w3.org/2000/svg";

// Stroke icons (24 × 24, drawn with currentColor) and filled ones (FILLED).
export const ICONS = {
  menu: "M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z",
  refresh: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5",
  wrench: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z",
  alert: "M12 3 2.5 20h19zM12 10v4M12 17h.01",
  bulb: "M9 21h6M12 17v4M12 3a6 6 0 0 1 4 10.5c-.7.7-1 1.5-1 2.5H9c0-1-.3-1.8-1-2.5A6 6 0 0 1 12 3z",
  info: "M3 7h18v12H3zM8 7V5h8v2",
  // Tabs and toolbar (the sketch's filled set).
  home: "M12 3 3 10v11h6v-6h6v6h6V10z",
  // A zombie head (stitched forehead, drooping lid, round eye, row of teeth); its holes need the even-odd rule.
  zombie: "M12 2.5c4.7 0 8 3.2 8 7.8v4.2c0 3.8-2.6 7-6 7h-4c-3.4 0-6-3.2-6-7v-4.2C4 5.7 7.3 2.5 12 2.5zM8 6h2v1.1H8zM11 5.6h2v1.1h-2zM14 6h2v1.1h-2zM6.5 10h4a2 2 0 0 1-4 0zM13.5 11a2 2 0 1 0 4 0a2 2 0 1 0-4 0zM7 15h10v2.5l-1.5-1.2-1.5 1.2-1.5-1.2-1.5 1.2-1.5-1.2-1.5 1.2L7 16.3z",
  eye_off: "M2 5.3 3.3 4 20 20.7 18.7 22l-3.1-3.1A11 11 0 0 1 12 19.5C7 19.5 2.7 16.4 1 12c.8-2 2.1-3.8 3.8-5.1zM12 4.5c5 0 9.3 3.1 11 7.5a11.6 11.6 0 0 1-3.4 4.7l-2.9-2.9A5 5 0 0 0 10.2 7.3L7.9 5A11.6 11.6 0 0 1 12 4.5z",
  history: "M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2.1 5l-1.4 1.4A9 9 0 1 0 13 3zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8z",
  cog: "M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.6a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.6a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z",
  download: "M5 20h14v-2H5zm7-3 5-5-1.4-1.4-2.6 2.6V4h-2v9.2L8.4 10.6 7 12z",
  recalculate: "M17.6 6.4A8 8 0 1 0 19.7 14h-2.1A6 6 0 1 1 12 6a5.9 5.9 0 0 1 4.2 1.8L13 11h7V4z",
  back: "M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z",
  // The list rows' menus (b4): mdi-dots-horizontal for a row's other actions, mdi-chevron-down for the View menu.
  dots: "M4 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0zm6 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0zm6 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0z",
  chevron_down: "M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6z",
  // b5: the Excluded row's Undo (mdi-undo) and Enable (mdi-eye: the entity is shown and counted again) as icon
  // buttons.
  eye: "M12 9a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3m0 8a5 5 0 0 1-5-5 5 5 0 0 1 5-5 5 5 0 0 1 5 5 5 5 0 0 1-5 5m0-12.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5z",
  undo: "M12.5 8c-2.65 0-5.05 1-6.9 2.6L2 7v9h9l-3.62-3.62A7.9 7.9 0 0 1 12.5 9.5c3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z",
  // b5 (owner design 2026-12-14): the toolbar's search field (mdi-magnify), its Select pill
  // (mdi-checkbox-marked-outline) and the database tile's chevron (mdi-chevron-right).
  magnify: "M9.5 3A6.5 6.5 0 0 1 16 9.5c0 1.61-.59 3.09-1.56 4.23l.27.27h.79l5 5-1.5 1.5-5-5v-.79l-.27-.27A6.52 6.52 0 0 1 9.5 16 6.5 6.5 0 0 1 3 9.5 6.5 6.5 0 0 1 9.5 3m0 2C7 5 5 7 5 9.5S7 14 9.5 14 14 12 14 9.5 12 5 9.5 5z",
  checkbox: "M19 19H5V5h10V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8h-2zM7.91 10.08 6.5 11.5 11 16 21 6l-1.41-1.42L11 13.17z",
  // v2.6: the start page's tab (mdi-pulse), "All" (mdi-format-list-bulleted) and closing the check-up (mdi-close).
  pulse: "M3 13h5.79l1.42-5.68L13.3 19h1.6l2.5-6H21v-2h-4.94l-1.6 3.9L11 3H9.4L7.21 11H3z",
  list: "M7 5h14v2H7zm0 8v-2h14v2zM4 4.5A1.5 1.5 0 0 1 5.5 6 1.5 1.5 0 0 1 4 7.5 1.5 1.5 0 0 1 2.5 6 1.5 1.5 0 0 1 4 4.5m0 6A1.5 1.5 0 0 1 5.5 12 1.5 1.5 0 0 1 4 13.5 1.5 1.5 0 0 1 2.5 12 1.5 1.5 0 0 1 4 10.5M7 19v-2h14v2zm-3-2.5A1.5 1.5 0 0 1 5.5 18 1.5 1.5 0 0 1 4 19.5 1.5 1.5 0 0 1 2.5 18 1.5 1.5 0 0 1 4 16.5z",
  close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
  // v2.7: what a row does when it is pushed aside (mdi-pause).
  pause: "M14 19h4V5h-4zM6 19h4V5H6z",
  chevron_right: "M8.6 16.6 13.2 12 8.6 7.4 10 6l6 6-6 6z",
};
export const FILLED = new Set([
  "menu", "home", "zombie", "eye_off", "history", "cog", "download", "recalculate", "back", "magnify", "checkbox",
  "chevron_right", "pulse", "list", "close", "dots", "chevron_down", "undo", "eye", "pause",
]);
// Filled icons whose cut-outs are drawn with the even-odd rule (the others wind their holes for nonzero).
export const EVENODD = new Set(["zombie"]);

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  // Z-20261220-01: every text through id-text.js, so an ID anywhere in it breaks only after "." and "_".
  if (text !== undefined && text !== null) idText(node, text);
  return node;
}

// Makes `nodes` the children of `parent` without moving a node that stays: the others go, the new ones go in around
// the kept ones. A kept node is never taken out of the document, so it keeps its scroll position, its selection and a
// touch in progress (a removed and re-inserted text area loses all three).
export function patchChildren(parent, nodes) {
  const wanted = new Set(nodes);
  for (const child of [...parent.childNodes]) {
    if (!wanted.has(child)) child.remove();
  }
  nodes.forEach((node, index) => {
    const current = parent.childNodes[index] ?? null;
    if (current !== node) parent.insertBefore(node, current);
  });
}

export function svgEl(tag, attributes) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function icon(name) {
  const svg = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  const filled = FILLED.has(name);
  svg.setAttribute("fill", filled ? "currentColor" : "none");
  if (!filled) {
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
  }
  const path = svgEl("path", { d: ICONS[name] });
  if (EVENODD.has(name)) path.setAttribute("fill-rule", "evenodd");
  svg.append(path);
  return svg;
}

export function logo() {
  // The HAGHS mark, inline (no image request).
  const svg = svgEl("svg", { viewBox: "0 0 64 64", "aria-hidden": "true", class: "logo" });
  svg.append(svgEl("rect", { width: "64", height: "64", rx: "15", fill: "#0c8c5f" }));
  svg.append(svgEl("path", {
    d: "M14 32h8l5-14 9 28 5-14h9", fill: "none", stroke: "#fff", "stroke-width": "5",
    "stroke-linecap": "round", "stroke-linejoin": "round",
  }));
  return svg;
}

// Menus fixed to the viewport (P7's zombie ⋯, the updates row's ⋯): the roots from the button up (its shadow root,
// the hosts' shadow roots, the document); a scroll inside any of them reaches that root's capture listener, never
// the window's.
export function scrollRoots(node) {
  const roots = [];
  for (let current = node; current;) {
    const root = current.getRootNode?.();
    if (!root || root === current || roots.includes(root)) break;
    roots.push(root);
    current = root.host ?? null;
  }
  return roots;
}

// The viewport a ⋯ menu may use: the layout viewport without the scrollbars (the root element's client size, the
// window's inner size where there is none), above the phone's bottom tab bar (the shell's `nav.bottom`, fixed).
export function menuViewport(anchor, win, doc) {
  const page = doc?.documentElement;
  let bottom = page?.clientHeight || win?.innerHeight || 0;
  const bar = anchor.getRootNode?.()?.querySelector?.("nav.bottom");
  const barTop = bar?.getBoundingClientRect?.().top;
  if (typeof barTop === "number" && barTop > 0 && barTop < bottom) bottom = barTop;
  return { top: 0, bottom, width: page?.clientWidth || win?.innerWidth || 0 };
}

// The button moved since the menu opened (more than a pixel either way): the page scrolled under the fixed menu.
export function anchorMoved(start, now, tolerance = 1) {
  return Math.abs(now.top - start.top) > tolerance || Math.abs(now.left - start.left) > tolerance;
}

// Whether a scroll event can move the button: the page's own (the document, its root element or body, or no element
// at all) or one of an element that holds the button, across shadow roots. The text of a field scrolling inside it (a
// long search that loses the focus to ⋯ on a phone) or a scroller beside the button holds no button, so an open menu
// stays; a real move of the button is still caught each frame (anchorMoved).
export function scrollMovesAnchor(event, anchor) {
  const target = event?.composedPath?.()[0] ?? event?.target;
  const doc = globalThis.document;
  if (!target || target.nodeType !== 1 || target === doc?.body || target === doc?.documentElement) return true;
  for (let node = anchor; node; node = node.parentNode ?? node.host ?? null) {
    if (node === target) return true;
  }
  return false;
}

// A control inside a closed panel (itself or an ancestor `hidden`) cannot take the focus.
function shown(node) {
  for (let at = node; at; at = at.parentElement) {
    if (at.hidden) return false;
  }
  return true;
}

// The controls to try, in order, to focus again after the page was drawn anew (the shell keeps the focused control
// focused), among the shown ones: those with the same `data-focus-key`, the last first (the shell's loop before b6
// focused each in turn, so the last one that could take the focus kept it), then those that name the key in their
// `data-focus-also` (b6: a history entry whose calculation was focused on its line hands the focus to its Details
// button when that calculation is hidden in closed Details, a short outage, or gone, a fluctuation). The shell stops
// at the first that takes the focus, so a disabled or otherwise unfocusable control is passed over as before.
// `nodes`: the drawn nodes with a focus key.
export function focusCandidates(nodes, focusKey) {
  const list = [...nodes].filter(shown);
  return [
    ...list.filter((node) => node.dataset.focusKey === focusKey).reverse(),
    ...list.filter((node) => (node.dataset.focusAlso ?? "").split(" ").includes(focusKey)),
  ];
}

// The first of `focusCandidates`: the control that takes the focus when every candidate can.
export function focusTarget(nodes, focusKey) {
  return focusCandidates(nodes, focusKey)[0];
}

// b5 (Z-20261214-14): the entry of a row's ⋯ menu that holds the row's entity ID, out of the row itself: "Copy entity
// ID" with the ID in monospace below. A click copies the ID with the export page's copy (export-model.js: the
// Clipboard API in a secure context, else a selection and the browser's copy command, iOS included, focus and scroll
// kept); copied, the menu closes (`closeMenu`, set by the menu); not copied, the menu stays open and the entry says
// so (`failed`), the ID still shown below. `focusKey`: unique per row where one entity has several rows. The menu
// gives the entry its role. `resetCopy()` puts the entry back as it was drawn (caption, no `failed`): at the start of
// each click and whenever a menu that keeps the entry (view-menu.js, rowMenu) opens again.
export function entityIdItem(label, entityId, { focusKey = `copy-${entityId}`, failed = null } = {}) {
  const item = el("button", "eid-item");
  item.type = "button";
  item.dataset.focusKey = focusKey;
  item.dataset.selfClose = "";
  const caption = el("span", "eid-label", label);
  item.append(caption, el("span", "eid", entityId));
  item.resetCopy = () => {
    caption.textContent = label;
    item.classList.remove("failed");
  };
  item.addEventListener("click", async () => {
    item.resetCopy();
    const copied = await copyText(entityId, {
      clipboard: globalThis.navigator?.clipboard, doc: globalThis.document, secure: globalThis.isSecureContext,
    });
    if (copied) {
      caption.textContent = label; // a copy that works after one that did not: the entry reads as before
      item.classList.remove("failed");
      item.closeMenu?.();
      return;
    }
    if (failed) caption.textContent = failed;
    item.classList.add("failed");
  });
  return item;
}
