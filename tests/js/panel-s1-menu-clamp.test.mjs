// The row ⋯ menu stays inside the viewport on a narrow screen (b6 test, 18.12.: at 390–500 px the Updates row's menu
// opened past the left edge, "Open in Home Assistant" and "Copy entity ID" half visible).
import assert from "node:assert/strict";
import test from "node:test";

import { menuViewport as domViewport } from "../../custom_components/haghs/panel/frontend/dom.js";
import { menuViewport } from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { placeRowMenu, rowMenu, rowMenuPlacement } from "../../custom_components/haghs/panel/frontend/view-menu.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { FakeTarget, LayoutNode, setGlobals } from "./panel-290-fixtures.mjs";

test("row ⋯ menu placement: a button mid-screen moves the menu right until its left edge keeps the gap", () => {
  // 390 px wide, the wrapped row puts ⋯ at 172–216 (measured in the offline panel): a 220 px menu aligned to the
  // button's right edge would start at -4.
  const viewport = { width: 390, height: 900 };
  assert.deepEqual(rowMenuPlacement({ top: 200, bottom: 240, right: 216 }, { height: 120, width: 220 }, viewport),
    { up: false, top: 244, right: 166 });
  // At 500 px the same menu fits with its right edge on the button's: unchanged.
  assert.deepEqual(rowMenuPlacement({ top: 200, bottom: 240, right: 300 }, { height: 120, width: 220 },
    { width: 500, height: 900 }), { up: false, top: 244, right: 200 });
  // Exactly on the gap: unchanged; one pixel more to the left: moved by that pixel.
  assert.deepEqual(rowMenuPlacement({ top: 0, bottom: 40, right: 224 }, { height: 10, width: 220 }, viewport),
    { up: false, top: 44, right: 166 });
  assert.deepEqual(rowMenuPlacement({ top: 0, bottom: 40, right: 223 }, { height: 10, width: 220 }, viewport),
    { up: false, top: 44, right: 166 });
  // A menu wider than the screen: right 0 (the max-width the menu gets keeps it inside).
  assert.deepEqual(rowMenuPlacement({ top: 0, bottom: 40, right: 100 }, { height: 10, width: 500 }, viewport),
    { up: false, top: 44, right: 0 });
  // The gap is a parameter here too.
  assert.deepEqual(rowMenuPlacement({ top: 200, bottom: 240, right: 216 }, { height: 120, width: 220 }, viewport, 0),
    { up: false, top: 240, right: 170 });
});

test("menuViewport moved to dom.js; the zombie menu module still exports the same function", () => {
  assert.equal(menuViewport, domViewport);
});

// A layout: the viewport is `client` wide (a scrollbar makes innerWidth larger), the fixed origin of the menu's
// container is moved by `shift` ({ x, y }: its right edge x px left of the viewport's, its top y px down), a bottom
// tab bar may start at `bar`, and the menu is drawn `size` big where its style puts it (width capped by maxWidth).
function layout({ anchor, size, client = 390, inner = client, height = 900, shift = { x: 0, y: 0 }, bar = null }) {
  const root = {
    querySelector: (selector) => (selector === "nav.bottom" && bar !== null
      ? { getBoundingClientRect: () => ({ top: bar }) } : null),
  };
  class Node extends LayoutNode {
    getBoundingClientRect() {
      if (this.className === "row-menu-list") {
        const cap = Number.parseFloat(this.style.maxWidth ?? "Infinity");
        const width = Math.min(size.width, cap);
        const right = client - shift.x - Number.parseFloat(this.style.right ?? "0");
        const top = shift.y + Number.parseFloat(this.style.top ?? "0");
        return { left: right - width, right, top, bottom: top + size.height, width, height: size.height };
      }
      if (this.className === "dots") return { ...anchor };
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    }

    getRootNode() {
      return root;
    }
  }
  const doc = Object.assign(new FakeTarget(), {
    createElement: (tag) => new Node(tag),
    createElementNS: (_ns, tag) => new Node(tag),
    documentElement: { clientWidth: client, clientHeight: height },
  });
  return { doc, win: { innerWidth: inner, innerHeight: height, document: doc } };
}

function openOn(options) {
  const { doc, win } = layout(options);
  const events = new FakeTarget();
  const restore = setGlobals({
    document: doc,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    innerHeight: win.innerHeight,
    innerWidth: win.innerWidth,
  });
  try {
    const link = Object.assign(doc.createElement("a"), { href: "/config/updates", _text: EN.panel_fix_open });
    const [wrap] = rowMenu({ t: (key, values) => format(EN, key, values) }, [link], "more-update.a");
    const [button, menu] = wrap.children;
    button.click();
    return { style: { ...menu.style }, drawn: menu.getBoundingClientRect() };
  } finally {
    restore();
  }
}

const MID = { top: 200, bottom: 240, left: 172, right: 216, width: 44, height: 40 };
const MENU = { width: 220, height: 120 };

test("the row ⋯ menu opens inside a 390 px viewport, with its width limits set before it is measured", () => {
  const plain = openOn({ anchor: MID, size: MENU });
  assert.equal(plain.style.position, "fixed");
  assert.equal(plain.style.right, "166px");
  assert.equal(plain.style.top, "244px");
  assert.equal(plain.style.maxWidth, "382px");
  assert.equal(plain.style.minWidth, "min(220px, 382px)");
  assert.deepEqual([plain.drawn.left, plain.drawn.top], [4, 244]);
  // A button at the right edge: right edges aligned as before.
  const wide = openOn({ anchor: { ...MID, left: 330, right: 374 }, size: MENU });
  assert.deepEqual([wide.style.right, wide.drawn.left], ["16px", 154]);
  // A menu wider than the screen is drawn at the max-width, 4 px from both edges.
  const big = openOn({ anchor: MID, size: { width: 500, height: 120 } });
  assert.deepEqual([big.drawn.left, big.drawn.right], [4, 386]);
});

test("the row ⋯ menu uses the layout viewport: a scrollbar does not shift it off its button", () => {
  // 400 px window, 15 px scrollbar: the layout viewport is 385 px, a button at the right edge of the content.
  const placed = openOn({ anchor: { ...MID, left: 330, right: 374 }, size: MENU, client: 385, inner: 400 });
  assert.equal(placed.drawn.right, 374);
  assert.equal(placed.style.maxWidth, "377px");
});

test("the row ⋯ menu is corrected on both axes for a container that moves the fixed origin", () => {
  // The container's right edge sits 30 px left of the viewport's and its top 50 px down.
  const moved = openOn({ anchor: MID, size: MENU, shift: { x: 30, y: 50 } });
  assert.deepEqual([moved.drawn.left, moved.drawn.top], [4, 244]);
  assert.deepEqual([moved.style.right, moved.style.top], ["136px", "194px"]);
  // Its right edge 20 px right of the viewport's (shift < 0): still under the button, right edges aligned.
  const wider = openOn({ anchor: { ...MID, left: 330, right: 374 }, size: MENU, shift: { x: -20, y: 0 } });
  assert.deepEqual([wider.drawn.right, wider.style.right], [374, "36px"]);
});

test("the row ⋯ menu opens above its button when the phone's bottom tab bar leaves too little room below", () => {
  // 844 px high, tab bar from 788: a button ending at 700 has 84 px below the gap, less than the 120 px menu.
  const phone = openOn({ anchor: { ...MID, top: 660, bottom: 700 }, size: MENU, height: 844, bar: 788 });
  assert.deepEqual([phone.drawn.top, phone.drawn.top + MENU.height], [536, 656]);
  // Without the bar the same button has room below.
  const free = openOn({ anchor: { ...MID, top: 660, bottom: 700 }, size: MENU, height: 844 });
  assert.equal(free.drawn.top, 704);
});

// Review round 2 (/code-review on 84d6813): a menu taller than the room on its side is capped to that room and
// scrolls, as the zombie menu's placeMenu does; one that fits gets no height limit.
test("the row ⋯ menu taller than the room on its side gets that room as its height and scrolls", () => {
  // 844 px high, tab bar from 788: 444 px below a button ending at 340, 296 above; a 500 px menu stays below.
  const down = openOn({ anchor: { ...MID, top: 300, bottom: 340 }, size: { width: 220, height: 500 }, height: 844,
    bar: 788 });
  assert.deepEqual([down.style.top, down.style.maxHeight, down.style.overflowY], ["344px", "444px", "auto"]);
  // More room above than below: flipped up, from the top edge to 4 px above the button.
  const up = openOn({ anchor: { ...MID, top: 600, bottom: 640 }, size: { width: 220, height: 700 }, height: 844,
    bar: 788 });
  assert.deepEqual([up.style.top, up.style.maxHeight, up.style.overflowY], ["0px", "596px", "auto"]);
  // A menu that fits: no height limit, no scrolling.
  const fits = openOn({ anchor: MID, size: MENU });
  assert.deepEqual([fits.style.maxHeight, fits.style.overflowY], ["", ""]);
});

// Review round 3 (/code-review on d2299c6): fractional boxes must not cap a menu that fits.
test("the row ⋯ menu that fits up to rounding is not capped; half a pixel more is", () => {
  // Up: the room above is 600.33 - 4 - top, which comes out as 120.69999999999999 for a 120.7 px menu.
  const anchor = { ...MID, top: 600.33, bottom: 640.33 };
  const fits = openOn({ anchor, size: { width: 220, height: 120.7 }, height: 844, bar: 700 });
  assert.deepEqual([fits.style.maxHeight, fits.style.overflowY], ["", ""]);
  // Down, 444 px of room below a button ending at 340 (tab bar at 788): 444.3 fits, 444.6 is capped to 444.
  const low = { ...MID, top: 300, bottom: 340 };
  const just = openOn({ anchor: low, size: { width: 220, height: 444.3 }, height: 844, bar: 788 });
  assert.deepEqual([just.style.top, just.style.maxHeight], ["344px", ""]);
  const over = openOn({ anchor: low, size: { width: 220, height: 444.6 }, height: 844, bar: 788 });
  assert.deepEqual([over.style.maxHeight, over.style.overflowY], ["444px", "auto"]);
});

// Review round 4 (/code-review on d3102fe): the height cap uses the room the up/down choice uses, so a menu that the
// choice keeps below (it fits above the tab bar) never gets a scrollbar.
test("the row ⋯ menu that fits below by the up/down choice gets no height cap", () => {
  // 444 px below a button ending at 340 (tab bar at 788): a 443 px menu opens down to 787 and is drawn whole.
  const low = { ...MID, top: 300, bottom: 340 };
  for (const height of [441, 443, 444]) {
    const menu = openOn({ anchor: low, size: { width: 220, height }, height: 844, bar: 788 });
    assert.deepEqual([menu.drawn.top, menu.style.maxHeight, menu.style.overflowY], [344, "", ""], `${height} px`);
  }
});

test("the row ⋯ menu without a viewport width gets no width limits instead of a zero width", () => {
  const blind = openOn({ anchor: MID, size: MENU, client: 0, inner: 0 });
  assert.deepEqual([blind.style.maxWidth, blind.style.minWidth], ["", ""]);
  assert.equal(blind.style.position, "fixed");
});

test("placeRowMenu without layout leaves the menu alone", () => {
  assert.equal(placeRowMenu({ style: {} }, {}, {}), null);
  assert.equal(placeRowMenu({ style: {}, getBoundingClientRect: () => ({}) }, {}, {}), null);
});
