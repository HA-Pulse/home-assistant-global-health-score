// node --test: b6 (Z-20261216-03) Zombies, display and texts only. (1) A zombie that is the only one of its
// integration (or device, or area) gets its own group: a header with the group's name, count and gain chip, like every
// other group, open at first, so it never reads as a row of the group above it (b4/b5 drew it as a plain row without a
// header). (2) On a phone a row's details wrap instead of being cut with an ellipsis, so the time at their end stays in
// sight (Zombies and Excluded). (3) The note under the list: the title "How the actions work" with three short lines
// in sight, the rest behind its (i). (4) The page head names the points it gives as the global score's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { bulkReady, group, zombie } from "./panel-q4b-fixtures.mjs";
import { byClass, byFocus, byTag, find, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const STRINGS = read("../../custom_components/haghs/strings.json").common;
const LANGUAGES = Object.fromEntries(["en", "de", "ja", "pt-BR"].map((language) =>
  [language, read(`../../custom_components/haghs/translations/${language}.json`).common]));

const SINCE = "2026-12-10T08:00:00+00:00";

// Two zombies of one integration (two phones, each its own device) and one zombie that is the only one of its own
// integration, as on the owner's phone (neutral names).
function snapshot() {
  const value = snapshotOf("snapshot-sample", { bulk: true });
  const items = [
    zombie("sensor.phone_a_battery", "Phone A battery", SINCE,
      { integration: "mobile_app", device_id: "dev_a", device_name: "Phone A" }),
    zombie("sensor.phone_b_battery", "Phone B battery", SINCE,
      { integration: "mobile_app", device_id: "dev_b", device_name: "Phone B" }),
    zombie("switch.speaker_loudness", "Speaker loudness", SINCE,
      { integration: "acme_audio", device_id: "dev_s", device_name: "Speaker" }),
  ];
  value.zombies = {
    total: 3, denominator: 100, items,
    groups: {
      integration: [{ ...group("mobile_app", 2), gain: 2 }, group("acme_audio", 1)],
      device: [group("dev_a", 1, "Phone A"), group("dev_b", 1, "Phone B"), group("dev_s", 1, "Speaker")],
      area: [group(null, 3)],
    },
  };
  value.gains.rows = value.gains.rows.map((row) => (row.source === "zombies" ? { ...row, gain: 1, points: -3 } : row));
  return value;
}

const headOf = (box) => byClass(box, "ghead")[0] ?? null;
const nameOf = (box) => byTag(headOf(box), "b")[0]?.textContent ?? null;
const rowIds = (box) => byClass(box, "zrow").map((row) => row.dataset.entityId);

test("a zombie alone in its integration gets its own group: header with name, count and gain chip, open", async () => {
  const page = await withDom(() => renderZombies(pageCtx(snapshot(), {})));
  const boxes = byClass(page, "group");
  assert.equal(boxes.length, 2);
  // Each group starts with its header; the single zombie sits in its own group, not under the phones' group.
  for (const box of boxes) assert.equal(box.children[0], headOf(box));
  assert.deepEqual(boxes.map(nameOf), ["mobile_app", "acme_audio"]);
  assert.deepEqual(rowIds(boxes[0]), ["sensor.phone_a_battery", "sensor.phone_b_battery"]);
  assert.deepEqual(rowIds(boxes[1]), ["switch.speaker_loudness"]);
  const head = headOf(boxes[1]);
  assert.equal(byClass(head, "sub")[0].textContent, "1 entity · 1 device");
  assert.equal(byClass(head, "gain")[0].textContent, "+1", "the group of one keeps its own gain chip, in its header");
  assert.equal(head.getAttribute("aria-expanded"), "true", "open at first");
  // No plain row any more: neither the group's name nor its chip on the row.
  const [row] = byClass(boxes[1], "zrow");
  assert.equal(byClass(row, "grp").length, 0);
  assert.equal(byClass(row, "gain").length, 0);
  assert.equal(byClass(page, "single").length, 0);
  // By device every phone and the speaker are groups of one, each headed by its device; the row leaves the device to
  // the heading.
  const byDevice = await withDom(() => renderZombies(pageCtx(snapshot(), { mode: "device" })));
  const devices = byClass(byDevice, "group");
  assert.deepEqual(devices.map(nameOf), ["Phone A", "Phone B", "Speaker"]);
  for (const box of devices) {
    assert.equal(rowIds(box).length, 1);
    assert.ok(!byClass(box, "meta")[0].textContent.startsWith(nameOf(box)), byClass(box, "meta")[0].textContent);
  }
});

test("the group of one closes and opens with its header like the other groups", async () => {
  const state = {};
  const ctx = pageCtx(snapshot(), state);
  const page = await withDom(() => renderZombies(ctx));
  const head = headOf(byClass(page, "group")[1]);
  await head.click({});
  assert.equal(state.open["integration:acme_audio"], false);
  const closed = await withDom(() => renderZombies(ctx));
  const box = byClass(closed, "group")[1];
  assert.equal(headOf(box).getAttribute("aria-expanded"), "false");
  assert.deepEqual(rowIds(box), []);
  assert.equal(nameOf(box), "acme_audio", "closed, the group still shows its name");
});

test("selecting: the group of one has its group checkbox, which selects its zombie", async () => {
  await bulkReady(); // the bulk module, loaded and settled (one settle after loadBulk alone can be too few)
  const state = {};
  const ctx = pageCtx(snapshot(), state);
  await withDom(() => renderZombies(ctx));
  state.selection.on = true;
  let page = await withDom(() => renderZombies(ctx));
  const box = byClass(page, "group")[1];
  assert.equal(box.children[0].className, "ghead-sel", "checkbox and header on one line, as in every group");
  const check = byFocus(page, "bulk-group-integration:acme_audio");
  assert.ok(check, "the group of one has a group checkbox");
  assert.equal(check.getAttribute("aria-label"), "Select all in acme_audio");
  await check.click({});
  assert.deepEqual([...state.selection.ids], ["switch.speaker_loudness"]);
  page = await withDom(() => renderZombies(ctx));
  assert.equal(byFocus(page, "bulk-count").textContent, "1 selected");
  assert.deepEqual(byClass(page, "zrow").filter((row) => row.classList.contains("on")).map((row) => row.dataset.entityId),
    ["switch.speaker_loudness"]);
});

test("on a phone a row's details wrap instead of being cut (Zombies and Excluded): the time stays in sight", () => {
  assert.match(DISPLAY_STYLES,
    /\n:host\(\.narrow\) \.zrow \.txt\.item \.meta, :host\(\.narrow\) \.xrow \.txt\.item \.meta \{ white-space: normal; \}/);
  // No rule cuts the details any more: no ellipsis, no hidden overflow, no half-line cap on a row's details.
  const rules = DISPLAY_STYLES.split("}").filter((rule) => /\.meta\b/.test(rule.split("{")[0] ?? ""));
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    assert.doesNotMatch(rule, /text-overflow|overflow: hidden|max-width|white-space: nowrap; overflow/, rule);
  }
  assert.doesNotMatch(DISPLAY_STYLES, /\.meta\.tagged/);
});

test("the actions note: the title and three short lines in sight, the rest behind its (i), text only", async () => {
  const page = await withDom(() => renderZombies(pageCtx(snapshot(), {})));
  const notes = find(page, (node) => node.classList?.contains("info"));
  assert.equal(notes.length, 1);
  const [note] = notes;
  const [title] = byClass(note, "info-title");
  assert.equal(title.tagName, "H2", "a heading under the page's h1, so screen readers can jump to it");
  assert.equal(title.textContent, "How the actions work");
  const [list] = byClass(note, "info-lines");
  assert.equal(list.tagName, "UL");
  assert.deepEqual(byTag(list, "li").map((item) => item.textContent), [
    EN.panel_zombies_actions_gain, EN.panel_zombies_actions_undo, EN.panel_zombies_actions_delete,
  ]);
  // In sight: the title line, then the three lines, then the text behind the (i).
  assert.deepEqual(note.children.map((node) => node.className).slice(1), ["info-line", "info-lines", "info-pop"]);
  const [button] = byTag(note, "button");
  assert.equal(button.getAttribute("aria-label"), EN.panel_info_more);
  assert.equal(byClass(note, "info-pop")[0].textContent, EN.panel_zombies_note);
  // Text only: info.js writes no HTML.
  const source = readFileSync(new URL("../../custom_components/haghs/panel/frontend/info.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
});

test("the three lines say what the old note said: gains alone, undo in Excluded, Delete only where HA allows it", () => {
  assert.equal(EN.panel_zombies_actions_title, "How the actions work");
  assert.match(EN.panel_zombies_actions_gain, /\+3/);
  assert.match(EN.panel_zombies_actions_gain, /that group alone/);
  assert.equal(EN.panel_zombies_actions_undo, "Ignore and Disable can be undone in Excluded.");
  assert.match(EN.panel_zombies_actions_delete, /cannot be undone/);
  assert.match(EN.panel_zombies_actions_delete, /only where Home Assistant allows it/);
  // Short lines: each well under the old note's length.
  for (const key of ["panel_zombies_actions_gain", "panel_zombies_actions_undo", "panel_zombies_actions_delete"]) {
    assert.ok(EN[key].length <= 80, `${key}: ${EN[key].length}`);
  }
  // Behind the (i): why gains do not add up, and what "can be deleted" means.
  assert.match(EN.panel_zombies_note, /do not always add up/);
  assert.match(EN.panel_zombies_note, new RegExp(`"${EN.panel_chip_removable}"`));
});

test("texts: the new keys in all four languages (German translated, ja and pt-BR English); the old short line gone",
  () => {
    const keys = ["panel_zombies_actions_title", "panel_zombies_actions_gain", "panel_zombies_actions_undo",
      "panel_zombies_actions_delete", "panel_zombies_note", "panel_zombies_cost", "panel_zombies_cost_one"];
    for (const key of keys) {
      assert.equal(STRINGS[key], EN[key], key);
      for (const language of ["en", "ja", "pt-BR"]) assert.equal(LANGUAGES[language][key], EN[key], `${language} ${key}`);
      assert.equal(typeof LANGUAGES.de[key], "string", `de ${key}`);
      assert.notEqual(LANGUAGES.de[key], EN[key], `de ${key} is translated`);
    }
    assert.equal(LANGUAGES.de.panel_zombies_actions_title, "So funktionieren die Aktionen");
    assert.equal(LANGUAGES.de.panel_zombies_cost, "kosten {points} Punkte im Gesamtscore");
    for (const table of [EN, STRINGS, ...Object.values(LANGUAGES)]) assert.equal(table.panel_zombies_note_short, undefined);
  });

test("the page head names the points it gives as the global score's, not the zombies' pillar points", async () => {
  const page = await withDom(() => renderZombies(pageCtx(snapshot(), {})));
  assert.equal(byClass(page, "page-sub")[0].textContent, "3 of 100 entities · cost 1 point of the global score");
  assert.equal(EN.panel_zombies_cost, "cost {points} points of the global score");
});
