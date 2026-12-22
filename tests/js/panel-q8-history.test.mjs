// node --test: Q8 on the History page. The entries of one bulk run share a `bulk_id`; the chart draws one tick per
// run ("Disabled 4 entries · Dec 12, 14:02") instead of one per entity, singles keep their own tick and words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";

import { chartView } from "../../custom_components/haghs/panel/frontend/history-chart.js";
import { actionMarks } from "../../custom_components/haghs/panel/frontend/history-model.js";
import { render } from "../../custom_components/haghs/panel/frontend/pages/history.js";
import { EN } from "../../custom_components/haghs/panel/frontend/texts.js";
import { settle } from "./actions-support.mjs";
import { find, pageCtx, t, withDom } from "./panel-q8-fixtures.mjs";
import { validate } from "./schema.mjs";

const SCHEMA = JSON.parse(readFileSync(new URL("../fixtures/panel/schema/history/history.schema.json", import.meta.url)));
const BASE = JSON.parse(readFileSync(new URL("../fixtures/panel/history/history-exclusion.json", import.meta.url)));
const RUN = "c".repeat(32);
const UNDO = "d".repeat(32);

function entry(id, action, target, ts, fields = {}) {
  return { id, ts, action, target, result: "ok", ...fields };
}

// A single ignore, a run of four disables (one refused), an undo run of an unignore and an enable, a run of one delete.
function payload() {
  const actions = [
    entry("s1", "ignore", "sensor.single", "2026-12-09T09:00:00+00:00"),
    ...["a", "b", "c", "d"].map((name, index) => entry(`r${index}`, "disable", `sensor.${name}`,
      "2026-12-09T10:02:00+00:00", { bulk_id: RUN, result: index === 3 ? "refused" : "ok" })),
    entry("u1", "unignore", "sensor.x", "2026-12-09T10:30:00+00:00", { bulk_id: UNDO }),
    entry("u2", "enable", "sensor.y", "2026-12-09T10:30:01+00:00", { bulk_id: UNDO }),
    entry("x1", "delete_entity", "sensor.gone", "2026-12-09T10:45:00+00:00", { bulk_id: "e".repeat(32) }),
  ];
  const value = { ...BASE, actions };
  assert.deepEqual(validate(SCHEMA, value), []);
  return value;
}

test("one tick per bulk run with its count and time; single actions keep their own tick and words", () => {
  const now = Date.parse("2026-12-10T00:00:00Z");
  const chart = chartView(payload(), 7, now, EN, { locale: "en", timeZone: "UTC" });
  assert.deepEqual(chart.actions.map((action) => action.label), [
    "Ignore in HAGHS",
    "Disabled 3 entries · Dec 9, 10:02",
    "2 entries count again · Dec 9, 10:30",
    "Deleted 1 entry · Dec 9, 10:45",
  ]);
  // The run's tick sits at its first entry.
  const single = chartView({ ...payload(), actions: [payload().actions[1]] }, 7, now, EN, { timeZone: "UTC" });
  assert.equal(chart.actions[1].x, single.actions[0].x);
  // Without bulk_id every entry is its own tick, as before.
  const plain = payload().actions.map(({ bulk_id: _drop, ...rest }) => rest);
  assert.equal(actionMarks(plain.filter((action) => action.result === "ok"), EN).length, 7);
});

test("the History page names each run on its action mark; marks that touch are one", async () => {
  const answer = payload();
  const ctx = pageCtx(null, {});
  ctx.call = mock.fn(async () => answer);
  ctx.status = "ok";
  ctx.hass.config.time_zone = "UTC";
  const now = mock.method(Date, "now", () => Date.parse("2026-12-10T00:00:00Z"));
  try {
    await withDom(() => render(ctx));
    await settle();
    assert.deepEqual(ctx.call.mock.calls[0].arguments, ["haghs/history/list", { days: 30 }]);
    const page = await withDom(() => render(ctx));
    const ticks = find(page, (node) => node.tagName === "PATH" && node.getAttribute("class") === "act");
    assert.deepEqual(ticks.map((tick) => tick.textContent.split("\n")), [[
      t("panel_history_marker", { action: EN.panel_action_ignore }),
      "Disabled 3 entries · Dec 9, 10:02",
      "2 entries count again · Dec 9, 10:30",
      "Deleted 1 entry · Dec 9, 10:45",
    ]]);
  } finally {
    now.mock.restore();
  }
});
