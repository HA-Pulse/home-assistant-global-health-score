// The row ⋯ menu stays inside the viewport on a narrow screen (b6 test, 18.12.: at 390–500 px the Updates row's menu
// opened past the left edge, "Open in Home Assistant" and "Copy entity ID" half visible).
import assert from "node:assert/strict";
import test from "node:test";

import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { rowMenu, rowMenuPlacement } from "../../custom_components/haghs/panel/frontend/view-menu.js";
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

// A node whose menu is drawn where its style puts it, in a container whose right edge (the reference of a fixed
// `right` under a transform on an ancestor) is `shift` px left of the viewport's, and whose ⋯ button sits at `anchor`.
function layout(anchor, shift, menuSize) {
  return class extends LayoutNode {
    getBoundingClientRect() {
      if (this.className === "row-menu-list") {
        const right = 390 - shift - Number.parseFloat(this.style.right ?? "0");
        return { left: right - menuSize.width, right, top: 0, bottom: menuSize.height, ...menuSize };
      }
      if (this.className === "dots") return { ...anchor };
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    }
  };
}

function openOn(anchor, shift) {
  const Node = layout(anchor, shift, { width: 220, height: 120 });
  const doc = Object.assign(new FakeTarget(), {
    createElement: (tag) => new Node(tag),
    createElementNS: (_ns, tag) => new Node(tag),
  });
  const win = new FakeTarget();
  const restore = setGlobals({
    document: doc,
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    innerHeight: 900,
    innerWidth: 390,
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

test("the row ⋯ menu opens inside a 390 px viewport with a max-width, also when a container moves its origin", () => {
  const anchor = { top: 200, bottom: 240, left: 172, right: 216, width: 44, height: 40 };
  const plain = openOn(anchor, 0);
  assert.equal(plain.style.right, "166px");
  assert.equal(plain.style.maxWidth, "382px");
  assert.equal(plain.drawn.left, 4);
  // The container's right edge sits 30 px left of the viewport's: the placement alone leaves the menu at -26,
  // the measured correction moves it back to the gap.
  const moved = openOn(anchor, 30);
  assert.equal(moved.style.right, "136px");
  assert.equal(moved.drawn.left, 4);
  // A button at the right edge: nothing to correct.
  const wide = openOn({ ...anchor, left: 330, right: 374 }, 0);
  assert.equal(wide.style.right, "16px");
  assert.equal(wide.drawn.left, 154);
});
