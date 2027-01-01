// HAGHS panel, how it feels (v2.7): the rules behind the movements, without any drawing, so `node --test` covers them.
// How long something moves, where a page grows from, what a finger means and which rows of a list came or went.

// Movements stay at 0.3 s or below and never hold up a tap. Only what nobody waits for may take longer: the points on
// their way, the counting score and the last few pixels of a pushed row (`settle`).
export const MS = Object.freeze({
  grow: 300, shrink: 270, slide: 220, side: 240, tick: 220, fold: 260, arrive: 280, open: 220, fly: 520, count: 650,
});

// The score on its way from one value to the next: fast first, then settling.
export function countAt({ from, to, at, ms = MS.count }, now) {
  const part = Math.min(1, Math.max(0, (now - at) / ms));
  return from + (to - from) * (1 - (1 - part) ** 3);
}

export function counting(move, now) {
  return Boolean(move) && now < move.at + (move.ms ?? MS.count);
}

// Keeps the way of a score in `kept` ({score, move}) from one drawing to the next and returns it, null when it stands
// still. A score that changes again on its way goes on from where it is.
export function nextCount(kept, score, now) {
  if (typeof kept.score === "number" && kept.score !== score) {
    kept.move = { from: counting(kept.move, now) ? Math.round(countAt(kept.move, now)) : kept.score, to: score, at: now };
  }
  kept.score = score;
  return counting(kept.move, now) ? kept.move : null;
}

// --- Pages -----------------------------------------------------------------------------------------------------------

const TRAIL = 6;

// What a change of the page is, and the trail of the pages one came through (oldest first; `step` never changes the
// given one). `tap`: what was tapped just before, {key, tab} or null; `parent`: the page above `from`.
// - tab: another tab was tapped. The trail starts anew.
// - back: the page one came from shows again (Back, the browser's, a finger or a link), or the one above.
// - grow: a page opens out of what was tapped.
// - plain: anything else (an address, another card).
export function step(trail, { from, to, parent = null, tap = null }) {
  if (tap?.tab) return { kind: "tab", origin: null, trail: [] };
  const last = trail.at(-1);
  if (last && last.from === to && last.to === from) return { kind: "back", origin: last, trail: trail.slice(0, -1) };
  if (parent === to) return { kind: "back", origin: null, trail: [] };
  if (!tap) return { kind: "plain", origin: null, trail: [] };
  const origin = { from, to, key: tap.key ?? null };
  return { kind: "grow", origin, trail: [...trail, origin].slice(-TRAIL) };
}

// A clip that shows `rect` of a box at `box` (both on the screen); a side outside of the box is negative.
export function insetOf(rect, box, radius = 0) {
  const px = (value) => `${Math.round(value * 10) / 10}px`;
  return `inset(${px(rect.top - box.top)} ${px(box.right - rect.right)} ${px(box.bottom - rect.bottom)} `
    + `${px(rect.left - box.left)} round ${px(radius)})`;
}

// Whether anything of `rect` lies in `area`: a page grows only out of something one sees.
export function visible(rect, area) {
  return Boolean(rect) && rect.width > 0 && rect.height > 0 && rect.bottom > area.top && rect.top < area.bottom
    && rect.right > area.left && rect.left < area.right;
}

// A device that drew fewer than 24 pictures a second gets the light movements from then on.
export function tooSlow(frames, ms) {
  return ms >= 150 && frames / ms < 24 / 1000;
}

// --- The finger ------------------------------------------------------------------------------------------------------

// The edges belong to the phone: its own Back gesture starts there.
export const EDGE = 32;
const START = 12;
const FAR = 110;

export function atEdge(x, width) {
  return x < EDGE || x > width - EDGE;
}

// What a finger does, from the way it went: null (too early to say), "left", "right" or "none" (it scrolls, or nothing is
// there in that direction).
export function direction(dx, dy, { left = false, right = false }) {
  const [wide, high] = [Math.abs(dx), Math.abs(dy)];
  if (high > START && high >= wide) return "none";
  if (wide <= START || wide < high * 1.6) return null;
  const way = dx < 0 ? "left" : "right";
  return (way === "left" ? left : right) ? way : "none";
}

// Far enough, or a quick flick that went some way.
export function lets(dx, ms) {
  const wide = Math.abs(dx);
  return wide >= FAR || (wide > 44 && ms > 0 && wide / ms > 0.55);
}

// A row gives way less and less beyond the point where it lets go, without an edge one could feel.
export function pull(dx, soft = 150, rest = 90) {
  const wide = Math.abs(dx);
  return Math.sign(dx) * (wide <= soft ? wide : soft + rest * (1 - Math.exp((soft - wide) / rest)));
}

// How fast a finger was in the end, in pixels per ms, from its last places ({at, x}). One that rested before it let go
// was not moving any more.
export function speedOf(places, now) {
  const late = places.filter(({ at }) => now - at <= 80);
  const [first, last] = [late[0], late.at(-1)];
  return late.length > 1 && last.at > first.at ? (last.x - first.x) / (last.at - first.at) : 0;
}

const FRAME = 1000 / 60;
const PULLS = 0.018; // how strongly a row is pulled back to its place, per ms

// The way of a row back to its place, one place per picture: it goes on with the speed of the finger, turns around and
// slows down until it rests, without swinging over. Returns {places, ms}.
export function settle(far, speed = 0) {
  const side = Math.sign(far) || 1;
  const wide = Math.abs(far);
  const more = Math.min(1.2, Math.max(-PULLS * wide, speed * side)) + PULLS * wide;
  const places = [wide];
  while (places.at(-1) > 0.4 && places.length < 36) {
    const ms = places.length * FRAME;
    places.push((wide + more * ms) * Math.exp(-PULLS * ms));
  }
  return { places: [...places.map((place) => Math.round(place * side * 100) / 100), 0], ms: places.length * FRAME };
}

// --- Lists -----------------------------------------------------------------------------------------------------------

// More rows than this at once are a new view (a search, another order), not something that was done.
const FEW = 5;

// Which rows of the old drawing are gone and which are new: arrays of keys. `fresh`: the new drawing shows another
// result, so the rows changed by themselves. Without that somebody chose another list, where rows only move when a few
// of them stay in sight.
export function changes(before, after, fresh = false) {
  const [old, now] = [new Set(before), new Set(after)];
  const gone = before.filter((key) => !now.has(key));
  const come = before.length ? after.filter((key) => !old.has(key)) : [];
  const other = gone.length > FEW || come.length > FEW || (gone.length === before.length && come.length > 0);
  if (other && !fresh) return { gone: [], come: [] };
  return { gone: gone.length > FEW ? [] : gone, come: come.length > FEW ? [] : come };
}
