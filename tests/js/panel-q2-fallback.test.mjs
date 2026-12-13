// Q2 review: the refusal of a Disable without a preview falls back to Home Assistant's entity settings when P4's
// module has no error text to show (or its dialog module is missing), instead of an empty dialog or nothing.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { all } from "./actions-support.mjs";
import { answerContext, withDocument, zombie } from "./panel-q2-fixtures.mjs";

const dialogs = (doc) => all(doc.body, (node) => node.tagName === "DIALOG");

for (const [name, acts] of [
  ["P4's module without errorText", {}],
  ["an errorText that is not a function", { errorText: "busy" }],
]) {
  test(`fallback: ${name} opens Home Assistant's entity settings and no dialog`, async () => {
    await withDocument({}, async (doc) => {
      const ctx = answerContext({}, { disable: true });
      await P7.disableRefused(zombie(), ctx, acts, { ok: false, code: "busy" }, null);
      assert.deepEqual(dialogs(doc), []);
      assert.deepEqual(
        doc.events.map((event) => ({ type: event.type, detail: event.detail })),
        [{ type: "hass-more-info", detail: { entityId: "switch.old_plug", view: "settings" } }],
      );
      assert.deepEqual(ctx.calls, []);
    });
  });
}
