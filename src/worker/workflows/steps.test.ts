import assert from "node:assert/strict";
import test from "node:test";
import { inputObjectError, mapTemplate, readSteps, readWorkflowDefinition } from "./steps.ts";

test("a step list is linear and maps earlier results", () => {
  const steps = readSteps([
    { id: "s_abcd1234", name: "Fetch", toolKey: "t1", args: { q: "{{input.city}}" }, retries: 1 },
    { id: "s_abcd1235", name: "Write", toolKey: "t2", args: { row: "{{steps.s_abcd1234.name}}" }, retries: 0 },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  const first = mapTemplate(steps[0]?.args, { input: { city: "Ada" }, steps: {} });
  assert.deepEqual(first, { q: "Ada" });
  const second = mapTemplate(steps[1]?.args, {
    input: { city: "Ada" },
    steps: { s_abcd1234: { name: "Ada" } },
  });
  assert.deepEqual(second, { row: "Ada" });
});

test("a whole-string reference keeps the value type", () => {
  const value = mapTemplate("{{steps.s_abcd1234.count}}", {
    input: {},
    steps: { s_abcd1234: { count: 3 } },
  });
  assert.equal(value, 3);
});

test("input required fields are checked", () => {
  const schema = JSON.stringify({
    type: "object",
    properties: { city: { type: "string" } },
    required: ["city"],
  });
  assert.equal(inputObjectError(schema, {}), "The input needs city.");
  assert.equal(inputObjectError(schema, { city: "Ada" }), null);
  assert.equal(inputObjectError(schema, { city: 1 }), "city must be string.");
});

test("a definition rejects a step without a tool", () => {
  const definition = readWorkflowDefinition({
    name: "Sync",
    description: "",
    inputSchema: "{}",
    outputMap: "",
    steps: [{ name: "Fetch", toolKey: "Not A Key", args: {}, retries: 1 }],
  });
  assert.equal("error" in definition, true);
});
