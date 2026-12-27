// node --test: the dashboard card (v2.6.1). card.js is what every page of Home Assistant loads: it registers the card and
// nothing more. card-view.js draws it from the payload of `haghs/card/subscribe`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, mock, test } from "node:test";

import {
  CARD_STYLES, CardView, FORMAT, configForm, drawCard, hides, resetCardTexts, toCause,
} from "../../custom_components/haghs/panel/frontend/card-view.js";
import { causeEffect, causeTitle } from "../../custom_components/haghs/panel/frontend/causes-model.js";
import { resetIntegrationTitles } from "../../custom_components/haghs/panel/frontend/integration-names.js";
import { resetIssueTexts } from "../../custom_components/haghs/panel/frontend/issue-titles.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";
import { settle } from "./actions-support.mjs";
import { withPageDom as withDom } from "./panel-q4c-fixtures.mjs";
import { byClass, byTag } from "./panel-q8-fixtures.mjs";

const read = (name) => readFileSync(new URL(`../../custom_components/haghs/${name}`, import.meta.url), "utf8");
const DE = JSON.parse(read("translations/de.json")).common;

const row = (fields = {}) => ({
  kind: "integration", cost: 10, name: "Kitchen tablet", integration: "fully", since: null, count: 24, entities: 24, devices: 1,
  value: null, value_domain: null, entry_state: "setup_retry", repair: null, id: "integration:abc", ...fields,
});
const RESTART = row({ kind: "restart", cost: 6, name: null, integration: null, count: 2, entities: 0, devices: 0, entry_state: null, id: "restart" });
const UPDATE = { ...RESTART, kind: "updates", cost: 3, count: 1, id: "updates" };
const payload = (fields = {}) => ({
  format: FORMAT, state: "ok", admin: true, entry_id: "e1", score: 79,
  causes: [row(), RESTART, { kind: "updates", cost: 3 }, { kind: "database", cost: 2 }], ...fields,
});
const ctxOf = (data, config = {}, texts = EN) => ({
  hass: { locale: { language: "en" }, config: { time_zone: "UTC" } }, config: { view: "today", checkup: true, ...config },
  data, texts, t: (key, values) => format(texts, key, values), redraw: () => {},
});
const links = (node) => byTag(node, "a").map((link) => link.href);

beforeEach(() => {
  resetCardTexts();
  resetIntegrationTitles();
  resetIssueTexts();
});

test("Today: score, status, one sentence, the two biggest causes, one line for the rest, the button", async () => {
  await withDom(() => {
    const card = drawCard(ctxOf(payload()));
    assert.equal(byClass(card, "n")[0].textContent, "79");
    assert.equal(byClass(card, "word")[0].textContent, "Needs attention");
    assert.equal(byClass(card, "said")[0].textContent, "4 things cost you points.");
    const rows = byClass(card, "row");
    assert.deepEqual(rows.map((node) => byClass(node, "cost")[0].textContent), ["−10", "−6", "−5"]);
    assert.ok(rows[0].textContent.startsWith("Kitchen tablet cannot be reached"), rows[0].textContent);
    assert.ok(rows[0].textContent.includes("24 values are missing"));
    const since = drawCard(ctxOf(payload({ causes: [row({ since: "2026-01-01T10:00:00+00:00" })] })));
    assert.match(byTag(since, "small")[0].textContent, /^Since [^.]*$/, "since when is enough where it is known");
    assert.ok(rows[2].textContent.startsWith("2 more"));
    assert.deepEqual(rows.map((node) => node.href), ["/haghs/cause?cause=integration%3Aabc&entry=e1", "/haghs/cause?cause=restart&entry=e1", "/haghs?entry=e1"]);
    const [button] = byClass(card, "big");
    assert.deepEqual([button.textContent, button.href], ["Start check-up", "/haghs/tour?entry=e1"]);
  });
});

test("without admin rights the card says the same and leads nowhere", async () => {
  await withDom(() => {
    for (const view of ["today", "arc", "tile"]) {
      const admin = drawCard(ctxOf(payload(), { view }));
      const user = drawCard(ctxOf(payload({ admin: false, entry_id: null, causes: payload().causes.map((c) => ("id" in c ? { ...c, id: null } : c)) }), { view }));
      assert.ok(links(admin).length || admin.href, view);
      assert.deepEqual([links(user), user.href ?? null, byClass(user, "big").length], [[], null, 0], view);
      const without = (node) => node.textContent.replaceAll("Start check-up", "");
      assert.equal(without(user), without(admin), view);
    }
  });
});

test("with a full score the card is small, and what is open is still said", async () => {
  await withDom(() => {
    const clear = drawCard(ctxOf(payload({ score: 100, causes: [] })));
    assert.equal(byClass(clear, "said")[0].textContent, "Everything runs. Nothing to do today.");
    const covered = drawCard(ctxOf(payload({ score: 100, causes: [{ ...UPDATE, cost: 0 }] })));
    assert.equal(byClass(covered, "said")[0].textContent, "Running well. Only one small thing is open.");
    const serious = drawCard(ctxOf(payload({ score: 100, causes: [{ ...UPDATE, kind: "backup", cost: 0 }] })));
    assert.equal(byClass(serious, "said")[0].textContent, "1 thing open", "a missing backup is no small thing");
    for (const card of [clear, covered, serious]) assert.equal(byClass(card, "row").length + byClass(card, "big").length, 0);
  });
});

test("the button only stands where a round makes sense and the settings want it", async () => {
  await withDom(() => {
    const buttons = (data, config) => byClass(drawCard(ctxOf(payload(data), config)), "big").length > 0;
    assert.equal(buttons({}), true);
    assert.equal(buttons({}, { checkup: false }), false);
    assert.equal(buttons({ score: 97, causes: [UPDATE, { ...RESTART, cost: 0 }] }), true, "only small things, as on the panel's Today");
    assert.equal(buttons({ score: 88, causes: [row({ cost: 12 })] }), false, "one cause is no round");
    assert.equal(buttons({ state: "incomplete", causes: [] }), false);
  });
});

test("an unfinished calculation never reads as all well, and no value says when one comes", async () => {
  await withDom(() => {
    for (const view of ["today", "arc", "tile"]) {
      const unfinished = drawCard(ctxOf(payload({ state: "incomplete", score: 100, causes: [] }), { view })).textContent;
      assert.match(unfinished, /Not everything could be checked/);
      assert.doesNotMatch(unfinished, /Everything runs|All is well/);
      const nothing = drawCard(ctxOf(payload({ state: "no_value", score: null, causes: [] }), { view })).textContent;
      assert.match(nothing, /HAGHS has no value right now.*After a restart it takes a few minutes/);
      assert.match(drawCard(ctxOf(payload({ state: "none", score: null, causes: [] }), { view })).textContent, /not set up/);
    }
  });
});

test("half a phone's width: the unfinished sentence stands alone, so it has two lines", async () => {
  await withDom(() => {
    const narrow = (data) => byClass(drawCard(ctxOf(payload(data), { view: "tile" })), "narrow")[0].children.map((node) => node.textContent);
    assert.deepEqual(narrow({ state: "incomplete", causes: [] }), ["Not everything checked"]);
    assert.deepEqual(narrow({ score: 100, causes: [] }), ["HAGHS", "All is well"]);
  });
});

test("arc and tile", async () => {
  await withDom(() => {
    const arc = drawCard(ctxOf(payload(), { view: "arc" }));
    assert.deepEqual([byClass(arc, "muted")[0].textContent, byClass(arc, "row").length], ["4 things cost you points", 0]);
    const tile = drawCard(ctxOf(payload(), { view: "tile" }));
    const [wide] = byClass(tile, "wide");
    assert.deepEqual(["long", "short", "muted"].map((name) => byClass(wide, name)[0].textContent),
      ["4 things cost you points", "4 things open", "Kitchen tablet cannot be reached"]);
    assert.equal(byClass(tile, "narrow")[0].textContent, "HAGHS4 things open");
    const well = drawCard(ctxOf(payload({ score: 100, causes: [] }), { view: "tile" }));
    assert.equal(byClass(well, "narrow")[0].textContent, "HAGHSAll is well");
  });
});

test("the rows read like the panel's own, also in German", () => {
  const single = toCause(row({
    kind: "partial", name: "Terrace sensor", count: 1, entities: 1, value: "Terrace sensor Battery", value_domain: "sensor", entry_state: null,
  }));
  const panel = { ...single, entity_ids: ["sensor.terrace_battery"], names: ["Terrace sensor Battery"], device_ids: ["d"] };
  for (const texts of [EN, DE]) {
    assert.equal(causeTitle(single, texts), causeTitle(panel, texts));
    assert.equal(causeEffect(toCause(row()), texts), causeEffect({ kind: "integration", entity_ids: Array(24).fill("sensor.x") }, texts));
  }
  const repair = toCause(row({ kind: "repair", name: null, integration: "hue", repair: { domain: "hue", translation_key: "bridge", translation_placeholders: { name: "Hall" } } }));
  const env = { titles: { hue: "Philips Hue" }, issueTexts: { "component.hue.issues.bridge.title": "Bridge {name} is old" } };
  const title = (name) => format(EN, "panel_cause_repair", { name });
  assert.equal(causeTitle(repair, EN, env), title("Bridge Hall is old"));
  const other = toCause(row({ kind: "repair", name: null, integration: "hue", repair: { domain: "hue", translation_key: "bridge", translation_placeholders: { name: "Attic" } } }));
  assert.equal(causeTitle(other, EN, env), title("Bridge Attic is old"), "two repairs of one kind keep their own names");
  const solved = toCause(row({ kind: "repair", name: null, integration: "hue", repair: null }));
  assert.equal(causeTitle(solved, EN, env), title("Philips Hue"), "solved since the calculation");
  assert.equal(causeTitle(solved, EN), title("hue"));
});

test("two cards that need the same texts are both drawn when they come", async () => {
  await withDom(async () => {
    const calls = [];
    const callWS = async (message) => {
      calls.push(message.category);
      return { resources: { "component.hue.title": "Philips Hue", "component.hue.issues.bridge.title": "Bridge is old" } };
    };
    const repair = row({ kind: "repair", name: null, integration: "hue", repair: { domain: "hue", translation_key: "bridge", translation_placeholders: {} } });
    const drawn = [];
    for (const [name, view] of [["first", "today"], ["second", "tile"]]) {
      const ctx = { ...ctxOf(payload({ causes: [repair] }), { view }), redraw: () => drawn.push(name) };
      ctx.hass.callWS = callWS;
      drawCard(ctx);
    }
    await settle();
    assert.deepEqual(calls.sort(), ["issues", "title"]);
    assert.deepEqual([...new Set(drawn)], ["first", "second"]);
  });
});

test("hide when all is well: until something costs points, but never while the dashboard is edited", () => {
  const config = { hide_when_well: true };
  assert.equal(hides(null, config, false), true, "nothing known yet");
  assert.equal(hides(payload(), config, false), false);
  assert.equal(hides(payload({ score: 100 }), config, false), true);
  assert.equal(hides(payload({ state: "no_value", score: null }), config, false), true);
  assert.equal(hides(payload({ score: 100 }), config, true), false);
  assert.equal(hides(payload({ score: 100 }), { hide_when_well: false }, false), false);
});

// A card on a page: the element Home Assistant holds, its connection and the timers.
function stage(doc, { refuse = 0 } = {}) {
  const shadow = doc.createElement("shadow");
  const host = doc.createElement("haghs-card");
  const events = [];
  Object.assign(host, { shadowRoot: shadow, hidden: false, dispatchEvent: (event) => events.push([event.type, event.detail]) });
  host.classList = { toggle: () => {} };
  const listeners = {};
  const connection = {
    refuse, opened: [], closed: 0,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
    subscribeMessage: async (push, message, options) => {
      connection.opened.push({ message, options });
      if (connection.refuse > 0) {
        connection.refuse -= 1;
        throw Object.assign(new Error("unknown"), { code: "unknown_command" });
      }
      connection.push = push;
      return () => { connection.closed += 1; };
    },
  };
  const waiting = [];
  const timers = { set: (fn, ms) => { waiting.push({ fn, ms }); return waiting.length; }, clear: () => {} };
  const hass = { connection, themes: { darkMode: true }, locale: { language: "en" }, config: {}, callWS: async () => ({ resources: {} }) };
  return { host, shadow, events, listeners, connection, waiting, hass, view: new CardView(host, timers) };
}

async function onStage(run, options) {
  const saved = globalThis.CustomEvent;
  globalThis.CustomEvent = class { constructor(type, init) { Object.assign(this, { type, detail: init.detail }); } };
  try {
    await withDom(async (doc) => run(stage(doc, options)));
  } finally {
    globalThis.CustomEvent = saved;
  }
}

test("one subscription per card: every result draws, a state change elsewhere does not", async () => {
  await onStage(async ({ shadow, connection, hass, view }) => {
    const config = { view: "today" };
    view.update(hass, config, false);
    await settle();
    assert.deepEqual(connection.opened, [{ message: { type: "haghs/card/subscribe" }, options: { resubscribe: false } }]);
    connection.push(payload());
    assert.match(shadow.textContent, /4 things cost you points/);
    const [, card] = shadow.children;
    const [box] = card.children;
    view.update({ ...hass }, config, false);
    assert.equal(card.children[0], box, "another state in Home Assistant: nothing is drawn anew");
    connection.push(payload({ score: 88, causes: [row({ cost: 12 })] }));
    assert.match(shadow.textContent, /Only one thing costs you points/);
    view.update(hass, { view: "today", entry: "e2" }, false);
    await settle();
    assert.deepEqual(connection.opened[1].message, { type: "haghs/card/subscribe", entry_id: "e2" });
    assert.equal(connection.closed, 1);
    view.close();
    await settle();
    assert.equal(connection.closed, 2);
  });
});

test("after a restart of Home Assistant the card comes back by itself", async () => {
  await onStage(async ({ shadow, listeners, connection, waiting, hass, view }) => {
    view.update(hass, { view: "today" }, false);
    await settle();
    connection.push(payload());
    connection.refuse = 2; // Home Assistant answers again, HAGHS is not set up yet
    listeners.ready();
    await settle();
    assert.match(shadow.textContent, /has no value right now/);
    assert.equal(connection.closed, 0, "the old number may belong to another card on the new connection");
    assert.deepEqual(waiting.map(({ ms }) => ms), [5_000]);
    waiting[0].fn();
    await settle();
    assert.deepEqual(waiting.map(({ ms }) => ms), [5_000, 10_000], "with longer pauses");
    waiting[1].fn();
    await settle();
    connection.push(payload());
    assert.match(shadow.textContent, /4 things cost you points/);
  });
});

test("texts that did not come are asked for again with the next value", async () => {
  await onStage(async ({ shadow, connection, hass, view }) => {
    const { warn } = console;
    console.warn = () => {}; // loadTexts says so in the console
    try {
      let lost = true;
      const german = { ...hass, locale: { language: "de" }, callWS: async () => {
        if (lost) throw new Error("connection lost");
        return { resources: Object.fromEntries(Object.entries(DE).map(([key, value]) => [`component.haghs.common.${key}`, value])) };
      } };
      view.update(german, { view: "arc" }, false);
      await settle();
      connection.push(payload());
      await settle();
      assert.match(shadow.textContent, /Needs attention/, "English until then");
      lost = false;
      connection.push(payload({ score: 80 }));
      await settle();
      assert.match(shadow.textContent, new RegExp(DE.panel_status_attention));
    } finally {
      console.warn = warn;
    }
  });
});

test("a card that hides itself tells Home Assistant, both ways", async () => {
  await onStage(async ({ host, events, connection, hass, view }) => {
    const config = { view: "tile", hide_when_well: true };
    view.update(hass, config, false);
    await settle();
    connection.push(payload({ score: 100, causes: [] }));
    assert.equal(host.hidden, true);
    connection.push(payload());
    assert.equal(host.hidden, false);
    view.update(hass, config, true);
    connection.push(payload({ score: 100, causes: [] }));
    assert.equal(host.hidden, false, "shown while the dashboard is edited");
    view.update(hass, config, false);
    assert.deepEqual(events, [
      ["card-visibility-changed", { value: false }], ["card-visibility-changed", { value: true }], ["card-visibility-changed", { value: false }],
    ]);
  });
});

test("a payload of a newer HAGHS asks for a reload instead of drawing something wrong", async () => {
  await onStage(async ({ shadow, connection, hass, view }) => {
    view.update(hass, { view: "today" }, false);
    await settle();
    connection.push(payload({ format: "haghs-card/2" }));
    assert.match(shadow.textContent, /Please reload this page/);
  });
});

test("the settings form: display, button, hiding, and which HAGHS only when there are several", async () => {
  const hass = { locale: { language: "de" }, callWS: async () => ({
    resources: Object.fromEntries(Object.entries(DE).map(([key, value]) => [`component.haghs.common.${key}`, value])),
  }) };
  const one = await configForm(hass, [{ entry_id: "a", title: "Haus" }]);
  assert.deepEqual(one.schema.map(({ name }) => name), ["view", "checkup", "hide_when_well"]);
  assert.deepEqual(one.schema[0].selector.button_toggle.options.map(({ label }) => label), ["Heute", "Bogen", "Kachel"]);
  assert.deepEqual(one.schema.map(one.computeLabel), ["Darstellung", "Check-up-Knopf", "Ausblenden, wenn alles gut ist"]);
  assert.equal(one.computeHelper(one.schema[0]), undefined);
  assert.equal(one.computeLabel({ name: "other" }), undefined, "Home Assistant names what is its own");
  const two = await configForm(hass, [{ entry_id: "a", title: "HAGHS", entity_id: "sensor.a" }, { entry_id: "b", title: "HAGHS", entity_id: "sensor.b" }]);
  assert.deepEqual(two.schema[3].selector.select.options, [{ value: "a", label: "HAGHS (sensor.a)" }, { value: "b", label: "HAGHS (sensor.b)" }]);
  assert.equal((await configForm(null, [])).schema.length, 3);
});

test("the card keeps the panel's text sizes: nothing below 12 px", () => {
  const sizes = [...CARD_STYLES.matchAll(/font-size: (\d+)px/g)].map((found) => Number(found[1]));
  assert.ok(Math.min(...sizes) >= 12);
});

// --- card.js ------------------------------------------------------------------------------------------------------------

// Loads card.js with a page of its own; `defined` is what the page knows afterwards.
let copies = 0;
async function loadCard({ defined = new Map(), cards } = {}) {
  const saved = { HTMLElement: globalThis.HTMLElement, customElements: globalThis.customElements, window: globalThis.window };
  saved.element = class {
    attachShadow() { this.shadowRoot = { replaceChildren: mock.fn() }; }
  };
  globalThis.HTMLElement = class {}; // the one before Home Assistant's
  const registry = { get: (name) => defined.get(name), define: (name, cls) => defined.set(name, cls) };
  // Home Assistant's frontend starts after this module, with a list of elements and an HTMLElement of its own.
  globalThis.customElements = {
    get: () => undefined,
    define: () => assert.fail("defined before Home Assistant replaced the list"),
    whenDefined: async (name) => {
      assert.equal(name, "home-assistant");
      globalThis.customElements = registry;
      globalThis.HTMLElement = class extends saved.element {};
    },
  };
  globalThis.window = cards ? { customCards: cards } : {};
  try {
    copies += 1;
    await import(`../../custom_components/haghs/panel/frontend/card.js?copy=${copies}`);
    await settle();
    return { defined, cards: globalThis.window.customCards };
  } finally {
    const { element, ...before } = saved;
    Object.assign(globalThis, before);
    if (saved.window === undefined) delete globalThis.window;
  }
}

test("card.js registers one card with a preview, next to the cards of others", async () => {
  const others = [{ type: "other-card" }];
  const { defined, cards } = await loadCard({ cards: others });
  assert.deepEqual(cards.map(({ type }) => type), ["other-card", "haghs-card"]);
  assert.deepEqual([cards[1].name, cards[1].preview], ["HAGHS", true]);
  assert.deepEqual([...defined.keys()], ["haghs-card"]);
  const saved = globalThis.document;
  try {
    for (const [language, text] of [["de", DE.panel_card_description], ["fi", EN.panel_card_description]]) {
      globalThis.document = { querySelector: () => ({ hass: { language } }) };
      assert.equal(cards[1].description, text);
    }
  } finally {
    globalThis.document = saved;
  }
  const again = await loadCard({ defined, cards });
  assert.equal(again.cards.length, 2, "loaded twice after an update: registered once");
});

test("card.js imports nothing until a card is shown", () => {
  const source = read("panel/frontend/card.js");
  assert.doesNotMatch(source, /^import /m);
  assert.equal([...source.matchAll(/import\(/g)].length, 1);
  assert.ok(source.length < 7_000, `${source.length} characters on every page`);
});

test("card.js: defaults, a wrong display is refused, sizes for the grid", async () => {
  const { defined } = await loadCard();
  const Card = defined.get("haghs-card");
  assert.deepEqual(Card.getStubConfig(null), { view: "today", checkup: true, hide_when_well: false });
  const card = new Card();
  assert.throws(() => card.setConfig({ view: "history" }), /today, arc, tile/);
  card.setConfig({ type: "custom:haghs-card", view: "tile" });
  assert.deepEqual([card.getCardSize(), card.getGridOptions()], [1, { columns: 6, min_columns: 6, rows: 1, min_rows: 1 }]);
  card.setConfig({ type: "custom:haghs-card" });
  assert.deepEqual([card.getCardSize(), card.getGridOptions()], [5, { columns: 12, min_columns: 6 }]);
  assert.equal(card.connectedWhileHidden, true);
  card.setConfig({ type: "custom:haghs-card", hide_when_well: true });
  assert.equal(card.hidden, true, "hidden until it knows whether something costs points");
  await withDom((doc) => {
    const events = [];
    const saved = globalThis.CustomEvent;
    globalThis.CustomEvent = class { constructor(type, init) { Object.assign(this, { type, detail: init.detail }); } };
    try {
      card.shadowRoot = doc.createElement("shadow");
      card.dispatchEvent = (event) => events.push([event.type, event.detail.value]);
      card.hass = { language: "de" };
      card._failed();
    } finally {
      globalThis.CustomEvent = saved;
    }
    assert.equal(card.hidden, false, "a drawing that did not load says so instead of looking like all is well");
    assert.equal(card.shadowRoot.textContent, DE.panel_card_reload);
    assert.deepEqual(events, [["card-visibility-changed", true]]);
  });
});

test("card.js suggests itself for the HAGHS score only", async () => {
  const { cards: [{ getEntitySuggestion }] } = await loadCard();
  const entries = [{ entry_id: "a", entity_id: "sensor.home" }, { entry_id: "b", entity_id: "sensor.cabin" }];
  const hass = (list) => ({
    entities: { "sensor.home": { platform: "haghs" }, "sensor.cabin": { platform: "haghs" }, "sensor.other": { platform: "mqtt" } },
    panels: { haghs: { config: { entries: list } } },
  });
  assert.equal(getEntitySuggestion(hass(entries), "sensor.other"), null);
  assert.equal(getEntitySuggestion(hass(entries), "sensor.unknown"), null);
  assert.equal(getEntitySuggestion(hass(entries), "sensor.cabin").config.entry, "b");
  assert.deepEqual(getEntitySuggestion(hass(entries.slice(0, 1)), "sensor.home"), {
    config: { type: "custom:haghs-card", view: "today", checkup: true, hide_when_well: false },
  });
  assert.ok(getEntitySuggestion({ entities: hass([]).entities }, "sensor.home"), "also without the panel's list");
});
