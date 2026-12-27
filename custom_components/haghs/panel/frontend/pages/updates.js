// Updates page (/haghs/updates): the pending updates in two lists, those that wait for more than a week and cost
// points, and the new ones, each with the day from which it counts. Every row Home Assistant can install has
// "Install", which opens the install dialog (row-actions-irreversible.js, openUpdateDialog: its preview from the
// server, the backup choice, the progress). One install at a time: while the dialog is open or Home Assistant reports
// an install running, every Install button waits and the page says why. A missing module or an install the snapshot
// does not allow means no buttons. A tap on a row opens the update in Home Assistant.
import { el, entityIdItem } from "../dom.js";
import { PAGE_STYLES } from "../displays-styles.js";
import { UPDATES_PATH, countsFromDate, installKey, listRow, pageHead, section, updatesModel } from "../list-pages.js";
import { hookContext, rowHooks } from "../row-hooks.js";
import { afterNodes, checkNodes } from "../update-notes.js";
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

// Why a dialog did not open is no news on the way back.
export function leave(state) {
  if (state) state.failed = null;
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
  const irreversible = rowHooks(ctx.redraw)?.irreversible;
  const model = updatesModel(ctx.snapshot, ctx.hass?.states, state.open);
  const offers = typeof irreversible?.openUpdateDialog === "function" && typeof irreversible?.offersInstall === "function";
  const page = el("div", "page");
  page.append(el("style", null, PAGE_STYLES), pageHead(ctx.t("panel_updates_title")), ...afterNodes(ctx), ...checkNodes(ctx));
  if (model.empty) {
    page.append(el("p", "empty-list", ctx.t(model.empty === "none" ? "panel_updates_empty" : "panel_list_not_checked")));
    return page;
  }
  let buttons = 0;
  const rowOf = (row) => {
    const install = offers && row.installable && irreversible.offersInstall(row.update, ctx.snapshot);
    if (install) buttons += 1;
    const open = ctx.moreInfo(null, row.key, undefined, UPDATES_PATH);
    open.dataset.focusKey = `open-${row.key}`;
    const copy = entityIdItem(ctx.t("panel_action_copy_id"), row.key, { failed: ctx.t("panel_copy_failed") });
    return listRow(ctx, {
      key: row.key,
      name: row.name,
      open,
      details: [
        row.versions,
        row.countsFrom ? ctx.t("panel_note_updates_waiting_row", { date: countsFromDate(ctx, row.countsFrom) }) : null,
        row.installable ? null : ctx.t("panel_dialog_update_not_installable"),
      ],
      actions: [install ? installButton(ctx, state, irreversible, row, model.busy) : null,
        ...rowMenu(ctx, [copy], `more-${row.key}`)],
    });
  };
  const lists = [
    { key: "counted", rows: model.rows.filter((row) => !row.countsFrom) },
    { key: "waiting", rows: model.rows.filter((row) => row.countsFrom) },
  ].filter((part) => part.rows.length).map((part) => {
    const box = el("div", "rowlist");
    box.append(...part.rows.map(rowOf));
    return section(ctx.t(`panel_updates_${part.key}`), ctx.t(`panel_updates_${part.key}_sub`), [box], part.key);
  });
  // Why the Install buttons wait, only where some were drawn; not for the open dialog, which says it itself.
  if (buttons > 0 && model.busy !== null && model.busy !== state.open) page.append(el("p", "note", ctx.t("panel_updates_busy")));
  if (state.failed) page.append(el("p", "note", ctx.t("panel_updates_open_failed", { message: state.failed })));
  page.append(...lists, ctx.link("quiet end-link", UPDATES_PATH, ctx.t("panel_updates_all")));
  return page;
}
