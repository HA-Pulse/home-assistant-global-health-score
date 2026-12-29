// HAGHS panel, how it feels (v2.7): pushing with the finger. A row does what it offers to that side (`swipeable`), a
// page to the right goes back. Both are shortcuts: a tap leads to the same. The edges of the screen stay with the phone
// (its own Back gesture), scrolling stays with the browser, and a mouse has buttons.
import { el, icon } from "./dom.js";
import { learned } from "./feel-hint.js";
import { MS, atEdge, direction, lets, pull } from "./feel-model.js";
import { EASE, SPRING, play, still, whenOver } from "./motion.js";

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

// Puts what a push to `way` does behind the row.
function takeRow(row, way) {
  const offer = offers.get(row)[way];
  const under = el("div", `feel-under ${way}`);
  under.setAttribute("aria-hidden", "true");
  under.append(el("span", null, offer.label), icon(offer.icon));
  for (const node of [...row.children]) if (node.classList.contains("feel-under")) node.remove(); // still on its way back
  const content = row.firstElementChild;
  for (const animation of content.getAnimations?.() ?? []) animation.cancel(); // from here on it follows the finger
  row.classList.add("feel-swiped");
  row.prepend(under);
  return { offer, under, content };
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
    this._peek = null; // {timer, shown}: the hint of the first row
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

  // A finger holds something: the page waits with new data.
  get held() {
    return Boolean(this._touch?.way);
  }

  // The page changes: how far a finger had pushed it, and the page is back in its place for the change.
  hand() {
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
    if (this._touch?.way) return; // a second finger
    this._touch = null;
    if (event.pointerType === "mouse" || !event.isPrimary || atEdge(event.clientX, globalThis.innerWidth)) return;
    const path = event.composedPath();
    const inside = path.slice(0, path.indexOf(this._host)).filter((node) => node.nodeType === 1);
    if (inside.some((node) => node.matches(BUSY) || scrollsSideways(node))) return;
    const row = inside.find((node) => offers.has(node)) ?? null;
    const back = !this._pushed && this._panel.canLeave();
    this._touch = {
      id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, way: null, far: 0, row, back,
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
        return;
      }
      touch.way = way === "right" && touch.back ? "page" : way;
      this._host.setPointerCapture?.(event.pointerId);
      this._returning?.();
      Object.assign(touch, touch.way === "page" ? { release: this._panel.push() } : takeRow(touch.row, way));
    }
    const wide = touch.way === "left" ? Math.min(0, dx) : Math.max(0, dx);
    touch.far = touch.way === "page" ? wide : pull(wide);
    if (touch.way === "page") {
      this._panel.main().style.transform = `translateX(${touch.far}px)`;
      return;
    }
    touch.content.style.transform = `translateX(${touch.far}px)`;
    const far = lets(wide, 0);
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
      const aside = `translateX(${way === "left" ? -far : far}px)`;
      whenOver(play(taken.content, [
        { transform: "none", easing: EASE }, { transform: aside, offset: 0.27 }, { transform: aside, offset: 0.7, easing: EASE },
        { transform: "none" },
      ], PEEK.ms, { easing: "linear" }), () => this._rowRests({ row, ...taken }));
    }, PEEK.after) };
  }

  _up(event, ended) {
    const touch = this._touch;
    if (!touch || touch.id !== event.pointerId) return;
    this._touch = null;
    if (!touch.way) return;
    this._blocked = performance.now();
    const go = ended && lets(touch.far, event.timeStamp - touch.at);
    if (touch.way !== "page") this._rowBack(touch, go);
    else if (go) this._turn(touch);
    else this._pageBack(touch);
  }

  _rowBack(touch, go) {
    const { content, far, offer } = touch;
    content.style.transform = "";
    whenOver(play(content, [{ transform: `translateX(${far}px)` }, { transform: "none" }], MS.fold, { easing: SPRING }),
      () => this._rowRests(touch));
    if (!go) return;
    learned(touch.way);
    this._panel.acted();
    offer.run();
  }

  _rowRests({ row, content, under }) {
    under.remove();
    if ([...row.children].some((node) => node.classList.contains("feel-under"))) return; // pushed again meanwhile
    content.style.transform = "";
    row.classList.remove("feel-swiped");
  }

  _pageBack({ far, release }) {
    const main = this._panel.main();
    main.style.transform = "";
    const animation = play(main, [{ transform: `translateX(${far}px)` }, { transform: "none" }], MS.side);
    const finish = () => {
      if (this._returning !== finish) return;
      this._returning = null;
      release();
      animation?.cancel();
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
