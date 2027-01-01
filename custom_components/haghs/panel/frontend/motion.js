// HAGHS panel, how it feels (v2.7): the few things every movement needs. Nothing moves where the device asks for less
// motion, nor where a browser cannot animate; everything is then drawn in its final state at once.
import { MS, countAt, counting } from "./feel-model.js";

export const EASE = "cubic-bezier(.2, .8, .2, 1)";
// For what moves by itself, without a finger or a tap before it: it starts as softly as it stops.
export const SOFT = "cubic-bezier(.45, 0, .2, 1)";
// A spring that swings over once, for the browsers that know `linear()`.
const POINTS = Array.from({ length: 31 }, (_, index) => {
  const t = index / 30;
  return index === 30 ? 1 : Number((1 - Math.exp(-7.2 * t) * (Math.cos(10.9 * t) + 0.66 * Math.sin(10.9 * t))).toFixed(4));
});
export const SPRING = globalThis.CSS?.supports?.("transition-timing-function", "linear(0, 1)")
  ? `linear(${POINTS.join(", ")})` : "cubic-bezier(.3, 1.4, .5, 1)";

export function still() {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches !== false;
}

// Plays `frames` on a node, `elapsed` ms after they began (a page drawn anew goes on where the old one was). Returns the
// animation, or null where nothing moves.
export function play(node, frames, ms, { easing = EASE, delay = 0, fill = "backwards", elapsed = 0 } = {}) {
  if (typeof node?.animate !== "function" || still()) return null;
  const animation = node.animate(frames, { duration: ms, easing, delay, fill });
  if (elapsed > 0) animation.currentTime = elapsed;
  return animation;
}

// Where a node stands right now, also in the middle of a movement: {x, size}.
export function standing(node) {
  const matrix = /^matrix\(([^)]+)\)/.exec(getComputedStyle(node).transform ?? "");
  const [size, , , , x] = matrix ? matrix[1].split(",").map(Number) : [1, 0, 0, 1, 0];
  return { x, size };
}

// Calls `done` once, when the animation ended or was cancelled, at once without one.
export function whenOver(animation, done) {
  if (!animation) done();
  else animation.finished.then(done, done);
}

// Opens or closes a part of the page in place. A closed one is hidden at once for everybody who does not see it move.
export function fold(node, open, ms = MS.open) {
  node.hidden = false;
  const height = typeof node.animate === "function" ? node.getBoundingClientRect().height : 0;
  const frames = [{ height: "0px", opacity: 0, overflow: "hidden" }, { height: `${height}px`, opacity: 1, overflow: "hidden" }];
  if (open) {
    node.inert = false;
    play(node, frames, ms);
    return;
  }
  node.inert = true;
  const closing = height ? play(node, frames.reverse(), ms) : null;
  whenOver(closing, () => {
    if (node.inert) node.hidden = true; // not opened again meanwhile
  });
}

// Shows a score on its way: `draw(value)` for every picture until it is there. A node drawn in its place goes on from
// the same `move` ({from, to, at}).
export function follow(node, move, draw) {
  const frame = globalThis.requestAnimationFrame;
  if (typeof frame !== "function" || still() || !counting(move, Date.now())) {
    draw(move.to);
    return;
  }
  draw(countAt(move, Date.now()));
  let drawn = false;
  const next = () => {
    if (node.isConnected) drawn = true;
    else if (drawn) return;
    draw(countAt(move, Date.now()));
    if (counting(move, Date.now())) frame(next);
  };
  frame(next);
}

// A short tap of the phone, the way Home Assistant's own pages ask for it: the app listens for this event, a browser
// vibrates where it can. Off when the user switched vibration off in their profile.
export function haptic(hass, type) {
  if (!hass || hass.vibrate === false || typeof globalThis.window?.dispatchEvent !== "function") return;
  globalThis.window.dispatchEvent(new CustomEvent("haptic", { detail: type }));
}
