// HAGHS panel, how it feels (v2.7): the change from one page to the next. A page opens out of the row or card that was
// tapped and closes back into it, a tab comes from its side. The page that comes is the real one from the first moment:
// it takes every tap while it still moves. Of the page that goes a picture stays for that time, out of reach.
import { el } from "./dom.js";
import { MS, insetOf, tooSlow, visible } from "./feel-model.js";
import { FEEL_STYLES } from "./feel-styles.js";
import { EASE, SPRING, play, still, whenOver } from "./motion.js";
import { STYLES } from "./styles.js";

const GROUND = "var(--primary-background-color, #fafafa)";
// What of a tapped control the page opens out of: the whole card around its button.
const CARDS = ".checkup, .lead";

export function surface(node) {
  return node?.closest?.(CARDS) ?? node;
}

export class PageMoves {
  constructor(host) {
    this._host = host;
    this._over = []; // what ends the running movement at once
    this._slow = false; // this device cannot keep up: light movements only
  }

  // Everything that still moves is at its end.
  end() {
    for (const stop of this._over.splice(0)) stop();
  }

  // The parts of the drawn page, before the next one takes their place.
  take(root, main) {
    if (still() || typeof main?.animate !== "function") return null;
    this.end();
    const parts = [...root.children].filter((node) => !node.matches("style, .flash, .feel-ghost, .feel-fly"));
    return {
      parts: parts.map((node) => (node === main ? { main: [...main.childNodes], className: main.className } : { node })),
      host: this._host.getBoundingClientRect(),
      bare: main.classList.contains("tour-main"),
      pill: pillOf(root),
    };
  }

  // A picture made of what `take` kept, at the place on the screen where it stood.
  picture(taken) {
    const ghost = el("div", "feel-ghost");
    for (const name of ["dark", "narrow"]) ghost.classList.toggle(name, this._host.classList.contains(name));
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    Object.assign(ghost.style, { left: `${taken.host.left}px`, width: `${taken.host.width}px` });
    const view = el("div");
    Object.assign(view.style, { position: "absolute", left: "0", right: "0", top: `${taken.host.top}px` });
    for (const part of taken.parts) {
      if (part.node) {
        view.append(part.node);
        continue;
      }
      const main = el("main", part.className);
      main.append(...part.main);
      view.append(main);
    }
    ghost.attachShadow({ mode: "open" }).append(el("style", null, STYLES + FEEL_STYLES), view);
    return ghost;
  }

  // The part of the screen the pages share: below the toolbar and the tabs, above the bottom bar.
  _area(root, main, whole) {
    const host = this._host.getBoundingClientRect();
    const area = { left: host.left, right: host.right, top: 0, bottom: globalThis.innerHeight };
    if (whole) return area;
    const above = [...root.children].filter((node) => node.matches(".toolbar, .tabs")).at(-1);
    if (above) area.top = Math.max(0, above.getBoundingClientRect().bottom);
    const bar = root.querySelector("nav.bottom");
    if (bar) area.bottom = bar.getBoundingClientRect().top;
    return area;
  }

  // `move`: {kind, taken, rect (what was tapped), title (its text), target (where the page goes back to), pushed (how far
  // a finger already moved the page), dir (tabs)}.
  run(root, main, move) {
    if (still() || typeof main?.animate !== "function") return;
    if (move.kind === "tab") this._tab(root, main, move);
    else if (move.kind === "grow") this._grow(root, main, move);
    else if (move.kind === "back" && move.taken) this._shrink(root, main, move);
  }

  _tab(root, main, { taken, dir }) {
    this._host.style.overflowX = "clip";
    this._watch(play(main, [{ opacity: 0, transform: `translateX(${dir * 36}px)` }, { opacity: 1, transform: "none" }], MS.side), () => {
      this._host.style.overflowX = "";
    });
    this._movePill(root, taken?.pill);
  }

  // The mark of the tab that is on travels to the new one.
  _movePill(root, from) {
    const bubble = root.querySelector(".bottom-tab.on .bi");
    if (!bubble || !from) return;
    const nav = bubble.closest("nav");
    const [to, bar] = [bubble.getBoundingClientRect(), nav.getBoundingClientRect()];
    if (!to.width || Math.abs(to.left - from.left) < 2) return;
    const pill = el("span", "feel-pill");
    Object.assign(pill.style, {
      left: `${to.left - bar.left}px`, top: `${to.top - bar.top}px`, width: `${to.width}px`, height: `${to.height}px`,
    });
    nav.prepend(pill);
    bubble.style.background = "none";
    const way = from.left - to.left;
    this._until(play(pill, [
      { transform: `translateX(${way}px)` }, { transform: `translateX(${way / 2}px) scaleX(1.4)`, offset: 0.35 }, { transform: "none" },
    ], MS.grow, { easing: SPRING }), () => {
      pill.remove();
      bubble.style.background = "";
    });
  }

  _grow(root, main, { taken, rect, title }) {
    const whole = taken?.bare === true || main.classList.contains("tour-main");
    const area = this._area(root, main, whole);
    if (this._slow || !taken || !visible(rect, area)) {
      this._watch(play(main, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], MS.slide));
      return;
    }
    const ghost = this.picture(taken);
    const box = main.getBoundingClientRect();
    // The page has no ground of its own: one that reaches past its sides, as far as the clip lets it show.
    this._stand(main, whole ? 4 : 1);
    ghost.style.clipPath = insetOf(area, { left: area.left, right: area.right, top: 0, bottom: globalThis.innerHeight });
    root.append(ghost);
    const opening = play(main, [
      { clipPath: insetOf(clamp(rect, area), box, 16) }, { clipPath: insetOf(area, box, 0) },
    ], MS.grow);
    this._watch(opening, () => {
      ghost.remove();
      this._rest(main);
    });
    const heading = main.querySelector("h1");
    for (const node of besides(main, heading)) {
      play(node, [{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], MS.grow);
    }
    if (heading && title && heading.textContent.trim() === title.text) flight(heading, title);
  }

  _shrink(root, main, { taken, target, pushed = 0 }) {
    const whole = taken.bare === true;
    const area = this._area(root, main, whole);
    const ghost = this.picture(taken);
    ghost.style.zIndex = whole ? "4" : "1";
    ghost.style.background = GROUND;
    const screen = { left: area.left, right: area.right, top: 0, bottom: globalThis.innerHeight };
    root.append(ghost);
    const full = insetOf(area, screen);
    const rect = target?.getBoundingClientRect?.() ?? null;
    const light = this._slow || pushed || !visible(rect, area);
    if (light) ghost.style.clipPath = full;
    const leaving = light
      ? play(ghost, [{ transform: `translateX(${pushed}px)`, opacity: 1 }, { transform: "translateX(100%)", opacity: pushed ? 1 : 0 }],
        MS.slide, { fill: "both" })
      : play(ghost, [
        { clipPath: full, opacity: 1 }, { clipPath: insetOf(clamp(rect, area), screen, 16), opacity: 1, offset: 0.85 },
        { clipPath: insetOf(clamp(rect, area), screen, 16), opacity: 0 },
      ], MS.shrink, { fill: "both" });
    const view = ghost.shadowRoot.lastElementChild;
    if (!light) play(view, [{ opacity: 1 }, { opacity: 0, offset: 0.7 }, { opacity: 0 }], MS.shrink, { fill: "both" });
    this._watch(leaving, () => ghost.remove());
  }

  // While a finger pushes the page aside, the one below shows: `under` is the picture kept when it was left, if any.
  push(root, main, under) {
    this.end();
    const area = this._area(root, main, false);
    this._stand(main, 1);
    main.style.clipPath = insetOf(area, main.getBoundingClientRect()); // moves along, so the bars stay free
    if (under) {
      under.style.clipPath = insetOf(area, { left: area.left, right: area.right, top: 0, bottom: globalThis.innerHeight });
      root.append(under);
    }
    return () => {
      under?.remove();
      this._rest(main);
    };
  }

  _stand(main, zIndex) {
    this._host.style.overflowX = "clip"; // a page pushed aside must not make the screen wider
    Object.assign(main.style, { position: "relative", zIndex: String(zIndex), background: GROUND, boxShadow: `0 0 0 100vmax ${GROUND}` });
    if (main.classList.contains("tour-main")) main.style.background = main.style.boxShadow = "none";
  }

  _rest(main) {
    Object.assign(main.style, { position: "", zIndex: "", background: "", boxShadow: "", transform: "", clipPath: "" });
    this._host.style.overflowX = "";
  }

  _until(animation, done) {
    let open = true;
    const finish = () => {
      if (!open) return;
      open = false;
      this._over = this._over.filter((stop) => stop !== finish);
      done();
      animation?.cancel();
    };
    this._over.push(finish);
    whenOver(animation, finish);
  }

  // As `_until`, and counts the pictures drawn meanwhile: a device that cannot keep up gets the light way next time.
  _watch(animation, done = () => {}) {
    const started = performance.now();
    let frames = 0;
    let running = true;
    const count = () => {
      if (!running) return;
      frames += 1;
      globalThis.requestAnimationFrame?.(count);
    };
    count();
    this._until(animation, () => {
      running = false;
      if (globalThis.document?.visibilityState === "visible" && tooSlow(frames, performance.now() - started)) this._slow = true;
      done();
    });
  }
}

function pillOf(root) {
  return root.querySelector(".bottom-tab.on .bi")?.getBoundingClientRect() ?? null;
}

function clamp(rect, area) {
  return {
    left: Math.max(rect.left, area.left), right: Math.min(rect.right, area.right),
    top: Math.max(rect.top, area.top), bottom: Math.min(rect.bottom, area.bottom),
  };
}

// The nodes of the page beside the way down to its heading.
function besides(main, heading) {
  const nodes = [];
  let level = main;
  while (level && level !== heading) {
    const next = [...level.children].find((child) => heading && child.contains(heading));
    nodes.push(...[...level.children].filter((child) => child !== next && child.tagName !== "STYLE"));
    level = next;
  }
  return nodes;
}

// The name of the tapped row becomes the heading of the page.
function flight(heading, title) {
  const to = heading.getBoundingClientRect();
  const size = Number.parseFloat(getComputedStyle(heading).fontSize) || 21;
  heading.style.transformOrigin = "0 0";
  whenOver(play(heading, [
    { transform: `translate(${title.rect.left - to.left}px, ${title.rect.top - to.top}px) scale(${title.size / size})` },
    { transform: "none" },
  ], MS.grow, { easing: EASE }), () => {
    heading.style.transformOrigin = "";
  });
}
