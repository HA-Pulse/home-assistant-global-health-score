// HAGHS panel, how it feels (v2.7): one step after the other on the same page (the check-up). The answered question goes
// to the left with a tick on its answer, the next one comes from the right and can be answered at once.
import { el } from "./dom.js";
import { MS } from "./feel-model.js";
import { tick } from "./feel-rows.js";
import { EASE, play, still, whenOver } from "./motion.js";

const BAR = ".tour-bar";

function partsOf(page) {
  return [...page.children].filter((node) => !node.matches(`style, ${BAR}, .feel-gone`));
}

export class StepMoves {
  constructor() {
    this._running = null;
  }

  // The step that shows, or null on a page without steps. `answer`: the focus key of what was tapped last.
  take(main, answer) {
    const page = main?.querySelector?.("[data-step]");
    if (!page || still() || typeof page.animate !== "function") return null;
    const nodes = partsOf(page);
    const [box, first] = [page.getBoundingClientRect(), nodes[0]?.getBoundingClientRect()];
    if (!first) return null;
    return {
      step: page.dataset.step, nodes, answer,
      place: { left: first.left - box.left, top: first.top - box.top, width: first.width, height: nodes.at(-1).getBoundingClientRect().bottom - first.top },
    };
  }

  // Returns whether an answer brought the next step, null when the step stays.
  run(main, was) {
    const page = main?.querySelector?.("[data-step]");
    if (!page) {
      this._running = null;
      return null;
    }
    const running = this._running;
    if (running && performance.now() - running.start < MS.grow && running.step === page.dataset.step) {
      this._draw(page, running, performance.now() - running.start);
      return null;
    }
    if (!was || still() || was.step === page.dataset.step) return null;
    this._running = { ...was, step: page.dataset.step, start: performance.now() };
    const chosen = was.nodes.flatMap((node) => [...node.querySelectorAll(".answer")])
      .find((node) => node.dataset.focusKey === was.answer);
    chosen?.append(tick());
    this._draw(page, this._running, 0);
    return chosen !== undefined;
  }

  _draw(page, { nodes, place }, elapsed) {
    const past = el("div", "feel-gone");
    past.inert = true;
    past.setAttribute("aria-hidden", "true");
    Object.assign(past.style, {
      position: "absolute", display: "flex", flexDirection: "column", left: `${place.left}px`, top: `${place.top}px`,
      width: `${place.width}px`, height: `${place.height}px`,
    });
    past.append(...nodes);
    Object.assign(page.style, { position: "relative", overflow: "clip" });
    page.append(past);
    const calm = page.querySelector(".end") !== null;
    for (const node of partsOf(page)) {
      play(node, [
        { opacity: 0, transform: calm ? "scale(.96)" : "translateX(64%)" }, { opacity: 1, transform: "none" },
      ], MS.grow, { elapsed });
    }
    const marks = page.querySelectorAll(".steps .past");
    play(marks[marks.length - 1], [{ opacity: 0.4 }, { opacity: 1 }], MS.grow, { elapsed });
    whenOver(play(past, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-56%)" }], MS.side,
      { easing: EASE, fill: "both", elapsed }), () => {
      past.remove();
      if (!page.querySelector(":scope > .feel-gone")) Object.assign(page.style, { position: "", overflow: "" });
    });
  }
}
