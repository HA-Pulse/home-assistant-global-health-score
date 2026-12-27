// node --test: the settings page's logic (pages/settings.js, P5) without a DOM: sections and their URLs, the control
// per selector, the pair rule (labels + helper saved together, nothing while incomplete), one request at a time,
// the answers (saved, errors per field, busy), typed drafts, entity choices, texts and the entries not loaded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  ChangeQueue, PAIR, SET, currentSection, entityChoices, errorText, fieldKind, isEmpty, notLoadedEntries, optionTexts,
  pairChange, pairMissing, parseNumber, sectionFields, sectionHref, selectChoices,
} from "../../custom_components/haghs/panel/frontend/pages/settings-model.js";
import {
  change, pageState, save, settle, shownValue,
} from "../../custom_components/haghs/panel/frontend/pages/settings-state.js";
import { commitDraft } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));
const t = (key, values) => format(EN, key, values);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const [LABELS, HELPER] = PAIR;
const setItem = (key, value) => ({ ops: [{ key, kind: "set", value }], pair: false });

// A page state as pageState builds it, with the payload loaded and a fake WebSocket that records the requests and
// answers each one when the test says so.
function page(entryId = "home") {
  const sent = [];
  const answers = [];
  const ctx = {
    entry: { entry_id: entryId },
    state: {},
    redraw: () => {},
    hass: {
      callWS: (message) => new Promise((resolve, reject) => {
        sent.push(message);
        answers.push({ resolve, reject });
      }),
    },
  };
  const state = pageState(ctx);
  state.payload = fixture("options-default");
  return { ctx, state, sent, answers };
}

test("the sections of the payload: the URL's section, else the first; the section URL keeps the entry", () => {
  const payload = fixture("options-default");
  assert.deepEqual(payload.sections.map((section) => section.id),
    ["ignore", "zombies_stale", "backup", "measurement", "integrations", "panel"]);
  assert.equal(currentSection(payload, "backup"), "backup");
  assert.equal(currentSection(payload, null), "ignore");
  assert.equal(currentSection(payload, "nope"), "ignore");
  assert.equal(currentSection(null, "backup"), null);
  assert.equal(sectionHref("/haghs/settings?entry=e1&section=ignore", "backup"), "/haghs/settings?entry=e1&section=backup");
  assert.equal(sectionHref("/haghs/settings", "panel"), "/haghs/settings?section=panel");
});

test("every field of the options form sits in one section and gets a control for its selector", () => {
  const payload = fixture("options-default");
  const placed = payload.sections.flatMap((section) => sectionFields(payload, section.id).map((field) => field.name));
  assert.deepEqual([...placed].sort(), payload.schema.map((field) => field.name).sort());
  const kinds = Object.fromEntries(payload.schema.map((field) => [field.name, fieldKind(field)]));
  assert.deepEqual(kinds, {
    cpu_sensor: "entity", ram_sensor: "entity", storage_type: "select", ignore_labels: "labels",
    ignore_patterns: "chips-text", db_sensor: "entity", stale_threshold_hours: "number", stale_watch_labels: "labels",
    conditional_ignore_labels: "labels", conditional_ignore_entity: "entity", update_interval: "number",
    zombie_grace_minutes: "number", battery_grace_minutes: "number", backup_external_sensor: "entity",
    backup_external_max_age_days: "number", backup_outside_ha: "switch", show_panel_in_sidebar: "switch",
    ignored_integration_entries: "chips-select",
  });
  const entries = payload.schema.find((field) => field.name === "ignored_integration_entries");
  assert.deepEqual(selectChoices(entries.selector).map((choice) => choice.value), ["haghs_entry", "source_entry"]);
  const storage = payload.schema.find((field) => field.name === "storage_type");
  assert.deepEqual(selectChoices(storage.selector), [
    { value: "sd-card", label: "sd-card" }, { value: "ssd", label: "ssd" }, { value: "emmc", label: "emmc" },
  ]);
});

test("the pair: both or neither are sent together; one alone is held with the error at the empty field", () => {
  const empty = { [LABELS]: [], [HELPER]: null };
  assert.equal(pairMissing([], null), null);
  assert.equal(pairMissing(["away"], null), HELPER);
  assert.equal(pairMissing([], "input_boolean.vacation"), LABELS);
  const first = pairChange(empty, {}, LABELS, ["away"]);
  assert.deepEqual(first, { send: null, held: { [LABELS]: ["away"] }, missing: HELPER });
  const second = pairChange(empty, first.held, HELPER, "input_boolean.vacation");
  assert.deepEqual(second, {
    send: { [LABELS]: ["away"], [HELPER]: "input_boolean.vacation" }, held: {}, missing: null,
  });
  const set = { [LABELS]: ["away"], [HELPER]: "input_boolean.vacation" };
  const cleared = pairChange(set, pairChange(set, {}, HELPER, null).held, LABELS, []);
  assert.deepEqual(cleared.send, { [LABELS]: [], [HELPER]: null });
});

test("change(): an incomplete pair sends nothing; completing it sends one request with both fields", async () => {
  const { state, sent } = page();
  change(state, LABELS, ["away"]);
  await tick();
  assert.equal(sent.length, 0);
  assert.deepEqual(shownValue(state, LABELS), ["away"]); // held on the page
  change(state, HELPER, "input_boolean.vacation");
  await tick();
  assert.deepEqual(sent, [
    { type: SET, entry_id: "home", changes: { [LABELS]: ["away"], [HELPER]: "input_boolean.vacation" } },
  ]);
  assert.deepEqual(state.held, []);
});

test("change(): a pair back to its saved state and a value equal to the shown one send nothing", async () => {
  const { state, sent } = page();
  change(state, LABELS, ["away"]);
  change(state, LABELS, []);
  change(state, "storage_type", "sd-card");
  change(state, "show_panel_in_sidebar", true);
  await tick();
  assert.equal(sent.length, 0);
  assert.deepEqual(state.held, []);
});

test("one request at a time: the next change waits for the answer to the one before", async () => {
  const { state, sent, answers } = page();
  change(state, "storage_type", "ssd");
  change(state, "update_interval", 120);
  await tick();
  assert.equal(sent.length, 1);
  assert.deepEqual(state.status, { storage_type: { kind: "saving" }, update_interval: { kind: "saving" } });
  answers[0].resolve({ ok: true, values: { ...state.payload.values, storage_type: "ssd" }, errors: {} });
  await tick();
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1].changes, { update_interval: 120 });
  assert.equal(state.status.storage_type.kind, "saved");
});

test("ChangeQueue: errors come back as toError gives them, the queue goes on", async () => {
  const done = [];
  let call = 0;
  const queue = new ChangeQueue(async () => {
    call += 1;
    if (call === 1) throw { code: "busy", message: "x" };
    return { ok: true };
  }, (item, result, error) => done.push([item.keys, result, error]));
  queue.push({ changes: { a: 1 }, keys: ["a"] });
  queue.push({ changes: { b: 2 }, keys: ["b"] });
  assert.equal(queue.size, 2);
  await tick();
  await tick();
  assert.deepEqual(done, [[["a"], null, { code: "busy", message: null }], [["b"], { ok: true }, null]]);
  assert.equal(queue.size, 0);
});

test("settle: saved, the flow's errors per field (others as base), a refused command", () => {
  const { state } = page();
  state.drafts.update_interval = "120";
  state.tried.update_interval = "120";
  save(state, setItem("update_interval", 120));
  settle(state, state.items[0], { ok: true, values: { ...state.payload.values, update_interval: 120 } }, null);
  assert.deepEqual(state.status, { update_interval: { kind: "saved" } });
  assert.equal(state.payload.values.update_interval, 120);
  assert.deepEqual(state.drafts, {});
  assert.deepEqual(state.items, []);

  save(state, setItem("stale_threshold_hours", 0));
  assert.deepEqual(state.status, { stale_threshold_hours: { kind: "saving" } }); // "saved" only at the latest change
  settle(state, state.items[0], {
    ok: false, values: state.payload.values, errors: { stale_threshold_hours: "invalid_stale_threshold", base: "x" },
  }, null);
  assert.deepEqual(state.status,
    { stale_threshold_hours: { kind: "error", code: "invalid_stale_threshold", server: true } });
  assert.equal(state.baseError, "x");
  assert.equal(shownValue(state, "stale_threshold_hours"), 24);

  save(state, setItem("storage_type", "ssd"));
  settle(state, state.items[0], null, { code: "busy", message: null });
  assert.deepEqual(state.status.storage_type, { kind: "error", code: "busy", message: null });
  assert.equal(shownValue(state, "storage_type"), "sd-card");
});

test("typed fields: nothing while the shell draws, a draft is sent once, not a number is refused on the page", async () => {
  const { state, sent } = page();
  const input = { isConnected: true };
  state.drafts.update_interval = "90";
  state.drawing = true; // Chromium's blur/change on a field the redraw removes
  commitDraft(state, "update_interval", input, parseNumber);
  assert.equal(sent.length, 0);
  state.drawing = false;
  commitDraft(state, "update_interval", { isConnected: false }, parseNumber);
  assert.equal(sent.length, 0);
  commitDraft(state, "update_interval", input, parseNumber); // Enter
  commitDraft(state, "update_interval", input, parseNumber); // then leaving the field
  await tick();
  assert.deepEqual(sent.map((message) => message.changes), [{ update_interval: 90 }]);

  state.drafts.zombie_grace_minutes = "5x";
  commitDraft(state, "zombie_grace_minutes", input, parseNumber);
  assert.deepEqual(state.status.zombie_grace_minutes, { kind: "error", code: "invalid_format" });
  state.drafts.battery_grace_minutes = " 60 ";
  commitDraft(state, "battery_grace_minutes", input, parseNumber); // equal to the saved value
  await tick();
  assert.equal(sent.length, 1);
  assert.equal("battery_grace_minutes" in state.drafts, false);
  assert.equal(parseNumber(""), null);
  assert.equal(parseNumber("abc"), undefined);
});

test("requests name their entry: a change still waiting is saved for the entry it was made for", async () => {
  const { ctx, state, sent, answers } = page("home");
  change(state, "storage_type", "ssd");
  change(state, "update_interval", 120);
  await tick();
  ctx.entry = { entry_id: "cabin" };
  const other = pageState(ctx);
  assert.equal(other.payload, null); // another entry starts afresh
  answers[0].resolve({ ok: true, values: {}, errors: {} });
  await tick();
  assert.deepEqual(sent.map((message) => message.entry_id), ["home", "home"]);
});

test("entity choices follow the selector's filters (any of them), the current value stays when it is gone", () => {
  const states = {
    "sensor.a": { entity_id: "sensor.a", attributes: { device_class: "timestamp", friendly_name: "NAS" } },
    "sensor.b": { entity_id: "sensor.b", attributes: {} },
    "input_datetime.c": { entity_id: "input_datetime.c", attributes: {} },
    "switch.d": { entity_id: "switch.d", attributes: {} },
  };
  const backup = fixture("options-default").schema.find((field) => field.name === "backup_external_sensor");
  assert.deepEqual(entityChoices(states, backup.selector.entity, null).map((choice) => choice.value),
    ["input_datetime.c", "sensor.a"]);
  assert.equal(entityChoices(states, backup.selector.entity, null)[1].label, "NAS (sensor.a)");
  const gone = entityChoices(states, backup.selector.entity, "sensor.gone");
  assert.deepEqual(gone[0], { value: "sensor.gone", label: "sensor.gone", missing: true });
  assert.equal(entityChoices(states, {}, null).length, 4);
});

test("texts: the options translations, the flow's error texts, a number's range, the panel's codes", () => {
  const texts = optionTexts({
    "component.haghs.options.step.init.data.update_interval": "Update interval",
    "component.haghs.options.step.init.data_description.update_interval": "How often",
    "component.haghs.options.error.invalid_stale_threshold": "Enter hours",
    "component.haghs.options.step.init.title": "HAGHS Options",
    "component.haghs.common.panel_tab_settings": "Settings",
    "component.haghs.selector.storage_type.options.ssd": "SSD or hard disk",
  });
  assert.deepEqual(texts, {
    labels: { update_interval: "Update interval" },
    descriptions: { update_interval: "How often" },
    errors: { invalid_stale_threshold: "Enter hours" },
    choices: { storage_type: { ssd: "SSD or hard disk" } },
  });
  const storage = fixture("options-default").schema.find((field) => field.name === "storage_type");
  assert.deepEqual(selectChoices(storage.selector, texts).map((choice) => choice.label), ["sd-card", "SSD or hard disk", "emmc"]);
  const number = fixture("options-default").schema.find((field) => field.name === "update_interval");
  assert.equal(errorText(t, texts, number, "invalid_stale_threshold"), "Enter hours");
  assert.equal(errorText(t, texts, number, "invalid_format"), "Enter a number from 10 to 3600.");
  assert.equal(errorText(t, texts, { selector: { entity: {} } }, "invalid_format"), EN.panel_settings_invalid);
  assert.equal(errorText(t, texts, null, "busy"), EN.panel_error_busy);
  assert.equal(isEmpty([]), true);
  assert.equal(isEmpty(0), false);
});

test("the entries that are not loaded: HAGHS only, not disabled, not the one shown", () => {
  const entries = [
    { entry_id: "home", domain: "haghs", title: "Home", state: "loaded", disabled_by: null },
    { entry_id: "cabin", domain: "haghs", title: "Cabin", state: "setup_retry", disabled_by: null },
    { entry_id: "broken", domain: "haghs", title: "", state: "setup_error", disabled_by: null },
    { entry_id: "off", domain: "haghs", title: "Off", state: "not_loaded", disabled_by: "user" },
    { entry_id: "x", domain: "other", title: "X", state: "setup_error", disabled_by: null },
  ];
  assert.deepEqual(notLoadedEntries(entries, "home"),
    [{ entry_id: "cabin", title: "Cabin" }, { entry_id: "broken", title: "broken" }]);
  assert.deepEqual(notLoadedEntries(entries, "cabin").map((item) => item.entry_id), ["broken"]);
  assert.deepEqual(notLoadedEntries(null, "home"), []);
});
