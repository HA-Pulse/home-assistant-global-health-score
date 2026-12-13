// HAGHS panel: the optional row actions of later packages (conventions "Parallel P3 / P4 / P7"). P4 ships
// `row-actions.js` (zombieActions, exclusionActions), P7 `row-actions-irreversible.js` (zombieMoreMenu,
// updateActions, backupActions). The pages of P3 draw their buttons only through these hooks: a module that is not
// shipped means no buttons. Loaded once per page load; the pages draw again when the modules are there.
let loaded = null; // {reversible, irreversible} once both imports settled
let loading = null;
const waiting = new Set();

// Import a module, or null when it is not shipped (or fails to load): the page then shows no buttons. Either way
// the console says so: a module that is not there fails as a TypeError (the browser could not fetch it), a warning;
// a shipped module that fails to load or run (a syntax or evaluation error) is an error.
export async function optionalModule(load, name = "a row action module") {
  try {
    return await load();
  } catch (error) {
    if (error instanceof TypeError) {
      console.warn(`HAGHS panel: ${name} is not loaded (not shipped or not reachable); its buttons stay hidden`, error);
    } else {
      console.error(`HAGHS panel: ${name} failed to load; its buttons stay hidden`, error);
    }
    return null;
  }
}

// The hook modules, or null while they load; `redraw` runs once when they are there.
export function rowHooks(redraw, importers = null) {
  if (loaded) return loaded;
  if (typeof redraw === "function") waiting.add(redraw);
  if (!loading) {
    const load = importers ?? {
      reversible: () => import("./row-actions.js"),
      irreversible: () => import("./row-actions-irreversible.js"),
    };
    loading = Promise.all([
      optionalModule(load.reversible, "row-actions.js"),
      optionalModule(load.irreversible, "row-actions-irreversible.js"),
    ]).then(
      ([reversible, irreversible]) => {
        loaded = { reversible, irreversible };
        const callbacks = [...waiting];
        waiting.clear();
        for (const callback of callbacks) callback();
      },
    );
  }
  return null;
}

// Tests only: forget what was loaded.
export function resetRowHooks() {
  loaded = null;
  loading = null;
  waiting.clear();
}

// Q8: the bulk module (row-actions-bulk.js: Select button, checkboxes, bar, runs), or null while it loads or when it is
// not shipped (no Select button then); `redraw` runs once when it is there. Loaded apart from the row hooks, so a
// page without it keeps its row buttons.
let bulkLoaded; // undefined while not settled, then the module or null
let bulkLoading = null;
const bulkWaiting = new Set();

export function bulkHooks(redraw, importer = null) {
  if (bulkLoaded !== undefined) return bulkLoaded;
  if (typeof redraw === "function") bulkWaiting.add(redraw);
  bulkLoading ??= optionalModule(importer ?? (() => import("./row-actions-bulk.js")), "row-actions-bulk.js").then(
    (module) => {
      bulkLoaded = module;
      const callbacks = [...bulkWaiting];
      bulkWaiting.clear();
      for (const callback of callbacks) callback();
    },
  );
  return null;
}

// Tests only: forget the bulk module.
export function resetBulkHooks() {
  bulkLoaded = undefined;
  bulkLoading = null;
  bulkWaiting.clear();
}

// The `ctx` every hook gets: {hass, entryId, snapshot, call(type, params), refresh(), texts(key, vars)}.
export function hookContext(ctx) {
  return {
    hass: ctx.hass,
    entryId: ctx.entry?.entry_id ?? null,
    snapshot: ctx.snapshot,
    call: (type, params) => ctx.call(type, params),
    refresh: () => ctx.refresh(),
    texts: (key, vars) => ctx.t(key, vars),
  };
}

// The nodes one hook returns for one row: [] when the module or the hook is missing, or the hook fails (logged).
export function hookNodes(module, name, ...args) {
  const hook = module?.[name];
  if (typeof hook !== "function") return [];
  try {
    const nodes = hook(...args);
    return Array.isArray(nodes) ? nodes.filter(Boolean) : [];
  } catch (error) {
    console.error(`HAGHS panel: ${name} failed`, error);
    return [];
  }
}
