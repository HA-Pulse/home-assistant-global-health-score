// HAGHS panel, how the history feels (v2.8): the chart follows a finger and says what the score was there, and the line
// moves from one range to the next. At rest the chart looks as history.js draws it.
import { el, svgEl } from "./dom.js";
import { MS } from "./feel-model.js";
import { follow, haptic } from "./motion.js";

const STEPS = 120;
const START = 8; // a finger that moves less than this taps

// The heights of the line at equal distances, to move from one line to another of a different range.
export function heights(chart) {
  return Array.from({ length: STEPS + 1 }, (_, index) => chart.readAt(chart.left + ((chart.right - chart.left) * index) / STEPS).y);
}

export function lineOf(chart, ys) {
  const step = (chart.right - chart.left) / STEPS;
  return ys.map((y, index) => `${index ? "L" : "M"}${(chart.left + step * index).toFixed(1)} ${y.toFixed(1)}`).join("");
}

// `kept`: the state of the page; its `line` is the line as it shows right now, also half way.
export function moveLine(path, chart, kept) {
  const to = heights(chart);
  const from = kept.line;
  kept.line = to;
  if (!from || from.every((y, index) => Math.abs(y - to[index]) < 0.5)) return;
  follow(path, { from: 0, to: 1, at: Date.now(), ms: MS.grow }, (part) => {
    kept.line = part === 1 ? to : from.map((y, index) => y + (to[index] - y) * part);
    path.setAttribute("d", part === 1 ? chart.path : lineOf(chart, kept.line));
  });
}

// `find(point)`: the entry of the list a point belongs to, or null.
export function followFinger(box, svg, chart, ctx, find) {
  const mark = svgEl("g", { class: "at", "aria-hidden": "true" });
  const [line, dot] = [svgEl("line", { y1: chart.top, y2: chart.bottom }), svgEl("circle", { r: 5.5 })];
  mark.append(line, dot);
  const note = el("div", "at-note");
  note.setAttribute("aria-hidden", "true"); // the points and the list say the same to a screen reader
  let touch = null;
  let entry = null;
  let blocked = -1_000;

  const light = (next) => {
    if (next === entry) return;
    entry?.classList.remove("hl");
    next?.classList.add("hl");
    entry = next;
    if (next) haptic(ctx.hass, "selection");
  };
  const show = (event) => {
    const area = svg.getBoundingClientRect();
    const at = chart.readAt(((event.clientX - area.left) / area.width) * chart.width);
    for (const [name, value] of [["x1", at.x], ["x2", at.x]]) line.setAttribute(name, value);
    dot.setAttribute("cx", at.x);
    dot.setAttribute("cy", at.y);
    light(at.point ? find(at.point) : null);
    const said = at.point?.target === "move" ? entry?.querySelector(".says")?.textContent : null;
    note.replaceChildren(el("b", null, ctx.t("panel_history_score", { score: Math.round(at.value) })), el("span", null, at.when),
      ...(said ? [el("span", "what", said)] : []));
    const half = note.offsetWidth / 2;
    const x = (at.x / chart.width) * area.width;
    note.style.left = `${Math.min(Math.max(x, half), area.width - half)}px`;
  };
  const end = () => {
    if (touch?.on) {
      blocked = performance.now();
      mark.remove();
      note.remove();
      light(null);
    }
    touch = null;
  };
  svg.addEventListener("pointerdown", (event) => {
    if (event.isPrimary && !event.button) touch = { id: event.pointerId, x: event.clientX, y: event.clientY, on: false };
  });
  svg.addEventListener("pointermove", (event) => {
    if (touch?.id !== event.pointerId) return;
    if (event.buttons === 0) { // let go outside of the chart before the way began: a mouse only hovers here
      end();
      return;
    }
    if (!touch.on) {
      if (Math.abs(event.clientX - touch.x) < START) return;
      touch.on = true;
      svg.setPointerCapture?.(event.pointerId);
      svg.append(mark);
      box.append(note);
    }
    show(event);
  });
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  // The end of the way is no tap on the point under the finger.
  svg.addEventListener("click", (event) => {
    if (performance.now() - blocked > 80) return;
    event.stopPropagation();
    event.preventDefault();
  }, true);
}
