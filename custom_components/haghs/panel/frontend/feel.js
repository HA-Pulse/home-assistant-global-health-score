// HAGHS panel, how it feels (v2.7): the one place where the panel's movements come together. The shell (haghs-panel.js)
// calls `before` and `after` around every drawing; pages and lists need nothing of their own. A new page or module gets
// all of it: what is tapped gives way, a page opens out of the tapped row and closes back into it, what is done gets its
// tick and folds away, parts open in place. A row offers a push to a side with `swipeable` (feel-swipe.js).
import { glide } from "./feel-glide.js";
import { MS, step } from "./feel-model.js";
import { PageMoves, surface } from "./feel-pages.js";
import { RowMoves, tick } from "./feel-rows.js";
import { StepMoves } from "./feel-steps.js";
import { Swipes } from "./feel-swipe.js";
import { SPRING, haptic, still } from "./motion.js";

const TAP_MS = 1_000; // a page that opens later was not opened by the tap
const ACTED_MS = 20_000; // a result this soon after a tap answers it: only then the phone confirms it

// Where everything around the panel is scrolled to (haghs-panel.js, scrollToTop, says why it is a list).
function placeOf(host, win) {
  const nodes = [];
  for (let node = host; node; node = node.parentNode ?? (node.nodeType === 11 ? node.host : null)) {
    if (node.scrollTop > 0) nodes.push([node, node.scrollTop]);
  }
  return { nodes, top: win?.scrollY ?? 0 };
}

function scrollBack({ nodes, top }, win) {
  for (const [node, at] of nodes) node.scrollTop = at;
  if (top > 0) win?.scrollTo?.(0, top);
}

function titleOf(node) {
  const text = node?.querySelector?.(".t, h2");
  if (!text) return null;
  const words = [...text.childNodes].filter((child) => child.nodeName !== "SMALL").map((child) => child.textContent).join("");
  return { text: words.trim(), rect: text.getBoundingClientRect(), size: Number.parseFloat(getComputedStyle(text).fontSize) || 14 };
}

export class Feel {
  // `panel`: {main() -> the page's node, canLeave(), leave(), hass()}
  constructor(host, root, panel) {
    this._host = host;
    this._root = root;
    this._panel = panel;
    this._trail = [];
    this._tap = null;
    this._answer = null;
    this._native = false;
    this._pages = new PageMoves(host);
    this._rows = new RowMoves(root);
    this._steps = new StepMoves();
    this._swipes = new Swipes(host, {
      canLeave: () => panel.canLeave(),
      leave: () => panel.leave(),
      main: () => panel.main(),
      push: () => this._push(),
      acted: () => {
        this._answer = { key: null, at: Date.now() };
      },
      tap: () => haptic(panel.hass(), "light"),
    });
    host.addEventListener?.("click", (event) => this._tapped(event), true);
    // Safari shows a pressed control only where somebody listens for touches.
    host.addEventListener?.("touchstart", () => {}, { passive: true });
    // The phone's own Back gesture already showed the page before: no second movement.
    this._popped = (event) => {
      this._native = event.hasUAVisualTransition === true;
    };
  }

  open() {
    this._host.style?.setProperty?.("--hg-spring", SPRING); // not in the constructor: a new element may carry nothing
    globalThis.window?.addEventListener?.("popstate", this._popped, true);
  }

  close() {
    globalThis.window?.removeEventListener?.("popstate", this._popped, true);
    this._pages.end();
    this._rows.end();
    this._swipes.end();
    this._trail = [];
  }

  // A finger is down, holds a row or the page (or just let go), or reads the chart: new data waits.
  get held() {
    return this._swipes.busy || Boolean(this._root.querySelector?.(".chart .at"));
  }

  // Draws the page because of something the user did, at once or when what a finger let go is back in its place.
  whenFree(draw) {
    this._swipes.whenFree(draw);
  }

  // What stands beside the page in the panel's root while it moves.
  nodes() {
    return [...this._root.children].filter((node) => /\bfeel-(ghost|fly)\b/.test(node.className));
  }

  _tapped(event) {
    const node = event.composedPath?.().find((item) => item.matches?.("a[href], button"));
    if (!node || event.button) return;
    const card = surface(node);
    this._tap = {
      at: Date.now(), key: node.dataset.focusKey ?? null, tab: node.closest("nav") !== null,
      rect: card.getBoundingClientRect(), title: titleOf(card),
    };
    this._answer = { key: this._tap.key, at: this._tap.at };
  }

  _push() {
    const last = this._trail.at(-1);
    const under = last?.taken ? last.taken.ghost ??= this._pages.picture(last.taken) : null;
    return this._pages.push(this._root, this._panel.main(), under);
  }

  // Before the page is drawn: keeps what the movement needs of the old drawing. `from`, `to`: the pages (from: null the
  // first time), `parent`: the page above `from`, `rev` and `score` of the drawn result.
  before(shown) {
    return this._safely(() => this._before(shown)) ?? { kind: "plain" };
  }

  _before({ from, to, parent, rev, score, order }) {
    const main = this._panel.main();
    const tap = this._tap && Date.now() - this._tap.at < TAP_MS ? this._tap : null;
    if (from === null || from === to) {
      return { kind: "same", seen: from === null ? null : this._see(main, rev, score), steps: this._steps.take(main, this._answer?.key) };
    }
    const pushed = this._swipes.hand();
    const { kind, origin, trail } = step(this._trail, { from, to, parent, tap });
    this._trail = trail;
    this._tap = null;
    const moving = !this._native;
    this._native = false;
    const seen = kind === "grow" ? this._see(main, rev, score) : null;
    this._rows.end();
    const taken = kind === "plain" ? null : this._pages.take(this._root, main);
    if (kind === "grow") Object.assign(origin, { seen, taken, place: placeOf(this._host, globalThis.window) });
    return { kind, origin, taken, pushed, moving, rect: tap?.rect, title: tap?.title, dir: order(to) < order(from) ? -1 : 1 };
  }

  _see(main, rev, score) {
    const seen = this._rows.take(main, rev);
    return seen && { ...seen, score };
  }

  // Back shows the page where it was left; the shell has put it to the top.
  scroll({ kind, origin }) {
    if (kind === "back" && origin?.place) scrollBack(origin.place, globalThis.window);
  }

  // A movement never keeps a page from being drawn: one that a browser cannot do is left out.
  _safely(run) {
    try {
      return run();
    } catch (error) {
      console.warn("HAGHS: a movement of the panel did not work", error);
      return null;
    }
  }

  // The page is drawn and stands where it belongs. `rev`, `score`, `complete`: the result it shows.
  after(change, shown) {
    this._safely(() => this._after(change, shown));
  }

  _after(change, { rev, score, complete }) {
    const main = this._panel.main();
    // Sideways belongs to the finger only where it leads back; scrolling and zooming stay with the browser.
    // On the whole panel, not only the page: a short one ends far above the bottom of the screen.
    if (this._host.style) this._host.style.touchAction = this._panel.canLeave() ? "pan-y pinch-zoom" : "";
    if (still() || !main) return;
    this._swipes.peek(main);
    const closes = change.kind === "back" && change.taken && change.moving;
    const seen = change.kind === "back" ? change.origin?.seen : change.seen;
    const delay = closes ? MS.shrink : 0;
    const { done, lands } = this._rows.run(main, seen, {
      rev, complete, delay, rise: Math.max(0, (score ?? 0) - (seen?.score ?? score ?? 0)),
    });
    if (change.kind === "same" && seen) glide(main, seen.places);
    // After the rows: a page closes into the row it came from, also when that one is done and about to go.
    if (change.kind !== "same" && change.moving) {
      const key = change.origin?.key;
      if (done && closes) this._ticked(change.taken);
      this._pages.run(this._root, main, { ...change, target: key ? this._find(key) : null });
    }
    const wait = Math.max(delay, lands);
    if (wait) main.querySelector(".arc")?.postpone?.(wait);
    const answered = change.kind === "same" ? this._steps.run(main, change.steps) : null;
    if ((done || answered) && this._acted()) haptic(this._panel.hass(), "success");
    if (done || answered !== null) this._answer = null; // it had its result: the next one comes by itself
  }

  // The answer that solved it gets its tick on the page that closes.
  _ticked(taken) {
    const nodes = taken.parts.flatMap((part) => part.main ?? []);
    nodes.flatMap((node) => [...node.querySelectorAll?.("button.answer") ?? []])
      .find((node) => node.dataset.focusKey === this._answer?.key)?.append(tick());
  }

  _acted() {
    return this._answer !== null && Date.now() - this._answer.at < ACTED_MS;
  }

  _find(key) {
    const node = [...this._panel.main().querySelectorAll("[data-focus-key]")].find((item) => item.dataset.focusKey === key);
    return surface(node) ?? null;
  }
}
