// node --test: two fixes on the settings page. An exception while handling the answer to one save never stops the
// saves after it (the page shows the failure on that save's field); a stored value that is not one of a select's
// choices shows as such and stays selected, so picking a real choice sends it. A minimal stand-in for `document`
// draws the page where the test looks at it (as in settings-review.test.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SET, change, pageState, render } from "../../custom_components/haghs/panel/frontend/pages/settings.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { format } from "../../custom_components/haghs/panel/frontend/view-model.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/panel/${name}.json`, import.meta.url)));
const tick = async (n = 3) => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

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

// A fake server: the stored values and every request. `hold` keeps set requests waiting until `release` answers.
function server(values = fixture("options-default").values) {
  const sent = [];
  const waiting = [];
  const fake = {
    stored: { ...values },
    sent,
    hold: false,
    sets: () => sent.filter((message) => message.type === SET).map((message) => message.changes),
    release() {
      const { resolve, message } = waiting.shift();
      resolve(fake.apply(message.changes));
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
      if (message.type === "frontend/get_translations") return { resources: {} };
      if (message.type === SET) {
        if (fake.hold) return new Promise((resolve) => waiting.push({ resolve, message }));
        return fake.apply(message.changes);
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
    section: "measurement",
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

test("a failure while handling one save's answer does not stop the next save; the page shows it on that field", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  // A rejection nobody handles is collected here (and asserted at the end) instead of failing the test on its own,
  // so a queue that stops shows as the missing second save.
  const rejections = [];
  const collect = (reason) => rejections.push(reason);
  const runner = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", collect);
  t.after(() => {
    process.off("unhandledRejection", collect);
    for (const listener of runner) process.on("unhandledRejection", listener);
  });
  const fake = server();
  fake.hold = true;
  let boom = 0;
  const { ctx, state } = await loaded(fake, {
    redraw: () => {
      if (boom > 0) {
        boom -= 1;
        throw new Error("redraw failed");
      }
    },
  });
  change(state, "storage_type", "ssd");
  change(state, "stale_threshold_hours", 48); // queued behind the first save
  await tick();
  assert.deepEqual(fake.sets(), [{ storage_type: "ssd" }]);
  boom = 1; // handling the first answer throws
  fake.release();
  await tick();
  assert.deepEqual(fake.sets(), [{ storage_type: "ssd" }, { stale_threshold_hours: 48 }]);
  assert.deepEqual(state.status.storage_type, { kind: "error", code: "page" });
  const page = render(ctx);
  const storage = page.all((node) => node.dataset.key === "storage_type")[0];
  assert.match(storage.text, /Something went wrong on this page\. Check the value; the details are in the browser console\./);
  fake.release(); // the next save is handled normally
  await tick();
  assert.deepEqual(state.status.stale_threshold_hours, { kind: "saved" });
  assert.equal(fake.stored.stale_threshold_hours, 48);
  assert.equal(errors.mock.callCount(), 1);
  assert.deepEqual(rejections, []);
});

test("a stored value outside a select's choices is shown as such and selected; picking a real choice sends it", async () => {
  const fake = server({ ...fixture("options-default").values, storage_type: "hdd" });
  const { ctx } = await loaded(fake);
  const page = render(ctx);
  const select = page.all((node) => node.tagName === "SELECT" && node.id === "hg-storage_type")[0];
  const selected = select.children.filter((option) => option.selected);
  assert.deepEqual(selected.map((option) => [option.value, option.textContent]),
    [["hdd", "Current value: hdd (not in the list)"]]);
  assert.deepEqual(select.children.map((option) => option.value), ["hdd", "sd-card", "ssd", "emmc"]);
  select.value = "sd-card"; // the first real choice
  select.listeners.change();
  await tick();
  assert.deepEqual(fake.sets(), [{ storage_type: "sd-card" }]);
});
