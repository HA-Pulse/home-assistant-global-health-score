// node --test: package Q3, review round 2 of PR #293: a dialog waits for the snapshot read after its action at most
// REFRESH_TIMEOUT_MS (here shortened through ctx.refreshTimeoutMs), then says so and can be closed; a read that
// finds the entry reloading (not_loaded) counts as a failed refresh.
import assert from "node:assert/strict";
import { test } from "node:test";

import { runAction } from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { openDeleteDialog } from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import * as ws from "../../custom_components/haghs/panel/frontend/ws.js";
import { all, button, byTag, fakeDocument, preview, settle } from "./actions-support.mjs";

const LIMIT = { timeout: 3000 }; // without the limit the dialog waits for ever: fail instead of hanging
const never = () => new Promise(() => {});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("the limit is 15 seconds", () => {
  assert.equal(ws.REFRESH_TIMEOUT_MS, 15_000);
});

for (const action of ["disable", "ignore", "enable", "unignore"]) {
  test(`${action}: a snapshot read that does not end lets the dialog close after the limit`, LIMIT, async () => {
    const doc = fakeDocument();
    const params = action === "unignore"
      ? { entity_id: "sensor.garage_door_battery", label_id: "haghs_ignore" }
      : { entity_id: "sensor.garage_door_battery" };
    const fields = action === "unignore" ? { label: { label_id: "haghs_ignore", name: "haghs_ignore" } } : {};
    const done = { ok: true, log_id: "t1", rev: 4 };
    const ctx = {
      hass: { themes: { darkMode: false } },
      snapshot: { actions_enabled: { [action]: true } },
      t: (key, values) => format(EN, key, values),
      refresh: never,
      refreshTimeoutMs: 20,
      call: async (_type, sent) => (sent.confirm
        ? done
        : { ok: false, code: "confirm_required", preview: preview(action, fields) }),
    };
    const running = runAction(ctx, action, params, { doc });
    await settle();
    const confirm = byTag(doc.body, "button").at(-1);
    void confirm.click();
    await wait(80);
    await settle();
    const texts = byTag(doc.body, "p").filter((item) => item.className !== "error").map((item) => item.textContent);
    const note = action === "enable" ? [format(EN, "panel_enable_done_restart")] : [];
    assert.deepEqual(texts, [[...note, EN.panel_action_refresh_failed].join(" ")]);
    await button(doc.body, EN.panel_close).click();
    assert.deepEqual(await running, done);
  });
}

// P7's dialog uses replaceChildren, which the shared tiny DOM lacks: added here for this file only.
function withReplaceChildren(doc) {
  const proto = Object.getPrototypeOf(doc.createElement("div"));
  proto.replaceChildren ??= function replaceChildren(...nodes) {
    this.children = [];
    this._text = "";
    this.append(...nodes);
  };
  return doc;
}

test("a Delete whose snapshot read does not end says it is done, with Close, after the limit", LIMIT, async () => {
  const original = globalThis.document;
  globalThis.document = withReplaceChildren(fakeDocument());
  try {
    const items = [{ kind: "entity", entity_id: "sensor.old_plug_power", disabled: false, zombie: true, reason: null }];
    const shown = {
      action: "delete_entity", target: "sensor.old_plug_power", count: 1, expected: "e".repeat(64),
      confirm: "delete", items, unlinked: [],
    };
    const ctx = {
      texts: EN,
      refresh: never,
      refreshTimeoutMs: 20,
      call: async (_type, sent) => (sent.confirm ? { ok: true, log_id: "t2", rev: 5 }
        : { ok: false, confirm_required: true, preview: shown }),
    };
    const handle = await openDeleteDialog({ entity_id: "sensor.old_plug_power" }, ctx, "delete_entity");
    const [box] = all(document.body, (node) => node.tagName === "INPUT");
    box.checked = true;
    await box.dispatch("change");
    void button(document.body, EN.panel_dialog_delete_entity_button).click();
    await wait(80);
    await settle();
    const errors = all(handle.body, (node) => node.tagName === "P" && node.className === "error");
    assert.deepEqual(errors.map((node) => node.textContent), [EN.panel_action_refresh_failed]);
    await button(document.body, EN.panel_close).click();
    assert.equal(handle.closed, true);
  } finally {
    globalThis.document = original;
  }
});

test("a refresh whose read finds the entry reloading (not_loaded) is a failed refresh, the page shows no error",
  async () => {
    let event = null;
    const hass = {
      connection: {
        subscribeMessage: (callback) => {
          event = callback;
          return Promise.resolve(() => {});
        },
        addEventListener() {},
        removeEventListener() {},
      },
      callWS: () => Promise.reject({ code: "not_loaded", message: "The HAGHS entry is not loaded" }),
    };
    const source = new ws.SnapshotSource();
    source.connect(hass, "e1");
    await settle();
    event({ rev: null }); // the entry reloads
    const failed = await ws.awaitRefresh({ refresh: () => source.refresh() });
    assert.deepEqual(failed, { code: "not_loaded", message: null });
    assert.equal(source.state.status, "reloading"); // the page shows the reload, no error
    assert.equal(source.state.error, null);
    source.close();
  });
