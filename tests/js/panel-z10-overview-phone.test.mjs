// node --test: Z-20261214-10 on the overview. On a phone (HA's narrow) the best next step sits right under the gauge
// with "reachable", before the pillar tiles and the formula; on a desktop the score card stays one card beside it.
// The biggest zombie group no longer repeats the gain the row's chip shows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { helpModel } from "../../custom_components/haghs/panel/frontend/displays.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/overview.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { overviewContext, withDocument } from "./panel-q9-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const sample = read("../fixtures/panel/snapshot-sample.json");
const STRINGS = read("../../custom_components/haghs/strings.json").common;
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) => [
  language, read(`../../custom_components/haghs/translations/${language}.json`).common,
]));

function overview(snapshot, narrow) {
  const ctx = overviewContext({
    state: "81",
    attributes: {
      hardware_score: 97, application_score: 70, score_deductions: [], pillar_fallback_count: 0, pillar_fallbacks: [],
    },
    snapshot,
  });
  if (narrow !== undefined) ctx.narrow = narrow;
  return withDocument(() => render(ctx));
}

const blocksOf = (page) => page.children.filter((node) => node.tag !== "style");
const title = (card) => card.find((child) => child.className === "t")[0]?.textContent;
const has = (card, className) => card.find((child) => child.className === className).length > 0;
const parts = (card) => ["card-head", "gauge", "reach", "split", "foot"].filter((className) => has(card, className));

test("phone: gauge with reachable, then the best next step, then the pillar tiles and the formula", () => {
  const page = overview(structuredClone(sample), true);
  const blocks = blocksOf(page);
  // b5 (Z-20261214-14): no advisor card after Coverage any more.
  // b5 (owner design): Coverage's heading stands above its card.
  assert.deepEqual(blocks.map((node) => node.className), ["overview-top", "section-heading", "card cov-card"]);
  const [top, heading, coverage] = blocks;
  assert.deepEqual(top.children.map((node) => node.className), ["card gauge-only", "card", "card pillars"]);
  const [score, help, pillars] = top.children;
  assert.equal(title(score), EN.panel_score_title);
  assert.deepEqual(parts(score), ["card-head", "gauge", "reach"]);
  assert.equal(score.find((child) => child.className === "reach")[0].textContent, "reachable: 100");
  assert.equal(title(help), EN.panel_help_title);
  assert.equal(title(pillars), undefined);
  // No head of its own: the pillar card is a plain block (no second region named like the score card), the gauge
  // card stays the score card's section.
  assert.equal(pillars.tag, "div");
  assert.equal(pillars.attributes["aria-label"], undefined);
  assert.equal(score.tag, "section");
  assert.equal(score.attributes["aria-label"], undefined);
  assert.deepEqual(parts(pillars), ["split", "foot"]);
  assert.equal(pillars.find((child) => child.className === "tile").length, 2);
  assert.deepEqual(pillars.style.props, score.style.props); // the same band colours as the gauge card
  assert.equal(typeof pillars.style.props["--band"], "string");
  assert.equal(heading.textContent, EN.panel_coverage_heading);
  assert.equal(title(coverage), undefined); // the heading is outside the card
  assert.equal(blocks.some((node) => title(node) === EN.panel_advisor), false);
  assert.match(DISPLAY_STYLES, /\n\.card\.pillars \.split \{ margin-top: 18px; \}/);
  // The gauge card keeps the space below "reachable" that the tiles gave it.
  assert.match(DISPLAY_STYLES, /\n\.card\.gauge-only \.gauge \{ padding-bottom: 18px; \}/);
});

test("desktop and unknown width: one score card with gauge, tiles and formula beside the best next step", () => {
  for (const narrow of [false, undefined]) {
    const [top] = blocksOf(overview(structuredClone(sample), narrow));
    assert.equal(top.className, "overview-top");
    assert.deepEqual(top.children.map((node) => node.className), ["card", "card"]);
    const [score, help] = top.children;
    assert.deepEqual(parts(score), ["card-head", "gauge", "reach", "split", "foot"]);
    assert.equal(score.className, "card");
    assert.equal(score.attributes["aria-label"], undefined);
    assert.equal(title(help), EN.panel_help_title);
  }
});

test("phone without a best next step: the score card stays whole", () => {
  const blocks = blocksOf(overview({ ...structuredClone(sample), complete: false }, true));
  assert.equal(blocks[0].className, "card");
  assert.deepEqual(parts(blocks[0]), ["card-head", "gauge", "split", "foot"]);
  assert.equal(blocks.some((node) => node.className === "card pillars"), false);
});

test("the biggest group names its integration and count, the gain stays in the row's chip only", () => {
  const model = helpModel(structuredClone(sample), EN);
  const zombies = model.rows[0];
  assert.equal(zombies.chip, "+12");
  assert.equal(zombies.group, "biggest group: test_platform (4)");
  assert.doesNotMatch(zombies.group, /\+\d/);
  for (const texts of [EN, STRINGS, ...Object.values(LANGUAGES)]) {
    assert.doesNotMatch(texts.panel_help_biggest_group, /\{gain\}/);
    assert.match(texts.panel_help_biggest_group, /\{name\} \(\{count\}\)$/);
  }
  assert.equal(LANGUAGES.de.panel_help_biggest_group, "größte Gruppe: {name} ({count})");
  // An older cached translation that still has the placeholder never shows "{gain}" or the gain.
  const old = { ...EN, panel_help_biggest_group: "biggest group: {name} ({count}) {gain}" };
  assert.equal(helpModel(structuredClone(sample), old).rows[0].group, "biggest group: test_platform (4)");
});
