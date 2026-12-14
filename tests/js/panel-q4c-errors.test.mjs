// node --test: Q4c error paths. A refused request for the repair titles keeps the fallback titles, is logged and is
// asked again on the next drawing; an install dialog that does not open frees the buttons, says why on the page and
// is logged; the "one install at a time" note shows only where Install buttons were drawn.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { resetIntegrationTitles } from "../../custom_components/haghs/panel/frontend/integration-names.js";
import { resetIssueTexts } from "../../custom_components/haghs/panel/frontend/issue-titles.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { openInstall, render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byTag, t, withDom } from "./panel-q8-fixtures.mjs";

const UPDATES = [update("update.a"), update("update.b")];

// b5 (Z-20261214-14): every update row has a ⋯ menu with "Copy entity ID"; the buttons outside these menus are the
// row's own (Install…).
const ownButtons = (root) => {
  const inMenus = new Set(byClass(root, "row-menu").flatMap((menu) => byTag(menu, "button")));
  return byTag(root, "button").filter((button) => !inMenus.has(button));
};

test("a refused request for the repair titles keeps the fallback titles, is logged and is asked again", async () => {
  resetIntegrationTitles();
  resetIssueTexts();
  const warn = mock.method(console, "warn", () => undefined);
  const issues = [];
  const callWS = async (message) => {
    if (message.category === "title") return { resources: {} };
    issues.push(message);
    throw new Error("refused");
  };
  try {
    await withDom(async () => {
      const ctx = listCtx(q4cSnapshot(), { callWS });
      renderRepairs(ctx);
      await settle();
      const page = renderRepairs(ctx);
      await settle();
      assert.ok(page.textContent.includes("zha: old_firmware/1"), "the fallback title shows");
      assert.equal(issues.length, 2, "the failed request was forgotten and asked again");
      assert.ok(warn.mock.calls.some((call) => String(call.arguments[0]).includes("repair titles")));
    });
  } finally {
    warn.mock.restore();
    resetIntegrationTitles();
    resetIssueTexts();
  }
});

test("an install dialog that does not open says why on the page, is logged, and the next open clears it", async () => {
  await loadP7();
  const warn = mock.method(console, "warn", () => undefined);
  try {
    await withDom(async () => {
      const ctx = listCtx(q4cSnapshot({ updates: UPDATES }));
      renderUpdates(ctx); // the page is drawn before its Install button can be clicked
      const broken = { openUpdateDialog: () => Promise.reject(new Error("no dialog")) };
      await openInstall(ctx, ctx.state, broken, UPDATES[0]);
      assert.equal(ctx.state.open, null);
      assert.equal(ctx.state.failed, "no dialog");
      const page = renderUpdates(ctx);
      assert.ok(page.textContent.includes(t("panel_updates_open_failed", { message: "no dialog" })));
      assert.ok(byTag(page, "button").every((button) => !button.disabled), "the buttons are free again");
      assert.ok(warn.mock.calls.some((call) => String(call.arguments[0]).includes("install dialog")));
      const closed = { openUpdateDialog: async () => ({ closed: true, onClose: [] }) };
      await openInstall(ctx, ctx.state, closed, UPDATES[1]);
      assert.equal(ctx.state.failed, null);
      assert.ok(!renderUpdates(ctx).textContent.includes(EN.panel_updates_open_failed.split(":")[0]));
    });
  } finally {
    warn.mock.restore();
  }
});

test("a failed open on one HAGHS entry does not show on another entry's updates page", async () => {
  await loadP7();
  const warn = mock.method(console, "warn", () => undefined);
  try {
    await withDom(async () => {
      const ctx = listCtx(q4cSnapshot({ updates: UPDATES }));
      renderUpdates(ctx); // the page is drawn before its Install button can be clicked
      const broken = { openUpdateDialog: () => Promise.reject(new Error("no dialog")) };
      await openInstall(ctx, ctx.state, broken, UPDATES[0]);
      const note = t("panel_updates_open_failed", { message: "no dialog" });
      assert.ok(renderUpdates(ctx).textContent.includes(note), "entry e1 shows its failed open");
      ctx.entry = { entry_id: "e2" };
      assert.ok(!renderUpdates(ctx).textContent.includes(note), "entry e2 does not show e1's failed open");
      assert.equal(ctx.state.failed, null);
    });
  } finally {
    warn.mock.restore();
  }
});

test("the wait note shows only where Install buttons were drawn", async () => {
  await loadP7();
  await withDom(async () => {
    const states = { "update.a": { state: "on", attributes: { in_progress: true } } };
    const offered = renderUpdates(listCtx(q4cSnapshot({ updates: UPDATES }), { states }));
    assert.ok(byTag(offered, "button").length > 0);
    assert.ok(offered.textContent.includes(EN.panel_updates_busy));
    const off = renderUpdates(listCtx(q4cSnapshot({ updates: UPDATES, enabled: { install_update: false } }), { states }));
    assert.equal(ownButtons(off).length, 0);
    assert.ok(!off.textContent.includes(EN.panel_updates_busy));
    const notInstallable = UPDATES.map((row) => ({ ...row, installable: false }));
    const none = renderUpdates(listCtx(q4cSnapshot({ updates: notInstallable }), { states }));
    assert.equal(ownButtons(none).length, 0);
    assert.ok(!none.textContent.includes(EN.panel_updates_busy));
  });
});
