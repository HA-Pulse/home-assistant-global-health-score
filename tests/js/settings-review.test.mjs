// node --test: the settings page after the review of the full P5 branch. A pair set back while its save is on its
// way is sent; a refused field in another section is named with its section; a change made elsewhere (another tab)
// is never undone by a list or the pair built from an old copy; a command error lets the same draft be sent again;
// a change queued behind a refused one carries only its own delta; the "Not loaded" list is read again after each
// result or reload. A minimal stand-in for `document` draws the page where the test looks at it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  PAIR, SET, change, commitDraft, errorsElsewhere, followSource, pageState, parseNumber, render, sectionOf,
} from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));
const tick = async (n = 3) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const [LABELS, HELPER] = PAIR;

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this.textContent = "";
    const node = this;
    this.classList = { add: (name) => { node.className = `${node.className} ${name}`.trim(); } };
  }

  append(...nodes) {
    this.children.push(...nodes.filter((node) => typeof node === "object"));
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(type, listener) {
    (this.listeners ??= {})[type] = listener;
  }

  get text() {
    return [this.textContent, ...this.children.map((child) => child.text)].join(" ");
  }

  all(predicate) {
    const found = predicate(this) ? [this] : [];
    return found.concat(...this.children.map((child) => child.all(predicate)));
  }
}

globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createElementNS: (_ns, tag) => new FakeNode(tag),
};

// A fake server: the stored values, every request, and the answers to options/set (by default the change is
// saved). `hold` keeps set requests waiting until `release` answers them.
function server(values = fixture("options-default").values) {
  const sent = [];
  const waiting = [];
  const fake = {
    stored: { ...values },
    sent,
    hold: false,
    answer: null, // (changes) => result, or throws
    sets: () => sent.filter((message) => message.type === SET).map((message) => message.changes),
    reads: (type) => sent.filter((message) => message.type === type).length,
    release(result) {
      const { resolve, reject, message } = waiting.shift();
      if (result instanceof Error || result?.code) reject(result);
      else resolve(result ?? fake.apply(message.changes));
    },
    apply(changes) {
      fake.stored = { ...fake.stored, ...changes };
      return { format: "haghs-options/1", ok: true, values: { ...fake.stored }, errors: {} };
    },
    callWS: async (message) => {
      sent.push(message);
      if (message.type === "haghs/options/get") return { ...fixture("options-default"), values: { ...fake.stored } };
      if (message.type === "config_entries/get") return [];
      if (message.type === "config/label_registry/list") return [];
      if (message.type === "frontend/get_translations") {
        return { resources: {
          "component.haghs.options.step.init.data.stale_threshold_hours": "Stale threshold (hours)",
          "component.haghs.options.error.invalid_stale_threshold": "Enter a whole number of hours from 1 to 8760.",
        } };
      }
      if (message.type === SET) {
        if (fake.hold) return new Promise((resolve, reject) => waiting.push({ resolve, reject, message }));
        return fake.answer ? fake.answer(message.changes) : fake.apply(message.changes);
      }
      throw { code: "error" };
    },
  };
  return fake;
}

function context(fake, overrides = {}) {
  return {
    hass: { language: "en", states: {}, callWS: fake.callWS },
    narrow: false,
    t: (key, values) => format(EN, key, values),
    entry: { entry_id: "home", title: "Home" },
    listed: true,
    section: null,
    state: {},
    snapshot: { rev: 1 },
    status: "ok",
    link: (className, href, text) => {
      const node = new FakeNode("a");
      node.className = className ?? "";
      node.href = href;
      node.textContent = text ?? "";
      return node;
    },
    href: () => "/haghs/settings?entry=home",
    redraw: () => {},
    ...overrides,
  };
}

async function loaded(fake, overrides = {}) {
  const ctx = context(fake, overrides);
  render(ctx);
  await tick();
  return { ctx, state: pageState(ctx) };
}

test("review 1: a pair set back while its save is still on its way is sent as well", async () => {
  const fake = server();
  fake.hold = true;
  const { state } = await loaded(fake);
  change(state, LABELS, "away", "add");
  change(state, HELPER, "input_boolean.vacation");
  await tick();
  assert.deepEqual(fake.sets(), [{ [LABELS]: ["away"], [HELPER]: "input_boolean.vacation" }]);
  // Set back to empty before the answer: the fields show away/vacation, so this is a change.
  change(state, LABELS, "away", "remove");
  change(state, HELPER, null);
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [
    { [LABELS]: ["away"], [HELPER]: "input_boolean.vacation" },
    { [LABELS]: [], [HELPER]: null },
  ]);
  fake.release();
  await tick();
  assert.deepEqual([fake.stored[LABELS], fake.stored[HELPER]], [[], null]);
});

test("review 2: a refused field in another section is named with its section and a link; the changed field says why", async () => {
  const fake = server();
  fake.answer = () => ({
    format: "haghs-options/1", ok: false, values: { ...fake.stored },
    errors: { stale_threshold_hours: "invalid_stale_threshold" },
  });
  const { ctx, state } = await loaded(fake, { section: "measurement" });
  change(state, "storage_type", "ssd");
  await tick();
  assert.equal(sectionOf(state.payload, "stale_threshold_hours"), "zombies_stale");
  assert.deepEqual(errorsElsewhere(state, "measurement"),
    [{ key: "stale_threshold_hours", section: "zombies_stale", code: "invalid_stale_threshold" }]);
  assert.deepEqual(errorsElsewhere(state, "zombies_stale"), []);
  const page = render(ctx);
  const banner = page.all((node) => node.className.includes("settings-elsewhere"));
  assert.equal(banner.length, 1);
  assert.match(banner[0].text,
    /Stale threshold \(hours\) in Zombies & stale: Enter a whole number of hours from 1 to 8760\./);
  const links = banner[0].all((node) => node.tagName === "A");
  assert.deepEqual(links.map((node) => [node.href, node.textContent]),
    [["/haghs/settings?entry=home&section=zombies_stale", "Open Zombies & stale"]]);
  const storage = page.all((node) => node.dataset.key === "storage_type")[0];
  assert.match(storage.text, /Not saved: Stale threshold \(hours\) in Zombies & stale is refused\./);
  // Fixed there: the next save passes the checks, the banner and the "Not saved" go.
  fake.answer = null;
  change(state, "stale_threshold_hours", 48);
  await tick();
  assert.deepEqual(errorsElsewhere(state, "measurement"), []);
  assert.equal(state.status.storage_type, undefined);
});

test("review 3: a change from another tab after a new result is kept: lists are built from the values read again", async () => {
  const fake = server();
  const { ctx, state } = await loaded(fake);
  fake.stored = { ...fake.stored, ignore_labels: ["a"], [LABELS]: ["x"], [HELPER]: "switch.away" }; // another tab
  followSource({ ...ctx, snapshot: { rev: 2 } }, state);
  assert.equal(state.stale, true);
  change(state, "ignore_labels", "b", "add");
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_labels: ["a", "b"] }]);
  assert.deepEqual(fake.stored.ignore_labels, ["a", "b"]);
});

test("review 3: after a reload of the entry the payload is read again before the next list change", async () => {
  const fake = server();
  const { ctx, state } = await loaded(fake);
  const reads = fake.reads("haghs/options/get");
  fake.stored = { ...fake.stored, ignore_patterns: ["sensor.*_rssi"] }; // the options dialog, meanwhile
  followSource({ ...ctx, status: "reloading", snapshot: { rev: 1 } }, state);
  followSource({ ...ctx, status: "ok", snapshot: { rev: 1 } }, state); // back with the same rev number
  assert.equal(state.stale, true);
  render({ ...ctx, state: ctx.state });
  await tick();
  assert.equal(fake.reads("haghs/options/get"), reads + 1);
  assert.deepEqual(state.payload.values.ignore_patterns, ["sensor.*_rssi"]);
  change(state, "ignore_patterns", "sensor.*_rssi", "remove");
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_patterns: [] }]);
});

test("PR review: a failed re-read never lets a list change be built from the old values; the next send reads again", async () => {
  const fake = server();
  const { ctx, state } = await loaded(fake);
  fake.stored = { ...fake.stored, ignore_labels: ["a"] }; // another tab, meanwhile
  followSource({ ...ctx, snapshot: { rev: 2 } }, state);
  assert.equal(state.stale, true);
  const callWS = fake.callWS;
  let failReads = 1;
  state.callWS = async (message) => {
    if (message.type === "haghs/options/get" && failReads > 0) {
      failReads -= 1;
      fake.sent.push(message);
      throw { code: "not_loaded", message: "reloading" };
    }
    return callWS(message);
  };
  change(state, "ignore_labels", "b", "add");
  await tick();
  assert.deepEqual(fake.sets(), []); // nothing built from the old copy (which lacks "a")
  assert.deepEqual(fake.stored.ignore_labels, ["a"]);
  assert.equal(state.status.ignore_labels.kind, "error");
  assert.equal(state.status.ignore_labels.code, "not_loaded");
  assert.equal(state.stale, true);
  change(state, "ignore_labels", "b", "add"); // the next send reads first, then builds on what is saved
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_labels: ["a", "b"] }]);
  assert.deepEqual(fake.stored.ignore_labels, ["a", "b"]);
});

test("PR review r3: a re-read that keeps failing is not repeated by itself; a banner says so and Retry reads again", async () => {
  const fake = server();
  let failReads = false;
  const callWS = async (message) => {
    if (message.type === "haghs/options/get" && failReads) {
      fake.sent.push(message);
      throw { code: "not_found", message: "gone" };
    }
    return fake.callWS(message);
  };
  let page;
  const ctx = context(fake, { hass: { language: "en", states: {}, callWS } });
  ctx.redraw = () => {
    page = render(ctx); // as the shell does: every redraw draws the page again
  };
  page = render(ctx);
  await tick();
  const state = pageState(ctx);
  assert.ok(state.payload);
  failReads = true;
  const reads = fake.reads("haghs/options/get");
  followSource({ ...ctx, snapshot: { rev: 2 } }, state); // a new result: the payload is read again
  ctx.redraw();
  await tick(20);
  assert.equal(fake.reads("haghs/options/get"), reads + 1); // one read, no loop while the error lasts
  const banners = page.all((node) => node.className.includes("settings-read-error"));
  assert.equal(banners.length, 1);
  assert.match(banners[0].text, /This HAGHS entry no longer exists\./);
  const [retry] = page.all((node) => node.dataset.focusKey === "settings-read-retry");
  assert.ok(retry);
  failReads = false;
  retry.listeners.click();
  await tick(20);
  assert.equal(fake.reads("haghs/options/get"), reads + 2);
  assert.equal(state.readError, null);
  assert.equal(page.all((node) => node.className.includes("settings-read-error")).length, 0);
});

test("PR review r4: picking another entry while a change waits for its re-read builds the change from its own entry", async () => {
  const fake = server({ ...fixture("options-default").values, ignore_labels: ["a", "b"] });
  const { ctx, state } = await loaded(fake);
  followSource({ ...ctx, snapshot: { rev: 2 } }, state); // a new result: the next change reads first
  assert.equal(state.stale, true);
  const callWS = fake.callWS;
  let releaseRead;
  let holdRead = true;
  state.callWS = async (message) => {
    if (message.type === "haghs/options/get" && message.entry_id === "other") {
      fake.sent.push(message);
      return { ...fixture("options-default"), values: { ...fake.stored, ignore_labels: ["z"] } };
    }
    if (message.type === "haghs/options/get" && holdRead) {
      holdRead = false;
      fake.sent.push(message);
      await new Promise((resolve) => { releaseRead = resolve; });
      return { ...fixture("options-default"), values: { ...fake.stored } };
    }
    return callWS(message);
  };
  change(state, "ignore_labels", "a", "remove");
  await tick();
  assert.ok(releaseRead); // the change waits for its re-read
  const other = pageState({ ...ctx, entry: { entry_id: "other", title: "Other" } }); // another entry meanwhile
  assert.equal(other, state);
  assert.equal(state.payload, null);
  other.callWS = state.callWS;
  releaseRead();
  await tick(10);
  const sets = fake.sent.filter((message) => message.type === SET);
  assert.deepEqual(sets.map((message) => [message.entry_id, message.changes]), [["home", { ignore_labels: ["b"] }]]);
  assert.deepEqual(fake.stored.ignore_labels, ["b"]);
});

test("PR review r4: a failed re-read on one entry does not block saving on the next one", async () => {
  const fake = server();
  const { ctx, state } = await loaded(fake);
  followSource({ ...ctx, snapshot: { rev: 2 } }, state);
  const callWS = fake.callWS;
  state.callWS = async (message) => {
    if (message.type === "haghs/options/get" && message.entry_id === "home") {
      fake.sent.push(message);
      throw { code: "not_loaded", message: "reloading" };
    }
    return callWS(message);
  };
  change(state, "ignore_labels", "b", "add");
  await tick();
  assert.equal(state.readError?.code, "not_loaded");
  const other = { ...ctx, entry: { entry_id: "other", title: "Other" } };
  render(other);
  await tick();
  assert.equal(state.entryId, "other");
  assert.equal(state.readError, null);
  assert.ok(state.payload);
  change(state, "ignore_labels", "c", "add");
  await tick();
  const sets = fake.sent.filter((message) => message.type === SET);
  assert.deepEqual(sets.map((message) => [message.entry_id, message.changes]), [["other", { ignore_labels: ["c"] }]]);
});

test("review 4: after busy or a lost connection the same draft is sent again; after the checks refused it, not", async () => {
  const fake = server();
  const { state } = await loaded(fake);
  const input = { isConnected: true };
  fake.answer = () => {
    throw { code: "busy", message: "busy" };
  };
  state.drafts.update_interval = "90";
  commitDraft(state, "update_interval", input, parseNumber);
  await tick();
  assert.equal(state.status.update_interval.code, "busy");
  fake.answer = null;
  commitDraft(state, "update_interval", input, parseNumber); // the same text, Enter again
  await tick();
  assert.deepEqual(fake.sets(), [{ update_interval: 90 }, { update_interval: 90 }]);
  assert.equal(state.status.update_interval.kind, "saved");

  fake.answer = () => ({
    format: "haghs-options/1", ok: false, values: { ...fake.stored },
    errors: { stale_threshold_hours: "invalid_stale_threshold" },
  });
  state.drafts.stale_threshold_hours = "0";
  commitDraft(state, "stale_threshold_hours", input, parseNumber);
  await tick();
  commitDraft(state, "stale_threshold_hours", input, parseNumber); // leaving the field with the refused text
  await tick();
  assert.equal(fake.sets().length, 3);
  // Another field saves: the refused text still in its field keeps its error.
  fake.answer = null;
  change(state, "storage_type", "ssd");
  await tick();
  assert.equal(state.status.stale_threshold_hours.code, "invalid_stale_threshold");
});

test("review 5: a change queued behind a refused one carries only its own delta", async () => {
  const fake = server();
  fake.hold = true;
  const { state } = await loaded(fake);
  change(state, "ignore_labels", "x", "add");
  change(state, "ignore_labels", "y", "add");
  await tick();
  assert.deepEqual(state.payload.values.ignore_labels, []);
  fake.release({ code: "busy", message: "busy" });
  await tick();
  assert.deepEqual(fake.sets(), [{ ignore_labels: ["x"] }, { ignore_labels: ["y"] }]);
  fake.release();
  await tick();
  assert.deepEqual(fake.stored.ignore_labels, ["y"]);

  // The same with a refusal by the checks.
  change(state, "update_interval", 5);
  change(state, "ignore_labels", "z", "add");
  await tick();
  fake.release({ format: "haghs-options/1", ok: false, values: { ...fake.stored }, errors: { update_interval: "invalid_format" } });
  await tick();
  assert.deepEqual(fake.sets().slice(2), [{ update_interval: 5 }, { ignore_labels: ["y", "z"] }]);
});

test("review 7: the Not loaded list is read again after each new result and after a reload", async () => {
  const fake = server();
  const { ctx } = await loaded(fake);
  assert.equal(fake.reads("config_entries/get"), 1);
  render({ ...ctx, snapshot: { rev: 1 } });
  await tick();
  assert.equal(fake.reads("config_entries/get"), 1); // nothing new
  render({ ...ctx, snapshot: { rev: 2 } });
  await tick();
  assert.equal(fake.reads("config_entries/get"), 2);
  render({ ...ctx, snapshot: { rev: 2 }, status: "reloading" });
  render({ ...ctx, snapshot: { rev: 1 }, status: "ok" });
  await tick();
  assert.equal(fake.reads("config_entries/get"), 3);
});
