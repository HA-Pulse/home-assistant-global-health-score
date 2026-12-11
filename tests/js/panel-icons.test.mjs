// node --test: the panel's own icons. The zombie icon replaces the ghost (tabs, "What helps most"), and the icon set
// `haghs` (iconset.js, loaded by Home Assistant on every frontend page) gives the sidebar the HAGHS logo and does
// nothing else.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

import * as dom from "../../custom_components/haghs/panel/frontend/dom.js";
import { PAGES } from "../../custom_components/haghs/panel/frontend/router.js";
import { FakeNode } from "./settings-support.mjs";

const FRONTEND = new URL("../../custom_components/haghs/panel/frontend/", import.meta.url);
// Read when a test needs it, so a missing module fails that test, not the whole file.
const iconsetSource = () => readFileSync(new URL("iconset.js", FRONTEND), "utf8");
const { FILLED, ICONS, icon } = dom;

// Runs iconset.js the way a page would, in a context that holds only `window` (no document, fetch or timers: any
// use of them throws). Returns the window and every property the module set on it.
function runIconset(window = {}) {
  const written = [];
  const recording = new Proxy(window, {
    set(target, key, value) {
      written.push(key);
      target[key] = value;
      return true;
    },
  });
  const context = vm.createContext({ window: recording });
  new vm.Script(iconsetSource(), { filename: "iconset.js" }).runInContext(context);
  return { window, written, globals: Object.keys(context) };
}

// The corner points of each subpath (absolute M/L/H/V/A end points), for the winding of a one-path icon. Only for
// paths written with absolute commands, as the logo is; a relative command throws (a limit of this helper).
function subpaths(d) {
  const shapes = [];
  let points;
  let x = 0;
  let y = 0;
  for (const [, command, args] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const numbers = (args.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === "M") { points = []; shapes.push(points); [x, y] = numbers; }
    else if (command === "L") [x, y] = numbers;
    else if (command === "H") [x] = numbers;
    else if (command === "V") [y] = numbers;
    else if (command === "A") [x, y] = numbers.slice(5);
    else if (command === "z") continue;
    else throw new Error(`relative or unknown command ${command}`);
    points.push([x, y]);
  }
  return shapes;
}

const area = (points) =>
  points.reduce((sum, [x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return sum + x * ny - nx * y;
  }, 0) / 2;

test("the zombie icon replaces the ghost: the zombies tab and its help row use it", () => {
  assert.equal("ghost" in ICONS, false);
  assert.equal(PAGES.find((page) => page.id === "zombies").icon, "zombie");
  const overview = readFileSync(new URL("pages/overview.js", FRONTEND), "utf8");
  assert.match(overview, /zombies: "zombie"/);
  for (const name of Object.keys(ICONS)) assert.doesNotMatch(name, /ghost/);
});

test("the zombie icon is filled and draws its eyes, stitches and teeth as holes (even-odd)", () => {
  assert.ok(FILLED.has("zombie"));
  assert.deepEqual([...(dom.EVENODD ?? [])], ["zombie"]);
  const svg = icon("zombie");
  assert.ok(svg instanceof FakeNode);
  assert.equal(svg.getAttribute("fill"), "currentColor");
  assert.equal(svg.getAttribute("stroke"), null);
  const [path] = svg.children;
  assert.equal(path.getAttribute("fill-rule"), "evenodd");
  assert.equal(path.getAttribute("d"), ICONS.zombie);
  // head, three stitches, drooping lid, round eye, teeth
  assert.equal(ICONS.zombie.match(/M/gi).length, 7);
});

test("every other icon keeps the nonzero rule it was drawn for", () => {
  for (const name of Object.keys(ICONS).filter((key) => key !== "zombie")) {
    const [path] = icon(name).children;
    assert.equal(path.getAttribute("fill-rule"), null, name);
  }
});

test("the icon set only registers `haghs` in window.customIcons and touches nothing else", () => {
  const { window, written, globals } = runIconset();
  assert.deepEqual(written, ["customIcons"]);
  assert.deepEqual(Object.keys(window), ["customIcons"]);
  assert.deepEqual(Object.keys(window.customIcons), ["haghs"]);
  assert.deepEqual(globals, ["window"]);
  for (const word of ["document", "fetch", "addEventListener", "setTimeout", "setInterval", "import ", "export "]) {
    assert.equal(iconsetSource().includes(word), false, word);
  }
});

test("icon sets of other integrations stay as they are", () => {
  const hacs = { getIcon: async () => ({ path: "M0 0" }) };
  const { window, written } = runIconset({ customIcons: { hacs } });
  assert.deepEqual(written, ["customIcons"]);
  assert.equal(window.customIcons.hacs, hacs);
  assert.deepEqual(Object.keys(window.customIcons), ["hacs", "haghs"]);
});

test("haghs:logo is one path; unknown names get an empty icon, never an error", async () => {
  const { haghs } = runIconset().window.customIcons;
  // The module runs in its own realm: compare plain copies.
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const logo = plain(await haghs.getIcon("logo"));
  assert.deepEqual(Object.keys(logo), ["path"]);
  assert.match(logo.path, /^M[\d.]+ [\d.]+A/);
  assert.deepEqual(plain(await haghs.getIcon("nope")), { path: "" });
  assert.deepEqual(plain(await haghs.getIcon("toString")), { path: "" });
  assert.equal(iconsetSource().includes("Object.hasOwn"), false, "works in webviews without Object.hasOwn");
  assert.deepEqual(plain(await haghs.getIconList()), [{ name: "logo", keywords: ["haghs", "health"] }]);
});

test("the logo's ECG line is a hole under Home Assistant's nonzero rule (wound against the squircle)", async () => {
  const { path } = await runIconset().window.customIcons.haghs.getIcon("logo");
  const [squircle, line, ...rest] = subpaths(path);
  assert.deepEqual(rest, []);
  assert.ok(Math.abs(area(squircle)) > 300, "the squircle spans the icon");
  assert.ok(Math.sign(area(squircle)) !== Math.sign(area(line)), "the line winds the other way");
  for (const [x, y] of [...squircle, ...line]) {
    assert.ok(x >= 2 && x <= 22 && y >= 2 && y <= 22, `${x} ${y} inside 2..22`);
  }
});
