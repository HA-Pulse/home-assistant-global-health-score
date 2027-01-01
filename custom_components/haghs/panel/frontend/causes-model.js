// HAGHS panel: causes in words (v2.6). Python groups what costs points into causes and counts (panel/causes.py); this
// module turns one cause into its title, its explanation and the answers somebody can give, and the causes together
// into the headline of the start page and of the dashboard card (card-view.js), so it stays light: the answers, which
// need the lists and the dialogs' limits, are cause-answers.js. Pure functions, no DOM and no score arithmetic of its own, so `node --test`
// covers them.
import { integrationName } from "./integration-names.js";
import { repairTitle } from "./issue-titles.js";
import { format, sourcesWith } from "./view-model.js";

// From this share of the missing points on, one cause is "almost all" or "most" of them.
const ALMOST_ALL = 0.75;
const MOST = 0.5;
// Up to this many missing points everything left is small.
const SMALL = 5;
const FAILED = { setup_error: "error", migration_error: "error", failed_unload: "unload" };

function count(texts, key, n, values = {}) {
  return format(texts, `${key}_${n === 1 ? "one" : "other"}`, { count: n, ...values });
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

export function causeItems(snapshot) {
  return snapshot?.causes?.complete === true ? list(snapshot.causes.items) : [];
}

export function findCause(snapshot, id) {
  return causeItems(snapshot).find((cause) => cause.id === id) ?? null;
}

// The cause itself or what became of it in another result: a cause that stands for the same devices, entities or repairs.
export function whatIsLeft(snapshot, cause) {
  const parts = ({ device_ids: devices, entity_ids: entities, repairs }) => [
    ...list(devices), ...list(entities), ...list(repairs).map((item) => `${item.domain}/${item.issue_id}`),
  ];
  const own = new Set(parts(cause));
  return findCause(snapshot, cause.id) ?? causeItems(snapshot).find((item) => parts(item).some((part) => own.has(part))) ?? null;
}

// The domains whose names and repair texts the causes need from Home Assistant.
export function causeDomains(items) {
  const domains = items.flatMap((cause) => [cause.integration, ...list(cause.entity_ids).map(entityDomain)]);
  return [...new Set(domains.filter((domain) => typeof domain === "string" && domain))];
}

export function entityDomain(entityId) {
  return String(entityId).split(".", 1)[0];
}

// What one affected entity is called without the device's own name in front ("Battery", not "Terrace sensor
// Battery"). The main entity of a device has just the device's name: what it is ("Media player") says more then.
export function valueName(cause, index, titles = {}) {
  const id = list(cause.entity_ids)[index] ?? "";
  const name = list(cause.names)[index] ?? id;
  if (typeof cause.name !== "string" || !cause.name) return name;
  if (name.trim() === cause.name.trim()) return integrationName(titles, entityDomain(id));
  return name.startsWith(`${cause.name} `) ? name.slice(cause.name.length + 1) : name;
}

// How a failed integration entry is told: it retries by itself ("retry"), it has an error or it did not unload.
export function failed(cause) {
  return FAILED[cause.entry_state] ?? "retry";
}

// What a cause is called, without the sentence around it ("Kitchen tablet"). env: {snapshot, titles, issueTexts}.
export function causeName(cause, texts, env = {}) {
  if (cause.kind === "repair") {
    const wanted = cause.repairs?.[0];
    const row = list(env.snapshot?.repairs?.items)
      .find((item) => item.domain === wanted?.domain && item.issue_id === wanted?.issue_id) ?? wanted;
    const title = repairTitle(env.issueTexts, row);
    // Home Assistant has no text for it (or not yet): the integration's name says more than its keys.
    return title.startsWith(`${row?.domain}: `) ? integrationName(env.titles, row?.domain) : title;
  }
  if (typeof cause.name === "string" && cause.name) return cause.name;
  if (cause.device_ids?.length) return format(texts, "panel_cause_unnamed_device");
  return integrationName(env.titles, cause.integration) ?? "";
}

export function causeTitle(cause, texts, env = {}) {
  const name = causeName(cause, texts, env);
  switch (cause.kind) {
    case "integration":
      return format(texts, `panel_cause_integration_${failed(cause)}`, { name });
    case "network":
      return format(texts, "panel_cause_network", { name, count: cause.device_ids.length });
    case "partial":
      return count(texts, "panel_cause_partial", cause.count, { name, value: valueName(cause, 0, env.titles) });
    default:
      return cause.kind === "repairs_more" || COUNTED.has(cause.kind)
        ? count(texts, `panel_cause_${cause.kind}`, cause.count) : format(texts, `panel_cause_${cause.kind}`, { name });
  }
}

// The short line under a title: how much hangs on it. Null where the title says it already.
export function causeEffect(cause, texts) {
  const n = list(cause.entity_ids).length;
  if (cause.kind === "leftover") return count(texts, "panel_cause_left", n);
  if (cause.kind === "restart") return count(texts, "panel_cause_waits", cause.count);
  if (["integration", "network", "device"].includes(cause.kind) && n > 0) return count(texts, "panel_cause_missing", n);
  return null;
}

// `score`: with a full score (the bonus covers what is wrong) nothing costs a point, not even less than one.
export function costText(cause, texts, score = null) {
  if (score === 100) return format(texts, "panel_cause_cost_none");
  return cause.cost > 0 ? format(texts, "panel_cause_cost", { points: cause.cost }) : format(texts, "panel_cause_cost_small");
}

// What waits for the restart of Home Assistant, by the name its repair gives it, or null when none says one.
export function restartNames(cause, snapshot, texts, limit = 5) {
  if (cause.kind !== "restart") return null;
  const wanted = new Set(list(cause.repairs).map((item) => `${item.domain}/${item.issue_id}`));
  const names = [...new Set(list(snapshot?.repairs?.items)
    .filter((item) => wanted.has(`${item.domain}/${item.issue_id}`))
    .map((item) => item.translation_placeholders?.name).filter((name) => typeof name === "string" && name))];
  return waitsText(names, texts, limit);
}

function waitsText(names, texts, limit = 5) {
  if (!names.length) return null;
  const shown = names.slice(0, limit);
  if (names.length > limit) shown.push(format(texts, "panel_cause_list_more", { count: names.length - limit }));
  return format(texts, "panel_cause_waits_names", { names: shown.join(", ") });
}

// Home Assistant's own notice that it needs a restart (from 2027.1 on, no repair and no points): {title, sub}, or null
// without one. A restart that is a cause already says it all.
export function restartLine(snapshot, texts, titles = {}) {
  const domains = list(snapshot?.restart_notice);
  if (!domains.length || causeItems(snapshot).some((cause) => cause.kind === "restart")) return null;
  const names = [...new Set(domains.map((domain) => integrationName(titles, domain)))];
  return { title: format(texts, "panel_cause_restart"), sub: waitsText(names, texts) };
}

// Why it is one, as sentences.
export function causeWhy(cause, texts) {
  const n = list(cause.entity_ids).length;
  const why = [cause.kind === "partial" ? count(texts, "panel_cause_why_partial", n)
    : format(texts, cause.kind === "integration"
      ? `panel_cause_why_integration_${failed(cause)}` : `panel_cause_why_${cause.kind}`)];
  return why;
}

// The names of what is missing on a device that still answers, or of what is left over, up to `limit`, then how many
// more. Null where the entries themselves stand on the page (at most `DIRECT` of them).
export const DIRECT = 3;

export function valueNames(cause, texts, titles = {}, limit = 5) {
  if (cause.kind !== "partial" && cause.kind !== "leftover") return null;
  if (list(cause.entity_ids).length <= DIRECT) return null;
  const names = list(cause.names).map((_, index) => valueName(cause, index, titles));
  const shown = names.slice(0, limit);
  const rest = list(cause.entity_ids).length - shown.length;
  if (rest > 0) shown.push(format(texts, "panel_cause_list_more", { count: rest }));
  return format(texts, "panel_cause_values", { names: shown.join(", ") });
}

// The question the check-up asks, or null when the title says it all (nothing to decide, only to do).
export function tourQuestion(cause, texts, env = {}) {
  const name = causeName(cause, texts, env);
  const key = {
    device: "off", network: "network", partial: "partial", leftover: "leftover", entity: "entity",
    integration: failed(cause) === "retry" ? "off" : null,
  }[cause.kind];
  if (key === "partial") {
    return count(texts, "panel_tour_ask_partial", cause.count, { name, value: valueName(cause, 0, env.titles) });
  }
  return key ? format(texts, `panel_tour_ask_${key}`, { name }) : null;
}

// --- The start page ------------------------------------------------------------------------------------------------

// What must not pass as a small thing, however little it costs right now: without a backup, disk space or stable power
// everything else can be lost.
const COUNTED = sourcesWith("named");
const SERIOUS = sourcesWith("serious");

// The start page is quiet: hardly any points missing, and nothing serious among them.
export function isCalm(items, missing) {
  return missing <= SMALL && !items.some((cause) => SERIOUS.has(cause.kind));
}

// What an answer brought, once it is done; null without both scores. Where a cause cost more than came back, the rest
// is held by the others (steps and caps of the formula).
export function riseText(cause, before, after, texts) {
  if (typeof before !== "number" || typeof after !== "number") return null;
  const said = [format(texts, after > before ? "panel_flash_rise" : "panel_flash_same", { before, after })];
  if (after > before && after - before < cause.cost) said.push(format(texts, "panel_flash_rest"));
  return said.join(" ");
}

// One sentence for the whole state. `missing`: the points up to 100.
export function headline(items, missing, texts) {
  if (!items.length) return format(texts, "panel_today_clear");
  if (missing <= 0) return format(texts, "panel_today_full");
  if (isCalm(items, missing)) return count(texts, "panel_today_calm", items.length);
  if (items.length === 1) return format(texts, "panel_today_one");
  const share = items[0].cost / missing;
  if (share >= ALMOST_ALL) {
    const [{ kind, device_ids: devices }] = items;
    // An integration entry with one device is that device to the person who owns it (a wall tablet, a robot).
    const what = kind === "device" || kind === "partial" || (kind === "integration" && devices?.length === 1) ? "device"
      : kind === "integration" || kind === "network" ? "integration" : "other";
    return format(texts, `panel_today_almost_${what}`);
  }
  if (share >= MOST) return format(texts, "panel_today_most");
  return format(texts, "panel_today_many", { count: items.length });
}

// Questions per check-up: more would be work, not a check-up.
export const CHECKUP_LIMIT = 10;

// What the check-up card says, or null: one cause is no round, its own card leads there.
export function checkupText(items, texts) {
  if (items.length < 2) return null;
  if (items.length === 2) return format(texts, "panel_checkup_two");
  return items.length <= CHECKUP_LIMIT ? format(texts, "panel_checkup_all", { count: items.length })
    : format(texts, "panel_checkup_first", { count: CHECKUP_LIMIT, total: items.length });
}

// The ignored restart repairs on Excluded: [{domain, issue_id}].
export function ignoredRestarts(snapshot) {
  return list(snapshot?.exclusions?.items).filter((row) => row.undo?.kind === "count_restart")
    .flatMap((row) => list(row.undo.repairs));
}

// The pauses on Excluded: {kind, target, name, entityIds}.
export function pauses(snapshot) {
  return list(snapshot?.exclusions?.items).filter((row) => row.kind === "paused" && row.undo?.kind === "resume")
    .map((row) => ({ kind: row.undo.pause, target: row.undo.target, name: row.name, entityIds: list(row.entity_ids) }));
}

// The calendar day of a time in a time zone, as a number of days.
function dayNumber(time, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time);
  return Math.round(Date.parse(`${parts}T00:00:00Z`) / 86_400_000);
}

// "today, 04:56" or "yesterday, 04:56", "Sunday, 04:56" within the last six days, "9 December" before that, in the
// user's language and Home Assistant's time zone; null for a missing or broken time.
export function sinceDate(iso, locale, timeZone, now = Date.now()) {
  const time = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(time)) return null;
  const age = now - time;
  let options = { day: "numeric", month: "long" };
  if (age < 6 * 86_400_000) options = { weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  else if (age > 300 * 86_400_000) options = { day: "numeric", month: "long", year: "numeric" };
  for (const zone of [timeZone, undefined]) {
    try {
      const days = dayNumber(now, zone) - dayNumber(time, zone);
      if (days === 0 || days === 1) {
        const day = new Intl.RelativeTimeFormat(locale || "en", { numeric: "auto" }).format(-days, "day");
        const clock = new Intl.DateTimeFormat(locale || "en", {
          hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone,
        }).format(time);
        return `${day}, ${clock}`;
      }
      return new Intl.DateTimeFormat(locale || "en", { ...options, timeZone: zone }).format(time);
    } catch {
      // an unknown time zone: the browser's
    }
  }
  return null;
}
