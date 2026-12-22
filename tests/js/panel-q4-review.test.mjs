// node --test: Q4 review fixes (PR #296 /code-review): a failed title request is asked again, the config entries
// are read for a comma-separated list too, once per list (not per result) and again after a failure, and the
// recorder line leaves out the entity filter without a recorder.
import assert from "node:assert/strict";
import { test } from "node:test";

import { integrationTitles, resetIntegrationTitles } from "../../custom_components/haghs/panel/frontend/integration-names.js";

const settle = async () => {
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

test("a failed title request is forgotten: the next drawing asks again and then shows the name", async () => {
  resetIntegrationTitles();
  const calls = [];
  let fail = true;
  const hass = {
    async callWS(message) {
      calls.push(message);
      if (fail) throw new Error("lost");
      return { resources: { "component.zha.title": "Zigbee Home Automation" } };
    },
  };
  assert.deepEqual(integrationTitles(hass, "en", ["zha"], () => {}), {});
  await settle();
  fail = false;
  assert.deepEqual(integrationTitles(hass, "en", ["zha"], () => {}), {});
  await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(integrationTitles(hass, "en", ["zha"], () => {}), { zha: "Zigbee Home Automation" });
  assert.equal(calls.length, 2);
  resetIntegrationTitles();
});
