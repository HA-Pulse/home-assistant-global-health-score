// node --test: package Q2 of v2.6.0b3 in the irreversible row hooks (row-actions-irreversible.js): the "More" menu
// without the row's own Disable (S4), the Core update's own tick (7-1), "Disable instead" through P4's Disable dialog
// (7-2), and the install progress that ends once (7-7) and never hangs on "starting" (7-9).
import assert from "node:assert/strict";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { COMMANDS } from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, button, byTag, fakeDocument, preview, settle } from "./actions-support.mjs";

const ON = { delete_entity: true, delete_device: true, install_update: true, start_backup: true, disable: true };

function zombie(overrides) {
  return {
    entity_id: "switch.old_plug", name: "Old plug", integration: "zha", device_id: "d1", device_name: "Old plug",
    removable: true, removable_reason: null, device_removable: true, reason: "not_provided", since: null,
    ...overrides,
  };
}

// The shared fake DOM plus what these dialogs touch: style, firstChild, text nodes, document listeners and the
// lookup of Home Assistant's root element (recorded, so the old way to HA's settings shows in a failure).
function richDocument() {
  const doc = fakeDocument();
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const node = create(tag);
    node.style = {};
    Object.defineProperty(node, "firstChild", { get() { return this.children[0] ?? null; } });
    node.replaceChildren = (...nodes) => {
      for (const child of [...node.children]) node._detach(child);
      node._text = "";
      node.append(...nodes);
    };
    return node;
  };
  doc.createTextNode = (text) => Object.assign(create("#text"), { _text: String(text) });
  doc.events = [];
  doc.addEventListener = () => {};
  doc.removeEventListener = () => {};
  doc.querySelector = () => ({ dispatchEvent: (event) => doc.events.push(event) });
  return doc;
}

async function withDocument(run) {
  const original = globalThis.document;
  const originalEvent = globalThis.CustomEvent;
  const doc = richDocument();
  globalThis.document = doc;
  globalThis.CustomEvent ??= class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  try {
    return await run(doc);
  } finally {
    globalThis.document = original;
    globalThis.CustomEvent = originalEvent;
  }
}

// A hook ctx whose `call` answers from a table: "<type> <confirm>" -> result, or {error} to reject.
function context(answers, extra = {}) {
  const calls = [];
  let refreshed = 0;
  return {
    calls,
    get refreshed() {
      return refreshed;
    },
    t: (key, values) => P7.tr({ texts: EN }, key, values),
    snapshot: { actions_enabled: ON },
    hass: { themes: { darkMode: false } },
    refresh: () => {
      refreshed += 1;
    },
    async call(type, params) {
      calls.push({ type, params });
      const answer = answers[`${type} ${params.confirm ?? "none"}`];
      if (answer?.error) throw answer.error;
      return answer;
    },
    ...extra,
  };
}

const menuTexts = (doc) => byTag(doc.body, "BUTTON").map((node) => node.textContent);

// --- S4 -----------------------------------------------------------------------------------------------------------

test("S4: the More menu lists the deletes only; Disable stays the zombie row's own button", async () => {
  await withDocument(async () => {
    const ctx = context({});
    const [wrap] = P7.zombieMoreMenu(zombie(), ctx);
    const more = byTag(wrap, "BUTTON")[0];
    await more.click();
    const items = all(wrap, (node) => node.attributes?.role === "menuitem").map((node) => node.textContent);
    assert.deepEqual(items, [EN.panel_action_delete_entity, EN.panel_action_delete_device]);
    assert.ok(!items.includes(EN.panel_action_disable));
  });
});

test("S4: a zombie with nothing to delete or explain gets no More button at all", async () => {
  await withDocument(async () => {
    const ctx = context({});
    const nothing = zombie({ removable: false, removable_reason: "reason_unknown", device_id: null });
    assert.deepEqual(P7.zombieMoreMenu(nothing, ctx), []);
    // A delete HA does not allow still shows, greyed out with its reason.
    const [wrap] = P7.zombieMoreMenu(zombie({ removable: false, removable_reason: "still_provided", device_id: null }),
      ctx);
    await byTag(wrap, "BUTTON")[0].click();
    const items = all(wrap, (node) => node.attributes?.role === "menuitem");
    assert.equal(items.length, 1);
    assert.equal(items[0].disabled, true);
    assert.ok(items[0].textContent.startsWith(EN.panel_action_delete_entity));
  });
});

test("S4: moreEntries is menuEntries without Disable", () => {
  for (const item of [zombie(), zombie({ device_id: null }), zombie({ removable: false, removable_reason: "still_provided" })]) {
    const snapshot = { actions_enabled: ON };
    assert.deepEqual(P7.moreEntries(item, snapshot), P7.menuEntries(item, snapshot).filter((entry) => entry.key !== "disable"));
  }
});

// --- 7-2 ----------------------------------------------------------------------------------------------------------

test("7-2: Disable instead opens P4's Disable dialog and runs haghs/action/disable (an action-log entry), not HA's settings", async () => {
  await withDocument(async (doc) => {
    const deletePreview = {
      action: "delete_entity", expected: "abc", unlinked: [],
      items: [{ kind: "entity", entity_id: "switch.old_plug", zombie: true, reason: "not_provided", since: null }],
    };
    const ctx = context({
      "haghs/action/delete_entity none": { ok: false, confirm_required: true, preview: deletePreview },
      [`${COMMANDS.disable} false`]: { ok: false, code: "confirm_required", preview: preview("disable", {
        entity_id: "switch.old_plug", name: "Old plug" }) },
      [`${COMMANDS.disable} true`]: { ok: true, log_id: "a1", rev: 9 },
    });
    await P7.openDeleteDialog(zombie(), ctx, "delete_entity", null);
    await button(doc.body, EN.panel_action_disable_instead).click();
    await settle();
    assert.deepEqual(doc.events, [], "no hass-more-info to Home Assistant's entity settings");
    assert.deepEqual(ctx.calls.slice(1), [
      { type: COMMANDS.disable, params: { entity_id: "switch.old_plug", confirm: false } },
    ]);
    // P4's dialog with its confirm button: one confirmed call and a refresh.
    await button(doc.body, EN.panel_action_disable).click();
    await settle();
    assert.deepEqual(ctx.calls.at(-1), { type: COMMANDS.disable, params: { entity_id: "switch.old_plug", confirm: true } });
    assert.equal(ctx.refreshed, 1);
  });
});

// --- 7-1 ----------------------------------------------------------------------------------------------------------

const UPDATE = { entity_id: "update.home_assistant_core_update", title: "Home Assistant Core", latest: "2026.12.1" };

function updatePreview(fields = {}) {
  return {
    action: "install_update", target: UPDATE.entity_id, title: UPDATE.title, installed: "2026.12.0",
    latest: "2026.12.1", core: true, installable: true, supports_backup: false, supports_progress: false,
    has_release_notes: false, confirm: "core", backup: false, ...fields,
  };
}

test("7-1: a Core update has its own tick; Install stays off until it is ticked, then sends the Core token", async () => {
  await withDocument(async () => {
    const ctx = context({
      "haghs/action/install_update none": { ok: false, confirm_required: true, preview: updatePreview() },
      "haghs/action/install_update core": { ok: true, log_id: "l1", rev: 3, result: "pending" },
    });
    const handle = await P7.openUpdateDialog(UPDATE, ctx);
    const boxes = byTag(handle.host, "INPUT");
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].parent.textContent, EN.panel_dialog_update_core_ack);
    const install = button(handle.host, EN.panel_dialog_update_button);
    assert.equal(install.disabled, true);
    await install.click(); // off: nothing is sent
    assert.equal(ctx.calls.length, 1);
    boxes[0].checked = true;
    await boxes[0].dispatch("change");
    assert.equal(install.disabled, false);
    await install.click();
    assert.equal(ctx.calls.length, 2);
    assert.equal(ctx.calls[1].params.confirm, "core");
    handle.close();
  });
});

test("7-1: an untick turns Install off again; other updates have no such tick", async () => {
  await withDocument(async () => {
    const core = context({ "haghs/action/install_update none": { ok: false, confirm_required: true, preview: updatePreview() } });
    const handle = await P7.openUpdateDialog(UPDATE, core);
    const [box] = byTag(handle.host, "INPUT");
    const install = button(handle.host, EN.panel_dialog_update_button);
    box.checked = true;
    await box.dispatch("change");
    box.checked = false;
    await box.dispatch("change");
    assert.equal(install.disabled, true);
    handle.close();

    const other = { entity_id: "update.zigbee_firmware", title: "Zigbee", latest: "1.3.0" };
    const plain = context({ "haghs/action/install_update none": { ok: false, confirm_required: true,
      preview: updatePreview({ core: false, confirm: true, target: other.entity_id, latest: "1.3.0" }) } });
    const second = await P7.openUpdateDialog(other, plain);
    assert.deepEqual(byTag(second.host, "INPUT"), []);
    assert.equal(button(second.host, EN.panel_dialog_update_button).disabled, false);
    second.close();
  });
});

test("7-1: installReady: installable, and for Core only with the tick", () => {
  assert.equal(P7.installReady({ installable: true, core: false }, false), true);
  assert.equal(P7.installReady({ installable: true, core: true }, false), false);
  assert.equal(P7.installReady({ installable: true, core: true }, true), true);
  assert.equal(P7.installReady({ installable: false, core: true }, true), false);
  assert.equal(P7.installReady(null, true), false);
});

// --- 7-7 and 7-9 --------------------------------------------------------------------------------------------------

// An install dialog after Install was clicked, with the entity messages the test sends by hand.
async function installing(doc, ctxExtra = {}) {
  let push = null;
  let unsubscribed = 0;
  const target = "update.zigbee_firmware";
  const ctx = context({
    "haghs/action/install_update none": { ok: false, confirm_required: true,
      preview: updatePreview({ core: false, confirm: true, target, latest: "1.3.0", installed: "1.2.0" }) },
    "haghs/action/install_update true": { ok: true, log_id: "l1", rev: 3, result: "pending" },
  }, {
    hass: {
      themes: { darkMode: false },
      connection: {
        subscribeMessage(callback) {
          push = callback;
          return Promise.resolve(() => {
            unsubscribed += 1;
          });
        },
      },
    },
    ...ctxExtra,
  });
  const handle = await P7.openUpdateDialog({ entity_id: target, title: "Zigbee", latest: "1.3.0" }, ctx);
  await button(handle.host, EN.panel_dialog_update_button).click();
  await settle();
  const line = () => all(handle.host, (node) => node.tagName === "P" && node.className === "sub").at(-1).textContent;
  return {
    ctx, handle, line, target,
    send: async (message) => {
      push(message);
      await settle();
    },
    get unsubscribed() {
      return unsubscribed;
    },
  };
}

test("7-7: after 'done' the dialog refreshes once and stops watching; an ended install before its version is no 'unknown'", async () => {
  await withDocument(async (doc) => {
    const run = await installing(doc);
    const id = run.target;
    await run.send({ a: { [id]: { s: "on", a: { in_progress: true, installed_version: "1.2.0" } } } });
    assert.equal(run.line(), EN.panel_dialog_update_started);
    // HA reports the end of the install first, the new version a moment later.
    await run.send({ c: { [id]: { "+": { a: { in_progress: false } } } } });
    assert.ok(!run.line().includes(EN.panel_result_unknown), run.line());
    await run.send({ c: { [id]: { "+": { s: "off", a: { installed_version: "1.3.0" } } } } });
    assert.equal(run.line(), P7.tr({ texts: EN }, "panel_dialog_update_done", { version: "1.3.0" }));
    await run.send({ c: { [id]: { "+": { a: { skipped_version: null } } } } });
    await run.send({ c: { [id]: { "+": { a: { release_summary: "x" } } } } });
    assert.equal(run.ctx.refreshed, 1);
    assert.equal(run.unsubscribed, 1);
    run.handle.close();
  });
});

function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    pending,
    setTimer(fn, ms) {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      pending.delete(id);
    },
    fire() {
      const due = [...pending.values()];
      pending.clear();
      for (const { fn } of due) fn();
    },
  };
}

const at = (attributes, state = "on") => ({ state, attributes });

test("7-9: an install that ended before the first message never stays on 'starting': unknown after the grace", () => {
  const timers = manualTimers();
  const shown = [];
  const follower = P7.installFollower("2", {
    show: (phase, percent) => shown.push([phase, percent]), finish: () => shown.push(["finish"]), ...timers,
  });
  // The server answered `pending` (HA started the install); the first state is already the end, without the version.
  follower.update(at({ in_progress: false, installed_version: "1" }));
  assert.deepEqual(shown, []);
  assert.deepEqual([...timers.pending.values()].map((timer) => timer.ms), [P7.UNKNOWN_GRACE_MS]);
  assert.equal(P7.UNKNOWN_GRACE_MS, 60_000);
  follower.update(at({ in_progress: false, installed_version: "1" })); // no second timer
  assert.equal(timers.pending.size, 1);
  timers.fire();
  assert.deepEqual(shown, [["unknown", null]]);
  // The version may still show: then done, once.
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  assert.deepEqual(shown, [["unknown", null], ["done", 100], ["finish"]]);
});

test("7-9: a fast install that is done at the first message is done; gone or unavailable is still running", () => {
  const timers = manualTimers();
  const shown = [];
  const follower = P7.installFollower("2", { show: (phase, percent) => shown.push([phase, percent]), ...timers });
  follower.update(null);
  follower.update(at({}, "unavailable"));
  assert.deepEqual(shown, [["running", null], ["running", null]]);
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  assert.deepEqual(shown.at(-1), ["done", 100]);
  assert.equal(timers.pending.size, 0);
});

test("7-7: the grace ends with the new version or new progress, and a closed dialog shows nothing more", () => {
  const timers = manualTimers();
  const shown = [];
  const follower = P7.installFollower("2", { show: (phase, percent) => shown.push([phase, percent]), ...timers });
  follower.update(at({ in_progress: false, installed_version: "1" }));
  follower.update(at({ in_progress: 40, installed_version: "1" }));
  assert.equal(timers.pending.size, 0);
  assert.deepEqual(shown, [["running", 40]]);
  follower.update(at({ in_progress: false, installed_version: "1" }));
  follower.stop();
  assert.equal(timers.pending.size, 0);
  follower.update(at({ in_progress: false, installed_version: "2" }, "off"));
  assert.deepEqual(shown, [["running", 40]]);
});
