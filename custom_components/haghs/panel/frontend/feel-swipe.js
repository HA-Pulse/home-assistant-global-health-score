// HAGHS panel, how it feels (v2.7): pushing with the finger. A row does what it offers to that side (`swipeable`), a
// page to the right goes back. Both are shortcuts: a tap leads to the same. The edges of the screen stay with the phone
// (its own Back gesture), scrolling stays with the browser, and a mouse has buttons.
import { el, icon } from "./dom.js";
import { learned } from "./feel-hint.js";
import { MS, atEdge, direction, lets, pull, settle, speedOf } from "./feel-model.js";
import { SOFT, play, standing, still, whenOver } from "./motion.js";

const offers = new WeakMap();
// Here a finger has something else to do.
const BUSY = "input, textarea, select, .chart, .row-menu-list, .view-panel, .filter-list, .bulk-dock, .flash, nav";
// A pushed page that nobody turned within this time goes back to its place.
const WAIT_MS = 900;
// The first row shows that it can be pushed: when, how long, and the space beside the word it uncovers.
const PEEK = { after: 700, ms: 1_300, beside: 36 };

// Offers actions for a row: `left` and `right`, each {label, icon, run}. The row looks as before until a finger pushes
// it. On a page with a way back the right side belongs to the page.
export function swipeable(row, { left = null, right = null }) {
  if (!left && !right) return row;
  row.classList.add("swipes");
  offers.set(row, { left, right });
  return row;
}

function scrollsSideways(node) {
  return node.scrollWidth > node.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(node).overflowX);
}

// A pressed row is a little smaller; it gets its size back over this way of the finger.
const GROWS = 48;

function aside(x, size = 1) {
  return `translateX(${x}px)${size === 1 ? "" : ` scale(${size})`}`;
}

// Puts what a push to `way` does behind the row. `place`: where the row stands at this moment.
function takeRow(row, way) {
  const offer = offers.get(row)[way];
  const under = el("div", `feel-under ${way}`);
  under.setAttribute("aria-hidden", "true");
  under.append(el("span", null, offer.label), icon(offer.icon));
  for (const node of [...row.children]) if (node.classList.contains("feel-under")) node.remove(); // still on its way back
  const content = row.firstElementChild;
  const place = standing(content);
  for (const animation of content.getAnimations?.() ?? []) animation.cancel(); // from here on it follows the finger
  row.classList.add("feel-swiped");
  row.prepend(under);
  return { offer, under, content, place };
}

export class Swipes {
  // `panel`: {canLeave() -> bool, leave(), push() -> release(), main() -> the page, tap() (a short vibration), acted()
  // (a push did what its row offers)}
  constructor(host, panel) {
    this._host = host;
    this._panel = panel;
    this._touch = null;
    this._blocked = 0;
    this._pushed = null; // {far, release, timer}: a page let go, on its way back
    this._returning = null; // ends the way of a page back to its place
    this._rows = new Set(); // the rows let go, on their way back
    this._waiting = null; // a drawing that waits until nothing moves under a finger any more
    this._peek = null; // {timer}: the hint of the first row
    this._shows = null; // that row, while it shows the hint
    const on = (type, run, options) => host.addEventListener?.(type, run, options);
    on("pointerdown", (event) => this._down(event));
    on("pointermove", (event) => this._move(event));
    on("pointerup", (event) => this._up(event, true));
    on("pointercancel", (event) => this._up(event, false));
    // The end of a push is no tap on what lies under the finger.
    on("click", (event) => {
      if (performance.now() - this._blocked > 80) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  // A finger holds something, or what it let go is not back yet: the page waits with new data.
  get held() {
    return Boolean(this._touch?.way || this._pushed || this._returning) || this._rows.size > 0;
  }

  // A drawing would take the row away in the middle of its way, or from under a finger that has only just come down.
  get busy() {
    return this.held || Boolean(this._touch);
  }

  // Draws the page now, or as soon as nothing is in the way of it.
  whenFree(draw) {
    if (this.busy) this._waiting = draw;
    else draw();
  }

  _free() {
    const draw = this.busy ? null : this._waiting;
    if (!draw) return;
    this._waiting = null;
    draw();
  }

  // The page changes: how far a finger had pushed it, and the page is back in its place for the change.
  hand() {
    this._waiting = null; // it is being drawn
    this._rows.clear();
    this._returning?.();
    const pushed = this._pushed;
    this._pushed = null;
    if (!pushed) return 0;
    clearTimeout(pushed.timer);
    pushed.release();
    return pushed.far;
  }

  // The panel leaves the document: nothing is held any more.
  end() {
    clearTimeout(this._peek?.timer);
    this._peek = null;
    const touch = this._touch;
    this._touch = null;
    this.hand();
    if (touch?.way === "page") touch.release();
    else if (touch?.way) this._rowRests(touch);
  }

  _down(event) {
    if (this._touch) {
      if (!event.isPrimary) return; // a second finger
      this._up({ pointerId: this._touch.id, timeStamp: event.timeStamp }, false); // the end of the last one got lost
    }
    if (event.pointerType === "mouse" || !event.isPrimary || atEdge(event.clientX, globalThis.innerWidth)) return;
    const path = event.composedPath();
    const inside = path.slice(0, path.indexOf(this._host)).filter((node) => node.nodeType === 1);
    if (inside.some((node) => node.matches(BUSY) || scrollsSideways(node))) return;
    const row = inside.find((node) => offers.has(node)) ?? null;
    const back = !this._pushed && this._panel.canLeave();
    this._touch = {
      id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, way: null, far: 0, wide: 0, trace: [], row, back,
      left: Boolean(offers.get(row)?.left), right: back || Boolean(offers.get(row)?.right),
    };
  }

  _move(event) {
    const touch = this._touch;
    if (!touch || touch.id !== event.pointerId) return;
    const [dx, dy] = [event.clientX - touch.x, event.clientY - touch.y];
    if (!touch.way) {
      const way = direction(dx, dy, touch);
      if (way === null) return;
      if (way === "none") {
        this._touch = null;
        this._free();
        return;
      }
      touch.way = way === "right" && touch.back ? "page" : way;
      this._host.setPointerCapture?.(event.pointerId);
      this._returning?.();
      this._endHint(touch.row);
      Object.assign(touch, touch.way === "page" ? { release: this._panel.push() } : takeRow(touch.row, way));
      touch.from = dx; // what it took to tell the way is no jump: it moves from where it stands
    }
    touch.trace = [...touch.trace.slice(-7), { at: event.timeStamp, x: event.clientX }];
    const onSide = (value) => (touch.way === "left" ? Math.min(0, value) : Math.max(0, value));
    touch.wide = onSide(dx); // the way of the finger decides, not that of the row
    if (touch.way === "page") {
      touch.far = onSide(dx - touch.from);
      this._panel.main().style.transform = aside(touch.far);
    } else this._pushRow(touch, dx - touch.from, onSide);
  }

  // `way`: how far the finger went since it has the row. One caught on its way back goes on from there.
  _pushRow(touch, way, onSide) {
    const { x, size } = touch.place;
    const part = Math.min(1, Math.abs(way) / GROWS);
    const kept = onSide(x);
    touch.far = pull(onSide(way + kept)) + (x - kept) * (1 - part);
    touch.size = size + (1 - size) * part;
    touch.content.style.transform = aside(touch.far, touch.size);
    const far = lets(touch.wide, 0);
    if (far !== touch.under.classList.contains("on")) {
      touch.under.classList.toggle("on", far);
      this._panel.tap();
    }
  }

  // The page was drawn: where it says that rows can be pushed, the first one shows it, once per visit.
  peek(main) {
    if (this._peek || !main?.querySelector?.(".push-hint.peek") || still()) return;
    this._peek = { timer: setTimeout(() => {
      const row = this.held ? null : this._panel.main()?.querySelector(".swipes");
      const rect = row?.getBoundingClientRect();
      if (!rect || rect.bottom > globalThis.innerHeight - 64 || rect.top < 0) {
        this._peek = null; // not in sight (or behind the tabs): at the next drawing
        return;
      }
      if (row.classList.contains("feel-swiped")) return;
      const way = offers.get(row).left ? "left" : "right";
      const taken = takeRow(row, way);
      const [word, mark] = [...taken.under.children].map((node) => node.getBoundingClientRect());
      const far = Math.max(word.right, mark.right) - Math.min(word.left, mark.left) + PEEK.beside;
      const there = aside(way === "left" ? -far : far);
      const shown = { row, ...taken, size: 1 };
      this._shows = shown;
      whenOver(play(taken.content, [
        { transform: "none", easing: SOFT }, { transform: there, offset: 0.33 }, { transform: there, offset: 0.67, easing: SOFT },
        { transform: "none" },
      ], PEEK.ms, { easing: "linear" }), () => {
        if (this._shows !== shown) return; // a finger came first
        this._shows = null;
        this._rowRests(shown);
      });
    }, PEEK.after) };
  }

  // Somebody pushes: no other row moves by itself any more. The pushed one is taken from where it is (takeRow).
  _endHint(pushed) {
    const shown = this._shows;
    this._shows = null;
    if (!shown || shown.row === pushed) return;
    shown.far = standing(shown.content).x;
    for (const animation of shown.content.getAnimations()) animation.cancel();
    this._rowBack(shown, false, 0);
  }

  _up(event, ended) {
    const touch = this._touch;
    if (!touch || touch.id !== event.pointerId) return;
    this._touch = null;
    if (!touch.way) {
      setTimeout(() => this._free(), 50); // after the click this was
      return;
    }
    this._blocked = performance.now();
    const go = ended && lets(touch.wide, event.timeStamp - touch.at);
    if (touch.way !== "page") this._rowBack(touch, go, speedOf(touch.trace, event.timeStamp));
    else if (go) this._turn(touch);
    else this._pageBack(touch);
  }

  // What the push does begins at once; what it changes on the page shows when the row is back (`whenFree`).
  _rowBack(touch, go, speed) {
    const { content, far, size, offer, under } = touch;
    under.classList.toggle("on", go);
    const { places, ms } = settle(far, speed);
    const left = (x) => (far ? Math.min(1, x / far) : 0); // how much of its way is still to go
    // From the second picture on: the first is the one the finger left.
    const how = { easing: "linear", elapsed: ms / (places.length - 1) };
    this._rows.add(touch);
    content.style.transform = "";
    // What lay behind reaches beyond the row, to the edge of the card: it fades before the row covers the rest.
    play(under, places.map((x) => ({ opacity: Math.min(1, left(x) * 3) })), ms, how);
    whenOver(play(content, places.map((x) => ({ transform: aside(x, 1 - (1 - size) * left(x)) })), ms, how),
      () => this._rowRests(touch));
    if (!go) return;
    learned(touch.way);
    this._panel.acted();
    offer.run();
  }

  _rowRests(touch) {
    const { row, content, under } = touch;
    this._rows.delete(touch);
    under.remove();
    if ([...row.children].some((node) => node.classList.contains("feel-under"))) return; // pushed again meanwhile
    content.style.transform = "";
    row.classList.remove("feel-swiped");
    this._free();
  }

  _pageBack({ far, release }) {
    const main = this._panel.main();
    main.style.transform = "";
    const animation = play(main, [{ transform: aside(far) }, { transform: "none" }], MS.side);
    const finish = () => {
      if (this._returning !== finish) return;
      this._returning = null;
      release();
      animation?.cancel();
      this._free();
    };
    this._returning = finish;
    whenOver(animation, finish);
  }

  _turn({ far, release }) {
    const pushed = { far, release, timer: null };
    pushed.timer = setTimeout(() => {
      if (this._pushed !== pushed) return;
      this._pushed = null;
      this._pageBack(pushed);
    }, WAIT_MS);
    this._pushed = pushed;
    this._panel.tap();
    this._panel.leave();
  }
}
