// node --test: the second review round on Q2 (PR #295): the (i) note when the browser's matchMedia or :focus-visible
// throws (A), one pair of document listeners however often a pinned note is drawn (B), a pin that ends when its note
// is not drawn any more (C), and "Disable instead" that is never silent when Disable has no preview (D).
import assert from "node:assert/strict";
import { test } from "node:test";

import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { COMMANDS } from "../../custom_components/haghs/panel/frontend/row-actions.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { all, button, settle } from "./actions-support.mjs";
import { deletePreview, text, withDocument, zombie } from "./panel-q2-fixtures.mjs";

// --- D ------------------------------------------------------------------------------------------------------------

const ON = { delete_entity: true, delete_device: true, disable: true };

function deleteContext(disableAnswer) {
  const calls = [];
  return {
    calls,
    t: text,
    snapshot: { actions_enabled: ON },
    hass: { themes: { darkMode: false } },
    refresh: () => {},
    async call(type, params) {
      calls.push({ type, params });
      if (type === "haghs/action/delete_entity") {
        return { ok: false, confirm_required: true, preview: deletePreview() };
      }
      if (disableAnswer?.error) throw disableAnswer.error;
      return disableAnswer;
    },
  };
}

const dialogTexts = (doc) => all(doc.body, (node) => node.tagName === "DIALOG")
  .map((dialog) => dialog.children.filter((child) => child.tagName === "P").map((child) => child.textContent));

for (const [name, answer, text] of [
  ["an answer without a preview", { ok: true }, EN.panel_error_error],
  ["confirm_required without a preview", { ok: false, code: "confirm_required" }, EN.panel_error_error],
  ["a refusal code as answer", { ok: false, code: "busy" }, EN.panel_error_busy],
]) {
  test(`D: Disable instead with ${name} shows P4's error dialog, never nothing`, async () => {
    await withDocument({}, async (doc) => {
      const ctx = deleteContext(answer);
      await P7.openDeleteDialog(zombie(), ctx, "delete_entity", null);
      await button(doc.body, EN.panel_action_disable_instead).click();
      await settle();
      assert.deepEqual(ctx.calls.at(-1), { type: COMMANDS.disable, params: { entity_id: "switch.old_plug", confirm: false } });
      assert.deepEqual(dialogTexts(doc), [[text, ""]]);
      assert.equal(button(doc.body, EN.panel_close).textContent, EN.panel_close);
      assert.deepEqual(doc.events, []);
    });
  });
}

test("D: a rejected Disable preview shows P4's own error once, not a second dialog", async () => {
  await withDocument({}, async (doc) => {
    const ctx = deleteContext({ error: { code: "busy", message: "busy" } });
    await P7.openDeleteDialog(zombie(), ctx, "delete_entity", null);
    await button(doc.body, EN.panel_action_disable_instead).click();
    await settle();
    assert.equal(all(doc.body, (node) => node.tagName === "DIALOG").length, 1);
    // P4's dialog closes: nothing else opens.
    await button(doc.body, EN.panel_close).click();
    await settle();
    assert.deepEqual(dialogTexts(doc), []);
  });
});
