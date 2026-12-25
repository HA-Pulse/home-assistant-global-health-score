// HAGHS panel: one cause on the screen (v2.6), shared by the start page, the cause's own page and the check-up:
// its text, its answers and what a tap on an answer does. Every answer that writes goes through the panel's action
// layer: a pause directly (one tap, with Undo, because it changes nothing in Home Assistant), everything else through
// the dialogs with their preview.
import {
  DIRECT, causeAnswers, causeDomains, causeEffect, causeItems, causeName, causeTitle, causeWhy, costText, decides,
  entityDomain, findCause, ignoredRestarts, pauses, restartNames, riseText, sinceDate, valueName, valueNames,
} from "./causes-model.js";
import { el, icon, svgEl } from "./dom.js";
import { integrationName, integrationTitles } from "./integration-names.js";
import { issueTexts } from "./issue-titles.js";
import { language } from "./list-pages.js";
import { entityHref } from "./overview-lists.js";
import { bulkHooks, hookContext, rowHooks } from "./row-hooks.js";
import { timeLeft } from "./timed.js";
import { placeOf, usageOf } from "./usage.js";
import { band, statusWordColor } from "./view-model.js";
import { REFRESH_TIMED_OUT, awaitRefresh, refreshTimeout, toError } from "./ws.js";

export const PAUSE = "haghs/action/pause";
export const RESUME = "haghs/action/resume";
export const IGNORE_RESTART = "haghs/action/ignore_restart";
export const COUNT_RESTART = "haghs/action/count_restart";
// How long the note after an answer stays: longer where it can be undone or says what went wrong. After that a pause
// ends under Excluded. A note nobody was shown in time (UNSEEN_MS) is dropped.
export const FLASH_MS = 6_000;
export const FLASH_LONG_MS = 10_000;
const UNSEEN_MS = 120_000;
export const BAND_COLOR = Object.freeze({
  healthy: "var(--hg-accent)", attention: "var(--hg-warn)", critical: "var(--hg-crit)",
});

// What outlives one page: the short note after an answer (with its Undo), the running answer, the last failure and the
// score the arc moves on from. Per HAGHS entry, in memory only.
const sessions = new Map();

export function session(ctx) {
  const id = ctx.entry?.entry_id ?? "";
  if (!sessions.has(id)) sessions.set(id, { flash: null, busy: null, failed: null, score: null });
  return sessions.get(id);
}

// Another page shows: an answer that did not work is no news there, nor on the way back.
export function forgetFailure(entryId) {
  const kept = sessions.get(entryId ?? "");
  if (kept) kept.failed = null;
}

// Tests only.
export function resetSessions() {
  sessions.clear();
}

// What the texts of the causes need from Home Assistant (integration names, repair titles); asked for once.
export function causeEnv(ctx) {
  const domains = causeDomains(causeItems(ctx.snapshot));
  return {
    snapshot: ctx.snapshot,
    titles: integrationTitles(ctx.hass, language(ctx), domains, ctx.redraw),
    issueTexts: issueTexts(ctx.hass, language(ctx),
      causeItems(ctx.snapshot).filter((cause) => cause.kind === "repair").map((cause) => cause.integration), ctx.redraw),
  };
}

function withParam(href, key, value) {
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  params.set(key, value);
  return `${path}?${params.toString()}`;
}

export function causeHref(ctx, id) {
  return withParam(ctx.href("cause"), "cause", id);
}

export function sinceText(ctx, cause) {
  const date = sinceDate(cause.since, language(ctx), ctx.hass?.config?.time_zone);
  return date ? ctx.t("panel_cause_since", { date }) : null;
}

// The score as an arc. On the first drawing after a change it moves from the last score to the new one.
export function scoreArc(ctx, score) {
  const now = band(score);
  const box = el("div", "arc");
  box.style.setProperty("--band", BAND_COLOR[now]);
  const svg = svgEl("svg", { viewBox: "0 0 236 132", role: "img" });
  svg.setAttribute("aria-label", ctx.t("panel_today_score_label", { score, status: ctx.t(`panel_status_${now}`) }));
  const d = "M14 122 A104 104 0 0 1 222 122";
  const kept = session(ctx);
  const from = typeof kept.score === "number" ? kept.score : score;
  kept.score = score;
  const dash = (value) => `${Math.max(0, Math.min(100, value))} 200`;
  // Score 0 draws nothing: a dash of length 0 would still show its round cap.
  const value = svgEl("path", { class: "value", d, pathLength: "100", "stroke-dasharray": dash(from) });
  if (score <= 0) value.setAttribute("visibility", "hidden");
  svg.append(svgEl("path", { class: "ground", d, pathLength: "100" }), value);
  if (from !== score) {
    const frame = globalThis.requestAnimationFrame ?? ((fn) => fn());
    frame(() => frame(() => value.setAttribute("stroke-dasharray", dash(score))));
  }
  const number = el("div", "n", String(score));
  number.setAttribute("aria-hidden", "true");
  box.append(svg, number);
  return box;
}

export function stateWord(ctx, score) {
  const word = el("span", "word", ctx.t(`panel_status_${band(score)}`));
  word.style.setProperty("--band-text", statusWordColor(band(score)));
  return word;
}

// --- Running an answer --------------------------------------------------------------------------------------------

function errorText(ctx, error) {
  const { code, message } = toError(error);
  const text = ctx.t(`panel_error_${code}`);
  return message && message !== code ? `${text} ${ctx.t("panel_error_detail", { message })}` : text;
}

// Whether a pause came from this cause: Undo leaves alone what somebody else paused meanwhile.
function isFrom(cause, item) {
  if (item.kind === "entry") return cause.id === `integration:${item.target}`;
  if (item.kind === "device") return (cause.device_ids ?? []).includes(item.target);
  return item.entityIds.some((id) => (cause.entity_ids ?? []).includes(id));
}

function pauseKeys(snapshot) {
  return new Set(pauses(snapshot).map((item) => `${item.kind}|${item.target}`));
}

// Runs one write while its answer shows "working"; the page draws again when it is done. Returns whether it worked.
async function write(ctx, key, call) {
  const kept = session(ctx);
  if (kept.busy) return false;
  kept.busy = key;
  kept.failed = null;
  ctx.redraw();
  try {
    await call();
    const failed = await awaitRefresh(ctx, refreshTimeout(ctx));
    if (failed && failed !== REFRESH_TIMED_OUT) throw failed;
    return true;
  } catch (error) {
    kept.failed = { key, text: errorText(ctx, error) };
    return false;
  } finally {
    kept.busy = null;
    ctx.redraw();
  }
}

export async function pauseCause(ctx, cause, name) {
  const before = pauseKeys(ctx.snapshot);
  const score = ctx.snapshot.causes?.score;
  const done = await write(ctx, cause.id, () => ctx.call(PAUSE, { cause: cause.id, confirm: true }));
  if (done) {
    // Only from a result without the cause: a refresh that took too long still shows the old score.
    const next = ctx.latest?.() ?? ctx.snapshot;
    const rise = findCause(next, cause.id) ? null : riseText(cause, score, next.causes?.score, ctx.texts);
    const text = [ctx.t("panel_flash_paused", { name }), rise].filter(Boolean).join(" ");
    session(ctx).flash = { text, name, before, cause, at: Date.now() };
  }
  ctx.redraw();
  return done;
}

const repairKey = (item) => `${item.domain}/${item.issue_id}`;

// Ignores the repairs that ask for a restart, the way Home Assistant's repairs page does.
export async function ignoreRestart(ctx, cause) {
  const before = new Set(ignoredRestarts(ctx.snapshot).map(repairKey));
  const score = ctx.snapshot.causes?.score;
  const done = await write(ctx, cause.id, () => ctx.call(IGNORE_RESTART, { confirm: true }));
  if (done) {
    const next = ctx.latest?.() ?? ctx.snapshot;
    const rise = findCause(next, cause.id) ? null : riseText(cause, score, next.causes?.score, ctx.texts);
    const text = [ctx.t("panel_flash_restart_ignored"), rise].filter(Boolean).join(" ");
    session(ctx).flash = { text, before, restart: true, at: Date.now() };
  }
  ctx.redraw();
  return done;
}

export function countRestart(ctx, items) {
  const repairs = items.map(({ domain, issue_id }) => ({ domain, issue_id }));
  return takeBack(ctx, () => ctx.call(COUNT_RESTART, { repairs }), ctx.t("panel_flash_restart_counts"));
}

export function resumePauses(ctx, items, name) {
  const targets = items.map(({ kind, target }) => ({ kind, target }));
  return takeBack(ctx, () => ctx.call(RESUME, { pauses: targets }), ctx.t("panel_flash_resumed", { name }));
}

async function takeBack(ctx, call, text) {
  const done = await write(ctx, "resume", call);
  const kept = session(ctx);
  if (done) kept.flash = { text, before: null, at: Date.now() };
  else if (kept.failed?.key === "resume") {
    // The button that failed may be gone (Undo): the note says it on every page.
    kept.flash = { text: kept.failed.text, before: null, failed: true, at: Date.now() };
    kept.failed = null;
  }
  ctx.redraw();
  return done;
}

// The answer somebody tapped. `after(kind)`: what the page does next: "decided" (written or left to HAGHS) or null.
// Dialogs say themselves what happened; the cause then goes with the next snapshot.
export async function runAnswer(ctx, cause, answer, env, after = () => {}) {
  const name = causeName(cause, ctx.texts, env);
  const { type } = answer.run;
  if (type === "wait") {
    session(ctx).flash = { text: ctx.t("panel_flash_wait", { name }), before: null, at: Date.now() };
    after("decided");
    return;
  }
  if (type === "pause") {
    if (await pauseCause(ctx, cause, name)) after("decided");
    else ctx.redraw();
    return;
  }
  if (type === "ignore_restart") {
    if (await ignoreRestart(ctx, cause)) after("decided");
    else ctx.redraw();
    return;
  }
  const hooks = hookContext(ctx);
  if (type === "bulk") {
    await bulkHooks(ctx.redraw)?.runBulk(hooks, { action: answer.run.action, targets: answer.run.targets });
    return;
  }
  const irreversible = rowHooks(ctx.redraw)?.irreversible;
  if (type === "backup") irreversible?.openBackupDialog(hooks);
  if (type === "delete_device") {
    await irreversible?.openDeleteDialog({
      device_id: cause.device_ids[0], device_name: name, entity_id: cause.entity_ids[0], integration: cause.integration,
    }, hooks, "delete_device");
  }
  if (type === "delete_entity") {
    await irreversible?.openDeleteDialog({
      entity_id: cause.entity_ids[0], name, integration: cause.integration,
    }, hooks, "delete_entity");
  }
}

// --- Drawing ------------------------------------------------------------------------------------------------------

export function answerNodes(ctx, cause, env, after) {
  // The dialogs' modules are asked for with the first drawing, so a tap finds them loaded.
  rowHooks(ctx.redraw);
  bulkHooks(ctx.redraw);
  const kept = session(ctx);
  const links = {
    page: (id) => ctx.href(id),
    settings: (section) => withParam(ctx.href("settings"), "section", section),
  };
  const box = el("div", "answers");
  for (const answer of causeAnswers(cause, ctx.snapshot, ctx.texts, links)) {
    const { run } = answer;
    let node;
    if (run.type === "link") {
      node = ctx.link("answer", run.href, undefined, ctx.backState ?? null);
    } else if (run.type === "more_info") {
      node = ctx.moreInfo("answer", run.entityId, undefined, run.href);
    } else {
      node = el("button", "answer");
      node.type = "button";
      node.disabled = kept.busy !== null;
      node.addEventListener("click", () => void runAnswer(ctx, cause, answer, env, after));
    }
    node.dataset.focusKey = `answer-${answer.id}`;
    const working = kept.busy === cause.id && (run.type === "pause" || run.type === "ignore_restart");
    const text = el("span", "t", answer.title);
    text.append(el("small", null, working ? ctx.t("panel_dialog_working") : answer.sub));
    node.append(text);
    box.append(node);
  }
  const nodes = [box];
  if (kept.failed?.key === cause.id) {
    const failed = el("p", "failed", kept.failed.text);
    failed.setAttribute("role", "alert");
    nodes.push(failed);
  }
  return nodes;
}

// Everything about one cause: title, since when, why, the answers and the entries behind it. `state.listOpen` keeps
// the list open across redraws.
export function causeNodes(ctx, cause, env, state, after) {
  const root = el("section", "cause");
  const heading = el("h1", null, causeTitle(cause, ctx.texts, env));
  heading.id = "cause-title";
  root.setAttribute("aria-labelledby", heading.id);
  root.append(heading,
    el("p", "meta", [sinceText(ctx, cause), costText(cause, ctx.texts, ctx.snapshot.causes?.score)].filter(Boolean).join(" · ")));
  root.append(el("p", "body", causeWhy(cause, ctx.texts).join(" ")));
  if (cause.entry_reason) root.append(el("p", "body said", ctx.t("panel_error_detail", { message: cause.entry_reason })));
  root.append(...factNodes(ctx, cause, env, state));
  root.append(el("h2", null, ctx.t(decides(cause) ? "panel_cause_ask" : "panel_cause_do")),
    ...answerNodes(ctx, cause, env, after));
  return root;
}

// What a person needs to decide: where the thing is, exactly what is missing (a few entries right here, more on
// request) and whether anything in Home Assistant uses it. The check-up and the cause's page show the same.
export function factNodes(ctx, cause, env, state) {
  const nodes = [];
  const place = placeOf(ctx.hass, cause, cause.integration ? integrationName(env.titles, cause.integration) : null);
  if (place) nodes.push(el("p", "place", place));
  const waiting = restartNames(cause, ctx.snapshot, ctx.texts);
  if (waiting) nodes.push(el("p", "place", waiting));
  nodes.push(...affectedNodes(ctx, cause, env, state), ...usageNodes(ctx, cause));
  if (!nodes.length) return [];
  const box = el("div", "facts");
  box.append(...nodes);
  return [box];
}

function affectedNodes(ctx, cause, env, state) {
  const total = cause.entity_ids.length;
  if (!total) return [];
  const direct = total <= DIRECT;
  const open = direct || state.listOpen === cause.id;
  const nodes = [];
  if (!direct) {
    const toggle = el("button", "quiet", open ? ctx.t("panel_cause_list_hide")
      : ctx.t("panel_cause_list_other", { count: total }));
    toggle.type = "button";
    toggle.dataset.focusKey = "cause-list";
    toggle.setAttribute("aria-expanded", String(open));
    toggle.addEventListener("click", () => {
      state.listOpen = open ? null : cause.id;
      ctx.redraw();
    });
    const names = valueNames(cause, ctx.texts, env.titles);
    if (names && !open) nodes.push(el("p", "place", names));
    nodes.push(toggle);
  }
  if (!open) return nodes;
  const list = el("ul", "affected");
  cause.names.forEach((_, index) => {
    const id = cause.entity_ids[index];
    const link = ctx.moreInfo(null, id, undefined, entityHref(id));
    link.dataset.focusKey = `affected-${id}`;
    const name = valueName(cause, index, env.titles);
    const type = integrationName(env.titles, entityDomain(id));
    link.append(el("span", "nm", name), el("small", null, name === type ? id : `${type} · ${id}`));
    const item = el("li");
    item.append(link);
    list.append(item);
  });
  if (total > cause.names.length) {
    const item = el("li");
    item.append(el("span", null, ctx.t("panel_cause_list_more", { count: total - cause.names.length })));
    list.append(item);
  }
  nodes.push(list);
  return nodes;
}

const USED_SHOWN = 4;

function usageNodes(ctx, cause) {
  const usage = usageOf(ctx, cause);
  if (usage.status === "none") return [];
  if (usage.status === "reading") return [el("p", "place", ctx.t("panel_used_reading"))];
  if (!usage.items.length) return [el("p", "place", ctx.t(usage.dashboards ? "panel_used_none" : "panel_used_none_partly"))];
  const list = el("ul", "affected used");
  for (const { kind, id, name } of usage.items.slice(0, USED_SHOWN)) {
    const link = kind === "dashboard" ? ctx.link(null, id, undefined) : ctx.moreInfo(null, id, undefined, entityHref(id));
    link.dataset.focusKey = `used-${id}`;
    link.append(el("span", "nm", name ?? ctx.hass?.states?.[id]?.attributes?.friendly_name ?? id),
      el("small", null, ctx.t(`panel_used_${kind}`)));
    const item = el("li");
    item.append(link);
    list.append(item);
  }
  const rest = usage.items.length - USED_SHOWN;
  if (rest > 0) {
    const item = el("li");
    item.append(el("span", null, ctx.t("panel_used_more", { count: rest })));
    list.append(item);
  }
  return [el("p", "used-title", ctx.t("panel_used_title")), list];
}

// "Kitchen tablet is paused · Undo", over the page until its time is up or the next answer. The same node stays for
// the same note, so a redraw neither starts its fading anew nor makes a screen reader say it twice.
export function flashNode(ctx) {
  const kept = session(ctx);
  const { flash } = kept;
  if (!flash) return null;
  const added = !flash.before ? []
    : flash.restart ? ignoredRestarts(ctx.snapshot).filter((item) => !flash.before.has(repairKey(item)))
      : pauses(ctx.snapshot).filter((item) => !flash.before.has(`${item.kind}|${item.target}`) && isFrom(flash.cause, item));
  const unseen = !flash.node && Date.now() - flash.at > UNSEEN_MS;
  const left = unseen ? 0 : timeLeft(ctx, flash, flash.before || flash.failed ? FLASH_LONG_MS : FLASH_MS);
  if (!left) {
    kept.flash = null;
    return null;
  }
  const drawn = `${added.length}|${kept.busy !== null}`;
  if (flash.node && flash.drawn === drawn) return flash.node;
  const box = el("div", "flash");
  flash.node = box;
  flash.drawn = drawn;
  box.style.setProperty("--left", `${left}ms`);
  box.setAttribute("role", flash.failed ? "alert" : "status");
  box.append(el("span", "t", flash.text));
  if (added.length) {
    const undo = el("button", null, ctx.t("panel_action_undo"));
    undo.type = "button";
    undo.disabled = kept.busy !== null;
    undo.dataset.focusKey = "flash-undo";
    undo.addEventListener("click", () => {
      kept.flash = null;
      void (flash.restart ? countRestart(ctx, added) : resumePauses(ctx, added, flash.name));
    });
    box.append(undo);
  }
  return box;
}

function costMark(ctx, cause) {
  if (cause.cost > 0) return `−${cause.cost}`;
  return ctx.snapshot.causes?.score === 100 ? "0" : "< 1";
}

export function minusNode(ctx, cause) {
  const node = el("span", "cost", costMark(ctx, cause));
  node.setAttribute("aria-label", costText(cause, ctx.texts, ctx.snapshot.causes?.score));
  node.setAttribute("role", "img");
  return node;
}

// The bill: 100, every cause with its share, the score. The shares always add up (panel/causes.py).
export function billNode(ctx, env) {
  const { score } = ctx.snapshot.causes;
  const list = el("ul", "bill");
  const line = (label, points, className = null, rowClass = null) => {
    const item = el("li", rowClass);
    item.append(typeof label === "string" ? el("span", null, label) : label,
      el("span", className ? `p ${className}` : "p", points));
    list.append(item);
  };
  line(ctx.t("panel_why_full"), "100");
  for (const cause of causeItems(ctx.snapshot)) {
    const title = causeTitle(cause, ctx.texts, env);
    const label = ctx.link(null, causeHref(ctx, cause.id), title, ctx.backState ?? null);
    label.dataset.focusKey = `bill-${cause.id}`;
    line(label, costMark(ctx, cause), "minus");
  }
  line(ctx.t("panel_why_total"), String(score), null, "sum");
  return list;
}

export function chevron() {
  return icon("chevron_right");
}

export function effectText(ctx, cause) {
  return causeEffect(cause, ctx.texts);
}

