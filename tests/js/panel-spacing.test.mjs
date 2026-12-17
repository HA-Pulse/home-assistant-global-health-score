// node --test: package Q9b (spacing, v2.6.0b3). No text closer to a card edge than the card's normal inner padding of
// 20 px on phones (settings fields, overview rows, an open "Show the list", the empty-state line), the single-choice
// fields with an arrow of their own and an ellipsis instead of a value cut mid-word, the search placeholder with an
// ellipsis, the Excluded card head wrapping like the other list heads, and the floating bulk buttons on phones.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { BULK_PAGE_STYLES } from "../../custom_components/haghs/panel/frontend/row-actions-bulk.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { pageContext, walk, withDocument } from "./panel-290-fixtures.mjs";

// The body of the first rule in `css` whose selector is exactly `selector` (at the start of a line), whitespace folded.
function rule(css, selector) {
  const escaped = selector.replace(/[.()*+?[\]\\:]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)\\s*${escaped} \\{([^}]*)\\}`).exec(css);
  assert.ok(match, `rule ${selector} exists`);
  return match[1].replace(/\s+/g, " ").trim();
}

// The text of the `@media (max-width: 480px)` block of `css` (up to its closing brace).
function phoneBlock(css) {
  const start = css.indexOf("@media (max-width: 480px) {");
  assert.ok(start >= 0, "phone media block exists");
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") depth -= 1;
    if (depth === 0) return css.slice(start, i + 1);
  }
  assert.fail("phone media block is closed");
}

function px(body, property) {
  const match = new RegExp(`(?:^|[ ;])${property}: ([^;]+);`).exec(body);
  assert.ok(match, `${property} in ${body}`);
  return match[1].trim();
}

// The four sides of a `padding` shorthand in px.
function sides(value) {
  const parts = value.split(/\s+/).map((part) => Number.parseFloat(part));
  const [top, right = top, bottom = top, left = right] = parts;
  return { top, right, bottom, left };
}

const CARD_PADDING = 20; // .card-head { padding: 14px 20px }
const LIST_GUTTER = 8; // ul.rows { padding: 4px 8px 12px }
const BADGE = 28; // .row { grid-template-columns: 28px 1fr auto }

test("the card head keeps 20 px, the base the phone fixes align with", () => {
  assert.equal(sides(px(rule(STYLES, ".card-head"), "padding")).left, CARD_PADDING);
  assert.equal(sides(px(rule(STYLES, "ul.rows"), "padding")).left, LIST_GUTTER);
});

test("R1: a settings field on a phone keeps the card's 20 px on both sides", () => {
  const padding = sides(px(rule(STYLES, ".settings.narrow .field"), "padding"));
  assert.equal(padding.left, CARD_PADDING);
  assert.equal(padding.right, CARD_PADDING);
  // The field error above the fields uses the same 20 px.
  assert.equal(sides(px(rule(STYLES, ".field-err.base"), "padding")).left, CARD_PADDING);
});

test("R2: an overview row on a phone starts at the card head's 20 px (list gutter + row padding)", () => {
  const row = rule(phoneBlock(STYLES), ".row");
  const padding = sides(px(row, "padding"));
  assert.equal(LIST_GUTTER + padding.left, CARD_PADDING);
  assert.equal(LIST_GUTTER + padding.right, CARD_PADDING);
  assert.equal(px(row, "gap"), "10px");
});

test("R3: an open list on a phone keeps 20 px on the right and starts under the row text", () => {
  const row = rule(phoneBlock(STYLES), ".row");
  const textStart = sides(px(row, "padding")).left + BADGE + Number.parseFloat(px(row, "gap"));
  const phone = rule(phoneBlock(DISPLAY_STYLES), "details.list");
  assert.equal(LIST_GUTTER + Number.parseFloat(px(phone, "padding-right")), CARD_PADDING, phone);
  assert.equal(Number.parseFloat(px(phone, "padding-left")), textStart, phone);
  // Wider than 480 px (desktop, and HA's narrow mode up to about 870 px) the desktop row applies, and so does the
  // desktop list: 54 px under the row text, 14 px on the right (8 + 14 = 22). No narrow-only rule may override the
  // phone values (it would win on phones by specificity) or the desktop ones.
  const desktopRow = rule(STYLES, ".row");
  const desktopText = sides(px(desktopRow, "padding")).left + BADGE + Number.parseFloat(px(desktopRow, "gap"));
  const desktop = sides(px(rule(DISPLAY_STYLES, "details.list"), "padding"));
  assert.deepEqual([desktop.left, desktop.right], [desktopText, 14]);
  assert.doesNotMatch(DISPLAY_STYLES, /:host\(\.narrow\) details\.list/);
});

test("R4: a single-choice field draws its own arrow, keeps the text clear of it and ends a long value in an ellipsis", () => {
  const select = rule(STYLES, "select.input");
  assert.match(select, /(?:^|; )appearance: none;/);
  assert.match(select, /-webkit-appearance: none;/);
  assert.match(select, /text-overflow: ellipsis;/);
  assert.match(select, /white-space: nowrap;/);
  assert.match(select, /overflow: hidden;/);
  const right = Number.parseFloat(px(select, "padding-right"));
  // The arrow: two gradients in the theme's secondary text colour (light and dark), no image file or URL.
  assert.doesNotMatch(select, /url\(/);
  const image = px(select, "background-image");
  assert.equal((image.match(/linear-gradient\(/g) ?? []).length, 2);
  assert.equal((image.match(/var\(--hg-fg-2\)/g) ?? []).length, 2);
  assert.match(select, /background-repeat: no-repeat;/);
  assert.equal(px(select, "background-size"), "5px 5px");
  const offsets = [...px(select, "background-position").matchAll(/right (\d+)px center/g)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 2);
  // The arrow's far edge (offset + 5 px) and the text keep at least the input's 12 px between them.
  const arrowStart = Math.max(...offsets) + 5;
  assert.ok(right - arrowStart >= 12, `text ${right} px from the right, arrow ends ${arrowStart} px from it`);
  // The card colour stays (the shorthand of .input); the base padding on the left stays 12 px.
  assert.doesNotMatch(select, /(?:^|; )background:/);
  assert.equal(sides(px(rule(STYLES, ".input, .chips-box"), "padding")).left, 12);
  // Focus ring unchanged; in forced colours the browser's own select returns.
  assert.match(STYLES, /\.input:focus-visible, [^{]*\{\s*outline: 2px solid var\(--hg-accent-line\); outline-offset: 1px;/);
  const forcedStart = STYLES.indexOf("@media (forced-colors: active) {");
  assert.ok(forcedStart >= 0, "forced-colors block exists");
  const forced = STYLES.slice(forcedStart);
  const native = rule(forced, "select.input");
  assert.match(native, /appearance: auto;.*background-image: none;/);
  assert.equal(px(native, "padding-right"), "12px");
});

test("R5: the search field ends a long placeholder in an ellipsis", () => {
  assert.match(rule(DISPLAY_STYLES, ".search"), /text-overflow: ellipsis;/);
  // WebKit also wants it on the placeholder itself.
  assert.match(rule(DISPLAY_STYLES, ".search::placeholder"), /text-overflow: ellipsis;/);
  assert.equal(px(rule(DISPLAY_STYLES, ".search"), "padding"), "7px 10px");
});

test("B1: the empty-state line aligns with the card head and the note below it (20 px)", () => {
  const padding = sides(px(rule(STYLES, ".clear"), "padding"));
  assert.equal(padding.left, CARD_PADDING);
  assert.equal(padding.right, CARD_PADDING);
  assert.equal(sides(px(rule(DISPLAY_STYLES, ".note"), "padding")).left, CARD_PADDING);
});

test("B2 (b5, owner design): the Excluded page head stands outside any card, title and one line, no card head", () =>
  withDocument(async () => {
    const { render } = await import("../../custom_components/haghs/panel/frontend/pages/excluded.js");
    const item = {
      kind: "label", via: "entity", entity_id: "sensor.a", entity_ids: ["sensor.a"], name: "A", label_id: "ignore",
      label_name: "Ignore", pattern: null, helper: null, target_id: null, would_count: false, set_by: "home_assistant",
      undo: { kind: "remove_label", label_id: "ignore" }, device_name: null, integration: "zha",
    };
    for (const items of [[item], []]) {
      const snapshot = { exclusions: { counts: { label: items.length }, items, truncated: false } };
      const page = render(pageContext(snapshot, {}));
      assert.equal(walk(page, (node) => node.className?.split(" ").includes("card-head")).length, 0);
      const [head] = walk(page, (node) => node.className === "page-head");
      assert.ok(head && head.parent === page, "the page head is a child of the page, not of a card");
      assert.deepEqual(head.children.map((node) => node.className), ["page-title", "page-sub"]);
    }
    // History keeps its card head (its own page); the wrap rule stays for it.
    assert.match(rule(DISPLAY_STYLES, ":host(.narrow) .card-head.wrap .cap"), /flex-basis: 100%; margin-left: 0;/);
  }));

test("B4: the selection's dock on a phone keeps 12 px at the sides and 8 px above (b6: the dock replaces the floating buttons)", () => {
  const padding = sides(px(rule(BULK_PAGE_STYLES, ":host(.narrow) .bulk-dock"), "padding"));
  assert.equal(padding.left, 12);
  assert.equal(padding.right, 12);
  assert.equal(padding.top, 8);
});

test("B7: selecting rows keep the card's 20 px on desktop and phones (Zombies rows at the card edge, Excluded rows in the 8 px gutter)", () => {
  const listGutter = sides(px(rule(STYLES, "ul.rows"), "padding")).left;
  for (const host of ["", ":host(.narrow) "]) {
    assert.equal(px(rule(BULK_PAGE_STYLES, `${host}.zrow.sel`), "padding-left"), "20px");
    assert.equal(listGutter + Number.parseFloat(px(rule(BULK_PAGE_STYLES, `${host}.xrow.sel`), "padding-left")), 20);
  }
  assert.doesNotMatch(BULK_PAGE_STYLES, /\.sel \{[^}]*padding-left: 10px/);
});

test("B9: a group head in select mode puts its checkbox in the rows' 20 px column", () => {
  assert.equal(px(rule(BULK_PAGE_STYLES, ".ghead-sel"), "padding-left"), "20px");
  assert.equal(px(rule(BULK_PAGE_STYLES, ".ghead-sel .ghead"), "padding-left"), "0");
});

test("B8: an entity ID in the delete dialog wraps inside its box instead of running past the border", () => {
  const source = readFileSync(new URL("../../custom_components/haghs/panel/frontend/row-actions-irreversible.js", import.meta.url), "utf8");
  assert.match(rule(source, "code"), /overflow-wrap: anywhere;/);
});
