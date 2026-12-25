// HAGHS panel: causes in words (v2.6). Python groups what costs points into causes and counts (panel/causes.py); this
// module turns one cause into its title, its explanation and the answers somebody can give, and the causes together
// into the headline of the start page. Pure functions, no DOM and no score arithmetic of its own, so `node --test`
// covers them.
import { integrationName } from "./integration-names.js";
import { repairTitle } from "./issue-titles.js";
import { entityHref, entryHref } from "./overview-lists.js";
import { REPAIRS_PATH, devicePath } from "./list-pages.js";
import { limitOf } from "./selection.js";
import { LINKS, format } from "./view-model.js";

export const BACKUP_SETTINGS = "/config/backup/settings";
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

function failed(cause) {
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
    case "repairs_more":
    case "updates":
    case "stale":
      return count(texts, `panel_cause_${cause.kind}`, cause.count);
    default:
      return format(texts, `panel_cause_${cause.kind}`, { name });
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
  if (!names.length) return null;
  const shown = names.slice(0, limit);
  if (names.length > limit) shown.push(format(texts, "panel_cause_list_more", { count: names.length - limit }));
  return format(texts, "panel_cause_waits_names", { names: shown.join(", ") });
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

// --- Answers -----------------------------------------------------------------------------------------------------

function on(snapshot, action) {
  return snapshot?.actions_enabled?.[action] === true;
}

// The answers to a cause, each with what a tap does (`run`): wait (nothing, HAGHS keeps checking), pause, bulk (the
// bulk dialog with its preview), ignore_restart (Home Assistant's own Ignore for the repairs), delete_device, delete_entity, backup (their own dialogs), link (into Home Assistant
// or a page of the panel) or more_info. Only what this instance offers right now is listed (`actions_enabled`, `removable`). No answer promises
// points: a cause has one number, what it costs; what an answer brought is said once it is done (`riseText`).
// links: {page(id) -> href, settings(section) -> href}.
export function causeAnswers(cause, snapshot, texts, links) {
  const answers = [];
  const add = (id, title, sub, run) => answers.push({
    id, title: format(texts, `panel_answer_${title}`), sub: format(texts, `panel_answer_${sub}`), run,
  });
  const ids = list(cause.entity_ids);
  const pause = (title, sub) => {
    // An entity Home Assistant has no entry of (no integration then) cannot be paused.
    if (on(snapshot, "pause") && cause.integration) add("pause", title, sub, { type: "pause" });
  };
  const bulk = (id, action, title, sub) => {
    // One run takes a limited number of entries; what is left comes back as the same, smaller cause.
    const targets = ids.slice(0, limitOf(action));
    const single = action === "delete_entity" ? "delete_entity" : action;
    if (on(snapshot, "bulk") && on(snapshot, single) && targets.length) {
      add(id, title, sub, { type: "bulk", action, targets });
    }
  };
  const integration = entryHref(cause.integration ?? "", cause.entry_id);
  const device = cause.device_ids?.length === 1 ? devicePath(cause.device_ids[0]) : null;
  switch (cause.kind) {
    case "integration":
      if (failed(cause) === "retry") {
        add("wait", cause.device_ids?.length === 1 ? "wait" : "wait_many", "wait_sub", { type: "wait" });
        pause("pause", "pause_sub");
        add("gone", "gone_integration", "gone_integration_sub", { type: "link", href: integration });
      } else {
        add("look", "look", "look_integration_sub", { type: "link", href: integration });
        pause("pause_fine", "pause_sub");
      }
      break;
    case "network":
      add("wait", "wait_many", "wait_sub", { type: "wait" });
      pause("pause_many", "pause_many_sub");
      add("look", "look", "look_integration_sub", { type: "link", href: integration });
      break;
    case "device":
      add("wait", "wait", "wait_sub", { type: "wait" });
      pause("pause", "pause_sub");
      if (cause.device_removable && on(snapshot, "delete_device")) {
        add("delete", "delete_device", "delete_sub", { type: "delete_device" });
      } else if (device) {
        add("gone", "delete_device", "gone_device_sub", { type: "link", href: device });
      }
      break;
    case "partial":
      if (device) add("look", "look", "look_device_sub", { type: "link", href: device });
      bulk("disable", "disable", "disable_values", "disable_values_sub");
      pause("pause_fine", "pause_fine_sub");
      break;
    case "leftover":
      if (cause.device_removable && device && on(snapshot, "delete_device")) {
        add("clean", "clean", "clean_sub", { type: "delete_device" });
      } else if (cause.removable) {
        bulk("clean", "delete_entity", "clean", "clean_sub");
      }
      bulk("keep", "ignore", "keep", "keep_sub");
      if (device && !answers.length) add("look", "look", "look_device_sub", { type: "link", href: device });
      break;
    case "entity":
      add("look", "look", "look_entity_sub", { type: "more_info", entityId: ids[0], href: entityHref(ids[0]) });
      pause("pause_fine", "pause_fine_sub");
      if (cause.removable && on(snapshot, "delete_entity")) {
        add("delete", "delete_entity", "delete_sub", { type: "delete_entity" });
      }
      break;
    case "restart":
      add("fix", "restart", "restart_sub", { type: "link", href: REPAIRS_PATH });
      if (on(snapshot, "ignore_restart")) add("ignore", "ignore_restart", "ignore_restart_sub", { type: "ignore_restart" });
      break;
    case "repair":
    case "repairs_more":
      add("fix", "fix", "fix_sub", { type: "link", href: REPAIRS_PATH });
      break;
    case "backup":
    case "backup_missing":
      if (snapshot?.backup?.can_start === true && on(snapshot, "start_backup")) {
        add("backup", "backup_now", "backup_now_sub", { type: "backup" });
      }
      add("settings", "backup_settings", "backup_settings_sub", { type: "link", href: BACKUP_SETTINGS });
      if (cause.kind === "backup_missing") {
        add("elsewhere", "backup_elsewhere", "backup_elsewhere_sub", { type: "link", href: links.settings("backup") });
      }
      break;
    case "updates":
    case "core_lag":
      add("updates", "updates", "updates_sub", { type: "link", href: links.page("updates") });
      break;
    default:
      add("details", "details", "details_sub", { type: "link", href: links.page("details") });
      if (LINKS.config_bonus) add("docs", "docs", "docs_sub", { type: "link", href: LINKS.config_bonus });
  }
  return answers;
}

// Whether the answers decide something ("What applies?") or only say what to do.
export function decides(cause) {
  return ["integration", "network", "device", "partial", "leftover", "entity"].includes(cause.kind);
}

// --- The start page ------------------------------------------------------------------------------------------------

// What must not pass as a small thing, however little it costs right now: without a backup, disk space or stable power
// everything else can be lost.
const SERIOUS = new Set(["backup", "backup_missing", "disk", "power"]);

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
