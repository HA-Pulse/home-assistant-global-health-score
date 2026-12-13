// node --test: package Q9 (texts and look, v2.6.0b3). The "earned" chip and its section title, the advisor card
// without notes (3-8), "Recommendations" for the sensor text, no emoji in the panel texts, the status word and the
// primary buttons at WCAG AA for text (S3, 2-3), the "earned" chip under the text on phones, the scroll hint of the
// settings section chips on phones (S5).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DIALOG_STYLES } from "../../custom_components/haghs/panel/frontend/dialogs.js";
import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { helpModel } from "../../custom_components/haghs/panel/frontend/displays.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format, statusWordColor } from "../../custom_components/haghs/panel/frontend/view-model.js";

const IRREVERSIBLE = readFileSync(
  new URL("../../custom_components/haghs/panel/frontend/row-actions-irreversible.js", import.meta.url), "utf8");
const STRINGS = JSON.parse(readFileSync(new URL("../../custom_components/haghs/strings.json", import.meta.url), "utf8"));
const GERMAN = JSON.parse(
  readFileSync(new URL("../../custom_components/haghs/translations/de.json", import.meta.url), "utf8")).common;
const LIGHT_CARD = "#ffffff";
const WHITE = "#ffffff";

// --- WCAG contrast -------------------------------------------------------------------------------------------------

function luminance(hex) {
  const digits = /^#([0-9a-f]{6})$/i.exec(hex)[1].match(/../g).map((d) => Number.parseInt(d, 16) / 255);
  const [r, g, b] = digits.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The value of a custom property in the first rule of `css` whose selector is exactly `selector`.
function variable(css, selector, name) {
  const rule = new RegExp(`(?:^|\\n)${selector.replace(/[.()*+?[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(css);
  assert.ok(rule, `no rule ${selector}`);
  const value = new RegExp(`${name}:\\s*([^;]+);`).exec(rule[1]);
  assert.ok(value, `no ${name} in ${selector}`);
  return value[1].trim();
}

function declaration(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `no rule ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

// --- Texts ---------------------------------------------------------------------------------------------------------

test("What helps most: the bonus is 'already earned' with an 'earned' chip (en, de)", () => {
  assert.equal(EN.panel_cap_held, "// already earned");
  assert.equal(EN.panel_help_kept, "earned");
  assert.equal(GERMAN.panel_cap_held, "// bereits erreicht");
  assert.equal(GERMAN.panel_help_kept, "erreicht");
  const snapshot = { complete: true, gains: { rows: [], held: [{ source: "config_bonus", pillar: "application", points: 10 }] } };
  assert.deepEqual(helpModel(snapshot, EN).held.map((row) => row.chip), ["earned"]);
});

test("the sensor's text is titled 'Recommendations' (en) and 'Empfehlungen' (de)", () => {
  assert.equal(EN.panel_sensor_text, "Recommendations");
  assert.equal(GERMAN.panel_sensor_text, "Empfehlungen");
});

test("no panel text carries an emoji or a check mark; 'saved' stands alone", () => {
  const symbol = /[\p{Extended_Pictographic}\u{FE0F}\u{2713}\u{2714}]/u;
  const english = Object.entries(STRINGS.common).filter(([key]) => key.startsWith("panel_"));
  assert.deepEqual(english.filter(([, text]) => symbol.test(text)), []);
  assert.deepEqual(Object.entries(EN).filter(([, text]) => symbol.test(text)), []);
  assert.equal(EN.panel_settings_saved, "saved");
  assert.equal(GERMAN.panel_settings_saved, "gespeichert");
});

// --- The overview --------------------------------------------------------------------------------------------------

class FakeNode {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.style = { props: {}, setProperty(name, value) { this.props[name] = value; } };
    this.listeners = {};
    this.className = "";
    this.open = false;
    this._text = "";
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, on = !classes.has(name)) => (on ? classes.add(name) : classes.delete(name), on),
    };
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }

  get lastChild() {
    return this.children.at(-1);
  }

  append(...nodes) {
    this.children.push(...nodes.map((node) => (typeof node === "string" ? Object.assign(new FakeNode("#text"), { _text: node }) : node)));
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  addEventListener(name, fn) {
    this.listeners[name] = fn;
  }

  find(predicate) {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap((child) => child.find(predicate))];
  }
}

function withDocument(fn) {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (ns, tag) => new FakeNode(tag),
    createTextNode: (text) => Object.assign(new FakeNode("#text"), { _text: text }),
  };
  try {
    return fn();
  } finally {
    globalThis.document = previous;
  }
}

// An overview with one deduction (updates) in "What helps most" and no note without points.
function overview(score) {
  const attributes = {
    hardware_score: 100, application_score: 95,
    score_deductions: [{ source: "updates", pillar: "application", points: -5, count: 1 }],
    update_count: 1, pillar_fallback_count: 0, pillar_fallbacks: [], conditional_ignore_active: false,
    recommendations: "Maintenance: 1 update pending.",
  };
  const ctx = {
    hass: { locale: { language: "en" }, states: {}, async callWS() { return { resources: {} }; } },
    texts: EN,
    t: (key, values) => format(EN, key, values),
    state: {},
    entry: { entry_id: "entry" },
    stateObj: { entity_id: "sensor.system_ha_global_health_score", state: String(score), attributes },
    snapshot: {
      rev: 1, complete: true, scores: { global: score }, coverage: [], updates: [], zombies: { groups: { integration: [] } },
      gains: {
        rows: [{ source: "updates", pillar: "application", points: -5, count: 1, gain: 3, fix: "/config/updates", blocked_by: null, blockers: [] }],
        together: null,
        held: [],
      },
    },
    link: (className, href, text) => Object.assign(new FakeNode("a"), { className: className ?? "", href, _text: text ?? "" }),
    href: (page) => `/haghs/${page}?entry=entry`,
    redraw: () => {},
  };
  return withDocument(() => render(ctx));
}

function advisor(page) {
  return page.find((node) => node.tag === "section" && node.find((child) => child.className === "t"
    && child.textContent === EN.panel_advisor).length > 0)[0];
}

test("3-8: the advisor card titled 'notes without points' says that there are none", () => {
  const card = advisor(overview(97));
  assert.ok(card, "advisor card");
  assert.ok(card.textContent.includes(EN.panel_cap_notes));
  const clear = card.find((node) => node.className === "clear");
  assert.deepEqual(clear.map((node) => node.textContent), ["No notes without points right now."]);
});

test("the sensor's lines sit under 'Recommendations' in the advisor card", () => {
  const card = advisor(overview(97));
  const summary = card.find((node) => node.tag === "summary").map((node) => node.textContent);
  assert.ok(summary.includes("Recommendations"), summary.join(" | "));
});

test("S3: the status word takes its colour from --band-text, so 'Needs attention' gets the AA warning text colour", () => {
  for (const [score, colour] of [
    [97, "var(--hg-accent-fg)"],
    [78, "var(--hg-warn-fg)"],
    [40, "var(--primary-text-color)"],
  ]) {
    const page = overview(score);
    const status = page.find((node) => node.className === "status");
    assert.equal(status.length, 1);
    assert.equal(status[0].dataset.band, undefined); // no second colour path beside --band-text
    const card = page.find((node) => node.className === "card" && node.find((child) => child === status[0]).length);
    assert.equal(card.length, 1);
    assert.equal(card[0].style.props["--band-text"], colour, String(score));
  }
  assert.match(declaration(STYLES, ".status"), /color: var\(--band-text, var\(--primary-text-color\)\);/);
  assert.equal(statusWordColor("attention"), "var(--hg-warn-fg)");
  assert.doesNotMatch(STYLES, /\.status\[data-band/);
  const light = variable(STYLES, ":host", "--hg-warn-fg");
  assert.ok(contrast(light, LIGHT_CARD) >= 4.5, `${light} on white: ${contrast(light, LIGHT_CARD).toFixed(2)}`);
  // Dark: the theme's own warning colour (#ffa600 on #1c1c1c is about 9:1).
  assert.equal(variable(STYLES, ":host(.dark)", "--hg-warn-fg"), "var(--hg-warn)");
});

// --- Buttons and chips ---------------------------------------------------------------------------------------------

test("2-3: white on the primary button reaches 4.5:1 in the shared dialog and in the irreversible dialogs", () => {
  const shared = declaration(DIALOG_STYLES, "button.primary");
  assert.match(shared, /background: var\(--hg-accent-button\)/);
  assert.match(shared, /color: #fff;/);
  const fill = variable(DIALOG_STYLES, ":host", "--hg-accent-button");
  assert.ok(contrast(fill, WHITE) >= 4.5, `${fill}: ${contrast(fill, WHITE).toFixed(2)}`);
  assert.doesNotMatch(declaration(DIALOG_STYLES, ":host(.dark)"), /--hg-accent-button/); // same fill in dark
  const own = /button\.primary \{ background: (#[0-9a-f]{6}); border-color: (#[0-9a-f]{6}); color: #fff; \}/i
    .exec(IRREVERSIBLE);
  assert.ok(own, "irreversible primary rule");
  assert.ok(contrast(own[1], WHITE) >= 4.5, `${own[1]}: ${contrast(own[1], WHITE).toFixed(2)}`);
});

test("the 'earned' chip goes under the text on phones, as wide as its text (not into the badge column)", () => {
  assert.match(DISPLAY_STYLES,
    /:host\(\.narrow\) \.row\.help > \.gain, :host\(\.narrow\) \.row\.help > \.chip \{ grid-column: 2; justify-self: start; \}/);
  assert.match(DISPLAY_STYLES, /\n {2}\.row\.help > \.gain, \.row\.help > \.chip \{ grid-column: 2; justify-self: start; \}/);
  assert.match(DISPLAY_STYLES.slice(DISPLAY_STYLES.indexOf("@media (max-width: 480px)")), /\.row\.help > \.chip/);
});

test("S5: the settings section chips fade out at the right edge on phones and the last one scrolls clear", () => {
  const nav = declaration(STYLES, ".settings.narrow .settings-nav");
  assert.match(nav, /overflow-x: auto/);
  assert.match(nav, /-webkit-mask-image: linear-gradient\(to right, #000 calc\(100% - 40px\), transparent\);/);
  assert.match(nav, /\n {2}mask-image: linear-gradient\(to right, #000 calc\(100% - 40px\), transparent\);/);
  const fade = Number(/calc\(100% - (\d+)px\)/.exec(nav)[1]);
  const spacer = declaration(STYLES, ".settings.narrow .settings-nav::after");
  assert.match(spacer, /content: ""; flex: none; width: \d+px;/);
  const width = Number(/width: (\d+)px;/.exec(spacer)[1]);
  assert.ok(width >= fade, `spacer ${width}px, fade ${fade}px: the last chip stays under the fade`);
});
