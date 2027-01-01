// HAGHS panel: one cause on the screen (v2.6), shared by the start page, the cause's own page and the check-up:
// its text, its answers and what a tap on an answer does. Every answer that writes goes through the panel's action
// layer: a pause directly (one tap, with Undo, because it changes nothing in Home Assistant), everything else through
// the dialogs with their preview.
import { causeAnswers, decides } from "./cause-answers.js";
import { arcNode, costMark, sinceText } from "./cause-parts.js";
import {
  DIRECT, causeDomains, causeItems, causeName, causeTitle, causeWhy, costText,
  entityDomain, findCause, ignoredRestarts, pauses, restartNames, riseText, valueName, valueNames, whatIsLeft,
} from "./causes-model.js";
import { el } from "./dom.js";
import { nextCount } from "./feel-model.js";
import { integrationName, integrationTitles } from "./integration-names.js";
import { issueTexts } from "./issue-titles.js";
import { language } from "./list-pages.js";
import { follow } from "./motion.js";
import { entityHref } from "./overview-lists.js";
import { bulkHooks, hookContext, rowHooks } from "./row-hooks.js";
import { timeLeft } from "./timed.js";
import { placeOf, usageOf } from "./usage.js";
import { REFRESH_TIMED_OUT, awaitRefresh, refreshTimeout, toError } from "./ws.js";

export const PAUSE = "haghs/action/pause";
export const RECALCULATE = "haghs/recalculate";
export const RESUME = "haghs/action/resume";
export const IGNORE_RESTART = "haghs/action/ignore_restart";
export const COUNT_RESTART = "haghs/action/count_restart";
// How long the note after an answer stays: longer where it can be undone or says what went wrong. After that a pause
// ends under Excluded. A note nobody was shown in time (UNSEEN_MS) is dropped.
export const FLASH_MS = 6_000;
export const FLASH_LONG_MS = 10_000;
const UNSEEN_MS = 120_000;

// What outlives one page: the short note after an answer (with its Undo), the running answer, the last failure and the
// score the arc moves on from. Per HAGHS entry, in memory only.
const sessions = new Map();

export function session(ctx) {
  const id = ctx.entry?.entry_id ?? "";
  if (!sessions.has(id)) sessions.set(id, { flash: null, busy: null, failed: null, score: null, turns: new Map() });
  return sessions.get(id);
}

const LEAVING_MS = 1_500;

// Whether this cause's page is about to close, because its answer runs or just worked: until then it stays as it is.
export function leavingCause(ctx, id) {
  const { busy, flash } = session(ctx);
  return busy === id || (flash?.cause?.id === id && Date.now() - flash.at < LEAVING_MS);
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

// The score as an arc. After a change it counts from the last score to the new one, also when the page is drawn anew
// meanwhile. `postpone`: it waits that long before it starts (feel.js: until the points have landed).
export function scoreArc(ctx, score) {
  const move = nextCount(session(ctx), score, Date.now());
  const arc = arcNode(ctx, score);
  if (move) {
    follow(arc, move, arc.show);
    arc.postpone = (ms) => {
      move.at += ms;
    };
  }
  return arc;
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
    kept.busy = null; // drawn by the caller, together with what it says about the result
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

// Whether a row of the start page can be pushed aside to pause its cause: the same answer the cause's page has.
export function canPause(ctx, cause) {
  const links = { page: () => "", settings: () => "" };
  return causeAnswers(cause, ctx.snapshot, ctx.texts, links).some((answer) => answer.run.type === "pause");
}

// The panel allows one recalculation every 10 seconds: a second row pushed right after the first waits for its turn.
const TURN_MS = 4_000;

async function recalculate(ctx, tries = 3) {
  try {
    return await ctx.call(RECALCULATE);
  } catch (error) {
    if (tries <= 0 || toError(error).code !== "rate_limited") throw error;
    await new Promise((resolve) => { setTimeout(resolve, TURN_MS); });
    return recalculate(ctx, tries - 1);
  }
}

// What a new look at a cause found, as the note says it. Only a complete new result can tell. What is left of a cause may
// go by another name there (one value of the device is back), so it counts as open and is named as it is now.
function checkedText(ctx, cause, next) {
  const was = ctx.snapshot;
  if (next?.causes?.complete !== true || next.rev === was.rev) return ctx.t("panel_flash_check_none");
  const open = whatIsLeft(next, cause);
  if (open) return ctx.t("panel_flash_check_open", { title: causeTitle(open, ctx.texts, { ...causeEnv(ctx), snapshot: next }) });
  const said = cause.name ? ctx.t("panel_flash_check_done", { name: cause.name }) : ctx.t("panel_cause_solved");
  const [before, after] = [was.causes.score, next.causes.score];
  return after > before ? `${said} ${riseText(cause, before, after, ctx.texts)}` : said;
}

// "I have taken care of it": looks again now, instead of at the next calculation.
async function checkCause(ctx, cause) {
  const done = await write(ctx, cause.id, () => recalculate(ctx));
  if (done) session(ctx).flash = { text: checkedText(ctx, cause, ctx.latest?.()), before: null, at: Date.now() };
  ctx.redraw();
  return done;
}

export const canCheck = (ctx) => ctx.snapshot?.actions_enabled?.recalculate === true;

export const pauseFromRow = (ctx, cause, name) => inTurn(ctx, cause, (now, as) => pauseCause(now, as, name));
export const checkFromRow = (ctx, cause) => inTurn(ctx, cause, checkCause);

// Rows pushed quickly one after the other are done one after the other, each with the result the one before left. That
// result may not be drawn yet: the page waits for the finger.
async function inTurn(ctx, cause, run) {
  const { turns } = session(ctx);
  if (turns.has(cause.id)) return; // the same row twice
  const before = [...turns.values()].at(-1);
  const turn = (async () => {
    if (before) await before;
    const snapshot = ctx.latest?.() ?? ctx.snapshot;
    const now = snapshot === ctx.snapshot ? ctx : { ...ctx, snapshot };
    const as = findCause(snapshot, cause.id); // with what it costs now
    if (!as && snapshot.causes?.complete === true) return null; // gone by now
    return fromRow(now, cause, run(now, as ?? cause));
  })();
  turns.set(cause.id, turn);
  try {
    await turn;
  } finally {
    turns.delete(cause.id);
  }
}

// The row has no room to say why something did not work, so the note says it.
async function fromRow(ctx, cause, running) {
  if (await running) return;
  const kept = session(ctx);
  if (kept.failed?.key !== cause.id) return; // another answer was still running
  kept.flash = { text: kept.failed.text, before: null, failed: true, at: Date.now() };
  kept.failed = null;
  ctx.redraw();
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
    session(ctx).flash = { text, before, restart: true, cause, at: Date.now() };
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
    line(label, costMark(cause, score), "minus");
  }
  line(ctx.t("panel_why_total"), String(score), null, "sum");
  return list;
}
