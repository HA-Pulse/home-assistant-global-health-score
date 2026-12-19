// HAGHS panel, b4 (U2): the menus of the list pages.
// `viewMenu`: the Zombies page's one line "View: By integration · Name A to Z" that opens the choices of grouping,
// group order (only with groups) and sort; a popover under the line on wide screens, a sheet at the bottom on phones
// (displays-styles.js). It is a disclosure: the button says whether it is open (aria-expanded) and names the panel it
// opens; Escape and Close shut it and give the focus back to the button; a click elsewhere on the page shuts it too,
// in place without drawing the page again, so what that click opened (a row's ⋯ menu) stays and the focus stays
// where the click put it. That click is heard in the capture phase, before the clicked control's own handler: a
// control that draws the page at once (a group header, Show more, Select several) then draws it with View closed.
// The choices and their storage per browser are the ones the three toggle rows had (zombie-sort.js); open stays open
// while a choice redraws the page, so several can be changed in one go.
// `rowMenu`: the ⋯ button of a list row with its other actions (the updates page: Open in Home Assistant next to
// Install…). The zombie row's ⋯ comes from P7's module (row-actions-irreversible.js, zombieMoreMenu).
import { groupModes, groupOrderModes, sortModes } from "./displays.js";
import { anchorMoved, el, icon, menuViewport, scrollMovesAnchor, scrollRoots } from "./dom.js";
import { format } from "./view-model.js";
import { writeGroupOrder, writeSortOrder } from "./zombie-sort.js";

export const VIEW_PANEL_ID = "haghs-zombie-view";

// The line on the button: the grouping and the row sort as the choices name them.
export function viewSummary(texts, model) {
  return format(texts, "panel_view_summary", viewParts(texts, model));
}

function viewParts(texts, model) {
  const group = groupModes(texts).find((option) => option.mode === model.mode)?.label ?? "";
  const sort = sortModes(texts).find((option) => option.sort === model.sort)?.label ?? "";
  return { group, sort };
}

// One labelled row of toggle buttons (the old seg controls, now inside the menu).
function choiceRow(t, { className, label, options, current, focus, choose }) {
  const box = el("div", "view-group");
  const caption = el("span", "view-label", t(label));
  const seg = el("div", className);
  seg.setAttribute("role", "group");
  seg.setAttribute("aria-label", t(label));
  for (const option of options) {
    const button = el("button", null, option.label);
    button.type = "button";
    button.dataset.focusKey = focus(option);
    button.setAttribute("aria-pressed", String(option.value === current));
    button.addEventListener("click", () => choose(option.value));
    seg.append(button);
  }
  box.append(caption, seg);
  return box;
}

// The View line and its menu. `state`: the page's state (mode, groupOrder, sort, viewOpen); `model`: zombieView's
// result (the valid choices); `scope`: the node a click outside the menu closes it in (the page); `host`: the node
// that carries the class `view-open` while the menu is open (b5: the list's toolbar; the card before), taken off when
// a click outside closes it.
export function viewMenu(ctx, state, model, scope = null, host = null) {
  const t = (key, values) => ctx.t(key, values);
  const open = state.viewOpen === true;
  const wrap = el("div", "view-menu");
  const toggle = el("button", "btn view-toggle");
  toggle.type = "button";
  toggle.dataset.focusKey = "view-menu";
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-controls", VIEW_PANEL_ID);
  // b5 (owner design): the pill shows "By device · Name A to Z"; its name for screen readers keeps "View: …".
  const { group, sort } = viewParts(ctx.texts, model);
  toggle.setAttribute("aria-label", viewSummary(ctx.texts, model));
  toggle.append(el("span", null, `${group} · ${sort}`), icon("chevron_down"));
  // Escape, Close, the button itself: the page is drawn again and the focus goes back to the button.
  const close = () => {
    state.viewOpen = false;
    state.viewFocus = true;
    ctx.redraw();
  };
  // A click elsewhere: closed where it stands, no redraw (a redraw would throw away what that click just drew).
  const shut = () => {
    state.viewOpen = false;
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    host?.classList?.remove("view-open");
  };
  toggle.addEventListener("click", () => {
    if (state.viewOpen === true) {
      close();
      return;
    }
    state.viewOpen = true;
    ctx.redraw();
  });
  const redraw = () => ctx.redraw();
  const panel = el("div", "view-panel");
  panel.id = VIEW_PANEL_ID;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", t("panel_view"));
  panel.hidden = !open;
  panel.append(el("div", "view-title", t("panel_view")));
  panel.append(choiceRow(t, {
    className: "seg", label: "panel_group_by", current: model.mode,
    options: groupModes(ctx.texts).map((option) => ({ value: option.mode, label: option.label })),
    focus: (option) => `group-${option.value}`,
    choose: (mode) => {
      state.mode = mode;
      redraw();
    },
  }));
  // The group order only where there are groups; without them the choice is not drawn.
  if (model.mode !== "none") {
    panel.append(choiceRow(t, {
      className: "seg group-order", label: "panel_group_order_by", current: model.groupOrder,
      options: groupOrderModes(ctx.texts).map((option) => ({ value: option.order, label: option.label })),
      focus: (option) => `group-order-${option.value}`,
      choose: (order) => {
        state.groupOrder = order;
        writeGroupOrder(order);
        redraw();
      },
    }));
  }
  panel.append(choiceRow(t, {
    className: "seg sort", label: "panel_sort_by", current: model.sort,
    options: sortModes(ctx.texts).map((option) => ({ value: option.sort, label: option.label })),
    focus: (option) => `sort-${option.value}`,
    choose: (sort) => {
      state.sort = sort;
      writeSortOrder(sort);
      redraw();
    },
  }));
  const done = el("button", "btn view-close", t("panel_close"));
  done.type = "button";
  done.dataset.focusKey = "view-close";
  done.addEventListener("click", () => close());
  panel.append(done);
  wrap.append(toggle, panel);
  wrap.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || state.viewOpen !== true) return;
    event.stopPropagation?.(); // the page's own Escape (leaving Select several) waits for the next one
    close();
  });
  if (open && scope) {
    // Capture phase: closed before the clicked control redraws the page (else the new page would draw it open).
    scope.addEventListener("click", (event) => {
      if (!state.viewOpen || event.composedPath?.().includes(wrap)) return;
      shut();
    }, true);
  }
  // Closed by Escape, Close or the button: the focus goes back to the button once the page is drawn again.
  if (state.viewFocus) {
    state.viewFocus = false;
    queueMicrotask(() => toggle.focus?.());
  }
  return wrap;
}

// --- The ⋯ menu of a list row ----------------------------------------------------------------------------------

// Where the open menu sits: under its button with the right edges aligned, or above it when the room below is
// smaller than the menu and the room above larger; fixed to the viewport, so a card's `overflow: hidden` never cuts it.
// A button in the middle of a narrow screen (the row wraps, b6 test at 390–500 px) moves the menu right until its left
// edge keeps `gap` to the viewport's left edge.
export function rowMenuPlacement(anchor, menu, viewport, gap = 4) {
  const below = viewport.height - anchor.bottom - gap;
  const up = menu.height > below && anchor.top > below;
  const fits = viewport.width - gap - (menu.width ?? 0);
  return {
    up,
    top: up ? Math.max(0, anchor.top - gap - menu.height) : anchor.bottom + gap,
    right: Math.max(0, Math.min(viewport.width - anchor.right, fits)),
  };
}

// The gap between the row menu and its button; the menu keeps it to the viewport's left edge. On the right the menu
// stays aligned with its button (0 px from the edge at the least); its max-width is the viewport less this gap on each
// side. Opening downwards it may reach the bottom of the viewport (above the tab bar), as rowMenuPlacement counts it.
const ROW_MENU_GAP = 4;
// A menu at most this much taller than its room is not capped: rounding of fractional boxes, not a real overflow.
const ROW_MENU_SLACK = 0.5;

// Puts the open row menu next to its button (rowMenuPlacement) inside the viewport a menu may use (menuViewport: no
// scrollbar, above the phone's bottom tab bar). It is first fixed at the origin with its final width limits and
// measured there: that gives the size it will be drawn at and corrects both axes for a container that moves the origin
// of fixed elements (a transform), as placeMenu does for the zombie menu. A menu taller than the room on its side gets
// that room as its height and scrolls (as placeMenu's maxHeight). Without layout it stays where the style puts it;
// without a viewport width it gets no width limits. Returns the placement, or null.
export function placeRowMenu(menu, anchor, win = globalThis, doc = win?.document ?? globalThis.document) {
  if (typeof anchor?.getBoundingClientRect !== "function" || typeof menu?.getBoundingClientRect !== "function") return null;
  const view = menuViewport(anchor, win, doc);
  const widest = view.width - 2 * ROW_MENU_GAP;
  Object.assign(menu.style, {
    position: "fixed", top: "0px", right: "0px", left: "auto", maxHeight: "", overflowY: "",
    maxWidth: widest > 0 ? `${widest}px` : "", minWidth: widest > 0 ? `min(220px, ${widest}px)` : "",
  });
  const origin = menu.getBoundingClientRect();
  const rect = anchor.getBoundingClientRect();
  const place = rowMenuPlacement(rect, origin, { width: view.width, height: view.bottom }, ROW_MENU_GAP);
  // Up: from its top (0 at the least) to the gap above the button; down: from its top to the bottom, the same room
  // rowMenuPlacement uses to decide that the menu fits below.
  const room = Math.max(0, place.up ? rect.top - ROW_MENU_GAP - place.top : view.bottom - place.top);
  // `right: 0` lands on the container's right edge (origin.right), `top: 0` on its top (origin.top).
  Object.assign(menu.style, {
    top: `${place.top - origin.top}px`, right: `${place.right - (view.width - origin.right)}px`,
    ...(origin.height > room + ROW_MENU_SLACK ? { maxHeight: `${room}px`, overflowY: "auto" } : {}),
  });
  return place;
}

// What moves the fixed menu away from its button: on the window, and a scroll on every root up from the button.
const MOVES = ["scroll", "wheel", "touchmove", "resize"];

// The ⋯ button with `items` (links or buttons) in its menu; [] without items. Escape closes it and gives the focus
// back to the button; a click outside, a scroll, a wheel or touch move or a resize closes it too, as does a button
// that moves or leaves the page. A scroll inside a shadow root (HA's own scroll container) never reaches the window,
// so the menu also listens on every root up from its button (scrollRoots, as P7's zombie ⋯ menu does).
export function rowMenu(ctx, items, focusKey) {
  const entries = items.filter(Boolean);
  if (entries.length === 0) return [];
  const wrap = el("span", "row-menu");
  const button = el("button", "dots");
  button.type = "button";
  button.dataset.focusKey = focusKey;
  button.setAttribute("aria-label", ctx.t("panel_action_more"));
  button.title = ctx.t("panel_action_more");
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.append(icon("dots"));
  const menu = el("div", "row-menu-list");
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  for (const entry of entries) {
    entry.setAttribute("role", "menuitem");
    // An entry that closes the menu itself when it is done ("Copy entity ID", dom.js) gets the focus back on ⋯.
    // A copy that ends after the menu was closed and opened again leaves the new opening alone.
    if (entry.dataset?.selfClose !== undefined) {
      entry.closeMenu = () => close(true);
      entry.addEventListener("click", () => {
        const token = openings;
        entry.closeMenu = () => {
          if (token === openings) close(true);
        };
      });
    } else {
      entry.addEventListener("click", () => close());
    }
    menu.append(entry);
  }
  wrap.append(button, menu);
  const outside = (event) => {
    if (!event.composedPath?.().includes(wrap)) close();
  };
  // A scroll that cannot move the button (the search field's own text, b6) leaves the menu open (scrollMovesAnchor).
  const moved = (event) => {
    if (event?.composedPath?.().includes(menu)) return;
    if (event?.type === "scroll" && !scrollMovesAnchor(event, button)) return;
    close();
  };
  let roots = [];
  let frame = null;
  let openings = 0;
  // Each frame: the button moved (a scrollbar drag, keys) or left the page (a redraw): the menu closes.
  function watch(start) {
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== "function" || !start) return;
    frame = raf(() => {
      frame = null;
      if (menu.hidden) return;
      if (button.isConnected === false || anchorMoved(start, button.getBoundingClientRect())) close();
      else watch(start);
    });
  }
  function close(focus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    globalThis.document?.removeEventListener?.("click", outside, true);
    for (const type of MOVES) globalThis.removeEventListener?.(type, moved, true);
    for (const root of roots) root.removeEventListener?.("scroll", moved, true);
    roots = [];
    if (frame !== null) globalThis.cancelAnimationFrame?.(frame);
    frame = null;
    if (focus) button.focus?.();
  }
  function openMenu() {
    openings += 1;
    // An entry kept from the last opening ("Copy entity ID" after a failed copy) reads as drawn again.
    for (const entry of entries) entry.resetCopy?.();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const rect = button.getBoundingClientRect?.();
    placeRowMenu(menu, button);
    globalThis.document?.addEventListener?.("click", outside, true);
    for (const type of MOVES) globalThis.addEventListener?.(type, moved, { capture: true, passive: true });
    roots = scrollRoots(button);
    for (const root of roots) root.addEventListener?.("scroll", moved, { capture: true, passive: true });
    watch(rect ?? null);
    entries[0].focus?.();
  }
  button.addEventListener("click", () => (menu.hidden ? openMenu() : close()));
  wrap.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || menu.hidden) return;
    event.stopPropagation?.();
    close(true);
  });
  return [wrap];
}
