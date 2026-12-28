// node --test: P7's row hooks (row-actions-irreversible.js) without a DOM: what the "More" menu, Install and
// "Back up now" offer, the refusal texts, the live entity updates and the install/backup outcome.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  applyEntityMessage, backupEventEntity, backupResult, deleteButtonText, errorText, installPhase, menuEntries,
  offersBackup, offersInstall, tr,
} from "../../custom_components/haghs/panel/frontend/irreversible-model.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { unknownRows } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { all, fakeDocument } from "./actions-support.mjs";

const SOURCE = new URL("../../custom_components/haghs/panel/frontend/row-actions-irreversible.js", import.meta.url);
const sample = JSON.parse(readFileSync(new URL("../fixtures/panel/snapshot-sample.json", import.meta.url), "utf-8"));
const ON = { delete_entity: true, delete_device: true, install_update: true, start_backup: true };
const ctx = { texts: EN };

function zombie(overrides) {
  return {
    entity_id: "switch.old_plug", name: "Old plug", integration: "zha", device_id: "d1", device_name: "Old plug",
    removable: true, removable_reason: null, device_removable: true, reason: "not_provided", since: null,
    ...overrides,
  };
}

test("More: Disable first, then the deletes HA allows", () => {
  assert.deepEqual(menuEntries(zombie(), { actions_enabled: ON }).map((e) => [e.key, e.enabled]), [
    ["disable", true], ["delete_entity", true], ["delete_device", true],
  ]);
});

test("More: an entity its integration still provides shows why it cannot be deleted", () => {
  const entries = menuEntries(
    zombie({ removable: false, removable_reason: "still_provided", device_removable: false }),
    { actions_enabled: ON },
  );
  assert.deepEqual(entries.map((e) => [e.key, e.enabled, e.note]), [
    ["disable", true, undefined],
    ["delete_entity", false, "panel_cannot_delete"],
    ["delete_device", false, "panel_cannot_delete_device_here"],
  ]);
  assert.equal(tr(ctx, entries[1].note, entries[1].values),
    "Cannot be deleted: zha still provides it. Disable it instead.");
});

test("More: a device HA does not let go says so neutrally (the snapshot has no device reason)", () => {
  const entries = menuEntries(zombie({ device_removable: false }), { actions_enabled: ON });
  const device = entries.find((e) => e.key === "delete_device");
  assert.deepEqual([device.enabled, device.note], [false, "panel_cannot_delete_device_here"]);
  assert.equal(tr(ctx, device.note, device.values), "Home Assistant does not allow this here.");
});

test("More: nothing to delete while the server offers no delete; no device row without a device", () => {
  assert.deepEqual(menuEntries(zombie({ device_id: null }), { actions_enabled: {} }).map((e) => e.key), ["disable"]);
  assert.deepEqual(menuEntries(zombie({ removable_reason: "reason_unknown", removable: false, device_id: null }),
    { actions_enabled: ON }).map((e) => e.key), ["disable"]);
});

test("the sample fixture: removable zombies get Delete once the server enables it", () => {
  for (const item of sample.zombies.items) {
    const keys = menuEntries(item, { ...sample, actions_enabled: { ...sample.actions_enabled, ...ON } }).map((e) => e.key);
    assert.equal(keys[0], "disable");
    assert.equal(keys.includes("delete_entity"), item.removable || item.removable_reason === "still_provided");
  }
  // The fixture itself (written without the P7 module) offers no delete.
  for (const item of sample.zombies.items) {
    assert.ok(!menuEntries(item, sample).some((e) => e.enabled && e.key.startsWith("delete")));
  }
});

test("Install only where the server enables it", () => {
  const update = sample.updates[0];
  assert.equal(offersInstall(update, sample), false);
  assert.equal(offersInstall(update, { actions_enabled: ON }), true);
});

test("Back up now only when HA can start one and Backup Health is not fine", () => {
  const snapshot = { actions_enabled: ON };
  assert.equal(offersBackup({ status: "stale", can_start: true }, snapshot), true);
  assert.equal(offersBackup({ status: "no_source", can_start: true }, snapshot), true);
  assert.equal(offersBackup({ status: "ok", can_start: true }, snapshot), false);
  assert.equal(offersBackup({ status: "user_confirmed", can_start: true }, snapshot), false);
  assert.equal(offersBackup({ status: "stale", can_start: false }, snapshot), false);
  assert.equal(offersBackup({ status: "stale", can_start: true }, { actions_enabled: {} }), false);
});

test("refusal texts: not_removable by reason, HA's message for ha_refused, the code's text otherwise", () => {
  assert.equal(errorText(ctx, { code: "not_removable", message: "working_entities" }),
    EN.panel_cannot_delete_working);
  assert.equal(errorText(ctx, { code: "not_removable", message: "integration_unsupported" }, { integration: "zha" }),
    "zha does not let HAGHS remove this device. Open its page in Home Assistant.");
  assert.equal(errorText(ctx, { code: "not_removable", message: "composite" }), EN.panel_cannot_delete_device_page);
  assert.equal(errorText(ctx, { code: "not_removable", message: "something new" }), EN.panel_error_not_removable);
  assert.equal(errorText(ctx, { code: "ha_refused", message: "Update already in progress" }),
    "Home Assistant refused the action. Home Assistant says: Update already in progress");
  assert.equal(errorText(ctx, { code: "changed", message: null }), EN.panel_error_changed);
  assert.equal(errorText(ctx, null), EN.panel_error_error);
});

test("the delete button names what goes", () => {
  assert.equal(deleteButtonText(ctx, { action: "delete_entity", count: 1 }), "Delete entry");
  assert.equal(deleteButtonText(ctx, { action: "delete_device", count: 1 }), "Delete device and 1 entry");
  assert.equal(deleteButtonText(ctx, { action: "delete_device", count: 3 }), "Delete device and 3 entries");
});

test("subscribe_entities messages: added, changed (+/-), removed", () => {
  let states = applyEntityMessage({}, { a: { "update.x": { s: "on", a: { in_progress: false, installed_version: "1" } } } });
  states = applyEntityMessage(states, { c: { "update.x": { "+": { a: { in_progress: true, update_percentage: 40 } } } } });
  assert.deepEqual(states["update.x"], {
    state: "on", attributes: { in_progress: true, installed_version: "1", update_percentage: 40 },
  });
  states = applyEntityMessage(states, { c: { "update.x": { "+": { s: "off" }, "-": { a: ["update_percentage"] } } } });
  assert.deepEqual(states["update.x"], { state: "off", attributes: { in_progress: true, installed_version: "1" } });
  states = applyEntityMessage(states, { c: { "update.unknown": { "+": { s: "on" } } } });
  assert.equal(states["update.unknown"], undefined);
  assert.deepEqual(applyEntityMessage(states, { r: ["update.x"] }), {});
});

test("install phases from the update entity", () => {
  const at = (attributes) => ({ state: "on", attributes });
  assert.deepEqual(installPhase(at({ in_progress: true, update_percentage: 42 }), "2", false), { phase: "running", percent: 42 });
  assert.deepEqual(installPhase(at({ in_progress: true }), "2", false), { phase: "running", percent: null });
  assert.deepEqual(installPhase(at({ in_progress: 15 }), "2", false), { phase: "running", percent: 15 });
  assert.deepEqual(installPhase(at({ in_progress: false, installed_version: "1" }), "2", false), { phase: "starting", percent: null });
  assert.deepEqual(installPhase(at({ in_progress: false, installed_version: "1" }), "2", true), { phase: "unknown", percent: null });
  assert.deepEqual(installPhase(at({ in_progress: false, installed_version: "2" }), "2", true), { phase: "done", percent: 100 });
  assert.deepEqual(installPhase(null, "2", false), { phase: "starting", percent: null });
});

test("install phases: a restart (entity unavailable, without attributes or gone) after the start is no failure", () => {
  const running = { phase: "running", percent: null };
  assert.deepEqual(installPhase({ state: "unavailable", attributes: {} }, "2", true), running);
  assert.deepEqual(installPhase({ state: "unavailable", attributes: { restored: true } }, "2", true), running);
  assert.deepEqual(installPhase({ state: "unknown", attributes: {} }, "2", true), running);
  assert.deepEqual(installPhase(null, "2", true), running);
  assert.deepEqual(installPhase(undefined, "2", true), running);
  assert.deepEqual(installPhase({ state: "unavailable", attributes: {} }, "2", false), { phase: "starting", percent: null });
  // Back after the restart: the new version is done, another one (the entity reports again) is unknown.
  assert.deepEqual(installPhase({ state: "off", attributes: { installed_version: "2", in_progress: false } }, "2", true),
    { phase: "done", percent: 100 });
  assert.deepEqual(installPhase({ state: "on", attributes: { installed_version: "1", in_progress: false } }, "2", true),
    { phase: "unknown", percent: null });
  // Through the subscription: the entity removed (`r`) mid-install, then added back unavailable.
  let states = applyEntityMessage({}, { a: { "update.core": { s: "on", a: { in_progress: true, installed_version: "1" } } } });
  states = applyEntityMessage(states, { r: ["update.core"] });
  assert.deepEqual(installPhase(states["update.core"] ?? null, "2", true), running);
  states = applyEntityMessage(states, { a: { "update.core": { s: "unavailable", a: {} } } });
  assert.deepEqual(installPhase(states["update.core"], "2", true), running);
});

test("the backup event entity is found by its platform; only a new event counts", () => {
  const hass = { entities: { "sensor.x": { platform: "backup" }, "event.backup_automatic_backup": { platform: "backup" } } };
  assert.equal(backupEventEntity(hass), "event.backup_automatic_backup");
  assert.equal(backupEventEntity({ entities: { "event.other": { platform: "demo" } } }), null);
  const before = "2026-12-10T10:00:00+00:00";
  assert.equal(backupResult({ state: before, attributes: { event_type: "completed" } }, before), null);
  assert.equal(backupResult({ state: "2026-12-10T11:00:00+00:00", attributes: { event_type: "in_progress" } }, before), null);
  assert.equal(backupResult({ state: "2026-12-10T11:00:00+00:00", attributes: { event_type: "completed" } }, before), "completed");
  assert.equal(backupResult({ state: "2026-12-10T11:00:00+00:00", attributes: { event_type: "failed" } }, before), "failed");
});

test("every text key the module uses has an English text", () => {
  const source = readFileSync(SOURCE, "utf-8");
  const keys = new Set([...source.matchAll(/"(panel_[a-z_]+)"/g)].map((match) => match[1]));
  for (const key of ["delete_entity", "delete_device", "disable"]) keys.add(`panel_action_${key}`);
  for (const code of ["not_removable", "ha_refused", "changed", "error"]) keys.add(`panel_error_${code}`);
  for (const reason of ["config_entry_missing", "integration_not_loaded", "not_provided", "unavailable"]) {
    keys.add(`panel_reason_${reason}`);
  }
  for (const key of keys) assert.ok(key in EN, key);
});

test("the hooks keep the names of the conventions", async () => {
  const module = await import(SOURCE);
  for (const name of ["zombieMoreMenu", "openUpdateDialog", "openBackupDialog"]) assert.equal(typeof module[name], "function");
});

test("Back up before updating: ticked by default where the update supports a backup, not shown elsewhere", () => {
  assert.equal(typeof P7.backupOption, "function");
  assert.deepEqual(P7.backupOption({ installable: true, supports_backup: true }), { show: true, checked: true });
  assert.deepEqual(P7.backupOption({ installable: true, supports_backup: false }), { show: false, checked: false });
  assert.deepEqual(P7.backupOption({ installable: false, supports_backup: true }), { show: false, checked: false });
});

test("Install sends backup only as ticked; the default sends true", () => {
  const update = { entity_id: "update.zigbee_firmware" };
  const preview = { installable: true, supports_backup: true, latest: "1.3.0", core: false };
  const { checked } = P7.backupOption(preview);
  assert.deepEqual(P7.installParams(update, preview, checked),
    { entity_id: "update.zigbee_firmware", version: "1.3.0", backup: true, confirm: true });
  assert.equal(P7.installParams(update, preview, false).backup, false);
  // No box (no backup support): never a backup, whatever was passed.
  assert.equal(P7.installParams(update, { ...preview, supports_backup: false }, true).backup, false);
  // Core keeps its own confirmation.
  assert.equal(P7.installParams(update, { ...preview, core: true }, checked).confirm, "core");
});

test("an action-log entry with the result unknown: 'Result unknown' with a link to the backup page", () => {
  assert.equal(typeof P7.resultRow, "function");
  assert.deepEqual(P7.resultRow(ctx, { action: "start_backup", result: "unknown" }), {
    text: "It is not clear whether it worked", link: { text: "Open backups", href: "/config/backup" },
  });
  for (const result of ["ok", "error", "pending", "refused"]) {
    assert.equal(P7.resultRow(ctx, { action: "start_backup", result }), null);
  }
  assert.equal(P7.resultRow(ctx, null), null);
  assert.equal(typeof P7.resultNode, "function");
});

test("an install with the result unknown: 'Result unknown' with a link to HA's updates page", () => {
  assert.deepEqual(P7.resultRow(ctx, { action: "install_update", result: "unknown" }), {
    text: "It is not clear whether it worked", link: { text: "Open updates", href: "/config/updates" },
  });
  for (const result of ["ok", "error", "pending", "refused"]) {
    assert.equal(P7.resultRow(ctx, { action: "install_update", result }), null);
  }
  // The install dialog links to the same page when the update finished without the new version.
  assert.deepEqual(P7.unknownLink(ctx, "install_update"), { text: "Open updates", href: "/config/updates" });
  assert.deepEqual(P7.unknownLink(ctx, "start_backup"), { text: "Open backups", href: "/config/backup" });
  // The dialog no longer calls it a failure: the module has no failure text for an install.
  assert.ok(!readFileSync(SOURCE, "utf-8").includes("panel_dialog_update_failed"));
});

test("the history lists the panel's actions with the result unknown in the range, newest first", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const payload = {
    actions: [
      { id: "a", ts: "2026-12-10T08:00:00Z", action: "start_backup", target: null, result: "unknown" },
      { id: "b", ts: "2026-12-11T09:00:00Z", action: "install_update", target: "update.x", result: "unknown" },
      { id: "c", ts: "2026-12-11T10:00:00Z", action: "start_backup", target: null, result: "ok" },
      { id: "d", ts: "2026-11-01T10:00:00Z", action: "start_backup", target: null, result: "unknown" },
      { id: "e", ts: "not a time", action: "start_backup", target: null, result: "unknown" },
    ],
  };
  const rows = unknownRows(payload, 7, now, EN, "en", "UTC");
  assert.deepEqual(rows.map((row) => [row.record.id, row.label, row.when]), [
    ["b", "Install", "Dec 11, 09:00"],
    ["a", "Back up now", "Dec 10, 08:00"],
  ]);
  assert.deepEqual(unknownRows({}, 7, now, EN), []);
});

test("the history page draws each unknown result with P7's resultNode and its link (Deniz's OK 2 condition)", async () => {
  const original = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    const { unknownList } = await import("../../custom_components/haghs/panel/frontend/pages/history.js");
    const rows = [
      { record: { action: "start_backup", result: "unknown" }, when: "Dec 10, 08:00", label: "Back up now" },
      { record: { action: "install_update", result: "unknown" }, when: "Dec 11, 09:00", label: "Install" },
    ];
    const list = unknownList(rows, { irreversible: P7 }, ctx);
    const links = all(list, (node) => node.tagName === "A").map((node) => [node.textContent, node.href]);
    assert.deepEqual(links, [["Open backups", "/config/backup"], ["Open updates", "/config/updates"]]);
    assert.deepEqual(list.children.map((item) => item.textContent), [
      "Back up nowDec 10, 08:00It is not clear whether it worked · Open backups",
      "InstallDec 11, 09:00It is not clear whether it worked · Open updates",
    ]);
    // Without P7's module, or without such an action: nothing.
    assert.equal(unknownList(rows, { irreversible: null }, ctx), null);
    assert.equal(unknownList([], { irreversible: P7 }, ctx), null);
  } finally {
    globalThis.document = original;
  }
});

test("the delete preview names a disabled entity explicitly as deleted too (Deniz 2026-12-11, round 4)", () => {
  const original = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    const preview = {
      items: [
        { kind: "device", device_id: "d1", name: "Old Plug", integration: "hub", integration_title: "Hub" },
        { kind: "entity", entity_id: "sensor.old_plug_power", disabled: false },
        { kind: "entity", entity_id: "sensor.old_plug_rssi", disabled: true },
      ],
    };
    const list = P7.removedList(ctx, preview);
    assert.deepEqual(list.children.map((item) => item.textContent), [
      "Device Old Plug (Hub)",
      "Entry sensor.old_plug_power",
      "Entry sensor.old_plug_rssi (disabled)",
    ]);
  } finally {
    globalThis.document = original;
  }
});

test("the day in a dialog is Home Assistant's, not the browser's", async () => {
  const { dateText } = await import("../../custom_components/haghs/panel/frontend/action-dialog.js");
  const at = "2026-12-27T23:08:00+00:00"; // 00:08 on the 28th in Zurich, still the 27th in New York
  const day = (time_zone) => dateText({ hass: { language: "en", config: { time_zone } } }, at);
  assert.equal(day("Europe/Zurich"), "Dec 28, 2026");
  assert.equal(day("America/New_York"), "Dec 27, 2026");
  assert.match(day("Nowhere/Unknown"), /^Dec 2[78], 2026$/);
  assert.equal(dateText({ hass: {} }, "not a date"), "");
});
