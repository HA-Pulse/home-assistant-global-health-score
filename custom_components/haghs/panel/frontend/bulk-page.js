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
      // Nothing the ended selection asked for is carried into the next one (focus on its count, a note).
      selection.focusCount = false;
      selection.announce = null;
    },
    // The matching selectable keys (display order) of the current filter and search; drops selected rows that left
    // them. `listed` (every row of the page in the snapshot, before filter and search) tells why: a dropped row still
    // listed and selectable is hidden by the filter or search; one still listed (as its own row or inside a device's
    // row) but no longer selectable changed with an update (for example its label moved to its device); one no longer
    // listed left with an update, for example after its own button (b6: the rows keep their buttons while selecting).
    // The view switching filters by itself (Excluded falls back to "all" while the chosen filter has no rows) changes
    // nothing about that.
    match(rows, listed = []) {
      keys = matchingKeys(page, rows);
      const list = Array.isArray(listed) ? listed : [];
      const selectableNow = new Set(matchingKeys(page, list));
      const onList = new Set(list.flatMap((row) => [row?.entity_id, ...(row?.entity_ids ?? [])]).filter(Boolean));
      const before = [...selection.ids];
      prune(selection, keys);
      const dropped = before.filter((key) => !selection.ids.has(key));
      const counts = { pruned: 0, changed: 0, left: 0 };
      for (const key of dropped) {
        if (selectableNow.has(key)) counts.pruned += 1;
        else if (onList.has(key)) counts.changed += 1;
        else counts.left += 1;
      }
      const notes = Object.entries(counts).filter(([, count]) => count > 0)
        .map(([kind, count]) => t(`panel_bulk_${kind}_${count === 1 ? "one" : "other"}`, { count }));
      if (notes.length > 0) selection.announce = notes.join(" ");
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
