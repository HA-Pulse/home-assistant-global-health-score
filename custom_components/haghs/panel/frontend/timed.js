// Notes that go by themselves (v2.6): "Whisper is paused", "Saved". A note's time starts with its first drawing, so
// one written while another page shows is still read; `ctx.later` (haghs-panel.js) draws the page again when it is over.
const ends = new WeakMap();

// The time a note (an object that is new for every note) has left, in ms; 0 once it is over.
export function timeLeft(ctx, note, ms, now = Date.now()) {
  if (!ends.has(note)) ends.set(note, now + ms);
  const left = Math.max(0, ends.get(note) - now);
  if (left > 0) ctx.later?.(left);
  return left;
}
