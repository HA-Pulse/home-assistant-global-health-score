// node --test: Z-20261214-15 (b5), the Z-14 lists in the light theme as well as the dark one. The list card is the
// card colour with a 1 px divider border; the toolbar is a light green tint with a greenish border, its fields and
// buttons on the card colour; green and amber text reach 4.5:1 (WCAG AA) on every surface they sit on, in both themes.
// Surfaces are HA's theme variables, with HA's defaults as fallbacks.
import assert from "node:assert/strict";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";

// HA's default theme: light page #fafafa and card #fff; dark page #111111 and card #1c1c1c; the warning colour #ffa600.
const LIGHT = { page: "#fafafa", card: "#ffffff" };
const DARK = { page: "#111111", card: "#1c1c1c" };
const HA_WARNING = "#ffa600";

// --- WCAG contrast (the panel-q9 helpers, with alpha compositing for the rgba tints) ------------------------------

const hexRgb = (hex) => /^#([0-9a-f]{6})$/i.exec(hex)[1].match(/../g).map((d) => Number.parseInt(d, 16));
const toHex = (rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

function luminance(hex) {
  const [r, g, b] = hexRgb(hex).map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// `rgba(r, g, b, a)` painted over the opaque `under`.
function over(rgba, under) {
  const match = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([.\d]+)\)$/.exec(rgba);
  assert.ok(match, `not an rgba value: ${rgba}`);
  const alpha = Number(match[4]);
  const base = hexRgb(under);
  return toHex([1, 2, 3].map((i, index) => Number(match[i]) * alpha + base[index] * (1 - alpha)));
}

// The value of a custom property in the first rule of `css` whose selector is exactly `selector`.
function variable(css, selector, name) {
  const rule = new RegExp(`(?:^|\\n)${selector.replace(/[.()*+?[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css);
  assert.ok(rule, `no rule ${selector}`);
  const value = new RegExp(`${name}:\\s*([^;]+);`).exec(rule[1].replace(/\/\*[\s\S]*?\*\//g, ""));
  assert.ok(value, `no ${name} in ${selector}`);
  return value[1].trim();
}

function rule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `no rule ${selector}`);
  return match[1];
}

const light = (name) => variable(STYLES, ":host", name);
const dark = (name) => variable(STYLES, ":host(.dark)", name);

function atLeastAA(text, backgrounds) {
  for (const [where, background] of Object.entries(backgrounds)) {
    const ratio = contrast(text, background);
    assert.ok(ratio >= 4.5, `${text} on ${where} (${background}): ${ratio.toFixed(2)}`);
  }
}

// --- Surfaces -----------------------------------------------------------------------------------------------------

test("light and dark: the surfaces are HA's theme variables (card, divider, page) with HA's defaults as fallback", () => {
  assert.equal(light("--hg-card"), "var(--card-background-color, #fff)");
  assert.equal(light("--hg-line"), "var(--divider-color, rgba(0, 0, 0, .12))");
  assert.match(rule(STYLES, ":host"), /background: var\(--primary-background-color, #fafafa\);/);
  // Dark mode does not redefine the surfaces: HA's dark theme sets the same variables.
  for (const name of ["--hg-card", "--hg-line"]) assert.doesNotMatch(rule(STYLES, ":host(.dark)"), new RegExp(`${name}:`));
});

test("the list card below a toolbar: the card colour with a 1 px divider border, set apart from the page", () => {
  const card = rule(DISPLAY_STYLES, ".list-toolbar + .card");
  assert.match(card, /background: var\(--hg-card\);/);
  assert.match(card, /border: 1px solid var\(--hg-line\);/);
});

test("the toolbar: a light green tint with a greenish border in light, a lighter neutral one in dark; fields on the card colour", () => {
  const toolbar = rule(DISPLAY_STYLES, ".filters.list-toolbar");
  assert.match(toolbar, /background: var\(--hg-toolbar-bg\);/);
  assert.match(toolbar, /border: 1px solid var\(--hg-toolbar-line\);/);
  const greenish = (value) => {
    const [r, g, b, a] = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([.\d]+)\)$/.exec(value).slice(1).map(Number);
    return g > r && g > b && a > 0 && a < 1;
  };
  assert.ok(greenish(light("--hg-toolbar-bg")), light("--hg-toolbar-bg"));
  assert.ok(greenish(light("--hg-toolbar-line")), light("--hg-toolbar-line"));
  // b5 (owner design): dark, a neutral surface a little lighter than the card, so the search field (card colour)
  // sits darker in it; a subtle light border.
  const darkTint = over(dark("--hg-toolbar-bg"), DARK.page);
  const [r, g, b] = hexRgb(darkTint);
  assert.ok(r === g && g === b, darkTint);
  assert.ok(luminance(darkTint) > luminance(DARK.card), darkTint);
  assert.match(dark("--hg-toolbar-line"), /^rgba\(255, 255, 255, \.1\d\)$/);
  // A light tint: the area stays close to the page (no darker than #e5e5e5's luminance), the border clearly visible.
  const tint = over(light("--hg-toolbar-bg"), LIGHT.page);
  assert.ok(luminance(tint) > luminance("#e5e5e5"), tint);
  assert.notEqual(tint, LIGHT.page);
  assert.match(DISPLAY_STYLES, /\.list-toolbar \.search, \.list-toolbar \.btn, \.list-toolbar \.seg \{ background: var\(--hg-card\); \}/);
  // b5 (owner design): the search field is a box with the magnifier; the box carries the greenish border.
  const box = rule(DISPLAY_STYLES, ".list-toolbar .search-box");
  assert.match(box, /background: var\(--hg-card\);/);
  assert.match(box, /border: 1px solid var\(--hg-toolbar-line\);/);
  assert.match(rule(DISPLAY_STYLES, ".list-toolbar .search-box .search"), /border: 0;/);
});

// --- Text colours -------------------------------------------------------------------------------------------------

test("light: the green text (active navigation, links, points) reaches 4.5:1 on the card, page, toolbar and tints", () => {
  const green = light("--hg-accent-fg");
  atLeastAA(green, {
    card: LIGHT.card,
    page: LIGHT.page,
    toolbar: over(light("--hg-toolbar-bg"), LIGHT.page),
    "pressed filter": over(light("--hg-accent-soft"), LIGHT.card),
    "points chip": over(light("--hg-accent-soft"), LIGHT.card),
  });
  assert.match(rule(STYLES, ".tabs .tab.on"), /color: var\(--hg-accent-fg\)/);
  assert.match(rule(STYLES, ".bottom .bottom-tab.on"), /color: var\(--hg-accent-fg\)/);
  assert.match(rule(DISPLAY_STYLES, ".seg button[aria-pressed=\"true\"]"), /color: var\(--hg-accent-fg\)/);
});

test("light: the amber text (points, 'counts as a zombie otherwise') reaches 4.5:1 on the card and HA's light grey", () => {
  const amber = light("--hg-warn-fg");
  atLeastAA(amber, { card: LIGHT.card, page: LIGHT.page, "light grey": "#e5e5e5" });
  const chip = rule(DISPLAY_STYLES, ".chip.warn");
  assert.match(chip, /color: var\(--hg-warn-fg\);/);
  assert.match(chip, /background: var\(--hg-card\);/);
  assert.match(rule(STYLES, ".ic.warn"), /color: var\(--hg-warn-fg\)/);
  // b5 (owner design): the row's chip keeps these colours (its own rule sets font and size only).
  assert.doesNotMatch(rule(DISPLAY_STYLES, ".badges .chip.warn"), /color|background/);
});

test("dark: the green and the theme's warning colour reach 4.5:1 on the card, page, toolbar and tints", () => {
  const green = dark("--hg-accent-fg");
  atLeastAA(green, {
    card: DARK.card,
    page: DARK.page,
    toolbar: over(dark("--hg-toolbar-bg"), DARK.page),
    "pressed filter": over(dark("--hg-accent-soft"), DARK.card),
  });
  assert.equal(dark("--hg-warn-fg"), "var(--hg-warn)");
  assert.equal(light("--hg-warn"), `var(--warning-color, ${HA_WARNING})`);
  atLeastAA(HA_WARNING, { card: DARK.card, page: DARK.page });
});

test("Coverage's tiles: light grey on the white card in light, darker than the card in dark; muted text 4.5:1", () => {
  assert.match(rule(DISPLAY_STYLES, ".cov .tile-c"), /background: var\(--hg-tile\);/);
  const lightTile = over(light("--hg-tile"), LIGHT.card);
  const darkTile = over(dark("--hg-tile"), DARK.card);
  assert.ok(luminance(lightTile) < luminance(LIGHT.card), lightTile);
  assert.ok(luminance(darkTile) < luminance(DARK.card), darkTile);
  // HA's secondary text (#727272 light, #9b9b9b dark) and the panel's fallback on the tile.
  atLeastAA("#727272", { "light tile": lightTile });
  atLeastAA("#5f6368", { "light tile": lightTile });
  atLeastAA("#9b9b9b", { "dark tile": darkTile });
  assert.match(rule(DISPLAY_STYLES, ".cov em"), /color: var\(--hg-fg-2\);/);
});
