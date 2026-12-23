// node --test: package Q9 (texts and look, v2.6.0b3). The "earned" chip and its section title, the advisor card
// without notes (3-8), "Recommendations" for the sensor text, no emoji in the panel texts, the status word and the
// primary buttons at WCAG AA for text (S3, 2-3), the "earned" chip under the text on phones, the scroll hint of the
// settings section chips on phones (S5).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
const STRINGS = JSON.parse(readFileSync(new URL("../../custom_components/haghs/strings.json", import.meta.url), "utf8"));
const GERMAN = JSON.parse(
  readFileSync(new URL("../../custom_components/haghs/translations/de.json", import.meta.url), "utf8")).common;

function declaration(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `no rule ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

test("no panel text carries an emoji or a check mark; 'saved' stands alone", () => {
  const symbol = /[\p{Extended_Pictographic}\u{FE0F}\u{2713}\u{2714}]/u;
  const english = Object.entries(STRINGS.common).filter(([key]) => key.startsWith("panel_"));
  assert.deepEqual(english.filter(([, text]) => symbol.test(text)), []);
  assert.deepEqual(Object.entries(EN).filter(([, text]) => symbol.test(text)), []);
  assert.equal(EN.panel_settings_saved, "Saved");
  assert.equal(GERMAN.panel_settings_saved, "Gespeichert");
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
