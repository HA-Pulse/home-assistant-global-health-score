// HAGHS panel, Q8: what the Zombies and Excluded pages share for selecting several rows. `bulkPage(ctx, page,
// state)` is null unless the snapshot turns bulk actions on (`actions_enabled.bulk`) and the optional module
// `row-actions-bulk.js` is loaded with an action for this page: the page then draws exactly as without Q8. Otherwise
// it holds the page's selection (per entry, not kept) and draws the Select button, the checkboxes and the bar.
import { el } from "./dom.js";
import { bulkHooks, hookContext } from "./row-hooks.js";
import { createSelection, limitOf, matchingKeys, prune, setMode } from "./selection.js";

export function bulkPage(ctx, page, state) {
  if (ctx.snapshot?.actions_enabled?.bulk !== true) return null;
  const module = bulkHooks(ctx.redraw);
  const offered = module?.offeredActions?.(ctx.snapshot, page) ?? [];
  if (!module || offered.length === 0) return null;
  const entryId = ctx.entry?.entry_id ?? null;
  if (!state.selection || state.bulkEntry !== entryId) {
    state.selection = createSelection();
    state.bulkEntry = entryId;
  }
  const selection = state.selection;
  const t = (key, values) => ctx.t(key, values);
  const limit = limitOf(offered[0]);
  let keys = [];
  const redraw = () => ctx.redraw();

  const run = async (action, targets) => {
    await module.runBulk(hookContext(ctx), {
      action, targets,
      onFinished: (result) => {
        // The skipped and not-run rows stay selected, so the admin can check them.
        selection.ids = new Set(module.remainingTargets(result));
        selection.focusCount = true;
        redraw();
      },
    });
    selection.focusCount = true;
    redraw();
  };

  return {
    on: selection.on,
    selection,
    selectButton: () => module.selectButton(ctx, selection, (on) => {
      setMode(selection, on);
      redraw();
    }),
    // b6: an empty list has nothing to select. A selection left over (the last row went through its own button, which
    // the rows keep while selecting) ends here, so it never comes back later with rows the user did not pick.
    clear() {
      if (selection.on || selection.ids.size > 0) setMode(selection, false);
      // Nothing the ended selection asked for is carried into the next one (focus on its count, a note, the filter).
      selection.focusCount = false;
      selection.announce = null;
      selection.filter = undefined;
    },
    // The matching selectable keys (display order) of the current filter; drops selected rows that left them. `filter`
    // (the search and filter of the page) tells a filter change from an update that took rows off the list, for
    // example after a row's own button (b6: the rows keep their buttons while selecting).
    match(rows, filter = "") {
      keys = matchingKeys(page, rows);
      const changed = selection.filter !== undefined && selection.filter !== filter;
      selection.filter = filter;
      const removed = prune(selection, keys);
      if (removed > 0) {
        const kind = changed ? "pruned" : "left";
        selection.announce = t(`panel_bulk_${kind}_${removed === 1 ? "one" : "other"}`, { count: removed });
      }
      return keys;
    },
    bar(query) {
      const announce = selection.announce ?? null;
      selection.announce = null;
      const bar = module.selectionBar(ctx, {
        selection, keys, query, offered, announce,
        onChange: redraw,
        onLeave: () => {
          setMode(selection, false);
          redraw();
        },
        onRun: (action, targets) => {
          void run(action, targets);
        },
      });
      if (selection.focusCount) {
        selection.focusCount = false;
        const count = bar.dock?.querySelector?.('[data-focus-key="bulk-count"]');
        queueMicrotask(() => count?.focus?.());
      }
      return bar;
    },
    rowCheck: (key, name) => module.rowCheck(ctx, { selection, key, name, keys, limit, onChange: redraw }),
    groupCheck: (groupKeys, name, open, id) => module.groupCheck(ctx, {
      selection, keys: groupKeys.filter((key) => keys.includes(key)), name, id, open, limit, onChange: redraw,
    }),
    // A row that cannot be selected shows its checkbox disabled (b6, Z-20261216-03), so every row keeps its layout.
    disabledCheck: () => module.disabledCheck?.() ?? el("span", "bulk-check"),
    // Escape in the list leaves the selection mode (a dialog is in its own root and keeps its Escape).
    keydown(event) {
      if (event.key !== "Escape" || !selection.on) return;
      setMode(selection, false);
      redraw();
    },
  };
}
