// HAGHS panel, how it feels (v2.7): how somebody finds out that a row can be pushed. Above the rows stands which way does
// what, and the first row shows it once by moving aside a little. Each side goes once it was used; a device keeps that
// in its own storage, and without one the line simply stays. Only where there is a finger: a mouse has buttons.
import { el } from "./dom.js";

const KEY = "haghs-pushed";

function used() {
  try {
    return globalThis.localStorage?.getItem(KEY) ?? "";
  } catch {
    return ""; // storage is blocked
  }
}

export function learned(way) {
  const known = used();
  if (known.includes(way)) return;
  try {
    globalThis.localStorage?.setItem(KEY, `${known} ${way}`.trim());
  } catch {
    // Said again the next time.
  }
}

// `ways`: {left, right}, the word for each side that some row offers. Returns the line, or nothing to say.
export function pushHint(ways) {
  if (!globalThis.matchMedia?.("(any-pointer: coarse)")?.matches) return [];
  const known = used();
  const [left, right] = ["left", "right"].map((way) => (ways[way] && !known.includes(way) ? ways[way] : null));
  if (!left && !right) return [];
  // Nobody has pushed a row here yet: the first one shows how (feel-swipe.js, peek).
  const line = el("p", known ? "push-hint" : "push-hint peek");
  line.append(el("span", null, left ? `← ${left}` : ""), el("span", null, right ? `${right} →` : ""));
  return [line];
}
