// node --test: the text sizes of the panel (v2.6.1). Small text for reading, but a field one types into keeps 16 px:
// below that an iPhone zooms in as soon as it is tapped. Nothing falls below 11 px.
import assert from "node:assert/strict";
import { test } from "node:test";

import { BULK_DIALOG_STYLES } from "../../custom_components/haghs/panel/frontend/bulk-dialog.js";
import { DIALOG_STYLES } from "../../custom_components/haghs/panel/frontend/dialogs.js";
import { PAGE_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";
import { STYLES } from "../../custom_components/haghs/panel/frontend/styles.js";

const ALL = STYLES + PAGE_STYLES + DIALOG_STYLES + BULK_DIALOG_STYLES;

/** The bodies of every rule whose selector list names `selector` and that sets a text size. */
function sizes(selector) {
  return [...ALL.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, names]) => names.replace(/\/\*[\s\S]*?\*\//g, "").split(",").some((name) => name.trim() === selector))
    .flatMap(([, , body]) => [...body.matchAll(/font-size: (\d+)px/g)].map((found) => Number(found[1])));
}

test("a field keeps 16 px, so an iPhone does not zoom in on a tap", () => {
  for (const field of [".search", ".input", ".chip-input"]) assert.deepEqual(sizes(field), [16], field);
});

test("the page itself reads at 14 px and no text is smaller than 11 px", () => {
  assert.deepEqual(sizes(":host"), [14]);
  const all = [...ALL.matchAll(/font-size: (\d+)px/g)].map((found) => Number(found[1]));
  assert.ok(all.length > 60);
  assert.ok(Math.min(...all) >= 11, `smallest ${Math.min(...all)} px`);
});
