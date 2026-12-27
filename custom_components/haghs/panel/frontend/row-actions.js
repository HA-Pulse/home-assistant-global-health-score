// HAGHS panel: the reversible actions per row (P4, SPEC items 3 and 4). The zombie and Excluded pages ask
// `zombieActions(item, ctx)` (Ignore) and `exclusionActions(row, ctx)` for their buttons (an empty array: no buttons);
// Disable runs through `runAction` from the zombie row's ⋯ menu. A click
// asks Python for the preview (the command without `confirm`), shows it in the shared dialog and runs the command
// with `confirm: true` only when the admin confirms. Python decides what is allowed: a button shows only while the
// snapshot's `actions_enabled` says so, and the server checks the target again.
//
// ctx: {hass, snapshot, call(type, params) -> Promise (rejects with {code, message}), refresh(), t(key, values)}.
import { DialogError, openDialog, openErrorDialog } from "./dialogs.js";
import { EN } from "./texts.js";
import { format, isDarkColor } from "./view-model.js";
import { REFRESH_TIMED_OUT, awaitRefresh, refreshTimeout } from "./ws.js";

export const COMMANDS = Object.freeze({
  ignore: "haghs/action/ignore",
  unignore: "haghs/action/unignore",
  disable: "haghs/action/disable",
  enable: "haghs/action/enable",
});
// Codes whose message comes from Home Assistant and is shown next to the panel's own text (as in ws.js).
const HA_MESSAGE_CODES = new Set(["not_removable", "ha_refused"]);

function textOf(ctx) {
  if (typeof ctx?.t === "function") return ctx.t;
  if (typeof ctx?.texts === "function") return ctx.texts;
  return (key, values) => format(EN, key, values);
}

export function enabled(ctx, action) {
  return ctx?.snapshot?.actions_enabled?.[action] === true;
}

// The panel's text for a refusal, with Home Assistant's message where it has one (HAGHS's own refusals carry only
// their code as the message: the translated text says it all).
export function errorText(error, t) {
  const code = typeof error?.code === "string" ? error.code : "error";
  const text = t(`panel_error_${code}`);
  if (!HA_MESSAGE_CODES.has(code) || !error?.message || error.message === code) return text;
  return `${text} ${t("panel_error_detail", { message: error.message })}`;
}

// What the ignore and disable dialogs say about the score, from the preview's gain (the score formula, in Python).
export function gainLine(gain, t) {
  if (!gain) return t("panel_dialog_gain_unknown");
  if (gain.points <= 0) return t("panel_dialog_gain_none", { after: gain.score_after });
  return t("panel_dialog_gain_full", { before: gain.score_before, after: gain.score_after });
}

// What still excludes the entity after Unignore (the preview's `still_excluded`): the label and where it sits.
export function remainingReason(remaining, t) {
  const kind = t(`panel_kind_${remaining.kind}`);
  const label = remaining.label ? ` "${remaining.label.name}"` : "";
  const via = remaining.via ? ` ${t(`panel_via_${remaining.via}`)}` : "";
  return `${kind}${label}${via}`;
}

function target(preview) {
  return [preview.entity_id, preview.integration, preview.area_name].filter(Boolean).join(" · ");
}

// What the dialog of one action shows (no DOM, so the tests read it directly).
export function dialogContent(action, preview, t) {
  const name = preview?.name ?? preview?.entity_id ?? "";
  const common = { cancel: t("panel_cancel"), close: t("panel_close"), working: t("panel_dialog_working"),
    destructive: false, choice: null, notes: [] };
  if (action === "ignore") {
    const labels = preview.labels ?? [];
    const label = preview.label?.name ?? "";
    // With more than one ignore label the admin picks one below: the line names none of them.
    let line = labels.length > 1 ? t("panel_dialog_ignore_body_chosen") : t("panel_dialog_ignore_body", { label });
    if (preview.create_label) line = t("panel_dialog_ignore_create");
    else if (preview.adds_ignore_label) line = t("panel_dialog_ignore_reuse", { label });
    const lines = [line];
    return {
      ...common,
      title: t("panel_dialog_ignore_title", { name }),
      lines,
      box: { main: gainLine(preview.gain, t), mono: target(preview) },
      choice: labels.length > 1 ? {
        label: t("panel_dialog_ignore_label"),
        options: labels.map((label) => ({ value: label.label_id, label: label.name })),
        value: preview.label?.label_id ?? labels[0].label_id,
      } : null,
      notes: [t("panel_dialog_ignore_undo")],
      confirm: t("panel_action_ignore"),
    };
  }
  if (action === "disable") {
    return {
      ...common,
      title: t("panel_dialog_disable_title", { name }),
      lines: [t("panel_dialog_disable_body")],
      box: { main: gainLine(preview.gain, t), mono: target(preview) },
      notes: [t("panel_dialog_disable_undo"), t("panel_dialog_disable_hides")],
      confirm: t("panel_action_disable"),
    };
  }
  if (action === "unignore") {
    const label = preview.label?.name ?? "";
    return {
      ...common,
      title: t("panel_dialog_unignore_title", { name }),
      lines: [preview.still_excluded
        ? t("panel_dialog_unignore_still_excluded", { label, reason: remainingReason(preview.still_excluded, t) })
        : t("panel_dialog_unignore_body", { label })],
      box: { main: null, mono: target(preview) },
      notes: preview.would_count ? [t("panel_dialog_would_count")] : [],
      confirm: t("panel_action_resume"),
    };
  }
  if (action === "enable") {
    return {
      ...common,
      title: t("panel_dialog_enable_title", { name }),
      lines: [t("panel_dialog_enable_body")],
      box: { main: null, mono: target(preview) },
      notes: [preview.reload_after_s
        ? t("panel_dialog_enable_reload", { seconds: preview.reload_after_s })
        : t("panel_dialog_enable_restart")],
      confirm: t("panel_action_enable"),
    };
  }
  throw new Error(`unknown action ${action}`);
}

// Ignore that added a new ignore label to the entry: the server says the entry reloads and calculates then.
function reloadsEntry(action, result) {
  return action === "ignore" && result?.reloading === true;
}

// What the dialog says once the action is done: Enable (Home Assistant reloads the integration later) and an Ignore
// that reloads the HAGHS entry.
export function doneNote(action, result, t) {
  if (reloadsEntry(action, result)) return t("panel_ignore_done_reload");
  if (action !== "enable") return null;
  return result?.reload_after_s
    ? t("panel_enable_done_reload", { seconds: result.reload_after_s })
    : t("panel_enable_done_restart");
}

// The action is done, but the snapshot read after it failed: what the dialog says (the done note, if any, first).
// A read that did not end within the limit has no error text of its own.
export function refreshFailedNote(action, result, error, t) {
  const detail = error === REFRESH_TIMED_OUT ? null : errorText(error, t);
  return [doneNote(action, result, t), t("panel_action_refresh_failed"), detail].filter(Boolean).join(" ");
}

function darkOf(ctx) {
  if (ctx?.hass?.themes?.darkMode === true) return true;
  const doc = globalThis.document;
  try {
    return isDarkColor(doc?.defaultView?.getComputedStyle?.(doc.documentElement)
      ?.getPropertyValue("--primary-background-color") ?? "");
  } catch {
    return false;
  }
}

// The last preview asked for: only its answer opens a dialog. A double tap, or a tap on another row while the first
// answer is on its way, gives one dialog, the one tapped last.
let asked = 0;

// One action from click to result: preview, dialog, confirmed call, refresh. Resolves with the command's result,
// or null when nothing was done (refused preview, cancelled). The dialog stays on "working" until the snapshot after
// the action is read, so the row's button comes back only with the new result.
export async function runAction(ctx, action, params, { doc = globalThis.document } = {}) {
  const t = textOf(ctx);
  const type = COMMANDS[action];
  const options = { doc, dark: darkOf(ctx) };
  asked += 1;
  const mine = asked;
  let first;
  try {
    first = await ctx.call(type, { ...params, confirm: false });
    if (mine !== asked) return null;
  } catch (error) {
    if (mine !== asked) return null;
    await openErrorDialog(t(`panel_action_${action === "unignore" ? "resume" : action}`), errorText(error, t),
      t("panel_close"), options).done;
    return null;
  }
  if (first?.code !== "confirm_required" || !first.preview) return null; // nothing to confirm: never write blind
  const content = dialogContent(action, first.preview, t);
  let result = null;
  const opened = openDialog(content, async (choice) => {
    const chosen = choice.value ? { label_id: choice.value } : {};
    try {
      result = await ctx.call(type, { ...params, ...chosen, confirm: true });
    } catch (error) {
      throw new DialogError(errorText(error, t));
    }
    // While the entry reloads, the reload-aware snapshot source updates the page; a refresh now would meet it unloaded.
    if (!reloadsEntry(action, result)) {
      // At most REFRESH_TIMEOUT_MS: the dialog blocks Cancel and Escape while it works.
      const failed = await awaitRefresh(ctx, refreshTimeout(ctx));
      if (failed) return refreshFailedNote(action, result, failed, t);
    }
    return doneNote(action, result, t) ?? undefined;
  }, options);
  const ran = await opened.done;
  return ran ? result : null;
}

// The actions running now, by HAGHS entry, action, entity and label (an Undo removes one label of an entity), with
// every button drawn for that key during the run: the page draws its rows anew on every new result while a dialog
// stays open (one drawing may even show the same button twice), and no new button may start a second run; the end
// enables them all. Entry and label are part of the key: a run for one entry, or for one label, leaves the same
// entity's button of another entry, or for another label, alone.
const running = new Map();

function button(ctx, label, action, params, doc) {
  const item = doc.createElement("button");
  item.type = "button";
  item.className = "btn small";
  item.textContent = label;
  item.setAttribute("aria-label", `${label}: ${params.entity_id}`);
  item.dataset.focusKey = `${action}-${params.entity_id}`;
  const key = [ctx?.entry?.entry_id ?? "", action, params.entity_id, params.label_id ?? ""].join("\n");
  if (running.has(key)) {
    item.disabled = true;
    running.get(key).add(item);
  }
  // One dialog per button: it stays disabled from the click until the preview or the action has ended, also when
  // the row is drawn anew meanwhile (the end enables every button drawn for it).
  item.addEventListener("click", () => {
    if (item.disabled || running.has(key)) return;
    item.disabled = true;
    running.set(key, new Set([item]));
    void runAction(ctx, action, params, { doc }).finally(() => {
      const drawn = running.get(key) ?? new Set();
      running.delete(key);
      item.disabled = false;
      for (const other of drawn) other.disabled = false;
    });
  });
  return item;
}

// The main action of one zombie of the snapshot (`zombies.items[]`): Ignore (b4, U2). Disable sits in the row's ⋯
// menu (row-actions-irreversible.js, zombieMoreMenu), which opens the same Disable dialog through `runAction`.
export function zombieActions(item, ctx, { doc = globalThis.document } = {}) {
  if (!item?.entity_id) return [];
  const t = textOf(ctx);
  if (!enabled(ctx, "ignore")) return [];
  return [button(ctx, t("panel_action_ignore"), "ignore", { entity_id: item.entity_id }, doc)];
}

// The undo of one Excluded row (`exclusions.items[]`): only rows of exactly one entity (SPEC decision 3); labels on a
// device or area, patterns and disabled devices or entries link to their place instead (the page draws those).
export function exclusionActions(row, ctx, { doc = globalThis.document } = {}) {
  const entityId = row?.entity_id;
  const undo = row?.undo;
  if (!entityId || (row.entity_ids?.length ?? 1) !== 1 || !undo) return [];
  const t = textOf(ctx);
  if (undo.kind === "remove_label" && undo.label_id && enabled(ctx, "unignore")) {
    return [button(ctx, t("panel_action_resume"), "unignore", { entity_id: entityId, label_id: undo.label_id }, doc)];
  }
  if (undo.kind === "enable_entity" && enabled(ctx, "enable")) {
    return [button(ctx, t("panel_action_enable"), "enable", { entity_id: entityId }, doc)];
  }
  return [];
}
