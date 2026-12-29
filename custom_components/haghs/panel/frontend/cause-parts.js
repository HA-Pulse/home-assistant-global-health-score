// HAGHS panel: the drawn pieces the pages and the dashboard card (card-view.js) share: the arc, the status word, the
// points of a cause and since when it is there. Only drawing: nothing here acts or reads.
import { causeEffect, costText, sinceDate } from "./causes-model.js";
import { el, icon, svgEl } from "./dom.js";
import { band, language, statusWordColor } from "./view-model.js";

export const BAND_COLOR = Object.freeze({
  healthy: "var(--hg-accent)", attention: "var(--hg-warn)", critical: "var(--hg-crit)",
});

// The score as an arc, moving there from the score `from` where one is given.
export function arcNode(ctx, score, from = null) {
  const now = band(score);
  const start = typeof from === "number" ? from : score;
  const box = el("div", "arc");
  box.style.setProperty("--band", BAND_COLOR[now]);
  const svg = svgEl("svg", { viewBox: "0 0 236 132", role: "img" });
  svg.setAttribute("aria-label", ctx.t("panel_today_score_label", { score, status: ctx.t(`panel_status_${now}`) }));
  const d = "M14 122 A104 104 0 0 1 222 122";
  const dash = (value) => `${Math.max(0, Math.min(100, value))} 200`;
  // Score 0 draws nothing: a dash of length 0 would still show its round cap.
  const value = svgEl("path", { class: "value", d, pathLength: "100", "stroke-dasharray": dash(start) });
  if (score <= 0) value.setAttribute("visibility", "hidden");
  svg.append(svgEl("path", { class: "ground", d, pathLength: "100" }), value);
  if (start !== score) {
    const frame = globalThis.requestAnimationFrame ?? ((fn) => fn());
    frame(() => frame(() => value.setAttribute("stroke-dasharray", dash(score))));
  }
  const number = el("div", "n", String(score));
  number.setAttribute("aria-hidden", "true");
  box.append(svg, number);
  // Shows another value for a moment (the score on its way, cause-view.js); the label always says the real one.
  box.show = (shown) => {
    value.style.transition = "none";
    value.setAttribute("stroke-dasharray", dash(shown));
    value.setAttribute("visibility", shown <= 0 ? "hidden" : "visible");
    number.textContent = String(Math.round(shown));
  };
  return box;
}

export function stateWord(ctx, score) {
  const word = el("span", "word", ctx.t(`panel_status_${band(score)}`));
  word.style.setProperty("--band-text", statusWordColor(band(score)));
  return word;
}

export function sinceText(ctx, cause) {
  const date = sinceDate(cause.since, language(ctx), ctx.hass?.config?.time_zone);
  return date ? ctx.t("panel_cause_since", { date }) : null;
}

// The line under a cause's title: since when, and how much hangs on it.
export function factsText(ctx, cause) {
  return [sinceText(ctx, cause), causeEffect(cause, ctx.texts)].filter(Boolean).join(". ");
}

export function costMark(cause, score) {
  if (cause.cost > 0) return `−${cause.cost}`;
  return score === 100 ? "0" : "< 1";
}

export function minusNode(ctx, cause, score) {
  const node = el("span", "cost", costMark(cause, score));
  node.setAttribute("aria-label", costText(cause, ctx.texts, score));
  node.setAttribute("role", "img");
  return node;
}

export function chevron() {
  return icon("chevron_right");
}
