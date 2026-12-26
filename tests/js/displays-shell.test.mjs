// node --test: what P3 changes in the shell: the three must items of the #278 review that live in the frontend
// ({rev: null} that never ends, a tab click during the reload hold), the optional row-action hooks of P4 and P7,
// and the pages P3 ships.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { backState, sameEntryUrl } from "../../custom_components/haghs/panel/frontend/router.js";
import {
  hookContext, hookNodes, optionalModule, resetRowHooks, rowHooks,
} from "../../custom_components/haghs/panel/frontend/row-hooks.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { NOT_LOADED_AFTER_MS, SnapshotSource } from "../../custom_components/haghs/panel/frontend/ws.js";
import { fakeDocument } from "./actions-support.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
const sample = JSON.parse(readFileSync(new URL("../fixtures/panel/snapshot-sample.json", import.meta.url)));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// Timers the test fires by hand.
function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    pending,
    set(fn, ms) {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clear(id) {
      pending.delete(id);
    },
    fire() {
      const due = [...pending.entries()];
      pending.clear();
      for (const [, { fn }] of due) fn();
    },
  };
}

function fakeHass({ notLoaded = false } = {}) {
  const subscriptions = [];
  const calls = [];
  const hass = {
    calls,
    connection: {
      subscribeMessage(callback) {
        subscriptions.push(callback);
        return Promise.resolve(() => {});
      },
    },
    async callWS(message) {
      calls.push(message);
      if (notLoaded) throw { code: "not_loaded", message: "The HAGHS entry is not loaded" };
      return sample;
    },
  };
  return { hass, emit: (event) => subscriptions.at(-1)(event) };
}

// --- Must item (b): {rev: null} with no snapshot -------------------------------------------------------------------

test("{rev: null} before any snapshot says 'not loaded' once the timeout passes", () => {
  const timers = manualTimers();
  const { hass, emit } = fakeHass();
  const source = new SnapshotSource(() => {}, timers);
  source.connect(hass, "e1");
  emit({ rev: null });
  assert.equal(source.state.status, "loading");
  assert.deepEqual([...timers.pending.values()].map((timer) => timer.ms), [NOT_LOADED_AFTER_MS]);
  emit({ rev: null }); // a second null starts no second timer
  assert.equal(timers.pending.size, 1);
  timers.fire();
  assert.equal(source.state.status, "error");
  assert.deepEqual(source.state.error, { code: "not_loaded", message: null });
  assert.equal(NOT_LOADED_AFTER_MS, 60_000);
});

test("a rev before the timeout stops it; another entry stops it too", async () => {
  const timers = manualTimers();
  const { hass, emit } = fakeHass();
  const source = new SnapshotSource(() => {}, timers);
  source.connect(hass, "e1");
  emit({ rev: null });
  emit({ rev: 1 });
  assert.equal(timers.pending.size, 0);
  await tick();
  assert.equal(source.state.status, "ok");
  emit({ rev: null });
  timers.fire();
  assert.equal(source.state.status, "reloading"); // a snapshot was read: the reload keeps it, no error
  source.connect(hass, "e2");
  emit({ rev: null });
  source.connect(hass, "e3");
  assert.equal(timers.pending.size, 0);
});

test("a not_loaded read after {rev: null} also ends in 'not loaded' after the timeout", async () => {
  const timers = manualTimers();
  const { hass, emit } = fakeHass({ notLoaded: true });
  const source = new SnapshotSource(() => {}, timers);
  source.connect(hass, "e1");
  emit({ rev: null });
  source.refresh(); // Retry
  await tick();
  assert.equal(source.state.status, "reloading");
  assert.equal(timers.pending.size, 1);
  timers.fire();
  assert.equal(source.state.status, "error");
  assert.equal(source.state.error.code, "not_loaded");
});

test("the default timer does not keep Node alive", () => {
  const source = new SnapshotSource();
  const { hass, emit } = fakeHass();
  source.connect(hass, "e1");
  emit({ rev: null });
  source.close();
});

// --- Must item (c): a tab click during the reload hold -------------------------------------------------------------

test("URLs that name the same entry are the same for the hold", () => {
  assert.equal(sameEntryUrl("?config_entry=e1", "?entry=e1"), true);
  assert.equal(sameEntryUrl("?entry=e1&section=ignore", "?entry=e1"), true);
  assert.equal(sameEntryUrl("", undefined), true);
  assert.equal(sameEntryUrl("?entry=e1", "?entry=e2"), false);
  assert.equal(sameEntryUrl("?entry=e1", ""), false);
});

// The shell with just enough of a browser to construct it (no drawing).
let shell = null;
async function shellClass() {
  if (shell) return shell; // the module defines its element once
  let defined = null;
  globalThis.HTMLElement ??= class {
    attachShadow() {
      return {};
    }
  };
  globalThis.customElements ??= { get: () => undefined, define: () => {} };
  const define = globalThis.customElements.define;
  globalThis.customElements.define = (name, cls) => {
    defined = cls;
  };
  try {
    await import(new URL("haghs-panel.js?shell-test", FRONTEND));
  } finally {
    globalThis.customElements.define = define;
  }
  shell = defined;
  return defined;
}

test("a tab click that rewrites the query keeps the held entry; another named entry ends the hold", async () => {
  const Panel = await shellClass();
  const panel = new Panel();
  try {
    panel._shownEntry = { entry_id: "e1", title: "Home", entity_id: "sensor.home" };
    panel._shownSearch = "?config_entry=e1";
    // The entry reloads (not listed); the tab link writes ?entry=e1.
    const held = panel._pickEntry([], "?entry=e1");
    assert.equal(held.held, true);
    assert.equal(held.entry.entry_id, "e1");
    const moved = panel._pickEntry([{ entry_id: "e2", title: "Other", entity_id: "sensor.other" }], "?entry=e2");
    assert.equal(moved.held, false);
    assert.equal(moved.entry.entry_id, "e2");
  } finally {
    clearTimeout(panel._vanishTimer);
    panel._source.close();
  }
});

// A panel on `page`, opened from Today, in a window that counts what happens to its history.
async function panelOn(page, search) {
  const panel = new (await shellClass())();
  const log = { back: 0, replaced: [] };
  const window = {
    location: { search },
    history: {
      state: backState("overview", search),
      back: () => { log.back += 1; },
      replaceState: (state, title, href) => log.replaced.push(href),
    },
    dispatchEvent: () => {},
  };
  Object.assign(panel, { isConnected: true, _drawnPage: page, _available: () => ["overview", "cause", "updates"] });
  panel._route = { prefix: "/haghs" };
  let busy = false;
  panel._step = { busy: () => busy, back: () => { busy = true; window.history.back(); }, replaced: () => { busy = true; } };
  return { panel, log, window };
}

test("a double tap on Back is one step, with a page to go back to and without one", async () => {
  const before = globalThis.window;
  try {
    for (const origin of [true, false]) {
      const { panel, log, window } = await panelOn("cause", "?cause=a");
      if (!origin) window.history.state = null;
      globalThis.window = window;
      panel._leave();
      panel._leave();
      assert.equal(log.back + log.replaced.length, 1);
      assert.equal(log.back, origin ? 1 : 0);
      panel._source.close();
    }
  } finally {
    globalThis.window = before;
  }
});

test("an answer that took a while leaves its own page only, never a dashboard or another page", async () => {
  const before = globalThis.window;
  try {
    const cases = [
      ["the same page", () => {}, 1],
      ["a dashboard: the panel is gone", ({ panel, window }) => {
        panel.isConnected = false;
        Object.assign(window, { location: { search: "" } });
        window.history.state = null;
      }, 0],
      ["another cause", ({ window }) => { window.location.search = "?cause=b"; }, 0],
      ["another page", ({ panel }) => { panel._drawnPage = "updates"; }, 0],
    ];
    for (const [name, meanwhile, steps] of cases) {
      const shown = await panelOn("cause", "?cause=a");
      globalThis.window = shown.window;
      meanwhile(shown);
      shown.panel._leaveFrom("cause", "?cause=a");
      assert.equal(shown.log.back + shown.log.replaced.length, steps, name);
      shown.panel._source.close();
    }
  } finally {
    globalThis.window = before;
  }
});

// --- Optional row actions (P4, P7) ---------------------------------------------------------------------------------

test("missing hook modules mean no buttons; the page draws once when the imports settle", async () => {
  resetRowHooks();
  let draws = 0;
  const missing = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
  assert.equal(rowHooks(() => draws++, { reversible: missing, irreversible: missing }), null);
  assert.equal(rowHooks(() => draws++), null); // a second caller while loading
  await tick();
  await tick();
  assert.equal(draws, 2);
  const hooks = rowHooks(() => draws++);
  assert.deepEqual(hooks, { reversible: null, irreversible: null });
  assert.equal(draws, 2);
  assert.deepEqual(hookNodes(hooks.reversible, "zombieActions", {}, {}), []);
  resetRowHooks();
});

test("a hook module that is not there warns, a shipped one that fails to load is an error; both draw no buttons", async () => {
  const seen = [];
  const original = { warn: console.warn, error: console.error };
  console.warn = (message) => seen.push(["warn", message]);
  console.error = (message) => seen.push(["error", message]);
  try {
    const missing = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
    const broken = () => Promise.reject(new SyntaxError("Unexpected token"));
    assert.equal(await optionalModule(missing, "row-actions-irreversible.js"), null);
    assert.equal(await optionalModule(broken, "row-actions.js"), null);
    assert.equal(await optionalModule(() => Promise.resolve(7), "x.js"), 7);
  } finally {
    Object.assign(console, original);
  }
  assert.deepEqual(seen, [
    ["warn", "HAGHS panel: row-actions-irreversible.js is not loaded (not shipped or not reachable); its buttons stay hidden"],
    ["error", "HAGHS panel: row-actions.js failed to load; its buttons stay hidden"],
  ]);
});

test("the real imports: P4's row-actions.js and P7's row-actions-irreversible.js ship their hooks", async () => {
  resetRowHooks();
  rowHooks(() => {});
  for (let i = 0; i < 10 && rowHooks() === null; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const hooks = rowHooks();
  assert.deepEqual(Object.keys(hooks).sort(), ["irreversible", "reversible"]);
  assert.equal(typeof hooks.reversible.zombieActions, "function");
  assert.equal(typeof hooks.reversible.exclusionActions, "function");
  for (const name of ["zombieMoreMenu", "openUpdateDialog", "openBackupDialog"]) {
    assert.equal(typeof hooks.irreversible[name], "function", name);
  }
  resetRowHooks();
});

test("through hookContext the real P4 hooks draw Ignore for a zombie and Undo for a labelled row", async () => {
  resetRowHooks();
  rowHooks(() => {});
  for (let i = 0; i < 10 && rowHooks() === null; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const { reversible } = rowHooks();
  const raw = {
    hass: { themes: { darkMode: false } }, entry: { entry_id: "e1" }, t: (key) => EN[key],
    call: () => Promise.reject(new Error("not called")), refresh: () => {},
  };
  const on = hookContext({
    ...raw, snapshot: { ...sample, actions_enabled: { ...sample.actions_enabled, ignore: true, disable: true, unignore: true } },
  });
  const original = globalThis.document;
  globalThis.document = fakeDocument();
  try {
    const zombie = hookNodes(reversible, "zombieActions", sample.zombies.items[0], on);
    assert.deepEqual(zombie.map((node) => node.textContent), [EN.panel_action_ignore]); // b4: Disable in the ⋯ menu
    const row = { entity_id: "sensor.a", entity_ids: ["sensor.a"], undo: { kind: "remove_label", label_id: "ignore" } };
    assert.deepEqual(hookNodes(reversible, "exclusionActions", row, on).map((node) => node.textContent),
      [EN.panel_action_resume]);
    // The sample snapshot allows no action: no buttons.
    assert.deepEqual(hookNodes(reversible, "zombieActions", sample.zombies.items[0], hookContext({ ...raw, snapshot: sample })), []);
  } finally {
    globalThis.document = original;
  }
  resetRowHooks();
});

test("a shipped hook gives its nodes; a failing hook gives none and is logged", async () => {
  resetRowHooks();
  const module = {
    zombieActions: (item, ctx) => [`ignore ${item.entity_id} for ${ctx.entryId}`, null],
    exclusionActions: () => {
      throw new Error("boom");
    },
  };
  rowHooks(() => {}, { reversible: () => Promise.resolve(module), irreversible: () => Promise.resolve(null) });
  await tick();
  await tick();
  const hooks = rowHooks();
  assert.equal(hooks.reversible, module);
  const calls = [];
  const ctx = hookContext({
    hass: { id: 1 }, entry: { entry_id: "e1" }, snapshot: sample, t: (key, vars) => `${key}:${vars?.n ?? ""}`,
    call: (type, params) => {
      calls.push([type, params]);
      return Promise.resolve("ok");
    },
    refresh: () => calls.push(["refresh"]),
  });
  assert.deepEqual(Object.keys(ctx).sort(), ["call", "entryId", "hass", "refresh", "snapshot", "texts"]);
  assert.deepEqual(hookNodes(hooks.reversible, "zombieActions", { entity_id: "sensor.a" }, ctx), ["ignore sensor.a for e1"]);
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args[0]);
  try {
    assert.deepEqual(hookNodes(hooks.reversible, "exclusionActions", {}, ctx), []);
  } finally {
    console.error = original;
  }
  assert.deepEqual(errors, ["HAGHS panel: exclusionActions failed"]);
  assert.deepEqual(hookNodes(hooks.reversible, "notThere", {}, ctx), []);
  assert.equal(await ctx.call("haghs/x", { a: 1 }), "ok");
  ctx.refresh();
  assert.deepEqual(calls, [["haghs/x", { a: 1 }], ["refresh"]]);
  assert.equal(ctx.texts("panel_x", { n: 2 }), "panel_x:2");
  assert.equal(await optionalModule(() => Promise.resolve(7)), 7);
  resetRowHooks();
});

test("the P3 pages call the hooks only through row-hooks.js (no button of their own)", () => {
  for (const page of ["zombies", "excluded"]) {
    const source = readFileSync(new URL(`pages/${page}.js`, FRONTEND), "utf8");
    assert.match(source, /from "\.\.\/row-hooks\.js"/, page);
    assert.doesNotMatch(source, /import\(\s*["'][^"']*row-actions/, page);
    assert.doesNotMatch(source, /panel_action_(ignore|disable|enable|undo|delete|install|backup)/, page);
  }
});

// --- The pages P3 ships ----------------------------------------------------------------------------------------------

test("P3 ships the zombies, excluded and history pages", async () => {
  for (const id of ["zombies", "excluded", "history"]) {
    const module = await import(new URL(`pages/${id}.js`, FRONTEND));
    assert.equal(module.available, true, id);
  }
});
