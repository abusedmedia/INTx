import assert from "node:assert/strict";
import test from "node:test";
import {
  findWorkflowStep,
  inputObjectError,
  mapTemplate,
  readStepTarget,
  readSteps,
  readWorkflowDefinition,
  resolveForeachItems,
  stepTargetValue,
} from "./steps.ts";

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

test("a step can name an agent database call", () => {
  const steps = readSteps([
    {
      id: "s_abcd1234",
      name: "List",
      agentId: "11111111-1111-1111-1111-111111111111",
      callName: "list_sheets",
      args: {},
      retries: 0,
    },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(steps[0]?.toolKey, "");
  assert.equal(steps[0]?.agentId, "11111111-1111-1111-1111-111111111111");
  assert.equal(steps[0]?.callName, "list_sheets");
  assert.equal(stepTargetValue(steps[0]!), "agentdb:11111111-1111-1111-1111-111111111111:list_sheets");
  assert.deepEqual(readStepTarget("agentdb:11111111-1111-1111-1111-111111111111:list_sheets"), {
    agentId: "11111111-1111-1111-1111-111111111111",
    callName: "list_sheets",
  });
});

test("a nested step is found by id", () => {
  const steps = readSteps([
    {
      id: "s_abcd1234",
      name: "Each sheet",
      foreachItems: "{{input.rows}}",
      foreachSteps: [{ id: "s_abcd1235", name: "Fetch", toolKey: "sheets_read", args: {}, retries: 0 }],
    },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(findWorkflowStep(steps, "s_abcd1235")?.name, "Fetch");
  assert.equal(findWorkflowStep(steps, "s_missing00"), null);
});

test("a for each step runs child templates with item and index", () => {
  const steps = readSteps([
    {
      id: "s_abcd1234",
      name: "Each sheet",
      foreachItems: "{{steps.s_list}}",
      foreachSteps: [
        {
          id: "s_abcd1235",
          name: "Fetch",
          toolKey: "sheets_read",
          args: { id: "{{item.spreadsheet_id}}", n: "{{index}}" },
          retries: 0,
        },
      ],
    },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(steps[0]?.foreachItems, "{{steps.s_list}}");
  assert.equal(steps[0]?.foreachSteps?.length, 1);
  const mapped = mapTemplate(steps[0]?.foreachSteps?.[0]?.args, {
    input: {},
    steps: {},
    item: { spreadsheet_id: "sheet-1" },
    index: 2,
  });
  assert.deepEqual(mapped, { id: "sheet-1", n: 2 });
  const whole = mapTemplate("{{item}}", {
    input: {},
    steps: {},
    item: { spreadsheet_id: "sheet-1" },
    index: 0,
  });
  assert.deepEqual(whole, { spreadsheet_id: "sheet-1" });
  const items = resolveForeachItems("{{steps.s_list}}", {
    input: {},
    steps: { s_list: [{ id: "a" }, { id: "b" }] },
  });
  assert.equal("error" in items, false);
  if ("error" in items) return;
  assert.equal(items.items.length, 2);
});

test("for each cannot nest another for each", () => {
  const steps = readSteps([
    {
      id: "s_abcd1234",
      name: "Outer",
      foreachItems: "{{input.rows}}",
      foreachSteps: [
        {
          id: "s_abcd1235",
          name: "Inner",
          foreachItems: "{{item.children}}",
          foreachSteps: [{ id: "s_abcd1236", name: "Leaf", toolKey: "t1", args: {}, retries: 0 }],
        },
      ],
    },
  ]);
  assert.equal("error" in steps, true);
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

test("a definition rejects a step without a tool or database call", () => {
  const definition = readWorkflowDefinition({
    name: "Sync",
    description: "",
    inputSchema: "{}",
    outputMap: "",
    steps: [{ name: "Fetch", toolKey: "Not A Key", args: {}, retries: 1 }],
  });
  assert.equal("error" in definition, true);
});
