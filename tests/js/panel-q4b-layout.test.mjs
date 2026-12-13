// node --test: #290 (Q4b) the filter bar layout. In Home Assistant's narrow mode the segmented controls are a grid of
// two columns that flows into rows; the container rule for a card up to 600 px wide flows into columns, so the narrow
// rule must reset the flow, or a narrow card between 441 and 600 px shows each control in one row of four.
import assert from "node:assert/strict";
import { test } from "node:test";

import { DISPLAY_STYLES } from "../../custom_components/haghs/panel/frontend/displays-styles.js";

function rule(styles, selector) {
  const start = styles.indexOf(`${selector} {`);
  assert.ok(start >= 0, `rule ${selector} exists`);
  return styles.slice(start, styles.indexOf("}", start) + 1).replace(/\s+/g, " ");
}

test("narrow mode: the filter controls are two columns that flow into rows, also inside a card up to 600 px", () => {
  const narrow = rule(DISPLAY_STYLES, ":host(.narrow) .filters .seg");
  assert.match(narrow, /grid-template-columns: 1fr 1fr;/);
  assert.match(narrow, /grid-auto-flow: row;/);
  // The container rule it has to win against flows into columns.
  const container = DISPLAY_STYLES.slice(DISPLAY_STYLES.indexOf("@container (max-width: 600px)"));
  assert.match(rule(container, ".zombie-filters .seg"), /grid-auto-flow: column;/);
});
