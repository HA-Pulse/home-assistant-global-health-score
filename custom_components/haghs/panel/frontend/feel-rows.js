// HAGHS panel, how it feels (v2.7): what happens inside a page between two drawings of it. A row that is done gets its
// tick, its points travel to the score and it folds away; one that comes back opens again; a part that is opened or
// closed does so in place. Works for every list of the panel: a row is known by its `data-key`, its entity or the focus
// key of its control. The page is always drawn in its final state first, these are only the pictures of the way there.
import { el, svgEl } from "./dom.js";
import { placesIn } from "./feel-glide.js";
import { MS, changes } from "./feel-model.js";
import { EASE, SPRING, play, still, whenOver } from "./motion.js";

const ROWS = ".lines > li, .lrow, .zrow, .xrow, .lead, .checkup, .group";
// The history has its own order of things: another range is another list.
const NOT_HERE = ".moves, .still, .feel-gone";
const POINTS = ".cost, .acts";
const TOGGLES = ".ghead[aria-expanded], .quiet[aria-expanded], .line[aria-expanded]";
const SHEET = ".view-panel:not([hidden])";

function keyOf(node) {
  if (node.matches(".group")) return node.querySelector(".ghead")?.dataset.focusKey ?? null;
  return node.dataset.key ?? node.dataset.entityId ?? node.querySelector("[data-focus-key]")?.dataset.focusKey ?? null;
}

function rowsOf(main) {
  const nodes = [...main.querySelectorAll(ROWS)].map((node) => (node.matches(".xrow") ? node.closest("li") ?? node : node));
  return [...new Set(nodes)].filter((node) => !node.closest(NOT_HERE) && keyOf(node) !== null);
}

// The group a row lies in, by its key; null for a group itself and for a row outside of one.
function groupOf(node) {
  const group = node.parentElement?.closest(".group");
  return group ? keyOf(group) : null;
}

// The how-manieth parent of its kind a row stands in, to find the same list in the next drawing.
function homeOf(main, node) {
  const parent = node.parentElement;
  const group = groupOf(node);
  const at = [...parent.children].indexOf(node);
  if (group !== null) return { at };
  const name = parent.className.split(" ").filter(Boolean).map((part) => `.${CSS.escape(part)}`).join("");
  const kind = `${parent.tagName.toLowerCase()}${name}`;
  return { kind, nth: [...main.querySelectorAll(kind)].indexOf(parent), at };
}

export class RowMoves {
  constructor(root) {
    this._root = root;
    this._running = new Map(); // name -> {start, ms, draw(elapsed)}: a drawing in between goes on with it
    this._flying = new Set();
  }

  end() {
    this._running.clear();
    for (const node of this._flying) node.remove();
    this._flying.clear();
  }

  // The rows and the opened parts as they are drawn now. `rev`: the result they show.
  take(main, rev) {
    if (still() || typeof main?.animate !== "function") return null;
    const rows = rowsOf(main);
    const keys = rows.map(keyOf);
    return {
      rev,
      rows: rows.map((node, index) => ({
        key: keys[index], node, group: groupOf(node), height: node.getBoundingClientRect().height, home: homeOf(main, node),
        before: keys[index - 1] ?? null, after: keys[index + 1] ?? null,
      })),
      parts: new Map([...main.querySelectorAll(TOGGLES)].map((toggle) => {
        const part = partOf(toggle);
        return [toggle.dataset.focusKey, {
          open: toggle.getAttribute("aria-expanded"), height: part.getBoundingClientRect().height, nodes: [...part.children].slice(1),
        }];
      })),
      sheet: main.querySelector(SHEET) !== null,
      places: placesIn(main),
    };
  }

  // Plays what changed since `was`. `now`: {rev, complete, delay (a page still closes), rise (the points the score
  // gained)}. Returns {done, lands}: whether rows were done, and in how many ms their points reach the score.
  run(main, was, { rev, complete, delay = 0, rise = 0 }) {
    this._again();
    if (!was || still()) return { done: false, lands: 0 };
    const moved = this._parts(main, was);
    if (!was.sheet) sheetOpens(main.querySelector(SHEET));
    // A group that is gone or new counts as one row, with all that lies in it.
    const now = rowsOf(main).filter((node) => !moved.some((part) => part.contains(node)));
    const nowKeys = new Set(now.map(keyOf));
    const wasKeys = new Set(was.rows.map((row) => row.key));
    const outside = was.rows.filter((row) => !moved.names.has(row.key) && (row.group === null || nowKeys.has(row.group)));
    const inside = now.filter((node) => groupOf(node) === null || wasKeys.has(groupOf(node)));
    const fresh = was.rev !== rev;
    const { gone, come } = changes(outside.map((row) => row.key), inside.map(keyOf), fresh);
    for (const key of come) this._start(`come:${key}`, MS.arrive, (elapsed) => arrive(main, key, elapsed));
    const left = outside.filter((row) => gone.includes(row.key));
    // Something else that costs points came at the same time: the old row may only have changed into it.
    const instead = inside.some((node) => !wasKeys.has(keyOf(node)) && node.querySelector(POINTS));
    const done = left.length > 0 && complete && fresh && !instead;
    let lands = 0;
    for (const row of left) {
      const ticked = done && !row.node.matches(".checkup") && !row.node.parentElement?.querySelector(".btn.more");
      if (ticked) row.node.querySelector(POINTS)?.replaceWith(tick());
      const hold = delay + (ticked ? MS.tick : 0);
      this._start(`gone:${row.key}`, hold + MS.fold, (elapsed) => leave(main, row, hold, elapsed));
      if (ticked && rise > 0 && !lands) lands = this._fly(main, row.node.querySelector(".feel-tick"), rise, delay);
    }
    return { done, lands };
  }

  _start(name, ms, draw) {
    this._running.set(name, { start: performance.now(), ms, draw });
    draw(0);
  }

  // The page was drawn anew while something still moved.
  _again() {
    for (const [name, move] of this._running) {
      const elapsed = performance.now() - move.start;
      if (elapsed >= move.ms) this._running.delete(name);
      else move.draw(elapsed);
    }
  }

  // The gained points go from the row to the score, where it is on the screen. Returns when they land.
  _fly(main, from, rise, delay) {
    const score = main.querySelector(".arc .n");
    const [a, b] = [from, score].map((node) => node?.getBoundingClientRect());
    if (!a?.width || !b?.width || a.top > globalThis.innerHeight || b.bottom < 0) return 0;
    const node = el("b", "feel-fly", `+${rise}`);
    node.setAttribute("aria-hidden", "true");
    this._root.append(node);
    this._flying.add(node);
    const [x, y] = [b.left + b.width / 2 - 10, b.top + b.height / 2 - 10];
    whenOver(play(node, [
      { transform: `translate(${a.left}px, ${a.top}px) scale(.8)`, opacity: 0 },
      { transform: `translate(${a.left - 6}px, ${a.top - 16}px) scale(1.25)`, opacity: 1, offset: 0.25 },
      { transform: `translate(${x}px, ${y}px) scale(.8)`, opacity: 0.2 },
    ], MS.fly, { easing: "cubic-bezier(.5, 0, .3, 1)", delay, fill: "both" }), () => {
      this._flying.delete(node);
      node.remove();
    });
    return delay + MS.fly - 60;
  }

  // Parts somebody just opened or closed. Returns the parts, with the names of the rows that belong to them.
  _parts(main, was) {
    const moved = [];
    moved.names = new Set();
    for (const toggle of main.querySelectorAll(TOGGLES)) {
      const old = was.parts.get(toggle.dataset.focusKey);
      if (!old || old.open === toggle.getAttribute("aria-expanded")) continue;
      moved.push(partOf(toggle));
      for (const row of was.rows) if (old.nodes.some((node) => node.contains(row.node))) moved.names.add(row.key);
      this._start(`part:${toggle.dataset.focusKey}`, MS.open, (elapsed) => stretch(main, toggle.dataset.focusKey, old, elapsed));
    }
    return moved;
  }
}

function partOf(toggle) {
  return toggle.closest(".group, .facts, li") ?? toggle.parentElement;
}

function stretch(main, name, old, elapsed) {
  const toggle = [...main.querySelectorAll(TOGGLES)].find((node) => node.dataset.focusKey === name);
  if (!toggle) return;
  const part = partOf(toggle);
  const height = part.getBoundingClientRect().height;
  if (Math.abs(height - old.height) < 4) return;
  const closing = height < old.height && part.matches(".group");
  // What is closed still shows while the part gets smaller.
  const rest = closing ? old.nodes : [];
  for (const node of rest) {
    node.classList.add("feel-gone");
    node.inert = true;
    node.setAttribute("aria-hidden", "true");
  }
  part.append(...rest);
  const animation = play(part, [{ height: `${old.height}px`, overflow: "hidden" }, { height: `${height}px`, overflow: "hidden" }],
    MS.open, { elapsed });
  whenOver(animation, () => {
    if (part.isConnected) for (const node of rest) node.remove();
  });
  play(toggle.querySelector("svg"), closing ? [{ transform: "rotate(180deg)" }, { transform: "none" }]
    : [{ transform: "none" }, { transform: "rotate(180deg)" }], MS.open, { elapsed, easing: SPRING });
}

// Where a row that is gone stood: behind the row before it, else before the one after it, else at its old number.
function putBack(main, row) {
  const rows = new Map(rowsOf(main).map((node) => [keyOf(node), node]));
  const home = row.group === null ? main.querySelectorAll(row.home.kind)[row.home.nth] : rows.get(row.group);
  const [before, after] = [rows.get(row.before), rows.get(row.after)];
  if (before && before.parentElement === home) before.after(row.node);
  else if (after && after.parentElement === home) after.before(row.node);
  else if (home) home.insertBefore(row.node, home.children[row.home.at] ?? null);
  return Boolean(home);
}

function leave(main, row, hold, elapsed) {
  const { node, height } = row;
  if (!putBack(main, row)) return;
  node.classList.add("feel-gone");
  node.inert = true;
  node.setAttribute("aria-hidden", "true");
  node.style.minHeight = "0";
  const gap = Number.parseFloat(getComputedStyle(node.parentElement).rowGap) || 0;
  const full = { height: `${height}px`, opacity: 1 };
  whenOver(play(node, [
    full, { ...full, offset: hold / (hold + MS.fold), easing: EASE },
    { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: `${-gap}px` },
  ], hold + MS.fold, { easing: "linear", fill: "both", elapsed }), () => node.remove());
}

function arrive(main, key, elapsed) {
  const node = rowsOf(main).find((row) => keyOf(row) === key);
  if (!node) return;
  const height = node.getBoundingClientRect().height;
  play(node, [
    { height: "0px", opacity: 0, overflow: "hidden", transform: "translateX(-28px)" },
    { height: `${height}px`, opacity: 1, overflow: "hidden", transform: "none" },
  ], MS.arrive, { elapsed });
}

// On a phone the choices come up from below, else they open under their button.
function sheetOpens(sheet) {
  if (!sheet) return;
  if (getComputedStyle(sheet).position === "fixed") play(sheet, [{ transform: "translateY(100%)" }, { transform: "none" }], MS.arrive);
  else play(sheet, [{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], MS.open);
}

// The tick of something that is done. `delay`: when it draws itself, for several one after the other; null: it stands
// there already.
export function tick(delay = 0) {
  const box = el("span", "feel-tick");
  const mark = svgEl("svg", {
    viewBox: "0 0 24 24", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": "2.6",
    "stroke-linecap": "round", "stroke-linejoin": "round",
  });
  const line = svgEl("path", { d: "M5.5 12.5l4.2 4.2 8.8-9.2" });
  mark.append(line);
  box.append(mark);
  if (delay === null) return box;
  play(line, [{ strokeDashoffset: "20" }, { strokeDashoffset: "0" }], MS.tick, { easing: EASE, delay });
  play(box, [{ transform: "scale(.6)" }, { transform: "none" }], MS.fold, { easing: SPRING, delay });
  return box;
}
