// node --test: the /code-review findings on Q2 (PR #295): a zombie keeps a way to be disabled while the snapshot
// does not turn `disable` on (More lists Disable, and Disable / Disable instead open Home Assistant's entity
// settings), the install dialog unsubscribes once, and a click closes an (i) note under a hovering mouse.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, button, byTag, fakeDocument, settle } from "./actions-support.mjs";

const DELETES = { delete_entity: true, delete_device: true, install_update: true, start_backup: true };

function zombie(overrides) {
  return {
    entity_id: "switch.old_plug", name: "Old plug", integration: "zha", device_id: "d1", device_name: "Old plug",
    removable: true, removable_reason: null, device_removable: true, reason: "not_provided", since: null,
    ...overrides,
  };
}

// The shared fake DOM plus what these dialogs touch, and Home Assistant's root element that records the events it
// gets (hass-more-info opens HA's entity settings).
function richDocument({ hover = false } = {}) {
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
  doc.listeners = {};
  doc.addEventListener = (type, listener) => (doc.listeners[type] ??= new Set()).add(listener);
  doc.removeEventListener = (type, listener) => doc.listeners[type]?.delete(listener);
  doc.querySelector = () => ({ dispatchEvent: (event) => doc.events.push(event) });
  doc.defaultView = { matchMedia: (query) => ({ matches: hover && query === "(hover: hover) and (pointer: fine)" }) };
  return doc;
}

async function withDocument(options, run) {
  const original = globalThis.document;
  const originalEvent = globalThis.CustomEvent;
  const doc = richDocument(options);
  globalThis.document = doc;
  globalThis.CustomEvent = class CustomEvent {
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

function context(actions, answers = {}, extra = {}) {
  const calls = [];
  return {
    calls,
    t: (key, values) => P7.tr({ texts: EN }, key, values),
    snapshot: { actions_enabled: actions },
    hass: { themes: { darkMode: false } },
    refresh: () => {},
    async call(type, params) {
      calls.push({ type, params });
      return answers[`${type} ${params.confirm ?? "none"}`];
    },
    ...extra,
  };
}

const settingsEvents = (doc) => doc.events.map((event) => [event.type, event.detail]);
const SETTINGS = ["hass-more-info", { entityId: "switch.old_plug", view: "settings" }];

// --- Finding 1 ----------------------------------------------------------------------------------------------------

test("without the row's Disable button (disable off), More lists Disable first and it opens HA's entity settings", async () => {
  await withDocument({}, async (doc) => {
    const ctx = context({ ...DELETES, disable: false });
    const [wrap] = P7.zombieMoreMenu(zombie(), ctx);
    await byTag(wrap, "BUTTON")[0].click();
    const items = all(wrap, (node) => node.attributes?.role === "menuitem");
    assert.deepEqual(items.map((node) => node.textContent),
      [EN.panel_action_disable, EN.panel_action_delete_entity, EN.panel_action_delete_device]);
    assert.equal(items[0].className, "", "Disable is not drawn as a destructive entry");
    await items[0].click();
    await settle();
    assert.deepEqual(settingsEvents(doc), [SETTINGS]);
    assert.deepEqual(ctx.calls, [], "no panel command while the snapshot does not offer Disable");
  });
});

test("a zombie with nothing to delete still gets More with Disable while the row has no Disable button", async () => {
  await withDocument({}, async () => {
    const nothing = zombie({ removable: false, removable_reason: "reason_unknown", device_id: null });
    const nodes = P7.zombieMoreMenu(nothing, context({ ...DELETES, disable: false }));
    assert.equal(nodes.length, 1, "a More button");
    const [wrap] = nodes;
    await byTag(wrap, "BUTTON")[0].click();
    assert.deepEqual(all(wrap, (node) => node.attributes?.role === "menuitem").map((node) => node.textContent),
      [EN.panel_action_disable]);
    assert.deepEqual(P7.zombieMoreMenu(nothing, context({ ...DELETES, disable: true })), []);
  });
});

test("moreEntries keeps Disable exactly when the snapshot does not turn disable on", () => {
  const keys = (actions) => P7.moreEntries(zombie(), { actions_enabled: actions }).map((entry) => entry.key);
  assert.deepEqual(keys({ ...DELETES, disable: true }), ["delete_entity", "delete_device"]);
  assert.deepEqual(keys({ ...DELETES, disable: false }), ["disable", "delete_entity", "delete_device"]);
  assert.deepEqual(keys({ ...DELETES }), ["disable", "delete_entity", "delete_device"]);
});

test("Disable instead while disable is off opens HA's entity settings, not the refused panel command", async () => {
  await withDocument({}, async (doc) => {
    const ctx = context({ ...DELETES, disable: false }, {
      "haghs/action/delete_entity none": { ok: false, confirm_required: true, preview: {
        action: "delete_entity", expected: "abc", unlinked: [],
        items: [{ kind: "entity", entity_id: "switch.old_plug", zombie: true, reason: "not_provided", since: null }],
      } },
    });
    await P7.openDeleteDialog(zombie(), ctx, "delete_entity", null);
    await button(doc.body, EN.panel_action_disable_instead).click();
    await settle();
    assert.deepEqual(settingsEvents(doc), [SETTINGS]);
    assert.deepEqual(ctx.calls.map((call) => call.type), ["haghs/action/delete_entity"]);
  });
});

// --- Finding 2 ----------------------------------------------------------------------------------------------------

test("after 'done' and Close the install dialog unsubscribes from the entity once", async () => {
  await withDocument({}, async () => {
    let push = null;
    let unsubscribed = 0;
    const id = "update.zigbee_firmware";
    const ctx = context({ ...DELETES }, {
      "haghs/action/install_update none": { ok: false, confirm_required: true, preview: {
        action: "install_update", target: id, title: "Zigbee", installed: "1.2.0", latest: "1.3.0", core: false,
        installable: true, supports_backup: false, supports_progress: false, has_release_notes: false,
        confirm: true, backup: false,
      } },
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
    });
    const handle = await P7.openUpdateDialog({ entity_id: id, title: "Zigbee", latest: "1.3.0" }, ctx);
    await button(handle.host, EN.panel_dialog_update_button).click();
    await settle();
    push({ a: { [id]: { s: "off", a: { in_progress: false, installed_version: "1.3.0" } } } });
    await settle();
    assert.equal(unsubscribed, 1);
    handle.close();
    await settle();
    assert.equal(unsubscribed, 1);
  });
});

// --- Finding 3 ----------------------------------------------------------------------------------------------------

test("(i): with a mouse over the note, a second click closes it until the pointer leaves", async () => {
  const { infoNote, resetInfoNotes } = await import("../../custom_components/haghs/panel/frontend/info.js");
  resetInfoNotes();
  await withDocument({ hover: true }, async () => {
    const note = infoNote("Short", "Long", "More information");
    const [infoButton] = byTag(note, "BUTTON");
    await note.dispatch("mouseenter");
    await infoButton.click(); // pins it open
    assert.ok(note.classList.contains("open"));
    await infoButton.click(); // closes it, although the pointer still hovers
    assert.ok(!note.classList.contains("open"));
    assert.ok(note.classList.contains("esc"), "the hover no longer shows the text");
    assert.equal(infoButton.attributes["aria-expanded"], "false");
    await note.dispatch("mouseleave");
    assert.ok(!note.classList.contains("esc"));
    // Pointing at it again opens it on hover as before; a click there pins it.
    await note.dispatch("mouseenter");
    assert.equal(infoButton.attributes["aria-expanded"], "true");
    await infoButton.click();
    assert.ok(note.classList.contains("open") && !note.classList.contains("esc"));
  });
  // Without a hover (a phone or tablet), a second tap closes it with no hold: a third tap opens it again.
  await withDocument({ hover: false }, async () => {
    const note = infoNote("Short", "Long", "More information");
    const [infoButton] = byTag(note, "BUTTON");
    await infoButton.click();
    await infoButton.click();
    assert.ok(!note.classList.contains("open") && !note.classList.contains("esc"));
    await infoButton.click();
    assert.ok(note.classList.contains("open"));
  });
});
