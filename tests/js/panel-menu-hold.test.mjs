// node --test: a ⋯ menu stays open while new data arrives (v2.6.1). A new drawing replaces the rows and so closes their
// menu; before, every calculation closed it under the finger.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { loadPanel } from "./panel-shell-fixtures.mjs";

const { Panel } = await loadPanel("menu-hold");

function panel() {
  const shell = Object.create(Panel.prototype);
  shell.menu = null;
  shell.asked = [];
  Object.assign(shell, {
    _root: { querySelector: (selector) => (shell.asked.push(selector), shell.menu) },
    _menuTimer: null, _menuSince: null, _update: mock.fn(),
  });
  return shell;
}
const drawn = (shell) => shell._update.mock.calls.map((call) => call.arguments);

test("new data draws at once without a menu, and once after an open one is closed", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const shell = panel();
    shell._dataUpdate();
    shell._dataUpdate(true);
    assert.deepEqual(drawn(shell), [[false], [true]]);
    assert.equal(shell.asked[0], '[aria-haspopup="menu"][aria-expanded="true"]');

    shell._update.mock.resetCalls();
    shell.menu = {};
    shell._dataUpdate(true);
    shell._dataUpdate();
    mock.timers.tick(3_000);
    assert.deepEqual(drawn(shell), [], "the menu is open: the rows stay");
    shell.menu = null;
    mock.timers.tick(250);
    assert.deepEqual(drawn(shell), [[true]], "closed: one drawing catches up");
    mock.timers.tick(20_000);
    assert.equal(drawn(shell).length, 1);
  } finally {
    mock.timers.reset();
  }
});

test("a menu left open holds new data for ten seconds at most", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    const shell = panel();
    shell.menu = {};
    shell._dataUpdate(true);
    mock.timers.tick(9_900);
    assert.deepEqual(drawn(shell), []);
    mock.timers.tick(600);
    assert.deepEqual(drawn(shell), [[true]]);
  } finally {
    mock.timers.reset();
  }
});
