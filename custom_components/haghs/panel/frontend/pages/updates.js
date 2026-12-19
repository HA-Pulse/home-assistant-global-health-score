// Updates page (/haghs/updates, Q4c; reached from the overview's updates row and, b6, its tab): the pending updates
// the last calculation counted, with their versions and entity IDs. Each row Home Assistant can install has P7's
// "Install…" (b6, owner decision B-20261216-104400: also with a single row, counted or waiting; before b6 only with
// more than one counted update): the same dialog as the overview's single Install, which stays as it is
// (row-actions-irreversible.js, openUpdateDialog: its preview from the server, the backup
// choice, the progress) and the same `haghs/action/install_update` command. b4: the row's one main action is
// Install… where it is offered, else "Open in Home Assistant" (the update's own dialog there); next to Install… that
// link sits in the row's ⋯ menu (view-menu.js, rowMenu). One install at a time: while the dialog
// is open or Home Assistant reports an install running, every Install button waits and says why. A missing P7 module
// or an install the snapshot does not allow means no buttons. b5 (Z-20261214-14): at most two lines per row; the
// entity ID sits in every row's ⋯ menu ("Copy entity ID"), next to "Open in Home Assistant" where Install… is the
// main action.
// b6: the updates in their 7-day grace period (#26) follow the counted ones, each with "counts from {date}" and the
// same actions as a counted row; the title's count and the tab count include them.
import { el, entityIdItem } from "../dom.js";
import { DISPLAY_STYLES } from "../displays-styles.js";
import {
  LIST_STYLES, UPDATES_PATH, countsFromDate, installKey, listBody, listHead, listRow, pageHead, plain,
  updatesModel,
} from "../list-pages.js";
import { hookContext, rowHooks } from "../row-hooks.js";
import { rowMenu } from "../view-menu.js";

export const available = true;

// The shell redraws a page only when its own data changed; this page also follows the update entities' running
// state in Home Assistant, so its buttons wait while an install runs that the panel did not start (or whose dialog
// was closed).
export function redrawKey(hass, snapshot) {
  return installKey(snapshot, hass?.states);
}

// ctx.state: the update whose install dialog is open (per entry).
export function pageState(ctx) {
  const state = ctx.state;
  if (state.entryId !== ctx.entry?.entry_id) {
    state.entryId = ctx.entry?.entry_id;
    state.open = null;
    state.failed = null;
  }
  state.open ??= null;
  state.failed ??= null;
  return state;
}

// Opens P7's install dialog for one update; the page knows it is open until the dialog closes (the dialog follows
// the install while it is open; after that Home Assistant's `in_progress` keeps the buttons waiting).
export function openInstall(ctx, state, irreversible, update) {
  if (state.open) return null;
  state.open = update.entity_id;
  state.failed = null;
  ctx.redraw();
  const done = () => {
    if (state.open !== update.entity_id) return;
    state.open = null;
    ctx.redraw();
  };
  // A dialog that does not open frees the buttons, says why on the page and is logged.
  const failed = (error) => {
    console.warn("HAGHS: the install dialog did not open", error);
    if (state.open === update.entity_id) state.failed = String(error?.message ?? error);
    done();
  };
  return Promise.resolve()
    .then(() => irreversible.openUpdateDialog(update, hookContext(ctx)))
    .then((handle) => {
      if (!handle || handle.closed) done();
      else handle.onClose.push(done);
    }, failed);
}

function installButton(ctx, state, irreversible, row, busy) {
  const button = el("button", "btn small", ctx.t("panel_action_install"));
  button.type = "button";
  button.dataset.focusKey = `install-${row.key}`;
  button.disabled = busy !== null;
  if (busy !== null) button.title = ctx.t("panel_updates_busy");
  button.addEventListener("click", () => void openInstall(ctx, state, irreversible, row.update));
  return button;
}

export function render(ctx) {
  const state = pageState(ctx);
  const hooks = rowHooks(ctx.redraw);
  const irreversible = hooks?.irreversible;
  const model = updatesModel(ctx.snapshot, ctx.hass?.states, state.open);
  // Install per row with P7's module there and the action allowed (offersInstall, per row below).
  const offers = typeof irreversible?.openUpdateDialog === "function"
    && typeof irreversible?.offersInstall === "function";
  const page = el("div", "page");
  page.append(el("style", null, DISPLAY_STYLES + LIST_STYLES));
  const card = el("section", "card");
  card.dataset.list = "updates";
  // b6: with updates in the grace period the line under the title says how many of them wait; a single update (then
  // the waiting one) in the singular.
  page.append(model.waiting > 0
    ? pageHead(ctx.t("panel_updates_title"), `${model.total} · ${plain(model.total === 1
      ? ctx.t("panel_cap_updates_waiting_one")
      : ctx.t("panel_cap_updates_waiting", { count: model.waiting }))}`)
    : listHead(ctx, "panel_updates_title", model.total, "panel_cap_updates"));
  let buttons = 0;
  const rows = (row) => {
    const install = offers && row.installable && irreversible.offersInstall(row.update, ctx.snapshot);
    if (install) buttons += 1;
    const open = ctx.moreInfo("open-ha", row.key, ctx.t("panel_fix_open"), UPDATES_PATH);
    open.dataset.focusKey = `open-${row.key}`;
    const copy = entityIdItem(ctx.t("panel_action_copy_id"), row.key, { failed: ctx.t("panel_copy_failed") });
    // b6: a waiting row says from when it counts, in the user's language and Home Assistant's time zone.
    const countsFrom = row.countsFrom
      ? ctx.t("panel_note_updates_waiting_row", { date: countsFromDate(ctx, row.countsFrom) })
      : null;
    return listRow(ctx, {
      key: row.key,
      name: row.name,
      details: [row.versions, countsFrom, row.installable ? null : ctx.t("panel_dialog_update_not_installable")],
      actions: install
        ? [installButton(ctx, state, irreversible, row, model.busy), ...rowMenu(ctx, [open, copy], `more-${row.key}`)]
        : [open, ...rowMenu(ctx, [copy], `more-${row.key}`)],
    });
  };
  const body = listBody(ctx, model, "panel_updates_empty", rows);
  // The wait note only where Install buttons were drawn.
  if (buttons > 0 && model.busy !== null) card.append(el("div", "note", ctx.t("panel_updates_busy")));
  if (state.failed) card.append(el("div", "note", ctx.t("panel_updates_open_failed", { message: state.failed })));
  card.append(...body);
  const foot = el("div", "foot");
  foot.append(ctx.link(null, UPDATES_PATH, ctx.t("panel_sub_updates")));
  card.append(foot);
  page.append(card);
  return page;
}
