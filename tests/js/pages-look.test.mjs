// node --test: the pages below the tabs in the look of the start page (v2.6). One head per page, rows without cards; what
// all entries of a group share stands once in its head; a tap on a row opens it in Home Assistant; the ⋯ menu starts
// with the gentlest way out; updates in two lists; a history entry says what, when and how much.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { dayGroups } from "../../custom_components/haghs/panel/frontend/history-chart.js";
import { moveRows, readDays } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { render as renderDevices } from "../../custom_components/haghs/panel/frontend/pages/devices.js";
import { render as renderExcluded } from "../../custom_components/haghs/panel/frontend/pages/excluded.js";
import { render as renderHistory } from "../../custom_components/haghs/panel/frontend/pages/history.js";
import { render as renderRepairs } from "../../custom_components/haghs/panel/frontend/pages/repairs.js";
import { render as renderSettings } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { render as renderUpdates } from "../../custom_components/haghs/panel/frontend/pages/updates.js";
import { render as renderZombies } from "../../custom_components/haghs/panel/frontend/pages/zombies.js";
import * as P4 from "../../custom_components/haghs/panel/frontend/row-actions.js";
import * as P7 from "../../custom_components/haghs/panel/frontend/row-actions-irreversible.js";
import { resetRowHooks, rowHooks } from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { group, zombie } from "./panel-q4b-fixtures.mjs";
import { listCtx, loadP7, q4cSnapshot, update } from "./panel-q4c-fixtures.mjs";
import { byClass, byFocus, byTag, find, pageCtx, snapshotOf, withDom } from "./panel-q8-fixtures.mjs";
import { FakeNode, fixture } from "./settings-support.mjs";

const textOf = (node, name) => byClass(node, name)[0]?.textContent ?? null;

async function loadHooks() {
  resetRowHooks();
  rowHooks(null, { reversible: async () => P4, irreversible: async () => P7 });
  await settle();
}

function missing(items, groups) {
  const snapshot = snapshotOf("snapshot-sample", { ignore: true, disable: true });
  snapshot.zombies = {
    ...snapshot.zombies, total: items.length, items, groups: { device: groups, integration: [], area: [] },
  };
  snapshot.causes.items = [{ ...snapshot.causes.items[0], cost: 3, entity_ids: items.map((item) => item.entity_id) }];
  return snapshot;
}

const tablet = (name, reason = "integration_not_loaded") => zombie(`sensor.tablet_${name.toLowerCase()}`, `Tablet ${name}`, "2026-12-22T10:00:00+00:00", {
  device_id: "tablet", device_name: "Tablet", reason,
});

test("every list page: one title, no cards, no monospace captions", async () => {
  await withDom(() => {
    const pages = [
      [renderZombies(pageCtx(snapshotOf("snapshot-sample"), {})), EN.panel_zombies_title],
      [renderExcluded(pageCtx(snapshotOf("exclusions-all-kinds"), {})), EN.panel_tab_excluded],
      [renderRepairs(listCtx(q4cSnapshot())), EN.panel_repairs_title],
      [renderUpdates(listCtx(q4cSnapshot())), EN.panel_updates_title],
      [renderDevices(listCtx(q4cSnapshot())), EN.panel_devices_title],
    ];
    for (const [page, title] of pages) {
      assert.deepEqual(byTag(page, "h1").map((node) => node.textContent), [title]);
      for (const old of ["card", "card-head", "cap", "chip", "zdot"]) assert.equal(byClass(page, old).length, 0, `${title}: ${old}`);
    }
  });
});

test("entries without a value: by device; what the group shares stands once in its head", async () => {
  await loadHooks();
  await withDom(() => {
    const items = [tablet("Battery"), tablet("Light")];
    const page = renderZombies(pageCtx(missing(items, [{ ...group("tablet", 2, "Tablet"), gain: 3 }]), {}));
    const [head] = byClass(page, "ghead");
    assert.equal(byTag(head, "b")[0].textContent, "Tablet");
    assert.equal(textOf(head, "sub"), `2 entries · ${EN.panel_reason_integration_not_loaded}`);
    assert.equal(textOf(head, "cost"), "−3");
    assert.deepEqual(byClass(page, "nm").map((node) => node.textContent), ["Battery", "Light"]);
    for (const row of byClass(page, "zrow")) assert.ok(!row.textContent.includes(EN.panel_reason_integration_not_loaded));
  });
});

test("entries of one group with different reasons say their own; no answer needs no words", async () => {
  await loadHooks();
  await withDom(() => {
    const items = [tablet("Battery"), tablet("Light", "unavailable")];
    const page = renderZombies(pageCtx(missing(items, [group("tablet", 2, "Tablet")]), {}));
    assert.equal(textOf(byClass(page, "ghead")[0], "sub"), "2 entries");
    const [battery, light] = byClass(page, "zrow");
    assert.ok(textOf(battery, "meta").includes(EN.panel_reason_integration_not_loaded));
    assert.ok(!light.textContent.includes(EN.panel_reason_unavailable));
  });
});

test("a tap on an entry opens it in Home Assistant, not while several are selected; the menu starts with Ignore", async () => {
  await loadHooks();
  await withDom(async () => {
    const snapshot = missing([tablet("Battery")], [group("tablet", 1, "Tablet")]);
    const page = renderZombies(pageCtx(snapshot, {}));
    assert.equal(byFocus(page, "entry-sensor.tablet_battery").tagName, "A");
    assert.deepEqual(P7.moreEntries(snapshot.zombies.items[0], snapshot).map((entry) => entry.key).slice(0, 2), ["ignore", "disable"]);
    assert.equal(P7.moreEntries(snapshot.zombies.items[0], { actions_enabled: {} })[0].key, "disable");
  });
  resetRowHooks();
});

test("updates: the overdue ones and the new ones in two lists, each with its reason", async () => {
  await loadP7();
  await withDom(() => {
    const waiting = update("update.b", { counted: false, counts_from: "2026-12-29T10:00:00+00:00" });
    const page = renderUpdates(listCtx(q4cSnapshot({ updates: [update("update.a"), waiting] })));
    assert.deepEqual(byClass(page, "section").map((node) => node.dataset.list), ["counted", "waiting"]);
    assert.deepEqual(byTag(page, "h2").map((node) => node.textContent), [EN.panel_updates_counted, EN.panel_updates_waiting]);
    assert.deepEqual(byClass(page, "part-sub").map((node) => node.textContent),
      [EN.panel_updates_counted_sub, EN.panel_updates_waiting_sub]);
    assert.match(byClass(page, "section")[1].textContent, /counts from Dec 29/);
    const only = renderUpdates(listCtx(q4cSnapshot({ updates: [waiting] })));
    assert.deepEqual(byTag(only, "h2").map((node) => node.textContent), [EN.panel_updates_waiting]);
  });
});

test("excluded: words instead of icons, the reason as heading, a disabled entry without a link", async () => {
  await loadHooks();
  await withDom(() => {
    const snapshot = snapshotOf("exclusions-all-kinds", { unignore: true, enable: true });
    const page = renderExcluded(pageCtx(snapshot, {}));
    const labels = byClass(page, "btn").map((node) => node.textContent);
    assert.ok(labels.includes(EN.panel_action_resume) && labels.includes(EN.panel_action_enable), labels.join());
    assert.ok(byTag(page, "h2").some((node) => node.textContent === EN.panel_origin_disabled_entity));
    const rows = byClass(page, "xrow");
    const disabled = rows.find((row) => row.dataset.kind === "disabled_entity");
    assert.equal(byClass(disabled, "txt")[0].tagName, "DIV");
    const ignored = rows.find((row) => row.dataset.kind === "label" && row.title);
    assert.equal(byClass(ignored, "txt")[0].tagName, "A");
  });
  resetRowHooks();
});

const DAY = 86_400_000;
const move = (t, from, to, kind = "move") => ({ t: new Date(t).toISOString(), from, to, kind, reasons: [] });

test("history: how much and the score after it; nothing at the end where the score stayed", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const rows = moveRows({ moves: [move(now, 88, 92), move(now - DAY, 95, 88), move(now - 9 * DAY, 95, 95, "restart")] }, EN, "en", "UTC");
  assert.deepEqual(rows.map((row) => [row.delta, row.score]), [["+4", 92], ["−7", 88]], "a restart is a line in the chart, no entry");
  const words = { today: EN.panel_history_day_today, yesterday: EN.panel_history_day_yesterday };
  assert.deepEqual(dayGroups(rows, now, "en", "UTC", words).map((item) => item.label), ["Today", "Yesterday"]);
});

test("history: an entry says what, then when and the score; the range is one row of four", async () => {
  await withDom(() => {
    const now = Date.now();
    const payload = {
      days: 30, actions: [], moves: [move(now - 60_000, 95, 88)],
      points: [{ t: new Date(now - DAY).toISOString(), global: 95 }, { t: new Date(now - 60_000).toISOString(), global: 88 }],
    };
    const ctx = pageCtx(snapshotOf("snapshot-sample"), {
      entryId: "e1", days: 30, data: { 30: { payload, rev: undefined, loading: false, error: null } },
    });
    ctx.entry = null; // nothing to read again
    ctx.state.entryId = null;
    const page = renderHistory(ctx);
    assert.equal(byClass(page, "range")[0].children.length, 4);
    const [entry] = byClass(page, "mv");
    assert.equal(textOf(entry, "delta"), "−7");
    assert.match(textOf(entry, "when"), /^\d\d:\d\d · Score 88$/);
    assert.equal(byTag(page, "h1")[0].textContent, "7 points less in the last 30 days");
  });
});

test("history: restarts close together draw lines without words over each other; marks that touch become one", async () => {
  await withDom(() => {
    const now = Date.now();
    const minutes = (count) => new Date(now - count * 60_000).toISOString();
    const payload = {
      days: 7, points: [{ t: minutes(7 * 24 * 60), global: 98 }],
      moves: [1, 60, 180].map((count) => move(now - count * 60_000, 98, 98, "restart")),
      actions: [2, 5, 3000].map((count) => ({ ts: minutes(count), action: "ignore", target: "sensor.a", result: "ok" })),
    };
    const ctx = pageCtx(snapshotOf("snapshot-sample"), {
      entryId: "e1", days: 7, data: { [readDays(7)]: { payload, rev: undefined, loading: false, error: null } },
    });
    ctx.entry = null;
    ctx.state.entryId = null;
    const page = renderHistory(ctx);
    assert.equal(find(page, (node) => node.tagName === "LINE" && node.getAttribute("class") === "rs").length, 3);
    const words = byTag(page, "text").map((node) => node.textContent);
    assert.ok(!words.includes(EN.panel_history_restart), words.join("|"));
    assert.ok(byClass(page, "legend")[0].textContent.includes(EN.panel_legend_restart)); // the legend says what a line is
    const marks = find(page, (node) => node.tagName === "PATH" && node.getAttribute("class") === "act");
    assert.deepEqual(marks.map((mark) => mark.textContent.split("\n").length), [1, 2]);
  });
});

test("settings: a short name and one sentence; the long text of the options opens below", async () => {
  const long = "Smart fallback only. ".repeat(20).trim();
  const answers = {
    "haghs/options/get": fixture("options-default"),
    "frontend/get_translations": { resources: { "component.haghs.options.step.init.data_description.update_interval": long } },
    "config/label_registry/list": [], "config_entries/get": [],
  };
  const ctx = {
    hass: { language: "en", states: {}, callWS: async (message) => answers[message.type] },
    narrow: true, texts: EN, t: (key) => EN[key] ?? key, entry: { entry_id: "e", title: "Home" }, listed: true,
    section: "measurement", state: {}, href: () => "/haghs/settings", redraw: mock.fn(),
    link: (className, href, text) => Object.assign(new FakeNode("a"), { className: className ?? "", href, textContent: text ?? "" }),
  };
  renderSettings(ctx);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const field = () => renderSettings(ctx).all((node) => node.dataset.key === "update_interval")[0];
  assert.ok(field().text.includes(EN.panel_set_update_interval) && field().text.includes(EN.panel_set_update_interval_sub));
  assert.ok(!field().text.includes(long));
  field().all((node) => node.dataset.focusKey === "more-update_interval")[0].listeners.click({});
  assert.ok(field().text.includes(long));
});
