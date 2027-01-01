// HAGHS panel, how it feels (v2.7): on Today a new drawing can need more or less room above a row (the headline takes a
// second line, the hint about pushing is gone). What lies below then slides to its new place instead of jumping there.
import { MS } from "./feel-model.js";
import { play } from "./motion.js";

const FAR = 120; // further than this it is another page, not the same one with a line more

// The parts of the start page and the rows in it, each with its name and how far down it starts.
function partsOf(main) {
  const top = main.getBoundingClientRect().top;
  const seen = new Map();
  const part = (node, name, home = null) => {
    const nth = seen.get(name) ?? 0;
    seen.set(name, nth + 1);
    return { node, name: `${name}|${nth}`, home, at: node.getBoundingClientRect().top - top };
  };
  return [...main.querySelectorAll(".today > *")].flatMap((block) => {
    const own = part(block, block.classList[0] ?? block.tagName);
    const rows = block.matches(".lines") ? [...block.children] : [];
    const keys = rows.map((row) => row.querySelector("[data-focus-key]")?.dataset.focusKey);
    return [own, ...rows.flatMap((row, index) => (keys[index] ? [part(row, keys[index], own.name)] : []))];
  });
}

export function placesIn(main) {
  return new Map(partsOf(main).map(({ name, at }) => [name, at]));
}

// Plays the way from the places in `was` to where the parts are now. A row moves within its list, which moves itself.
export function glide(main, was) {
  const way = new Map();
  const parts = partsOf(main);
  for (const { name, at } of parts) way.set(name, was.has(name) ? was.get(name) - at : 0);
  for (const { node, name, home } of parts) {
    const far = was.has(name) ? way.get(name) - (way.get(home) ?? 0) : 0;
    if (Math.abs(far) >= 2 && Math.abs(far) <= FAR) play(node, [{ transform: `translateY(${far}px)` }, { transform: "none" }], MS.fold);
  }
}
