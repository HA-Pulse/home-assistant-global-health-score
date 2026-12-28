// node --test: the panel payload fixtures (tests/fixtures/panel) against their JSON Schemas, with the same subset
// validator the later panel tests use. Python checks the fixtures against real coordinator runs.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { validate } from "./schema.mjs";

const dir = new URL("../fixtures/panel/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, dir)));
const schema = (kind) => read(`schema/${kind}.schema.json`);
const SCHEMA_OF = { snapshot: "snapshot", exclusions: "snapshot", options: "options", errors: "error", actions: "actions" };
// The sensor-state fixtures of v2.6.0b1 (no payload schema).
const SENSOR_STATES = new Set(["clean.json", "critical.json", "mixed.json", "sketch.json"]);

const payloadFixtures = readdirSync(dir)
  .filter((name) => name.endsWith(".json") && !SENSOR_STATES.has(name))
  .sort();

test("every payload fixture has a schema", () => {
  assert.deepEqual(payloadFixtures, [
    "actions-log.json", "errors-all-codes.json", "exclusions-all-kinds.json", "options-default.json",
    "options-errors.json", "snapshot-cap99.json", "snapshot-healthy.json", "snapshot-incomplete.json",
    "snapshot-many-zombies.json", "snapshot-sample.json", "snapshot-update.json",
  ]);
});

for (const name of payloadFixtures) {
  test(`${name} matches its schema`, () => {
    const kind = SCHEMA_OF[name.split("-")[0]];
    const payload = read(name);
    const items = kind === "error" ? payload : [payload];
    for (const item of items) assert.deepEqual(validate(schema(kind), item), []);
  });
}

test("the many-zombies snapshot carries every zombie", () => {
  const snapshot = read("snapshot-many-zombies.json");
  assert.equal(snapshot.zombies.total, 1200);
  assert.equal(snapshot.zombies.items.length, 1200);
  assert.equal(snapshot.zombies.groups.device.reduce((sum, group) => sum + group.count, 0), 1200);
});

test("the validator reports wrong types, missing and unexpected keys and values outside an enum", () => {
  const s = {
    type: "object",
    properties: { a: { type: "integer" }, b: { type: ["string", "null"] }, c: { enum: ["x", "y"] } },
    required: ["a", "b"],
    additionalProperties: false,
  };
  assert.deepEqual(validate(s, { a: 1, b: null, c: "x" }), []);
  assert.deepEqual(validate(s, { a: 1.5, b: "t" }), ["$.a: expected integer, got number"]);
  assert.deepEqual(validate(s, { a: 1 }), ["$: missing b"]);
  assert.deepEqual(validate(s, { a: 1, b: "t", d: 0 }), ["$: unexpected d"]);
  assert.deepEqual(validate(s, { a: 1, b: "t", c: "z" }), ['$.c: "z" is not one of ["x","y"]']);
  assert.deepEqual(validate({ type: "array", items: { type: "number" } }, [1, 2.5, "3"]), [
    "$[2]: expected number, got string",
  ]);
  assert.deepEqual(validate({ oneOf: [] }, 1), ["$: unsupported schema keyword oneOf"]);
});

test("the validator agrees with Python on a broken snapshot", () => {
  const snapshot = read("snapshot-sample.json");
  const broken = { ...snapshot, scores: { ...snapshot.scores, global: "81" } };
  assert.deepEqual(validate(schema("snapshot"), broken), ["$.scores.global: expected integer, got string"]);
});
