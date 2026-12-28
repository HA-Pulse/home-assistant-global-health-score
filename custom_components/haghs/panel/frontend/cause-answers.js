// HAGHS panel: the answers somebody can give to a cause (v2.6), for the start page, the cause's page and the check-up.
// Apart from causes-model.js because only the panel acts: the dashboard card names causes and never loads this. Pure
// functions, no DOM, so `node --test` covers them.
import { failed } from "./causes-model.js";
import { REPAIRS_PATH, devicePath } from "./list-pages.js";
import { entityHref, entryHref } from "./overview-lists.js";
import { limitOf } from "./selection.js";
import { LINKS, format } from "./view-model.js";

export const BACKUP_SETTINGS = "/config/backup/settings";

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
  const ids = (cause.entity_ids ?? []);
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
  // A remote, a printer or a television that answers only while somebody uses it: a pause would end with every use.
  const used = () => bulk("used", "ignore", "used", "used_sub");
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
      used();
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
      used();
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
