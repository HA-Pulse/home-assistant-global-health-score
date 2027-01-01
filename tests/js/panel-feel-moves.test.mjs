// node --test: how the panel moves (v2.7) where the browser can animate. A stand-in for it notes what is played and ends
// it when the test says so: a pushed row follows the finger without a jump, glides back, and the page is not drawn anew
// while it is on its way.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { glide, placesIn } from "../../custom_components/haghs/panel/frontend/feel-glide.js";
import { Swipes, swipeable } from "../../custom_components/haghs/panel/frontend/feel-swipe.js";
import { withPageDom as withDom } from "./panel-q4c-fixtures.mjs";

const at = (text) => Number(/translateX\((-?[\d.]+)px\)/.exec(text ?? "")?.[1] ?? 0);

// A phone that animates. Returns what was played: {node, frames, ms, elapsed, end()}.
function withPhone(run) {
  return withDom(async () => {
    const before = ["innerWidth", "getComputedStyle", "matchMedia"].map((name) => [name, globalThis[name]]);
    const played = [];
    const animate = (node) => Object.assign(node, { getAnimations: () => played.filter((item) => item.node === node && !item.over), animate(frames, { duration }) {
      let end;
      const item = { node, frames, ms: duration, over: false, finished: new Promise((resolve) => { end = resolve; }) };
      item.end = item.cancel = () => { item.over = true; end(); return item.finished; };
      played.push(item);
      return item;
    } });
    Object.assign(globalThis, {
      innerWidth: 390, matchMedia: () => ({ matches: false }),
      getComputedStyle: (node) => ({ transform: node.stands ?? "none", getPropertyValue: () => "" }),
    });
    try {
      await run({ played, animate });
    } finally {
      for (const [name, value] of before) {
        if (value === undefined) delete globalThis[name];
        else globalThis[name] = value;
      }
    }
  });
}

function setup({ animate }, { canLeave = false } = {}) {
  const host = { listeners: {}, addEventListener(type, run) { (this.listeners[type] ??= []).push(run); } };
  const main = animate({ style: {} });
  const swipes = new Swipes(host, { canLeave: () => canLeave, leave() {}, main: () => main, tap() {}, acted() {}, push: () => () => {} });
  const rowOf = (run = mock.fn()) => {
    const row = document.createElement("li");
    row.append(animate(document.createElement("a")));
    Object.defineProperty(row, "firstElementChild", { get: () => row.children[0] });
    row.prepend = (node) => row.insertBefore(node, row.children[0]);
    Object.assign(row, { nodeType: 1, matches: () => false, scrollWidth: 0, clientWidth: 0, run });
    row.content = row.children[0];
    return swipeable(row, { left: { label: "Pause", icon: "pause", run }, right: { label: "Check", icon: "recalculate", run } });
  };
  // Moves a finger over the places `xs`, one each 16 ms, and lets go (or not).
  const push = (row, xs, { up = true, rest = 0 } = {}) => {
    const send = (type, x, time) => {
      const event = { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: x, clientY: 300, timeStamp: time, composedPath: () => [...(row ? [row] : []), host] };
      for (const run of host.listeners[type] ?? []) run(event);
    };
    send("pointerdown", xs[0], 0);
    const seen = xs.slice(1).map((x, index) => {
      send("pointermove", x, (index + 1) * 16);
      return at((row ? row.content : main).style.transform);
    });
    if (up) send("pointerup", xs.at(-1), xs.length * 16 + rest);
    return seen;
  };
  return { swipes, rowOf, push, main };
}

test("the row begins to move where it stands and then goes as far as the finger", async () => {
  await withPhone(async (phone) => {
    const { rowOf, push } = setup(phone);
    assert.deepEqual(push(rowOf(), [300, 292, 280, 270, 250, 200], { up: false }), [0, 0, -10, -30, -80]);
  });
  await withPhone(async (phone) => { // a page as well
    const { push } = setup(phone, { canLeave: true });
    assert.deepEqual(push(null, [60, 80, 90, 140], { up: false }), [0, 10, 60]);
  });
});

test("let go it glides back from where it is; the action begins at once, the page is drawn when the row is back", async () => {
  await withPhone(async (phone) => {
    const { swipes, rowOf, push } = setup(phone);
    const order = [];
    const row = rowOf(() => { order.push("run"); swipes.whenFree(() => order.push("first")); swipes.whenFree(() => order.push("draw")); });
    const seen = push(row, [300, 280, 220, 160], { rest: 200 });
    const back = phone.played.find((item) => item.node === row.content);
    assert.equal(at(back.frames[0].transform), seen.at(-1));
    assert.equal(at(back.frames.at(-1).transform), 0);
    assert.deepEqual([order, swipes.held, row.children.length], [["run"], true, 2]);
    await back.end();
    assert.deepEqual([order, swipes.held, row.children.length], [["run", "draw"], false, 1]); // once, the latest
    swipes.whenFree(() => order.push("now"));
    assert.equal(order.at(-1), "now");
  });
});

test("another row under the finger holds the drawing of the first one", async () => {
  await withPhone(async (phone) => {
    const { swipes, rowOf, push } = setup(phone);
    const draw = mock.fn();
    const [one, two] = [rowOf(() => swipes.whenFree(draw)), rowOf()];
    push(one, [300, 280, 160]);
    push(two, [300, 280, 250], { up: false });
    await phone.played.find((item) => item.node === one.content).end();
    assert.equal(draw.mock.callCount(), 0);
    swipes.end(); // and a panel that is taken away draws nothing any more
    assert.deepEqual([draw.mock.callCount(), swipes.held], [0, false]);
  });
});

test("a row caught on its way back goes on from there, to either side", async () => {
  await withPhone(async (phone) => {
    const { rowOf, push } = setup(phone);
    const row = rowOf();
    push(row, [300, 280, 220]);
    row.content.stands = "matrix(0.99, 0, 0, 0.99, -40, 0)";
    assert.deepEqual(push(row, [300, 280, 270, 220], { up: false }), [-40, -50, -100]);
    const other = rowOf();
    push(other, [300, 280, 220]);
    other.content.stands = "matrix(1, 0, 0, 1, -40, 0)";
    const seen = push(other, [100, 120, 132, 144, 168, 200], { up: false });
    assert.deepEqual([seen[0], seen.at(-1)], [-40, 80]);
    assert.ok(seen.every((x, index) => !index || x > seen[index - 1]), String(seen));
  });
});

test("a finger that has only just come down keeps what it is on; its tap comes first", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await withPhone(async (phone) => {
    const { swipes, rowOf, push } = setup(phone);
    const draw = mock.fn();
    push(rowOf(), [300], { up: false });
    swipes.whenFree(draw);
    assert.deepEqual([swipes.held, swipes.busy, draw.mock.callCount()], [false, true, 0]);
    push(rowOf(), [300]); // and up again: a tap
    assert.equal(draw.mock.callCount(), 0);
    t.mock.timers.tick(50);
    assert.equal(draw.mock.callCount(), 1);
  });
});

test("the end of a push that got lost blocks nothing: the next finger ends it", async () => {
  await withPhone(async (phone) => {
    const { swipes, rowOf, push } = setup(phone);
    const [one, two, draw] = [rowOf(), rowOf(), mock.fn()];
    push(one, [300, 280, 150], { up: false });
    swipes.whenFree(draw);
    push(two, [300, 280, 150]);
    assert.deepEqual([one.run.mock.callCount(), two.run.mock.callCount()], [0, 1]); // nobody let the first one go
    for (const item of phone.played) await item.end();
    assert.deepEqual([draw.mock.callCount(), swipes.held, one.children.length], [1, false, 1]);
  });
});

test("a page that changes meanwhile does not wait, and nothing is drawn twice", async () => {
  await withPhone(async (phone) => {
    const { swipes, rowOf, push } = setup(phone);
    const draw = mock.fn();
    push(rowOf(() => swipes.whenFree(draw)), [300, 280, 160]);
    swipes.hand();
    assert.equal(swipes.held, false);
    for (const item of phone.played) await item.end();
    assert.equal(draw.mock.callCount(), 0);
  });
});

test("what a new drawing moves down or up on Today slides there, a row only as far as its list does not", async () => {
  await withPhone(async (phone) => {
    const block = (name, top, children = []) => Object.assign(phone.animate({}), {
      classList: [name], tagName: "DIV", children, matches: (selector) => selector === `.${name}`, getBoundingClientRect: () => ({ top }),
      querySelector: () => (name.startsWith("row") ? { dataset: { focusKey: name } } : null),
    });
    const page = (blocks) => ({ getBoundingClientRect: () => ({ top: 50 }), querySelectorAll: () => blocks });
    const was = placesIn(page([block("arc", 68), block("lines", 500, [block("row-a", 500), block("row-b", 560)])]));
    glide(page([block("arc", 68), block("lines", 526, [block("row-a", 526), block("row-b", 570), block("row-new", 620)]), block("checked", 700)]), was);
    assert.deepEqual(phone.played.map(({ node, frames }) => [node.classList[0], frames[0].transform]),
      [["lines", "translateY(-26px)"], ["row-b", "translateY(16px)"]]);
  });
});
