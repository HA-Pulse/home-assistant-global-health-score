// node --test: b6 selection mode (one look on Zombies and Excluded). The checkbox stands on the left of every row and
// the row keeps its own buttons; a selected row is tinted; "Select all N matching" with its visible text above the
// rows; at the bottom the dock with "N selected", the actions and Cancel; rows that cannot be selected show a disabled
// checkbox; 44 px hit areas.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import * as Bulk from "../../custom_components/haghs/panel/frontend/row-actions-bulk.js";
const { BULK_PAGE_STYLES } = Bulk;
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import {
  bulkPreview, buttonOf, byClass, byFocus, byTag, eligible, fakeSubscription, find, loadBulk, openDialogRoot, pageCtx,
  snapshotOf, t, withDom,
} from "./panel-q8-fixtures.mjs";

function rule(css, selector) {
  const start = css.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `rule ${selector}`);
  return css.slice(start, css.indexOf("}", start) + 1);
}

async function selectingZombies(ids = []) {
  await loadBulk();
  const snapshot = snapshotOf("snapshot-sample");
  const state = {};
  const ctx = pageCtx(snapshot, state);
  await withDom(() => renderZombies(ctx));
  state.selection.on = true;
  state.selection.ids = new Set(ids);
  return { ctx, state, snapshot, page: await withDom(() => renderZombies(ctx)) };
}

test("Zombies: the dock follows the rows inside the card, with the count, the scope, the actions and Cancel", async () => {
  const { page } = await selectingZombies();
  const [card] = byClass(page, "card").filter((node) => node.classList.contains("selecting"));
  const kids = card.children.map((node) => node.className);
  const list = kids.indexOf("zlist");
  assert.equal(kids[list + 1], "bulk-dock", "the dock right after the rows");
  assert.equal(kids.indexOf("bulk-bar"), list - 1, "the bar with Select all right above the rows");
  const [dock] = byClass(page, "bulk-dock");
  assert.deepEqual(dock.children.map((node) => node.className), ["bulk-count", "bulk-scope", "bulk-acts"]);
  assert.equal(byFocus(dock, "bulk-count").textContent, "0 selected");
  const leave = byFocus(dock, "bulk-leave");
  assert.equal(leave.textContent, EN.panel_cancel);
  // The accessible name starts with the visible text (WCAG 2.5.3 Label in Name).
  assert.ok(leave.getAttribute("aria-label").startsWith(`${EN.panel_cancel}: `));
  assert.equal(byClass(page, "bulk-bar")[0].textContent.includes("×"), false, "no × any more");
});

test("Zombies: some and all selected tint their rows; Cancel ends the selection and clears it", async () => {
  const { ctx, state, snapshot } = await selectingZombies();
  const some = [snapshot.zombies.items[0].entity_id];
  state.selection.ids = new Set(some);
  let page = await withDom(() => renderZombies(ctx));
  assert.deepEqual(byClass(page, "zrow").filter((row) => row.classList.contains("on")).map((row) => row.dataset.entityId),
    some);
  assert.equal(byFocus(page, "bulk-count").textContent, "1 selected");
  await byFocus(page, "bulk-all").click({});
  page = await withDom(() => renderZombies(ctx));
  const rows = byClass(page, "zrow");
  assert.ok(rows.every((row) => row.classList.contains("on")));
  assert.equal(byFocus(page, "bulk-count").textContent, `${rows.length} selected`);
  await byFocus(page, "bulk-leave").click();
  assert.equal(state.selection.on, false);
  assert.equal(state.selection.ids.size, 0);
});

test("Zombies: typing in the search swaps the bar and the dock together", async () => {
  const { page, state, snapshot } = await selectingZombies();
  state.selection.ids = new Set(snapshot.zombies.items.map((item) => item.entity_id));
  const search = byFocus(page, "zombie-search");
  search.value = "desk";
  await withDom(() => search.dispatch("input"));
  assert.equal(byClass(page, "bulk-dock").length, 1, "one dock, the old one replaced");
  assert.equal(byClass(page, "bulk-bar").length, 1);
  assert.equal(byFocus(page, "bulk-count").textContent, "1 selected");
});

test("Excluded: the dock closes the list; greyed-out boxes are decorative and cannot be ticked", async () => {
  await loadBulk();
  const state = {};
  const ctx = pageCtx(snapshotOf("exclusions-all-kinds"), state);
  await withDom(() => renderExcluded(ctx));
  state.selection.on = true;
  const page = await withDom(() => renderExcluded(ctx));
  const [list] = byClass(page, "xlist");
  assert.equal(list.children.at(-1).className, "bulk-dock");
  assert.equal(list.children[0].className, "bulk-bar");
  const off = byClass(page, "xrow").map((row) => byTag(row, "input")[0]).filter((input) => input.disabled);
  assert.ok(off.length > 0);
  for (const input of off) {
    assert.equal(input.checked, false);
    assert.equal(input.tabIndex, -1);
    assert.equal(input.getAttribute("aria-label"), null);
    assert.equal(input.parent.getAttribute("aria-hidden"), "true");
  }
  assert.deepEqual(byClass(page, "bulk-acts")[0].children.map((node) => node.textContent),
    [EN.panel_bulk_action_undo, EN.panel_cancel]);
});

test("a selected row that leaves with an update (its own button) is unselected with the update's text, not the filter's", async () => {
  const { ctx, state, snapshot } = await selectingZombies();
  const gone = snapshot.zombies.items[0].entity_id;
  state.selection.ids = new Set([gone]);
  await withDom(() => renderZombies(ctx));
  const fewer = structuredClone(snapshot);
  fewer.zombies.items = fewer.zombies.items.filter((item) => item.entity_id !== gone);
  ctx.snapshot = fewer;
  const page = await withDom(() => renderZombies(ctx));
  assert.equal(state.selection.ids.size, 0);
  assert.equal(byClass(page, "bulk-note")[0].textContent, EN.panel_bulk_left_one);
});

test("styles: 44 px checkbox and button hit areas, a tinted row with a green edge, the dock sticky at the bottom", () => {
  assert.match(rule(BULK_PAGE_STYLES, ".bulk-check"), /width: 44px; height: 44px;/);
  assert.match(rule(BULK_PAGE_STYLES, ".bulk-acts .btn"), /min-height: 44px;/);
  assert.match(rule(BULK_PAGE_STYLES, ".bulk-acts .leave"), /min-height: 44px;/);
  assert.match(rule(BULK_PAGE_STYLES, ".zrow.sel.on, .xrow.sel.on"),
    /background: var\(--hg-accent-soft\); box-shadow: inset 4px 0 0 var\(--hg-accent\);/);
  assert.match(rule(BULK_PAGE_STYLES, ".bulk-dock"), /position: sticky; bottom: 0;/);
  // The sticky bar above the rows is opaque: the tint over the card colour.
  assert.match(rule(BULK_PAGE_STYLES, ".bulk-bar"),
    /background: linear-gradient\(var\(--hg-accent-soft\), var\(--hg-accent-soft\)\), var\(--hg-card\);/);
  // White on emerald 700: 5.5:1 (WCAG AA), as the dialogs' primary button.
  assert.match(rule(BULK_PAGE_STYLES, ".bulk-acts .btn.act"), /background: #047857; color: #fff;/);
});

test("styles: a focused row control scrolls clear of the sticky bar and dock; a disabled action does not darken", () => {
  assert.match(rule(BULK_PAGE_STYLES, ".sel :is(a, button, input, select)"),
    /scroll-margin-top: 96px; scroll-margin-bottom: 128px;/);
  // Phones: the dock stands above the 64 px tab bar and may wrap to two lines.
  assert.match(rule(BULK_PAGE_STYLES, ":host(.narrow) .sel :is(a, button, input, select)"),
    /scroll-margin-bottom: calc\(192px \+ env\(safe-area-inset-bottom, 0px\)\);/);
  assert.match(rule(BULK_PAGE_STYLES,
    ".bulk-acts .btn.act:not(:disabled):hover, .bulk-acts .btn.act:not(:disabled):focus-visible"),
  /background: #065f46;/);
  assert.equal(BULK_PAGE_STYLES.includes(".bulk-acts .btn.act:hover"), false, "no hover rule that a disabled button matches");
});

test("Count again on Excluded: the dialog uses the button's words; Undo these after a run keeps Undo", async () => {
  await loadBulk();
  const preview = bulkPreview("undo", { eligible: [eligible("sensor.one", { action: "unignore" }),
    eligible("sensor.two", { action: "unignore" })] });
  const again = Bulk.previewContent(preview, t, { again: true });
  assert.equal(again.title, "Count 2 entities again?");
  assert.equal(again.confirm, "Count 2 again");
  const one = Bulk.previewContent({ ...preview, eligible: preview.eligible.slice(0, 1) }, t, { again: true });
  assert.equal(one.title, "Count 1 entity again?");
  assert.equal(one.confirm, "Count 1 again");
  const undo = Bulk.previewContent(preview, t);
  assert.equal(undo.title, "Undo 2 exclusions?");
  assert.equal(undo.confirm, "Undo 2");
  // Through the dialog: started from the selection (targets, no run to undo).
  await withDom(async (doc) => {
    const call = mock.fn(async (type) => (type === "haghs/action/bulk_preview" ? preview : null));
    const running = Bulk.runBulk({ t, call, snapshot: { rev: 5, scores: { global: 80 } } },
      { action: "undo", targets: ["sensor.one", "sensor.two"] });
    await settle();
    const root = openDialogRoot(doc);
    assert.equal(byTag(root, "h2")[0].textContent, "Count 2 entities again?");
    assert.ok(buttonOf(root, "Count 2 again"));
    await buttonOf(root, EN.panel_cancel).click();
    await running;
  });
});

test("Undo these keeps Undo in the refused-preview and nothing-eligible dialogs; Count again uses its own words", async () => {
  const RUN = "a".repeat(32);
  const cases = [
    { start: { undoOfBulk: RUN }, label: EN.panel_action_undo },
    { start: { targets: ["sensor.one"] }, label: EN.panel_bulk_action_undo },
  ];
  for (const { start, label } of cases) {
    // A refused preview: the error dialog carries the label as its title.
    await withDom(async (doc) => {
      const call = mock.fn(async () => {
        throw { code: "changed", message: "changed" };
      });
      const running = Bulk.runBulk({ t, call }, { action: "undo", ...start });
      await settle();
      const [dialog] = find(doc.body, (node) => node.tagName === "DIALOG");
      assert.equal(byTag(dialog, "h2")[0].textContent, label);
      await buttonOf(doc.body, EN.panel_close).click();
      assert.equal(await running, null);
    });
    // Nothing eligible: the dialog's heading is the label.
    await withDom(async (doc) => {
      const preview = bulkPreview("undo", {
        skipped: [{ entity_id: "sensor.one", name: "sensor.one", code: "changed", reason: null }],
      });
      const call = mock.fn(async (type) => (type === "haghs/action/bulk_preview" ? preview : null));
      const running = Bulk.runBulk({ t, call, snapshot: { rev: 5, scores: { global: 80 } } }, { action: "undo", ...start });
      await settle();
      const root = openDialogRoot(doc);
      assert.equal(byTag(root, "h2")[0].textContent, label);
      await buttonOf(root, EN.panel_close).click();
      assert.equal(await running, null);
    });
  }
});

test("a list emptied while selecting (its last row went through its own button) ends the selection", async () => {
  // Zombies: the only selected zombie leaves and the list is empty.
  const { ctx, state, snapshot } = await selectingZombies();
  state.selection.ids = new Set([snapshot.zombies.items[0].entity_id]);
  const none = structuredClone(snapshot);
  none.zombies.items = [];
  none.zombies.groups = {};
  none.zombies.total = 0;
  ctx.snapshot = none;
  const page = await withDom(() => renderZombies(ctx));
  assert.equal(byClass(page, "clear")[0].textContent, EN.panel_zombies_empty);
  assert.equal(state.selection.on, false);
  assert.equal(state.selection.ids.size, 0);
  // Excluded: the same after the last exclusion was counted again with its own button.
  await loadBulk();
  const xstate = {};
  const xsnap = snapshotOf("exclusions-all-kinds");
  const xctx = pageCtx(xsnap, xstate);
  await withDom(() => renderExcluded(xctx));
  xstate.selection.on = true;
  xstate.selection.ids = new Set(["sensor.old_hub_one"]);
  const empty = structuredClone(xsnap);
  empty.exclusions = { counts: {}, items: [], truncated: false };
  xctx.snapshot = empty;
  const xpage = await withDom(() => renderExcluded(xctx));
  assert.equal(byClass(xpage, "clear")[0].textContent, EN.panel_excluded_empty);
  assert.equal(xstate.selection.on, false);
  assert.equal(xstate.selection.ids.size, 0);
});

test("Count again keeps its words through the progress and the result; Undo these keeps Undo there too", async () => {
  const state = { ok: 2, total: 2, rows: [], stopped: null, bulkId: "b".repeat(32) };
  assert.equal(Bulk.resultContent("undo", state, t, null, null, { again: true }).title, "2 of 2 counted again");
  assert.equal(Bulk.resultContent("undo", state, t).title, EN.panel_bulk_result_undo.replace("{ok}", "2").replace("{total}", "2"));
  assert.equal(Bulk.resultContent("ignore", state, t, null, null, { again: true }).title,
    EN.panel_bulk_result_ignore.replace("{ok}", "2").replace("{total}", "2"), "only an undo run is renamed");
  const RUN = "a".repeat(32);
  for (const [start, running] of [
    [{ targets: ["sensor.one", "sensor.two"] }, "Counting 2 entities again"],
    [{ undoOfBulk: RUN }, EN.panel_bulk_running_undo_other.replace("{count}", "2")],
  ]) {
    await withDom(async (doc) => {
      const feed = fakeSubscription();
      const preview = bulkPreview("undo", { eligible: [eligible("sensor.one", { action: "unignore" }),
        eligible("sensor.two", { action: "unignore" })], ...(start.undoOfBulk ? { undo_of_bulk: RUN } : {}) });
      const call = mock.fn(async (type) => (type === "haghs/action/bulk_preview" ? preview
        : { rev: 6, scores: { global: 82, application: 71 } }));
      const ctx = { t, call, subscribe: feed.subscribe, snapshot: { rev: 5, scores: { global: 80 } },
        refreshTimeoutMs: 40, stopPollMs: 1 };
      const runningBulk = Bulk.runBulk(ctx, { action: "undo", ...start });
      await settle();
      const root = openDialogRoot(doc);
      await byTag(root, "button").find((node) => node.className === "primary").click();
      await settle();
      assert.equal(byTag(root, "h2")[0].textContent, running);
      feed.emit({ type: "started", bulk_id: RUN, total: 2 });
      feed.emit({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "1" });
      feed.emit({ type: "item", index: 1, target: "sensor.two", result: "ok", code: null, log_id: "2" });
      feed.emit({ type: "done", bulk_id: RUN, ok: 2, skipped: 0, not_run: 0, stopped: null, rev: 6 });
      await settle();
      const result = start.undoOfBulk ? EN.panel_bulk_result_undo.replace("{ok}", "2").replace("{total}", "2")
        : "2 of 2 counted again";
      assert.equal(byTag(root, "h2")[0].textContent, result);
      await buttonOf(root, EN.panel_close).click();
      await runningBulk;
    });
  }
});

test("Excluded: rows hidden when the view returns to the chosen filter get the filter note, not the update note", async () => {
  await loadBulk();
  const state = {};
  const full = snapshotOf("exclusions-all-kinds");
  // The chosen filter has no rows for a while: the view shows "all" in its place.
  const without = structuredClone(full);
  without.exclusions.items = without.exclusions.items.filter((item) => item.kind !== "pattern");
  without.exclusions.counts.pattern = 0;
  const ctx = pageCtx(without, state);
  await withDom(() => renderExcluded(ctx));
  state.filter = "pattern"; // chosen earlier; the page keeps it per entry
  state.selection.on = true;
  state.selection.ids = new Set(["sensor.labelled_entity"]);
  await withDom(() => renderExcluded(ctx));
  assert.equal(state.selection.ids.size, 1, "still listed under all");
  // The pattern row comes back: the view applies the chosen filter again and hides the selected label row.
  ctx.snapshot = full;
  const page = await withDom(() => renderExcluded(ctx));
  assert.equal(state.selection.ids.size, 0);
  assert.equal(byClass(page, "bulk-note")[0].textContent, EN.panel_bulk_pruned_one);
});

test("the dock keeps the separator between the count and the scope", async () => {
  const { page } = await selectingZombies();
  const [dock] = byClass(page, "bulk-dock");
  assert.match(byClass(dock, "bulk-scope")[0].textContent, /^· (all|of) \d+ matching/);
});

test("Excluded: a selected row that leaves with the update gets the update note, also when the view falls back to all", async () => {
  await loadBulk();
  const state = {};
  const full = snapshotOf("exclusions-all-kinds");
  const ctx = pageCtx(full, state);
  await withDom(() => renderExcluded(ctx));
  state.filter = "conditional_label"; // one row, which the user selects and then undoes with its own button
  state.selection.on = true;
  state.selection.ids = new Set(["sensor.away_sensor"]);
  await withDom(() => renderExcluded(ctx));
  assert.equal(state.selection.ids.size, 1);
  const without = structuredClone(full);
  without.exclusions.items = without.exclusions.items.filter((item) => item.entity_id !== "sensor.away_sensor");
  without.exclusions.counts.conditional_label = 0;
  ctx.snapshot = without; // the chosen filter is empty now: the view shows "all"
  const page = await withDom(() => renderExcluded(ctx));
  assert.equal(state.selection.ids.size, 0);
  assert.equal(byClass(page, "bulk-note")[0].textContent, EN.panel_bulk_left_one);
});

test("Zombies: a row hidden by the search and a row gone with the update each get their own note", async () => {
  const { ctx, state, snapshot } = await selectingZombies();
  const [gone, hidden] = snapshot.zombies.items.map((item) => item.entity_id);
  state.selection.ids = new Set([gone, hidden]);
  await withDom(() => renderZombies(ctx));
  assert.equal(state.selection.ids.size, 2);
  const fewer = structuredClone(snapshot);
  fewer.zombies.items = fewer.zombies.items.filter((item) => item.entity_id !== gone);
  ctx.snapshot = fewer;
  state.query = "zz-no-zombie-matches-this"; // the search now hides the other selected row
  const page = await withDom(() => renderZombies(ctx));
  assert.equal(state.selection.ids.size, 0);
  assert.equal(byClass(page, "bulk-note")[0].textContent, `${EN.panel_bulk_pruned_one} ${EN.panel_bulk_left_one}`);
});

test("Excluded: a selected row still listed but no longer selectable after the update gets its own note", async () => {
  await loadBulk();
  const state = {};
  const full = snapshotOf("exclusions-all-kinds");
  const ctx = pageCtx(full, state);
  await withDom(() => renderExcluded(ctx));
  state.selection.on = true;
  state.selection.ids = new Set(["sensor.labelled_entity", "sensor.user_disabled"]);
  await withDom(() => renderExcluded(ctx));
  assert.equal(state.selection.ids.size, 2);
  const changed = structuredClone(full);
  // The label moved to the entity's device: the row stays, now with a link instead of Undo.
  changed.exclusions.items.find((item) => item.entity_id === "sensor.labelled_entity").undo.kind = "link";
  // The disabled entity's device was disabled too: the entity now sits inside the device's row.
  changed.exclusions.items = changed.exclusions.items.filter((item) => item.entity_id !== "sensor.user_disabled");
  changed.exclusions.items.find((item) => item.kind === "disabled_device").entity_ids.push("sensor.user_disabled");
  ctx.snapshot = changed;
  const page = await withDom(() => renderExcluded(ctx));
  assert.equal(state.selection.ids.size, 0);
  assert.equal(byClass(page, "bulk-note")[0].textContent,
    EN.panel_bulk_changed_other.replace("{count}", "2"));
});

test("an emptied list ends the selection without carrying its focus or note into the next one", async () => {
  const { ctx, state, snapshot } = await selectingZombies();
  state.selection.focusCount = true; // a run just finished and asked for focus on the count
  state.selection.announce = "x";
  const none = structuredClone(snapshot);
  none.zombies.items = [];
  none.zombies.groups = {};
  none.zombies.total = 0;
  ctx.snapshot = none;
  await withDom(() => renderZombies(ctx));
  assert.equal(state.selection.on, false);
  assert.equal(state.selection.focusCount, false);
  assert.equal(state.selection.announce, null);
});
