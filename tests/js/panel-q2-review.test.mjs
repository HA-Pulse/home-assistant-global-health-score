// node --test: the /code-review findings on Q2 (PR #295): a zombie keeps a way to be disabled while the snapshot
// does not turn `disable` on (More lists Disable, and Disable / Disable instead open Home Assistant's entity
// settings), the install dialog unsubscribes once, and a click closes an (i) note under a hovering mouse.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, button, byTag, settle } from "./actions-support.mjs";
import {
  answerContext, deletePreview, entityFeed, updatePreview, withDocument, zombie,
} from "./panel-q2-fixtures.mjs";

const DELETES = { delete_entity: true, delete_device: true, install_update: true, start_backup: true };

const context = (actions, answers = {}, extra = {}) => answerContext(answers, actions, extra);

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
      [EN.panel_action_disable, EN.panel_action_delete_entity, EN.panel_action_delete_device, EN.panel_fix_open,
        `${EN.panel_action_copy_id}${zombie().entity_id}`]); // b5 (Z-20261214-14): the entity ID as the last entry
    assert.equal(items[0].className, "", "Disable is not drawn as a destructive entry");
    await items[0].click();
    await settle();
    assert.deepEqual(settingsEvents(doc), [SETTINGS]);
    assert.deepEqual(ctx.calls, [], "no panel command while the snapshot does not offer Disable");
  });
});

test("a zombie with nothing to delete still gets ⋯ with Disable, whether or not disable is on (b4)", async () => {
  await withDocument({}, async () => {
    const nothing = zombie({ removable: false, removable_reason: "reason_unknown", device_id: null });
    for (const disable of [false, true]) {
      const nodes = P7.zombieMoreMenu(nothing, context({ ...DELETES, disable }));
      assert.equal(nodes.length, 1, "a ⋯ button");
      const [wrap] = nodes;
      await byTag(wrap, "BUTTON")[0].click();
      assert.deepEqual(all(wrap, (node) => node.attributes?.role === "menuitem").map((node) => node.textContent),
        [EN.panel_action_disable, EN.panel_fix_open, `${EN.panel_action_copy_id}${nothing.entity_id}`]); // b5: + the ID
    }
  });
});

test("moreEntries keeps Disable first whether or not the snapshot turns disable on (b4)", () => {
  const keys = (actions) => P7.moreEntries(zombie(), { actions_enabled: actions }).map((entry) => entry.key);
  assert.deepEqual(keys({ ...DELETES, disable: true }), ["disable", "delete_entity", "delete_device", "open"]);
  assert.deepEqual(keys({ ...DELETES, disable: false }), ["disable", "delete_entity", "delete_device", "open"]);
  assert.deepEqual(keys({ ...DELETES }), ["disable", "delete_entity", "delete_device", "open"]);
});

test("Disable instead while disable is off opens HA's entity settings, not the refused panel command", async () => {
  await withDocument({}, async (doc) => {
    const ctx = context({ ...DELETES, disable: false }, {
      "haghs/action/delete_entity none": { ok: false, confirm_required: true, preview: deletePreview() },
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
    const feed = entityFeed();
    const id = "update.zigbee_firmware";
    const ctx = context({ ...DELETES }, {
      "haghs/action/install_update none": { ok: false, confirm_required: true, preview: updatePreview({
        target: id, title: "Zigbee", installed: "1.2.0", latest: "1.3.0", core: false, confirm: true,
      }) },
      "haghs/action/install_update true": { ok: true, log_id: "l1", rev: 3, result: "pending" },
    }, {
      hass: { themes: { darkMode: false }, connection: feed.connection },
    });
    const handle = await P7.openUpdateDialog({ entity_id: id, title: "Zigbee", latest: "1.3.0" }, ctx);
    await button(handle.host, EN.panel_dialog_update_button).click();
    await settle();
    feed.send({ a: { [id]: { s: "off", a: { in_progress: false, installed_version: "1.3.0" } } } });
    await settle();
    assert.equal(feed.unsubscribed, 1);
    handle.close();
    await settle();
    assert.equal(feed.unsubscribed, 1);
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
