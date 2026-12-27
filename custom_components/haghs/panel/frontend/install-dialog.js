// HAGHS panel: installing one update (P7, a file of its own since v2.7): the dialog with its preview, and the progress
// Home Assistant reports until the new version shows. Its texts and rules without DOM are in irreversible-model.js.
import { button, cancelButton, link, openDialog, refreshInto, showError } from "./action-dialog.js";
import { el } from "./dom.js";
import { idText } from "./id-text.js";
import {
  applyEntityMessage, backupOption, errorText, installParams, installPhase, installReady, tr, unknownLink,
} from "./irreversible-model.js";
import { checkLines } from "./update-notes.js";

// Follows one entity while a dialog is open; returns the end of it.
export function watchEntity(ctx, entityId, onState) {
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

// The dialog of one update: its preview from the server, the release notes, the backup, and for Home Assistant itself
// what speaks against it right now.
export async function openUpdateDialog(update, ctx) {
  const handle = openDialog(titleText(update, update.latest, ctx));
  await loadPreview(handle, update, ctx);
  return handle;
}

// A version like "1.43.1-1" stays on one line: its hyphens do not break.
function titleText(update, version, ctx) {
  return tr(ctx, "panel_dialog_update_title", {
    title: update.title ?? update.entity_id, version: String(version ?? "").replaceAll("-", "\u2011"),
  });
}

// `notice`: why the dialog starts over (a newer version came out while it was open).
async function loadPreview(handle, update, ctx, notice = null) {
  handle.body.replaceChildren(el("p", "sub", "…"));
  let preview;
  try {
    preview = (await ctx.call("haghs/action/install_update", { entity_id: update.entity_id, version: update.latest ?? "" })).preview;
  } catch (error) {
    showError(handle, ctx, error);
    handle.buttons.replaceChildren(cancelButton(handle, ctx, "panel_close"));
    return;
  }
  // What Home Assistant offers now, which can be newer than the row that was tapped.
  handle.heading.textContent = titleText(update, preview.latest, ctx);
  draw(handle, update, ctx, preview, notice);
}

function tick(text, checked) {
  const label = el("label", "ack");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = checked;
  label.append(box, el("span", null, text));
  return { label, box };
}

// The installed version and the way to the release notes: Home Assistant's own text, or the link of the update.
function headNodes(update, ctx, preview) {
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
  return [head, notesBox];
}

// What speaks against an update of Home Assistant right now (update-notes.js), in short.
function checkNodes(update, ctx) {
  const [whole, ...asks] = checkLines(ctx, (key, values) => tr(ctx, key, values), update);
  if (!whole) return [];
  const box = el("div", "box plain");
  box.append(el("div", null, whole), ...asks.map((line) => el("div", "sub", line)));
  return [box];
}

function draw(handle, update, ctx, preview, notice) {
  const nodes = [...(notice ? [el("p", "error", notice)] : []), ...headNodes(update, ctx, preview)];
  let coreBox = null;
  if (preview.core) {
    nodes.push(...checkNodes(update, ctx), el("p", null, tr(ctx, "panel_dialog_update_core")));
    if (preview.installable) {
      // Core restarts Home Assistant: its own tick, as a delete has one (7-1).
      const ack = tick(tr(ctx, "panel_dialog_update_core_ack"), false);
      coreBox = ack.box;
      nodes.push(ack.label);
    }
  }
  let backupBox = null;
  const option = backupOption(preview);
  if (!preview.installable) {
    nodes.push(el("p", "error", tr(ctx, "panel_dialog_update_not_installable")));
  } else if (option.show) {
    const backup = tick(tr(ctx, "panel_dialog_update_backup"), option.checked);
    backupBox = backup.box;
    nodes.push(backup.label);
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
      if (error?.code === "changed") {
        // Another version came out while the dialog was open: it starts over with that one (7-10).
        await loadPreview(handle, update, ctx, tr(ctx, "panel_dialog_update_changed"));
        return;
      }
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
