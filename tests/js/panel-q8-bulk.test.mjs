// node --test: Q8 multi-select and bulk actions in the panel. The selection model (only matching selectable rows,
// in display order, capped), the pruning by filter and snapshot, the Select mode of the Zombies and Excluded pages
// (checkboxes, bar, no bar without `actions_enabled.bulk` or the module), the bulk delete dialog with the single
// delete's keys, the progress reducer, "Undo these", a whole run over a fake subscription and Stop.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { zombieView } from "../../custom_components/haghs/panel/frontend/displays.js";
import { excludedView } from "../../custom_components/haghs/panel/frontend/excluded-model.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import * as Bulk from "../../custom_components/haghs/panel/frontend/row-actions-bulk.js";
import { dialogButton, openBulkDialog } from "../../custom_components/haghs/panel/frontend/bulk-dialog.js";
import {
  BULK_LIMIT, createSelection, groupState, matchingKeys, prune, selectFiltered, selectable, setMode, toggle,
  toggleAll,
} from "../../custom_components/haghs/panel/frontend/selection.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import {
  bulkPreview, buttonOf, byClass, byFocus, byTag, eligible, expectedOf, fakeSubscription, find, loadBulk, openDialogRoot, pageCtx,
  snapshotOf, t, withDom,
} from "./panel-q8-fixtures.mjs";

const ZOMBIES = ["light.desk_lamp", "sensor.smart_plug_energy"];

function zombieRows(count) {
  return Array.from({ length: count }, (_, index) => ({ entity_id: `sensor.z${String(index).padStart(3, "0")}` }));
}

async function zombiesPage(snapshot, state = {}) {
  state.mode ??= "integration";
  const ctx = pageCtx(snapshot, state);
  const page = await withDom(() => renderZombies(ctx));
  return { ctx, page };
}

test("the view models give every matching row in display order, before paging and closed groups", () => {
  const snapshot = snapshotOf("snapshot-many-zombies");
  const grouped = zombieView(snapshot, EN, { mode: "device", query: "", open: {}, shown: {} });
  const total = snapshot.zombies.items.length;
  assert.equal(grouped.matching.length, total);
  assert.ok(grouped.groups.some((group) => !group.open && group.matching.length > 0));
  assert.deepEqual(grouped.matching, grouped.groups.flatMap((group) => group.matching));
  const flat = zombieView(snapshot, EN, { mode: "none", query: "", open: {}, shown: {} });
  assert.equal(flat.matching.length, total);
  assert.ok(flat.flat.rows.length < total, "paging cuts the rows shown, not the matching ones");
  const searched = zombieView(snapshot, EN, { mode: "none", query: snapshot.zombies.items[0].entity_id });
  assert.ok(searched.matching.every((item) => item.entity_id.includes(snapshot.zombies.items[0].entity_id)));
  const excluded = excludedView(snapshotOf("exclusions-all-kinds"), EN, { filter: "label", query: "", shown: 1 });
  assert.deepEqual(excluded.matching.map((row) => row.kind), ["label", "label", "label", "label"]);
});

test("select all filtered takes the matching selectable rows in display order, up to the limit, with the cap text", () => {
  const rows = zombieRows(240);
  const keys = matchingKeys("zombies", rows);
  const found = selectFiltered(keys, BULK_LIMIT);
  assert.deepEqual(found.ids, keys.slice(0, 100));
  assert.equal(found.total, 240);
  assert.equal(found.capped, true);
  const selection = createSelection();
  setMode(selection, true);
  toggleAll(selection, keys);
  assert.equal(selection.ids.size, 100);
  assert.equal(groupState(selection, keys), "some");
  toggleAll(selection, keys);
  assert.equal(selection.ids.size, 0, "all the limit allows selected -> none");
  toggle(selection, keys[7]);
  toggleAll(selection, keys);
  assert.deepEqual([...selection.ids], keys.slice(0, 100), "some selected -> the first 100 in display order");
  toggleAll(selection, keys);
  // A row beyond the limit stays unselected.
  for (const key of keys.slice(0, 100)) toggle(selection, key);
  assert.equal(toggle(selection, keys[150]), false);
  const words = Bulk.barText(t, { selected: 100, total: 240, query: "", capped: true, limit: 100, offered: ["ignore"] });
  assert.deepEqual(words.notes, ["First 100 of 240 matching selected; the rest after this run"]);
  assert.equal(words.scope, "of 240");
  const all = Bulk.barText(t, { selected: 6, total: 6, query: " hue ", capped: false, limit: 100, offered: ["ignore"] });
  assert.equal(`${all.count} · ${all.scope}`, "6 selected · all 6 matching “hue”");
  // Delete takes 25: the bar says so once more are selected.
  const many = Bulk.barText(t, { selected: 30, total: 30, query: "", capped: false, limit: 100,
    offered: ["ignore", "disable", "delete_entity"] });
  assert.deepEqual(many.notes, ["At most 25 entries can be deleted at a time."]);
});

test("Excluded: only one entity's own label or disable is selectable; link rows have no checkbox", () => {
  const items = snapshotOf("exclusions-all-kinds").exclusions.items;
  const keys = matchingKeys("excluded", items);
  assert.deepEqual(keys, [
    "update.home_assistant_core_update", "sensor.away_sensor", "sensor.labelled_entity", "sensor.user_disabled",
    "update.ignored_firmware",
  ]);
  for (const row of items.filter((item) => ["link", "options"].includes(item.undo.kind))) {
    assert.equal(selectable("excluded", row), false, row.kind);
  }
  assert.equal(selectable("excluded", { entity_id: "sensor.x", entity_ids: ["a", "b"], undo: { kind: "remove_label" } }),
    false);
});

test("a filter change and a new snapshot drop selected rows that no longer match", () => {
  const selection = createSelection();
  setMode(selection, true);
  for (const key of ["a", "b", "c"]) toggle(selection, key);
  assert.equal(prune(selection, ["a", "c", "d"]), 1);
  assert.deepEqual([...selection.ids], ["a", "c"]);
  assert.equal(prune(selection, []), 2);
  assert.equal(selection.ids.size, 0);
});

test("no Select button without actions_enabled.bulk or without the module; the page draws as without Q8", async () => {
  await loadBulk();
  const off = await zombiesPage(snapshotOf("snapshot-sample", { bulk: false }));
  assert.equal(byFocus(off.page, "bulk-select"), null);
  assert.equal(byClass(off.page, "bulk-bar").length, 0);
  assert.equal(off.ctx.state.selection, undefined, "the page state stays as it was");
  const warn = mock.method(console, "warn", () => {});
  await loadBulk(() => Promise.reject(new TypeError("not shipped")));
  warn.mock.restore();
  const missing = await zombiesPage(snapshotOf("snapshot-sample"));
  assert.equal(byFocus(missing.page, "bulk-select"), null);
  assert.equal(warn.mock.callCount(), 1);
  // Without the single actions, nothing is offered either.
  await loadBulk();
  const none = await zombiesPage(snapshotOf("snapshot-sample", { ignore: false, disable: false, delete_entity: false }));
  assert.equal(byFocus(none.page, "bulk-select"), null);
  assert.deepEqual(Bulk.offeredActions(snapshotOf("snapshot-sample", { delete_entity: false }), "zombies"),
    ["ignore", "disable"]);
  assert.deepEqual(Bulk.offeredActions(snapshotOf("snapshot-sample", { unignore: false }), "excluded"), ["undo"]);
});

test("Select mode on Zombies: checkboxes with names, the row keeps its buttons, the dock as a toolbar with a live count", async () => {
  await loadBulk();
  const snapshot = snapshotOf("snapshot-sample");
  const state = {};
  const first = await zombiesPage(snapshot, state);
  const select = byFocus(first.page, "bulk-select");
  assert.equal(select.getAttribute("aria-pressed"), "false");
  await select.click();
  assert.equal(first.ctx.redraw.mock.callCount(), 1);
  const { page } = await zombiesPage(snapshot, state);
  assert.equal(byFocus(page, "bulk-select").getAttribute("aria-pressed"), "true");
  const rows = byClass(page, "zrow");
  assert.equal(rows.length, 4);
  for (const row of rows) {
    assert.equal(byClass(row, "acts").length, 1, "the row keeps its own buttons (b6: row layout unchanged)");
    const box = byTag(row, "input")[0];
    assert.equal(box.getAttribute("aria-label"), `Select ${row.dataset.entityId}`);
    assert.ok(box.parent.classList.contains("bulk-check"), "the 44x44 hit area");
  }
  const [bar] = byClass(page, "bulk-bar");
  const [dock] = byClass(page, "bulk-dock");
  assert.equal(dock.getAttribute("role"), "toolbar");
  assert.equal(dock.getAttribute("aria-label"), EN.panel_bulk_toolbar);
  const count = byFocus(dock, "bulk-count");
  assert.equal(count.getAttribute("aria-live"), "polite");
  assert.equal(count.textContent, "0 selected");
  assert.equal(byFocus(bar, "bulk-all").getAttribute("aria-label"), "Select all 4");
  assert.equal(byClass(bar, "bulk-all-label")[0].textContent, "Select all 4");
  assert.equal(byFocus(dock, "bulk-leave").getAttribute("aria-label"), `${EN.panel_cancel}: ${EN.panel_bulk_leave}`);
  assert.deepEqual(byClass(dock, "bulk-acts")[0].children.map((node) => node.textContent),
    ["Ignore", "Disable", EN.panel_bulk_action_delete, EN.panel_cancel]);
  assert.ok(byFocus(dock, "bulk-ignore").disabled, "nothing selected, nothing to run");
  // The group's checkbox selects its matching rows; the bar counts them.
  await byFocus(page, "bulk-group-integration:test_platform").click({});
  const again = (await zombiesPage(snapshot, state)).page;
  assert.equal(byFocus(again, "bulk-count").textContent, "4 selected");
  assert.match(byClass(again, "bulk-dock")[0].textContent, /all 4/);
  assert.equal(byFocus(again, "bulk-ignore").disabled, false);
  assert.equal(byClass(again, "on").length, 4);
  // Escape in the list leaves the mode and clears the selection.
  const card = byClass(again, "section")[0];
  assert.ok(card.classList.contains("selecting"));
  await card.dispatch("keydown", { key: "Escape" });
  assert.equal(state.selection.on, false);
  assert.equal(state.selection.ids.size, 0);
});

test("a collapsed group shows 'x of y selected' and a partial checkbox", async () => {
  await loadBulk();
  const snapshot = snapshotOf("snapshot-sample");
  const state = {};
  await zombiesPage(snapshot, state);
  state.selection.on = true;
  state.selection.ids = new Set([ZOMBIES[0]]);
  state.open = { "integration:test_platform": false };
  const { page } = await zombiesPage(snapshot, state);
  const [box] = find(page, (node) => node.dataset?.focusKey?.startsWith("bulk-group-"));
  assert.equal(box.indeterminate, true);
  assert.equal(box.checked, false);
  assert.equal(byClass(page, "zrow").length, 0, "the group is closed");
  assert.match(page.textContent, /1 of 4 selected/);
});

test("typing in the search unselects the rows it hides and says so in the bar's live note", async () => {
  await loadBulk();
  const snapshot = snapshotOf("snapshot-sample");
  const state = {};
  await zombiesPage(snapshot, state);
  state.selection.on = true;
  state.selection.ids = new Set(snapshot.zombies.items.map((item) => item.entity_id));
  const { page } = await zombiesPage(snapshot, state);
  const search = byFocus(page, "zombie-search");
  search.value = "desk";
  await withDom(() => search.dispatch("input"));
  assert.deepEqual([...state.selection.ids], ["light.desk_lamp"]);
  const [note] = byClass(page, "bulk-note");
  assert.equal(note.getAttribute("aria-live"), "polite");
  assert.equal(note.textContent, "3 selected rows are hidden by the filter or search and were unselected.");
  assert.equal(byFocus(page, "bulk-count").textContent, "1 selected");
  // A new snapshot without that zombie drops it too.
  const fewer = snapshotOf("snapshot-sample");
  fewer.zombies.items = fewer.zombies.items.filter((item) => item.entity_id !== "light.desk_lamp");
  await zombiesPage(fewer, state);
  assert.equal(state.selection.ids.size, 0);
});

test("Excluded in Select mode: checkboxes on one entity's own exclusion, a disabled one on the others, links stay", async () => {
  await loadBulk();
  const snapshot = snapshotOf("exclusions-all-kinds");
  const state = {};
  const ctx = pageCtx(snapshot, state);
  await withDom(() => renderExcluded(ctx));
  state.selection.on = true;
  const page = await withDom(() => renderExcluded(ctx));
  const rows = byClass(page, "xrow");
  const boxes = rows.map((row) => byTag(row, "input"));
  assert.ok(boxes.every((inputs) => inputs.length === 1), "every row has its checkbox on the left (b6)");
  const checked = rows.filter((row) => !byTag(row, "input")[0].disabled);
  assert.deepEqual(checked.map((row) => row.dataset.kind).sort(),
    ["conditional_label", "core_lag_ignored", "disabled_entity", "label", "label"]);
  const off = rows.filter((row) => byTag(row, "input")[0].disabled);
  assert.equal(off.length, rows.length - 5);
  for (const row of off) {
    const [box] = byClass(row, "bulk-check");
    assert.ok(box.classList.contains("off"), "shown greyed out");
    assert.equal(box.getAttribute("aria-hidden"), "true", "decorative: screen readers skip it");
  }
  assert.ok(rows.some((row) => byTag(row, "a").length === 1), "links stay");
  assert.deepEqual(byClass(page, "bulk-acts")[0].children.map((node) => node.textContent),
    [EN.panel_bulk_action_undo, EN.panel_cancel]);
});

test("the bulk delete dialog: the single delete's list, why, warning and tick; only title, softer line and button differ", async () => {
  const items = ["sensor.one", "sensor.two"].map((entityId) => ({
    kind: "entity", entity_id: entityId, zombie: true, reason: "not_provided", since: null, disabled: false,
  }));
  const preview = bulkPreview("delete_entity", {
    eligible: [eligible("sensor.one", { action: "delete_entity" }), eligible("sensor.two", { action: "delete_entity" })],
    delete: { items, count: 2 },
  });
  const ctx = { t };
  const content = Bulk.deleteContent(ctx, preview);
  assert.equal(content.list, EN.panel_dialog_delete_list);
  assert.equal(content.warning, EN.panel_dialog_delete_warning);
  assert.equal(content.ack, EN.panel_dialog_delete_ack);
  assert.equal(content.why, `${EN.panel_dialog_delete_why} ${EN.panel_reason_not_provided}.`);
  assert.equal(content.title, "Delete 2 entries?");
  assert.equal(content.softer, EN.panel_bulk_delete_softer);
  assert.equal(content.button, "Delete 2 entries");
  // Several reasons: each once with its count, in the fixed order.
  const mixed = [...items, { ...items[0], entity_id: "sensor.three", reason: "config_entry_missing" }];
  assert.equal(Bulk.reasonText(ctx, mixed),
    `${EN.panel_reason_config_entry_missing} · 1; ${EN.panel_reason_not_provided} · 2`);
  await withDom(async (doc) => {
    const call = mock.fn(async () => preview);
    const running = Bulk.runBulk({ t, call, snapshot: null }, { action: "delete_entity", targets: ["sensor.one", "sensor.two"] });
    await settle();
    const root = openDialogRoot(doc);
    assert.equal(byTag(root, "h2")[0].textContent, "Delete 2 entries?");
    const go = buttonOf(root, "Delete 2 entries");
    assert.equal(go.disabled, true, "only after the tick");
    assert.equal(go.autofocus, undefined, "the destructive button is never the first focus");
    assert.ok(buttonOf(root, EN.panel_action_disable_instead));
    const tick = byTag(root, "input").find((node) => node.type === "checkbox");
    tick.checked = true;
    await tick.dispatch("change");
    assert.equal(go.disabled, false);
    tick.checked = false;
    await tick.dispatch("change");
    assert.equal(go.disabled, true);
    assert.equal(byTag(byClass(root, "remove")[0], "li").map((node) => node.textContent).join(","), "Entry sensor.one,Entry sensor.two");
    await buttonOf(root, EN.panel_cancel).click();
    assert.equal(await running, null);
    assert.equal(openDialogRoot(doc), null);
  });
});

test("dialog buttons: the primary one is focused first, a destructive one never", async () => {
  await withDom(() => {
    const handle = openBulkDialog("x");
    assert.equal(dialogButton(handle, "Go", "primary", () => {}).autofocus, true);
    assert.equal(dialogButton(handle, "Delete", "danger", () => {}).autofocus, undefined);
    handle.busy = true;
    handle.dialog.dispatch("cancel", { preventDefault() {} });
    assert.equal(handle.closed, false, "Escape never closes a working run");
    handle.busy = false;
    handle.dialog.dispatch("cancel", { preventDefault() {} });
    assert.equal(handle.closed, true);
  });
});

test("the progress reducer counts started, item and done; Stop marks the rest as not run", () => {
  const rows = ["a", "b", "c"].map((id) => eligible(id));
  let state = Bulk.progressState(rows);
  state = Bulk.reduceProgress(state, { type: "started", bulk_id: "f".repeat(32), total: 3 });
  assert.deepEqual(state.rows.map((row) => row.status), ["working", "waiting", "waiting"]);
  state = Bulk.reduceProgress(state, { type: "item", index: 0, target: "a", result: "ok", code: null, log_id: "1" });
  state = Bulk.reduceProgress(state, { type: "item", index: 1, target: "b", result: "refused", code: "changed", log_id: "2" });
  assert.deepEqual([state.ok, state.skipped], [1, 1]);
  assert.equal(Bulk.progressText(state, t), "2 of 3 done");
  const stopped = Bulk.reduceProgress(state, { type: "cancelled" });
  assert.deepEqual(stopped.rows.map((row) => row.status), ["ok", "skipped", "not_run"]);
  assert.equal(stopped.stopped, "cancelled");
  assert.deepEqual(Bulk.remainingTargets(stopped), ["b", "c"]);
  const done = Bulk.reduceProgress(state, {
    type: "item", index: 2, target: "c", result: "ok", code: null, log_id: "3",
  });
  const end = Bulk.reduceProgress(done, { type: "done", bulk_id: "f".repeat(32), ok: 2, skipped: 1, not_run: 0,
    stopped: null, rev: 7 });
  assert.deepEqual([end.done, end.ok, end.skipped, end.rev], [true, 2, 1, 7]);
  const result = Bulk.resultContent("disable", end, t, { global: 80 }, { global: 84, application: 72 });
  assert.equal(result.title, "2 of 3 disabled");
  assert.equal(result.score, "Your score is 84 now, it was 80.");
  assert.equal(result.undo, "Undo these 2");
  assert.equal(Bulk.resultContent("disable", stopped, t).stopped, "Stopped: 1 not run, nothing changed for them.");
});

test("'Undo these' only after an Ignore or Disable run with something done", () => {
  const state = { ok: 2, bulkId: "f".repeat(32) };
  assert.equal(Bulk.undoOffered("ignore", state), true);
  assert.equal(Bulk.undoOffered("disable", state), true);
  assert.equal(Bulk.undoOffered("undo", state), false);
  assert.equal(Bulk.undoOffered("delete_entity", state), false);
  assert.equal(Bulk.undoOffered("disable", { ok: 0, bulkId: "f".repeat(32) }), false);
});

test("a whole run: preview, confirm, progress over the subscription, result with the new score, Undo these", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const gain = { points: 6, score_before: 80, score_after: 86, application_before: 70, application_after: 76,
      blocked_by: null, blockers: [] };
    const preview = bulkPreview("disable", {
      eligible: [eligible("sensor.one"), eligible("sensor.two")],
      skipped: [{ entity_id: "sensor.three", name: "Three", code: "not_a_zombie", reason: null }],
      gain,
    });
    const undo = bulkPreview("undo", { eligible: [eligible("sensor.one", { action: "enable" })], undo_of_bulk: "a".repeat(32) });
    const answers = [preview, { scores: { global: 86, application: 76 } }, undo];
    const call = mock.fn(async () => answers.shift());
    const finished = mock.fn();
    const ctx = { t, call, subscribe: feed.subscribe, snapshot: { scores: { global: 80 } } };
    const running = Bulk.runBulk(ctx, { action: "disable", targets: ["sensor.one", "sensor.two", "sensor.three"],
      onFinished: finished });
    await settle();
    assert.deepEqual(call.mock.calls[0].arguments,
      ["haghs/action/bulk_preview", { action: "disable", targets: ["sensor.one", "sensor.two", "sensor.three"] }]);
    let root = openDialogRoot(doc);
    assert.equal(byTag(root, "h2")[0].textContent, "Disable 2 entries?");
    assert.match(root.textContent, /Your score rises from 80 to 86\./);
    assert.match(root.textContent, /Skipped \(1\)/);
    await buttonOf(root, "Disable 2").click();
    await settle();
    assert.deepEqual(feed.messages, [{
      type: "haghs/action/bulk", action: "disable", confirm: true,
      items: [{ target: "sensor.one", expected: expectedOf("sensor.one") },
        { target: "sensor.two", expected: expectedOf("sensor.two") }],
      run_id: feed.messages[0]?.run_id,
    }]);
    const bar = find(root, (node) => node.getAttribute?.("role") === "progressbar")[0];
    assert.equal(bar.getAttribute("aria-valuemax"), "2");
    feed.emit({ type: "started", bulk_id: "a".repeat(32), total: 2 });
    feed.emit({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "1" });
    assert.equal(bar.getAttribute("aria-valuenow"), "1");
    assert.match(root.textContent, /1 of 2 done/);
    feed.emit({ type: "item", index: 1, target: "sensor.two", result: "refused", code: "changed", log_id: "2" });
    feed.emit({ type: "done", bulk_id: "a".repeat(32), ok: 1, skipped: 1, not_run: 0, stopped: null, rev: 3 });
    await settle();
    assert.equal(finished.mock.callCount(), 1);
    assert.deepEqual(Bulk.remainingTargets(finished.mock.calls[0].arguments[0]), ["sensor.two"]);
    assert.equal(call.mock.calls[1].arguments[0], "haghs/panel/snapshot");
    assert.equal(byTag(root, "h2")[0].textContent, "1 of 2 disabled");
    assert.match(root.textContent, /Your score is 86 now, it was 80\./);
    await buttonOf(root, "Undo these 1").click();
    await settle();
    assert.deepEqual(call.mock.calls[2].arguments,
      ["haghs/action/bulk_preview", { action: "undo", undo_of_bulk: "a".repeat(32) }]);
    root = openDialogRoot(doc);
    assert.equal(byTag(root, "h2")[0].textContent, "Undo for 1 entry?");
    await buttonOf(root, EN.panel_cancel).click();
    await running;
  });
});

test("Stop after this one: the panel unsubscribes, the rest is not run and stays selected", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const preview = bulkPreview("ignore", {
      eligible: ["sensor.one", "sensor.two", "sensor.three"].map((id) => eligible(id, { action: "ignore", label_id: "l1" })),
      label: { label_id: "l1", name: "HAGHS ignore" }, labels: [{ label_id: "l1", name: "HAGHS ignore" }],
    });
    const answers = [preview, { scores: { global: 81, application: 70 } }];
    const finished = mock.fn();
    const ctx = { t, call: mock.fn(async () => answers.shift()), subscribe: feed.subscribe, snapshot: { scores: { global: 80 } } };
    const running = Bulk.runBulk(ctx, { action: "ignore", targets: ["sensor.one", "sensor.two", "sensor.three"],
      onFinished: finished });
    await settle();
    const root = openDialogRoot(doc);
    await buttonOf(root, "Ignore 3").click();
    await settle();
    feed.emit({ type: "started", bulk_id: "b".repeat(32), total: 3 });
    feed.emit({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "1" });
    const dialog = byTag(root, "dialog")[0];
    await dialog.dispatch("cancel", { preventDefault() {} });
    assert.ok(openDialogRoot(doc), "Escape does not close a working run");
    await buttonOf(root, EN.panel_bulk_stop).click();
    await settle();
    assert.equal(feed.unsubscribed, 1);
    const state = finished.mock.calls[0].arguments[0];
    assert.deepEqual(state.rows.map((row) => row.status), ["ok", "not_run", "not_run"]);
    assert.deepEqual(Bulk.remainingTargets(state), ["sensor.two", "sensor.three"]);
    assert.match(root.textContent, /Stopped: 2 not run, nothing changed for them\./);
    assert.ok(buttonOf(root, "Undo these 1"));
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});

test("a refused preview shows the panel's error and runs nothing", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const call = mock.fn(async () => {
      throw { code: "no_ignore_label", message: "no_ignore_label" };
    });
    const running = Bulk.runBulk({ t, call, subscribe: feed.subscribe }, { action: "ignore", targets: ["sensor.one"] });
    await settle();
    const dialog = find(doc.body, (node) => node.tagName === "DIALOG")[0];
    assert.match(dialog.textContent, new RegExp(EN.panel_error_no_ignore_label.slice(0, 20)));
    await buttonOf(doc.body, EN.panel_close).click();
    assert.equal(await running, null);
    assert.equal(feed.messages.length, 0);
  });
});

test("the first ignore label: the run names none, and the result says that HAGHS restarts instead of an old score", async () => {
  await withDom(async (doc) => {
    const feed = fakeSubscription();
    const preview = bulkPreview("ignore", {
      eligible: [eligible("sensor.one")], label: { label_id: null, name: "haghs_ignore" }, labels: [], adds_ignore_label: true,
    });
    const call = mock.fn(async () => preview);
    const ctx = { t, call, subscribe: feed.subscribe, snapshot: { scores: { global: 80 } } };
    const running = Bulk.runBulk(ctx, { action: "ignore", targets: ["sensor.one"] });
    await settle();
    let root = openDialogRoot(doc);
    assert.match(root.textContent, /haghs_ignore/);
    await buttonOf(root, "Ignore 1").click();
    await settle();
    assert.equal("label_id" in feed.messages[0], false);
    feed.emit({ type: "started", bulk_id: "a".repeat(32), total: 1 });
    feed.emit({ type: "item", index: 0, target: "sensor.one", result: "ok", code: null, log_id: "1" });
    feed.emit({ type: "done", bulk_id: "a".repeat(32), ok: 1, skipped: 0, not_run: 0, stopped: null, rev: null });
    await settle();
    root = openDialogRoot(doc);
    assert.ok(root.textContent.includes(EN.panel_ignore_done_reload));
    assert.equal(call.mock.calls.length, 1, "no snapshot while the entry reloads");
    await buttonOf(root, EN.panel_close).click();
    await running;
  });
});
