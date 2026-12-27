// HAGHS panel, package P7: the irreversible actions (SPEC items 11 to 13). The pages call these hooks through a
// dynamic import (a missing module means no buttons): `zombieMoreMenu(item, ctx)` for a zombie row (the ⋯ menu, b4:
// Ignore, Disable, Delete entity / Delete device where Home Assistant allows it, Open in Home Assistant), an array of
// DOM nodes (empty when there is nothing to offer); `openUpdateDialog` and `openBackupDialog` for an install and a
// backup. `resultNode(ctx, record)` draws an action-log entry
// with the result `unknown` ("Result unknown" and a link to HA's updates page for an install, to its backup page for
// a backup; null for every other entry).
//
// Python decides, the panel draws: every dialog first asks the server for its preview (the exact list, what HA
// offers) and sends back what it showed; the server checks everything again. The dialogs live in their own shadow
// root on document.body, so a redraw of the page never closes one; they share the look of dialogs.js.
import {
  MENU_STYLES, button, cancelButton, dateText, link, openDialog, refreshFailedText, refreshInto, showError,
} from "./action-dialog.js";
import { anchorMoved, el, entityIdItem, icon, menuViewport, scrollMovesAnchor, scrollRoots } from "./dom.js";
import { idText } from "./id-text.js";
import {
  BACKUP_SETTINGS, CONFIRM_DELETE, applyEntityMessage, backupEventEntity, backupOption, backupResult,
  deleteButtonText, enabled, errorText, installParams, installPhase, installReady, menuPlacement, moreEntries, tr,
  unknownLink,
} from "./irreversible-model.js";
import { EN } from "./texts.js";
import { awaitRefresh, refreshTimeout } from "./ws.js";

// Loaded on demand as one module: what the pages use of it is here.
export * from "./irreversible-model.js";
export { openDialog, refreshFailedText, resultNode } from "./action-dialog.js";

// Ignore: the shared dialog of row-actions.js with its preview.
async function openIgnore(item, ctx) {
  const acts = await import("./row-actions.js");
  return acts.runAction(ctx, "ignore", { entity_id: item.entity_id });
}

// "Disable" and "Disable instead": P4's Disable dialog, the same as the row's Disable button (its preview with the
// gain, the confirmation and the action-log entry; 7-2), while the snapshot turns `disable` on and P4's module is
// there. Otherwise Home Assistant's own entity settings, so a zombie always keeps a way to be disabled.
async function openDisable(item, ctx, anchor) {
  const acts = enabled(ctx?.snapshot, "disable") ? await import("./row-actions.js").catch(() => null) : null;
  if (typeof acts?.runAction === "function") {
    // P4 does nothing when its first answer is no preview to confirm; here the delete dialog is already closed, so
    // the panel says why instead (never silent). A refusal P4 already showed (a rejected call) is not shown twice.
    let first;
    const watched = {
      ...ctx,
      call: async (type, params) => {
        const answer = await ctx.call(type, params);
        if (first === undefined) first = answer ?? null;
        return answer;
      },
    };
    const result = await acts.runAction(watched, "disable", { entity_id: item.entity_id });
    if (first !== undefined && !(first?.code === "confirm_required" && first.preview)) {
      await disableRefused(item, ctx, acts, first, anchor);
    }
    return result;
  }
  return openEntitySettings(item, anchor);
}

// The refusal of a Disable that had no preview: P4's error dialog with P4's text for the code (an unknown or missing
// code: the general error); without P4's dialog module, Home Assistant's own entity settings.
export async function disableRefused(item, ctx, acts, answer, anchor) {
  const dialogs = await import("./dialogs.js").catch(() => null);
  if (typeof dialogs?.openErrorDialog !== "function" || typeof acts.errorText !== "function") {
    openEntitySettings(item, anchor);
    return;
  }
  const code = typeof answer?.code === "string" && answer.code !== "confirm_required"
    && `panel_error_${answer.code}` in EN ? answer.code : "error";
  const t = (key, values) => tr(ctx, key, values);
  const text = acts.errorText({ code, message: answer?.message ?? code }, t);
  await dialogs.openErrorDialog(t("panel_action_disable"), text, t("panel_close"), { doc: document }).done;
}

function openEntitySettings(item, anchor) {
  return openMoreInfo(item, anchor, "settings");
}

// Home Assistant's dialog of the entity (`view` "settings": its settings), from the button or HA's root element.
function openMoreInfo(item, anchor, view = null) {
  const target = anchor?.isConnected ? anchor : document.querySelector("home-assistant");
  const detail = view ? { entityId: item.entity_id, view } : { entityId: item.entity_id };
  target?.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail }));
  return undefined;
}

// --- Delete -------------------------------------------------------------------------------------------------------

export function removedList(ctx, preview) {
  const list = el("ul");
  for (const row of preview.items) {
    const li = el("li");
    if (row.kind === "device") {
      idText(li, tr(ctx, "panel_dialog_delete_device_item", { name: `${row.name ?? row.device_id} (${row.integration_title || row.integration})` }));
    } else {
      // A disabled entity goes with its device too: named so explicitly (Deniz 2026-12-11, round 4).
      const key = row.disabled ? "panel_dialog_delete_disabled_item" : "panel_dialog_delete_entity_item";
      const [before, after] = tr(ctx, key, { entity_id: "\u0000" }).split("\u0000");
      li.append(before ?? "", el("span", null, row.entity_id), after ?? "");
    }
    list.append(li);
  }
  return list;
}

export function whyLines(ctx, preview) {
  const seen = new Map();
  for (const row of preview.items) {
    if (row.kind !== "entity" || !row.zombie || !row.reason) continue;
    const since = dateText(ctx, row.since);
    const text = since ? `${tr(ctx, `panel_reason_${row.reason}`)} (${tr(ctx, "panel_zombie_since", { date: since })})`
      : tr(ctx, `panel_reason_${row.reason}`);
    seen.set(text, true);
  }
  return [...seen.keys()];
}

export async function openDeleteDialog(item, ctx, kind, anchor) {
  const isDevice = kind === "delete_device";
  const title = isDevice
    ? tr(ctx, "panel_dialog_delete_device_title", { name: item.device_name ?? item.device_id })
    : tr(ctx, "panel_dialog_delete_entity_title", { name: item.name ?? item.entity_id });
  const handle = openDialog(title);
  const params = isDevice ? { device_id: item.device_id } : { entity_id: item.entity_id };
  const errorValues = { integration: item.integration ?? "" };

  async function load(notice) {
    let answer;
    try {
      answer = await ctx.call(`haghs/action/${kind}`, params);
    } catch (error) {
      showError(handle, ctx, error, errorValues);
      handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
      if (isDevice && item.device_id) {
        handle.body.append(el("p", null, ""));
        handle.body.lastChild.append(link(tr(ctx, "panel_undo_open_device"), `/config/devices/device/${item.device_id}`));
      }
      return;
    }
    draw(answer.preview, notice);
  }

  function draw(preview, notice) {
    const softer = el("p", "sub", `${tr(ctx, "panel_dialog_delete_softer")} `);
    softer.append(button(tr(ctx, "panel_action_disable_instead"), "chip", () => {
      handle.close();
      void openDisable(item, ctx, anchor);
    }));
    const removed = el("div", "box remove");
    removed.append(el("div", null, tr(ctx, "panel_dialog_delete_list")), removedList(ctx, preview));
    if (preview.unlinked?.length) {
      const kept = el("ul");
      for (const row of preview.unlinked) kept.append(el("li", null, row.entity_id));
      removed.append(el("div", null, tr(ctx, "panel_dialog_delete_unlinked")), kept);
    }
    const why = whyLines(ctx, preview);
    if (why.length) removed.append(el("div", null, `${tr(ctx, "panel_dialog_delete_why")} ${why.join("; ")}.`));
    const warning = el("p", null, tr(ctx, "panel_dialog_delete_warning"));
    const ack = el("label", "ack");
    const box = document.createElement("input");
    box.type = "checkbox";
    ack.append(box, el("span", null, tr(ctx, "panel_dialog_delete_ack")));
    const nodes = notice ? [el("p", "error", notice)] : [];
    nodes.push(removed, warning, softer, ack);
    handle.body.replaceChildren(...nodes);
    const go = button(deleteButtonText(ctx, preview), "danger", async () => {
      go.disabled = true;
      try {
        await ctx.call(`haghs/action/${kind}`, { ...params, confirm: CONFIRM_DELETE, expected: preview.expected });
      } catch (error) {
        if (error?.code === "changed") {
          await load(errorText(ctx, error));
          return;
        }
        showError(handle, ctx, error, errorValues);
        handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
        return;
      }
      // Deleted: no way back (no Cancel), the dialog says it works and closes once the snapshot after the delete is
      // read (the row is gone by then). Closed meanwhile (Escape): nothing more to say.
      const working = button(tr(ctx, "panel_dialog_working"), "danger", () => {});
      working.disabled = true;
      handle.buttons.replaceChildren(working);
      const failed = await awaitRefresh(ctx, refreshTimeout(ctx)); // at most REFRESH_TIMEOUT_MS
      if (handle.closed) return;
      if (failed) {
        handle.body.replaceChildren(el("p", "error", refreshFailedText(ctx, failed)));
        handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
        return;
      }
      handle.close();
    });
    go.disabled = true;
    box.addEventListener("change", () => {
      go.disabled = !box.checked;
    });
    handle.buttons.replaceChildren(cancelButton(handle, ctx), go);
  }

  handle.body.replaceChildren(el("p", "sub", "…"));
  await load(null);
  return handle;
}

// The ⋯ button of a zombie row (b4, U2) and its menu; Escape closes it and gives the focus back to the button.
export function zombieMoreMenu(item, ctx) {
  if (!item?.entity_id) return [];
  const entries = moreEntries(item, ctx.snapshot);
  const wrap = el("span", "hg-irr-more");
  const style = document.createElement("style");
  style.textContent = MENU_STYLES;
  const more = button("", null, () => toggle());
  more.append(icon("dots"));
  more.dataset.focusKey = `more-${item.entity_id}`;
  more.setAttribute("aria-label", tr(ctx, "panel_action_more"));
  more.title = tr(ctx, "panel_action_more");
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  wrap.append(style, more);
  wrap.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu) return;
    event.stopPropagation?.();
    close();
    more.focus?.();
  });
  let menu = null;
  const outside = (event) => {
    if (!event.composedPath().includes(wrap)) close();
  };
  // The menu is fixed to the viewport: scrolling the page or resizing the window closes it (not a scroll inside it).
  // A scroll event does not leave its shadow root, so every root up from the button listens too; and a button that
  // moves or leaves the page (a scrollbar drag, keys, a redraw) closes the menu as well. A scroll that cannot move the
  // button (the search field's own text, b6) leaves it open (scrollMovesAnchor).
  const moved = (event) => {
    if (menu && event?.composedPath?.().includes(menu)) return;
    if (event?.type === "scroll" && !scrollMovesAnchor(event, more)) return;
    close();
  };
  const MOVES = ["scroll", "wheel", "touchmove", "resize"];
  let roots = [];
  let frame = null;
  function watch(start) {
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== "function" || !start) return;
    frame = raf(() => {
      frame = null;
      if (!menu) return;
      if (more.isConnected === false || anchorMoved(start, more.getBoundingClientRect())) close();
      else watch(start);
    });
  }
  function close() {
    menu?.remove();
    menu = null;
    more.setAttribute("aria-expanded", "false");
    document.removeEventListener("click", outside, true);
    for (const type of MOVES) globalThis.removeEventListener?.(type, moved, true);
    for (const root of roots) root.removeEventListener?.("scroll", moved, true);
    roots = [];
    if (frame !== null) globalThis.cancelAnimationFrame?.(frame);
    frame = null;
  }
  function toggle() {
    if (menu) {
      close();
      return;
    }
    menu = el("div", "hg-irr-menu");
    menu.setAttribute("role", "menu");
    for (const entry of entries) {
      const disable = entry.key === "disable";
      const ignore = entry.key === "ignore";
      const open = entry.key === "open";
      const label = open ? "panel_fix_open" : `panel_action_${entry.key}`;
      const node = button(tr(ctx, label), ignore || disable || open ? null : "danger", () => {
        close();
        if (ignore) void openIgnore(item, ctx);
        else if (disable) void openDisable(item, ctx, more);
        else if (open) openMoreInfo(item, more);
        else void openDeleteDialog(item, ctx, entry.key, more);
      });
      node.setAttribute("role", "menuitem");
      node.disabled = !entry.enabled;
      if (entry.note) node.append(el("small", null, tr(ctx, entry.note, entry.values)));
      menu.append(node);
    }
    // b5 (Z-20261214-14): the entity ID, out of the row, as the menu's last entry ("Copy entity ID").
    const copy = entityIdItem(tr(ctx, "panel_action_copy_id"), item.entity_id, { failed: tr(ctx, "panel_copy_failed") });
    copy.setAttribute("role", "menuitem");
    // Closed by the entry itself once the copy worked, with the focus back on ⋯; a failed copy keeps the menu open.
    const own = menu;
    copy.closeMenu = () => {
      // Closed meanwhile (a click elsewhere), or opened anew while the copy ran: the focus stays where the user put it.
      if (menu !== own) return;
      close();
      more.focus?.();
    };
    menu.append(copy);
    wrap.append(menu);
    placeMenu(menu, more);
    more.setAttribute("aria-expanded", "true");
    document.addEventListener("click", outside, true);
    for (const type of MOVES) globalThis.addEventListener?.(type, moved, { capture: true, passive: true });
    roots = scrollRoots(more);
    for (const root of roots) root.addEventListener?.("scroll", moved, { capture: true, passive: true });
    watch(typeof more.getBoundingClientRect === "function" ? more.getBoundingClientRect() : null);
    [...menu.children].find((node) => !node.disabled)?.focus?.(); // the keyboard goes on in the menu
  }
  return [wrap];
}

// scrollRoots and anchorMoved live in dom.js since b4 (the updates row's ⋯ menu uses them too), menuViewport since
// the stable (the same row menu places itself with it), exported here as before.
export { anchorMoved, menuViewport, scrollRoots };

// Puts the open menu next to its button (menuPlacement). It is measured at the fixed origin first: that gives its size
// and corrects for a container that moves the origin of fixed elements (a transform). Without layout (no
// getBoundingClientRect) it stays where the style puts it, under the button.
export function placeMenu(menu, anchor, win = globalThis, doc = win?.document ?? globalThis.document) {
  if (typeof anchor?.getBoundingClientRect !== "function" || typeof menu?.getBoundingClientRect !== "function") return null;
  Object.assign(menu.style, { position: "fixed", top: "0px", left: "0px", right: "auto", maxHeight: "" });
  const origin = menu.getBoundingClientRect();
  const place = menuPlacement(anchor.getBoundingClientRect(), origin, menuViewport(anchor, win, doc));
  Object.assign(menu.style, {
    top: `${place.top - origin.top}px`, left: `${place.left - origin.left}px`, maxHeight: `${place.maxHeight}px`,
  });
  menu.dataset.side = place.up ? "up" : "down";
  return place;
}

// --- Install --------------------------------------------------------------------------------------------------------

function watchEntity(ctx, entityId, onState) {
  const connection = ctx?.hass?.connection;
  if (typeof connection?.subscribeMessage !== "function") return () => {};
  let states = {};
  let unsubscribe = null;
  let stopped = false;
  Promise.resolve(connection.subscribeMessage((message) => {
    states = applyEntityMessage(states, message);
    if (!stopped) onState(states[entityId] ?? null);
  }, { type: "subscribe_entities", entity_ids: [entityId] })).then((unsub) => {
    if (stopped) void Promise.resolve(unsub?.()).catch(() => {});
    else unsubscribe = unsub;
  }, () => {});
  return () => {
    stopped = true;
    const unsub = unsubscribe;
    unsubscribe = null; // once: "done" stops the watch, closing the dialog calls this again
    if (unsub) void Promise.resolve(unsub()).catch(() => {});
  };
}

export async function openUpdateDialog(update, ctx) {
  // A version like "1.43.1-1" stays on one line: its hyphens do not break.
  const version = String(update.latest ?? "").replaceAll("-", "\u2011");
  const handle = openDialog(tr(ctx, "panel_dialog_update_title", { title: update.title ?? update.entity_id, version }));
  handle.body.replaceChildren(el("p", "sub", "…"));
  let preview;
  try {
    preview = (await ctx.call("haghs/action/install_update", { entity_id: update.entity_id, version: update.latest ?? "" })).preview;
  } catch (error) {
    showError(handle, ctx, error);
    handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
    return handle;
  }
  const head = el("p", "sub", tr(ctx, "panel_dialog_update_installed", { version: preview.installed ?? "?" }));
  const notesBox = el("div", "box plain notes");
  notesBox.hidden = true;
  if (preview.has_release_notes) {
    head.append(" · ");
    const notes = link(tr(ctx, "panel_dialog_release_notes"), "#", false);
    notes.addEventListener("click", async (event) => {
      event.preventDefault();
      notesBox.hidden = !notesBox.hidden;
      if (notesBox.hidden || notesBox.dataset.loaded) return;
      notesBox.textContent = "…";
      try {
        const text = await ctx.hass.callWS({ type: "update/release_notes", entity_id: update.entity_id });
        notesBox.textContent = text ?? ""; // plain text, never HTML
        notesBox.dataset.loaded = "1";
      } catch (error) {
        idText(notesBox, errorText(ctx, { code: "ha_refused", message: error?.message }));
      }
    });
    head.append(notes);
  } else if (update.release_url) {
    head.append(" · ", link(tr(ctx, "panel_dialog_release_notes"), update.release_url, true));
  }
  const nodes = [head, notesBox];
  let coreBox = null;
  if (preview.core) {
    nodes.push(el("p", null, tr(ctx, "panel_dialog_update_core")));
    if (preview.installable) {
      // Core restarts Home Assistant: its own tick, as a delete has one (7-1).
      const label = el("label", "ack");
      coreBox = document.createElement("input");
      coreBox.type = "checkbox";
      label.append(coreBox, el("span", null, tr(ctx, "panel_dialog_update_core_ack")));
      nodes.push(label);
    }
  }
  let backupBox = null;
  const option = backupOption(preview);
  if (!preview.installable) {
    nodes.push(el("p", "error", tr(ctx, "panel_dialog_update_not_installable")));
  } else if (option.show) {
    const label = el("label", "ack");
    backupBox = document.createElement("input");
    backupBox.type = "checkbox";
    backupBox.checked = option.checked;
    label.append(backupBox, el("span", null, tr(ctx, "panel_dialog_update_backup")));
    nodes.push(label);
  } else {
    nodes.push(el("p", "sub", tr(ctx, "panel_dialog_update_no_backup")));
  }
  const progress = el("div", "box plain");
  progress.hidden = true;
  nodes.push(progress);
  handle.body.replaceChildren(...nodes);
  const ready = () => installReady(preview, coreBox?.checked === true);
  const install = button(tr(ctx, "panel_dialog_update_button"), "primary", async () => {
    if (!ready()) return;
    install.disabled = true;
    for (const box of [backupBox, coreBox]) if (box) box.disabled = true;
    progressBar(progress, ctx); // at once: Home Assistant may take some seconds to confirm the start
    try {
      await ctx.call("haghs/action/install_update", installParams(update, preview, backupBox?.checked));
    } catch (error) {
      progress.hidden = false;
      progress.replaceChildren(el("p", "error", errorText(ctx, error)));
      install.disabled = !ready();
      for (const box of [backupBox, coreBox]) if (box) box.disabled = false;
      return;
    }
    install.remove();
    showProgress(handle, ctx, progress, update.entity_id, preview.latest);
  });
  install.disabled = !ready();
  coreBox?.addEventListener("change", () => {
    install.disabled = !ready();
  });
  handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"), install);
  return handle;
}

// How long an install that ended may take to show its new version before the dialog says "Result unknown" (the
// server's VERSION_GRACE): an update entity often reports the end of the install before the new version.
export const UNKNOWN_GRACE_MS = 60_000;

// Follows one install for the dialog (7-7, 7-9). The server answers `pending` only once Home Assistant started the
// install, so every state counts from the first one on: a fast install can be over before the first message, and
// "starting" never shows. `show(phase, percent)` draws "running", "done" or "unknown". "done" comes once and ends the
// follow (`finish`: stop watching, refresh once). An ended install without the new version shows "unknown" only when
// neither the version nor a new progress came within the grace; the follow goes on (the version may still show).
export function installFollower(target, { show, finish, setTimer = setTimeout, clearTimer = clearTimeout,
  grace = UNKNOWN_GRACE_MS } = {}) {
  let timer = null;
  let ended = false;
  let unknownShown = false;
  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  return {
    update(state) {
      if (ended) return;
      const { phase, percent } = installPhase(state, target, true);
      if (phase === "unknown") {
        if (timer !== null || unknownShown) return;
        timer = setTimer(() => {
          timer = null;
          if (ended) return;
          unknownShown = true;
          show("unknown", null);
        }, grace);
        return;
      }
      cancel();
      if (phase === "done") {
        ended = true;
        show("done", 100);
        finish?.();
        return;
      }
      unknownShown = false;
      show(phase, percent);
    },
    stop() {
      ended = true;
      cancel();
    },
  };
}

// The running bar and its line, in the dialog's progress box.
function progressBar(box, ctx) {
  box.hidden = false;
  const bar = el("div", "bar indeterminate");
  const fill = el("div");
  bar.append(fill);
  const line = el("p", "sub", tr(ctx, "panel_dialog_update_started"));
  box.replaceChildren(bar, line);
  return { bar, fill, line };
}

function showProgress(handle, ctx, box, entityId, target) {
  const { bar, fill, line } = progressBar(box, ctx);
  let stopWatch = () => {};
  const follower = installFollower(target, {
    show(phase, percent) {
      if (phase === "unknown") {
        bar.hidden = true;
        const where = unknownLink(ctx, "install_update");
        line.replaceChildren(`${tr(ctx, "panel_result_unknown")} · `, link(where.text, where.href, false));
        return;
      }
      bar.hidden = false;
      bar.classList.toggle("indeterminate", percent === null);
      fill.style.width = percent === null ? "" : `${percent}%`;
      if (phase === "done") line.textContent = tr(ctx, "panel_dialog_update_done", { version: target });
      else if (percent === null) line.textContent = tr(ctx, "panel_dialog_update_started");
      else line.textContent = tr(ctx, "panel_dialog_update_progress", { percent });
    },
    finish() {
      stopWatch();
      // One refresh after "done" (7-7); a refresh that fails is said under the line (4-5).
      void refreshInto(ctx, line);
    },
  });
  stopWatch = watchEntity(ctx, entityId, (state) => follower.update(state));
  handle.onClose.push(() => {
    follower.stop();
    stopWatch();
  });
}

// --- Backup ---------------------------------------------------------------------------------------------------------

export function openBackupDialog(ctx) {
  const handle = openDialog(tr(ctx, "panel_dialog_backup_title"));
  const body = el("p", null, `${tr(ctx, "panel_dialog_backup_body")} `);
  body.append(link(tr(ctx, "panel_dialog_backup_settings"), BACKUP_SETTINGS, false));
  const result = el("p", "sub");
  result.hidden = true;
  handle.body.replaceChildren(body, result);
  const start = button(tr(ctx, "panel_action_backup"), "primary", async () => {
    start.disabled = true;
    const eventId = backupEventEntity(ctx.hass);
    const before = eventId ? ctx.hass.states?.[eventId]?.state ?? null : null;
    try {
      await ctx.call("haghs/action/start_backup", { confirm: true });
    } catch (error) {
      result.hidden = false;
      result.className = "error";
      idText(result, errorText(ctx, error));
      if (error?.code === "ha_refused") {
        result.append(" ", link(tr(ctx, "panel_dialog_backup_settings"), BACKUP_SETTINGS, false));
      }
      start.disabled = false;
      return;
    }
    start.remove();
    result.hidden = false;
    result.textContent = tr(ctx, "panel_backup_started");
    if (!eventId) return;
    const stop = watchEntity(ctx, eventId, (state) => {
      const outcome = backupResult(state, before);
      if (outcome === null) return;
      result.className = outcome === "completed" ? "sub" : "error";
      result.textContent = tr(ctx, outcome === "completed" ? "panel_backup_ok" : "panel_backup_failed");
      void refreshInto(ctx, result, outcome === "completed");
    });
    handle.onClose.push(stop);
  });
  handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"), start);
  return handle;
}
