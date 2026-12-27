// node --test: causes in words (v2.6, causes-model.js): titles, explanations, answers, the headline and the dates.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { causeAnswers, decides } from "../../custom_components/haghs/panel/frontend/cause-answers.js";
import {
  causeDomains, causeEffect, causeName, causeTitle, causeWhy, costText, headline, pauses, riseText, sinceDate,
  CHECKUP_LIMIT, checkupText, ignoredRestarts, restartNames, tourQuestion, valueName, valueNames,
} from "../../custom_components/haghs/panel/frontend/causes-model.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { isExternal } from "../../custom_components/haghs/panel/frontend/view-model.js";

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const SCHEMA = read("../fixtures/panel/schema/snapshot.schema.json");
const KINDS = SCHEMA.properties.causes.properties.items.items.properties.kind.enum;
const DE = read("../../custom_components/haghs/translations/de.json").common;

const cause = (fields = {}) => ({
  id: "device:d1", kind: "device", name: "Kitchen tablet", integration: "fully", since: "2026-12-20T03:56:00+00:00",
  count: 24, entity_ids: Array.from({ length: 24 }, (_, i) => `sensor.t_${i}`), names: ["Kitchen tablet Battery"],
  device_ids: ["d1"], entry_id: "e9", entry_state: null, entry_reason: null, repairs: [], removable: false,
  device_removable: false, cost: 12, gain: 12, ...fields,
});
const ALL_ON = { pause: true, bulk: true, ignore: true, disable: true, delete_entity: true, delete_device: true, start_backup: true };
const snap = (enabled = ALL_ON, more = {}) => ({ actions_enabled: enabled, backup: { can_start: true }, ...more });
const links = { page: (id) => `/haghs/${id}`, settings: (id) => `/haghs/settings?section=${id}` };
const answers = (item, snapshot = snap()) => causeAnswers(item, snapshot, EN, links);
const kinds = (item, snapshot) => answers(item, snapshot).map((answer) => [answer.id, answer.run.type]);

test("every kind Python sends has a title, an explanation and at least one answer, in English and German", () => {
  for (const kind of KINDS) {
    for (const texts of [EN, DE]) {
      const item = cause({ kind, repairs: kind === "repair" ? [{ domain: "hue", issue_id: "x" }] : [] });
      const words = [causeTitle(item, texts), ...causeWhy(item, texts), costText(item, texts),
        ...causeAnswers(item, snap(), texts, links).flatMap((answer) => [answer.title, answer.sub])];
      for (const word of words) assert.doesNotMatch(word, /panel_|\{\w+\}/, `${kind}: ${word}`);
      assert.ok(causeAnswers(item, snap({}), texts, links).length > 0 || kind === "leftover", `${kind}: something to do`);
    }
  }
});

test("a failed integration says what state it is in", () => {
  const title = (state) => causeTitle(cause({ kind: "integration", entry_state: state }), EN);
  assert.equal(title("setup_retry"), "Kitchen tablet cannot be reached");
  assert.equal(title("setup_in_progress"), "Kitchen tablet cannot be reached");
  assert.equal(title("setup_error"), "Kitchen tablet could not start");
  assert.equal(title("migration_error"), "Kitchen tablet could not start");
  assert.equal(title("failed_unload"), "Kitchen tablet is stuck");
});

test("names: a repair by Home Assistant's text, else its integration; a device without a name; leftovers", () => {
  const repair = cause({ kind: "repair", name: null, repairs: [{ domain: "hue", issue_id: "x" }] });
  const snapshot = { repairs: { items: [
    { domain: "hue", issue_id: "x", translation_key: "k", translation_placeholders: { room: "Hall" } },
  ] } };
  const issueTexts = { "component.hue.issues.k.title": "Bridge in {room} is old" };
  assert.equal(causeName(repair, EN, { snapshot, issueTexts, titles: {} }), "Bridge in Hall is old");
  assert.equal(causeName(repair, EN, { snapshot, issueTexts: {}, titles: { hue: "Philips Hue" } }), "Philips Hue");
  assert.equal(causeName(cause({ name: null }), EN), "Unnamed device");
  assert.equal(causeName(cause({ kind: "leftover", name: null, device_ids: [], integration: "zha" }), EN, { titles: { zha: "Zigbee" } }), "Zigbee");
});

test("what hangs on it, and what an answer brought", () => {
  assert.equal(causeEffect(cause(), EN), "24 values are missing because of it");
  assert.equal(causeEffect(cause({ entity_ids: ["sensor.a"] }), EN), "1 value is missing because of it");
  assert.equal(causeEffect(cause({ kind: "integration", entity_ids: [] }), EN), null);
  assert.equal(causeEffect(cause({ kind: "updates" }), EN), null);
  // What an answer brought is said once it is done; the rest where less came back than the cause cost.
  assert.equal(riseText(cause(), 78, 90, EN), "Your score rises from 78 to 90.");
  assert.equal(riseText(cause(), 78, 82, EN), `Your score rises from 78 to 82. ${EN.panel_flash_rest}`);
  assert.equal(riseText(cause(), 78, 78, EN), "Your score stays at 78 for now.");
  assert.equal(riseText(cause(), 78, undefined, EN), null);
  assert.equal(costText(cause({ cost: 0 }), EN), "costs less than 1");
});

test("the names of missing values without the device's own name, at most five", () => {
  const names = ["Battery", "Signal", "A", "B", "C", "D"].map((name) => `Terrace ${name}`);
  const item = cause({ kind: "partial", name: "Terrace", names, entity_ids: names.map((_, i) => `sensor.${i}`) });
  assert.equal(valueNames(item, EN), "Affected: Battery, Signal, A, B, C, and 1 more");
  assert.equal(valueNames(cause(), EN), null);
  assert.equal(valueNames(cause({ kind: "partial", names: names.slice(0, 3), entity_ids: ["a.1", "a.2", "a.3"] }), EN), null,
    "up to three stand on the page themselves");
});

test("one missing value is named; the main entity of a device by what it is", () => {
  const one = (name) => cause({ kind: "partial", name: "Pixel 10", count: 1, names: [name], entity_ids: ["media_player.pixel_10"] });
  const env = { titles: { media_player: "Media player" } };
  assert.equal(causeTitle(one("Pixel 10 Battery"), EN, env), "Pixel 10: Battery is missing");
  assert.equal(causeTitle(one("Pixel 10"), EN, env), "Pixel 10: Media player is missing");
  assert.equal(tourQuestion(one("Pixel 10"), EN, env), "Do you need “Media player” of Pixel 10?");
  assert.equal(valueName(one("Pixel 10"), 0), "media_player", "until Home Assistant gave its name");
  assert.equal(tourQuestion(cause({ kind: "partial", count: 24 }), EN, env), "Do you need these 24 values of Kitchen tablet?");
  assert.deepEqual(causeDomains([one("x")]), ["fully", "media_player"]);
});

test("a full score: nothing costs a point, and the sentence says so", () => {
  assert.match(headline([cause({ cost: 0 })], 0, EN), /^Full score/);
  assert.equal(costText(cause({ cost: 0 }), EN, 100), "costs nothing right now");
});

test("answers to a device that is gone: wait, pause, only when used, delete where Home Assistant allows it", () => {
  assert.deepEqual(kinds(cause()), [["wait", "wait"], ["pause", "pause"], ["used", "bulk"], ["gone", "link"]]);
  assert.deepEqual(kinds(cause({ device_removable: true })),
    [["wait", "wait"], ["pause", "pause"], ["used", "bulk"], ["delete", "delete_device"]]);
  const used = answers(cause()).find((answer) => answer.id === "used");
  assert.deepEqual([used.run.action, used.run.targets], ["ignore", cause().entity_ids], "ignored for good, all of it");
  assert.deepEqual(kinds(cause(), snap({})), [["wait", "wait"], ["gone", "link"]], "nothing the server does not offer");
  assert.ok(answers(cause()).every((answer) => !("gain" in answer)), "no answer promises points");
});

test("answers to an integration, a whole network and a partly missing device", () => {
  const entry = cause({ kind: "integration", entry_state: "setup_retry" });
  assert.deepEqual(kinds(entry).map(([id]) => id), ["wait", "pause", "gone"]);
  assert.equal(answers(entry)[0].title, "I will switch it on again");
  assert.equal(answers({ ...entry, device_ids: [] })[0].title, "I will take care of it");
  assert.equal(answers(entry)[2].run.href, "/config/integrations/integration/fully#config_entry=e9");
  assert.deepEqual(kinds({ ...entry, entry_state: "setup_error" }).map(([id]) => id), ["look", "pause"]);
  assert.deepEqual(kinds(cause({ kind: "network" })).map(([id]) => id), ["wait", "pause", "look"]);
  const partial = answers(cause({ kind: "partial" }));
  assert.deepEqual(partial.map((answer) => answer.run.type), ["link", "bulk", "pause"]);
  assert.equal(partial[1].run.action, "disable");
});

test("leftovers: the device, else its entries within one run's limit; keeping them adds the ignore label", () => {
  const left = cause({ kind: "leftover", removable: true, device_ids: [], entity_ids: Array.from({ length: 30 }, (_, i) => `sensor.${i}`) });
  const [clean, keep] = answers(left);
  assert.deepEqual([clean.run.action, clean.run.targets.length], ["delete_entity", 25]);
  assert.deepEqual([keep.run.action, keep.run.targets.length], ["ignore", 30]);
  assert.equal(answers({ ...left, device_ids: ["d1"], device_removable: true })[0].run.type, "delete_device");
  assert.deepEqual(kinds({ ...left, removable: false }).map(([id]) => id), ["keep"]);
  assert.deepEqual(kinds({ ...left, removable: false, device_ids: ["d1"] }, snap({})).map(([id]) => id), ["look"]);
});

test("backups, updates and measurements lead to where they are solved", () => {
  assert.deepEqual(kinds(cause({ kind: "backup" })).map(([, type]) => type), ["backup", "link"]);
  assert.deepEqual(answers(cause({ kind: "backup_missing" })).map((answer) => answer.run.href ?? null),
    [null, "/config/backup/settings", "/haghs/settings?section=backup"]);
  assert.deepEqual(kinds(cause({ kind: "backup" }), snap(ALL_ON, { backup: { can_start: false } })).map(([, type]) => type), ["link"]);
  assert.equal(answers(cause({ kind: "updates" }))[0].run.href, "/haghs/updates");
  const disk = answers(cause({ kind: "disk" }));
  assert.equal(disk[0].run.href, "/haghs/details");
  assert.ok(isExternal(disk[1].run.href));
  assert.equal(decides(cause()), true);
  assert.equal(decides(cause({ kind: "disk" })), false);
});

test("the check-up asks where there is something to decide", () => {
  assert.equal(tourQuestion(cause(), EN), "Is Kitchen tablet off on purpose?");
  assert.equal(tourQuestion(cause({ kind: "integration", entry_state: "setup_error" }), EN), null);
  assert.equal(tourQuestion(cause({ kind: "backup" }), EN), null);
  const text = (count) => checkupText(Array.from({ length: count }), EN);
  assert.equal(text(1), null, "one cause is no round");
  assert.ok(text(2).startsWith("Both things"));
  assert.ok(text(CHECKUP_LIMIT).startsWith("All 10 things"));
  assert.ok(text(CHECKUP_LIMIT + 3).startsWith("The first 10 of 13 things"), "it never promises more than it asks");
});

test("a needed restart is one cause: what waits for it, the way to the restart and Home Assistant's own Ignore", () => {
  const items = ["Browser Mod", "Mushroom"].map((name, index) => ({
    domain: "hacs", issue_id: `restart_required_${index}`, translation_placeholders: { name },
  }));
  const restart = cause({
    id: "restart", kind: "restart", name: null, integration: null, count: 2, entity_ids: [], names: [], device_ids: [],
    entry_id: null, repairs: items.map(({ domain, issue_id }) => ({ domain, issue_id })),
  });
  const other = { domain: "mqtt", issue_id: "x", translation_placeholders: { name: "Other" } };
  const snapshot = snap({ ...ALL_ON, ignore_restart: true }, { repairs: { items: [...items, other] } });
  assert.equal(causeTitle(restart, EN), "Home Assistant needs a restart");
  assert.equal(causeEffect(restart, EN), "2 changes are waiting for it");
  assert.equal(restartNames(restart, snapshot, EN), "Waiting for it: Browser Mod, Mushroom");
  assert.equal(restartNames(restart, snapshot, EN, 1), "Waiting for it: Browser Mod, and 1 more");
  assert.equal(restartNames(restart, snap(), EN), null);
  assert.equal(restartNames(cause(), snapshot, EN), null);
  assert.deepEqual(kinds(restart, snapshot), [["fix", "link"], ["ignore", "ignore_restart"]]);
  assert.deepEqual(kinds(restart), [["fix", "link"]], "no Ignore where the action is off");
  const row = { kind: "ignored_restart", undo: { kind: "count_restart", repairs: restart.repairs } };
  assert.deepEqual(ignoredRestarts({ exclusions: { items: [row, { undo: { kind: "resume" } }] } }), restart.repairs);
  assert.deepEqual(ignoredRestarts(null), []);
});

test("one sentence for the whole state", () => {
  const line = (...costs) => headline(costs.map((cost) => cause({ cost })), costs.reduce((sum, cost) => sum + cost, 0), EN);
  assert.equal(headline([], 0, EN), "Everything runs. Nothing to do today.");
  assert.equal(line(30), "Only one thing costs you points.");
  assert.equal(line(12, 2, 1), "One device costs you almost all points.");
  assert.equal(line(6, 4), "One thing costs you most of the points.");
  assert.equal(line(4, 1), "Running well. Only 2 small things are open.");
  assert.equal(line(4, 4, 4), "3 things cost you points.");
  assert.equal(headline([cause({ kind: "network", cost: 9 }), cause({ cost: 1 })], 10, EN), "One integration costs you almost all points.");
  const entry = { kind: "integration", cost: 9 };
  assert.match(headline([cause(entry), cause({ cost: 1 })], 10, EN), /^One device/, "one device behind the entry");
  assert.match(headline([cause({ ...entry, device_ids: [] }), cause({ cost: 1 })], 10, EN), /^One integration/);
  assert.equal(headline([cause({ kind: "backup", cost: 18 }), cause({ cost: 1 })], 19, EN), "One thing costs you almost all points.");
});

test("since when: today, yesterday, a weekday, a date; in the home's time zone", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const at = (iso, locale = "en", zone = "Europe/Zurich") => sinceDate(iso, locale, zone, now);
  assert.equal(at("2026-12-22T03:56:00Z"), "today, 04:56");
  assert.equal(at("2026-12-22T03:56:00Z", "de"), "heute, 04:56");
  assert.equal(at("2026-12-21T23:30:00Z"), "today, 00:30", "already today in Zurich");
  assert.equal(at("2026-12-21T12:00:00Z"), "yesterday, 13:00");
  assert.match(at("2026-12-20T03:56:00Z"), /^Sunday.*04:56$/);
  assert.equal(at("2026-12-09T03:56:00Z", "de"), "9. Dezember");
  assert.match(at("2025-01-09T03:56:00Z"), /2025/);
  assert.equal(at("nope"), null);
  assert.equal(at(null), null);
  assert.equal(at("2026-12-22T03:56:00Z", "en", "Nowhere/Land") !== null, true);
});

test("the pauses of the snapshot", () => {
  const rows = [
    { kind: "paused", name: "Tablet", entity_ids: ["sensor.a"], undo: { kind: "resume", pause: "device", target: "d1" } },
    { kind: "label", name: "x", undo: { kind: "remove_label" } },
  ];
  assert.deepEqual(pauses({ exclusions: { items: rows } }), [{ kind: "device", target: "d1", name: "Tablet", entityIds: ["sensor.a"] }]);
  assert.deepEqual(pauses(null), []);
});
