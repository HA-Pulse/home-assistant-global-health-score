// HAGHS panel, how it feels (v2.8): pushing with the finger. A row to the left does what the row offers (`swipeable`), a
// page to the right goes back. Both are shortcuts: a tap leads to the same. The edges of the screen stay with the phone
// (its own Back gesture), scrolling stays with the browser, and a mouse has buttons.
import { el, icon } from "./dom.js";
import { MS, atEdge, direction, lets, pull } from "./feel-model.js";
import { SPRING, play, whenOver } from "./motion.js";

const offers = new WeakMap();
// Here a finger has something else to do.
const BUSY = "input, textarea, select, .chart, .row-menu-list, .view-panel, .filter-list, .bulk-dock, .flash, nav";
// A pushed page that nobody turned within this time goes back to its place.
const WAIT_MS = 900;

// Offers an action for a row: {label, icon, run}. The row looks as before until a finger pushes it.
export function swipeable(row, action) {
  row.classList.add("swipes");
  offers.set(row, action);
  return row;
}

function scrollsSideways(node) {
  return node.scrollWidth > node.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(node).overflowX);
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
    const touch = this._touch;
    this._touch = null;
    this.hand();
    if (touch?.way === "right") touch.release();
    else if (touch?.way === "left") this._rowRests(touch);
  }

  _down(event) {
    if (this._touch?.way) return; // a second finger
    this._touch = null;
    if (event.pointerType === "mouse" || !event.isPrimary || atEdge(event.clientX, globalThis.innerWidth)) return;
    const path = event.composedPath();
    const inside = path.slice(0, path.indexOf(this._host)).filter((node) => node.nodeType === 1);
    if (inside.some((node) => node.matches(BUSY) || scrollsSideways(node))) return;
    const row = inside.find((node) => offers.has(node)) ?? null;
    this._touch = {
      id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, way: null, far: 0,
      row, back: !this._pushed && this._panel.canLeave(),
    };
  }

  _move(event) {
    const touch = this._touch;
    if (!touch || touch.id !== event.pointerId) return;
    const [dx, dy] = [event.clientX - touch.x, event.clientY - touch.y];
    if (!touch.way) {
      const way = direction(dx, dy, { left: touch.row !== null, right: touch.back });
      if (way === null) return;
      if (way === "none") {
        this._touch = null;
        return;
      }
      touch.way = way;
      this._host.setPointerCapture?.(event.pointerId);
      this._returning?.();
      Object.assign(touch, way === "left" ? this._takeRow(touch.row) : { release: this._panel.push() });
    }
    touch.far = touch.way === "left" ? pull(Math.min(0, dx)) : Math.max(0, dx);
    if (touch.way === "right") {
      this._panel.main().style.transform = `translateX(${touch.far}px)`;
      return;
    }
    touch.content.style.transform = `translateX(${touch.far}px)`;
    const far = lets(dx, 0) && dx < 0;
    if (far !== touch.under.classList.contains("on")) {
      touch.under.classList.toggle("on", far);
      this._panel.tap();
    }
  }

  _takeRow(row) {
    const offer = offers.get(row);
    const under = el("div", "feel-under");
    under.setAttribute("aria-hidden", "true");
    under.append(el("span", null, offer.label), icon(offer.icon));
    const content = row.firstElementChild;
    row.classList.add("feel-swiped");
    row.prepend(under);
    return { offer, under, content };
  }

  _up(event, ended) {
    const touch = this._touch;
    if (!touch || touch.id !== event.pointerId) return;
    this._touch = null;
    if (!touch.way) return;
    this._blocked = performance.now();
    const go = ended && lets(touch.far, event.timeStamp - touch.at);
    if (touch.way === "left") this._rowBack(touch, go);
    else if (go) this._turn(touch);
    else this._pageBack(touch);
  }

  _rowBack(touch, go) {
    const { content, far, offer } = touch;
    content.style.transform = "";
    whenOver(play(content, [{ transform: `translateX(${far}px)` }, { transform: "none" }], MS.fold, { easing: SPRING }),
      () => this._rowRests(touch));
    if (!go) return;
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
