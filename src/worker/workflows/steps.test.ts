import assert from "node:assert/strict";
import test from "node:test";
import {
  findWorkflowStep,
  inputObjectError,
  mapTemplate,
  previewForeachIterations,
  readStepTarget,
  readSteps,
  readWorkflowDefinition,
  resolveForeachItems,
  resolveSleepMs,
  stepTargetValue,
  workflowNestError,
  workflowTestInputError,
  type WorkflowNestNode,
  type WorkflowStepDef,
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

test("a sleep step resolves milliseconds and can live inside for each", () => {
  const steps = readSteps([
    { id: "s_abcd1234", name: "Pause", sleepMs: "1500", args: {}, retries: 0 },
    {
      id: "s_abcd1235",
      name: "Each",
      foreachItems: "{{input.rows}}",
      foreachSteps: [{ id: "s_abcd1236", name: "Wait", sleepMs: "{{input.delayMs}}", args: {}, retries: 0 }],
    },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(steps[0]?.sleepMs, "1500");
  const resolved = resolveSleepMs("{{input.delayMs}}", { input: { delayMs: 250 }, steps: {} });
  assert.equal("error" in resolved, false);
  if ("error" in resolved) return;
  assert.equal(resolved.ms, 250);
  const mixed = readSteps([{ name: "Wait", sleepMs: "1000", toolKey: "t1", args: {}, retries: 0 }]);
  assert.equal("error" in mixed, true);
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

test("for each accepts 200 items and refuses 201", () => {
  const ok = resolveForeachItems("{{input.rows}}", {
    input: { rows: Array.from({ length: 200 }, (_, index) => index) },
    steps: {},
  });
  assert.equal("error" in ok, false);
  if ("error" in ok) return;
  assert.equal(ok.items.length, 200);
  const tooMany = resolveForeachItems("{{input.rows}}", {
    input: { rows: Array.from({ length: 201 }, (_, index) => index) },
    steps: {},
  });
  assert.deepEqual(tooMany, { error: "For each can run at most 200 items." });
});

test("a for each step test runs nested steps once per item", async () => {
  const childA: WorkflowStepDef = {
    id: "s_abcd1235",
    name: "Fetch",
    toolKey: "sheets_read",
    args: { id: "{{item}}" },
    retries: 0,
  };
  const childB: WorkflowStepDef = {
    id: "s_abcd1236",
    name: "Write",
    toolKey: "sheets_write",
    args: { from: "{{steps.s_abcd1235}}" },
    retries: 0,
  };
  const calls: { id: string; item: unknown; index: number; prior: unknown }[] = [];
  const result = await previewForeachIterations(
    ["a", "b"],
    [childA, childB],
    { input: { city: "Paris" }, steps: { s_list: ["a", "b"] } },
    async (child, context) => {
      calls.push({ id: child.id, item: context.item, index: context.index ?? -1, prior: context.steps });
      return { output: { ran: child.id, item: context.item } };
    },
  );
  assert.deepEqual(result, {
    items: [
      {
        index: 0,
        item: "a",
        steps: {
          s_abcd1235: { ran: "s_abcd1235", item: "a" },
          s_abcd1236: { ran: "s_abcd1236", item: "a" },
        },
      },
      {
        index: 1,
        item: "b",
        steps: {
          s_abcd1235: { ran: "s_abcd1235", item: "b" },
          s_abcd1236: { ran: "s_abcd1236", item: "b" },
        },
      },
    ],
  });
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[1], {
    id: "s_abcd1236",
    item: "a",
    index: 0,
    prior: { s_list: ["a", "b"], s_abcd1235: { ran: "s_abcd1235", item: "a" } },
  });
});

test("a for each step test stops when a nested step fails", async () => {
  const child: WorkflowStepDef = {
    id: "s_abcd1235",
    name: "Fetch",
    toolKey: "sheets_read",
    args: {},
    retries: 0,
  };
  const result = await previewForeachIterations(["a", "b"], [child], { input: {}, steps: {} }, async (_step, context) => {
    if (context.item === "b") return { error: "The sheet was missing." };
    return { output: { ok: true } };
  });
  assert.deepEqual(result, { error: "The sheet was missing." });
});

test("a for each step test with no items returns an empty list", async () => {
  const child: WorkflowStepDef = {
    id: "s_abcd1235",
    name: "Fetch",
    toolKey: "sheets_read",
    args: {},
    retries: 0,
  };
  let ran = 0;
  const result = await previewForeachIterations([], [child], { input: {}, steps: {} }, async () => {
    ran += 1;
    return { output: {} };
  });
  assert.equal(ran, 0);
  assert.deepEqual(result, { items: [] });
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

const CHILD = "22222222-2222-2222-2222-222222222222";
const OTHER = "33333333-3333-3333-3333-333333333333";
const DEEP = "44444444-4444-4444-4444-444444444444";

function node(steps: WorkflowStepDef[], enabled = true): WorkflowNestNode {
  return { steps, ownerId: "owner", enabled };
}

function callStep(id: string, workflowId: string): WorkflowStepDef {
  return { id, name: "Call", toolKey: "", workflowId, args: {}, retries: 0 };
}

test("a step can name a workflow", () => {
  const steps = readSteps([
    {
      name: "Sync one",
      workflowId: CHILD,
      args: { spreadsheetId: "{{item.id}}" },
      retries: 1,
    },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(steps[0]?.workflowId, CHILD);
  assert.equal(steps[0]?.toolKey, "");
  assert.equal(stepTargetValue(steps[0]!), `workflow:${CHILD}`);
  assert.deepEqual(readStepTarget(`workflow:${CHILD}`), { workflowId: CHILD });
});

test("a workflow step cannot also name a tool or a database call", () => {
  const withTool = readSteps([{ name: "Sync", workflowId: CHILD, toolKey: "sheets_read", args: {}, retries: 0 }]);
  assert.equal("error" in withTool, true);
  const withDb = readSteps([
    { name: "Sync", workflowId: CHILD, agentId: "11111111-1111-1111-1111-111111111111", callName: "list", args: {}, retries: 0 },
  ]);
  assert.equal("error" in withDb, true);
});

test("for each can call a workflow and cannot itself be a workflow", () => {
  const steps = readSteps([
    {
      id: "s_abcd1234",
      name: "Each sheet",
      foreachItems: "{{input.rows}}",
      foreachSteps: [{ id: "s_abcd1235", name: "Sync", workflowId: CHILD, args: { spreadsheetId: "{{item}}" }, retries: 0 }],
    },
  ]);
  assert.equal("error" in steps, false);
  if ("error" in steps) return;
  assert.equal(steps[0]?.foreachSteps?.[0]?.workflowId, CHILD);
  const mixed = readSteps([
    {
      name: "Each",
      foreachItems: "{{input.rows}}",
      workflowId: CHILD,
      foreachSteps: [{ name: "Sync", toolKey: "t1", args: {}, retries: 0 }],
    },
  ]);
  assert.equal("error" in mixed, true);
});

test("a workflow call graph refuses a cycle and a fourth workflow", () => {
  const self = workflowNestError(
    "11111111-1111-1111-1111-111111111111",
    "owner",
    new Map([
      ["11111111-1111-1111-1111-111111111111", node([callStep("s_abcd1234", "11111111-1111-1111-1111-111111111111")])],
    ]),
  );
  assert.match(self ?? "", /cannot call itself/);

  const cycle = workflowNestError(
    "11111111-1111-1111-1111-111111111111",
    "owner",
    new Map([
      ["11111111-1111-1111-1111-111111111111", node([callStep("s_abcd1234", CHILD)])],
      [CHILD, node([callStep("s_abcd1235", "11111111-1111-1111-1111-111111111111")])],
    ]),
  );
  assert.match(cycle ?? "", /cannot call itself/);

  const deep = workflowNestError(
    "11111111-1111-1111-1111-111111111111",
    "owner",
    new Map([
      ["11111111-1111-1111-1111-111111111111", node([callStep("s_abcd1234", CHILD)])],
      [CHILD, node([callStep("s_abcd1235", OTHER)])],
      [OTHER, node([callStep("s_abcd1236", DEEP)])],
      [DEEP, node([])],
    ]),
  );
  assert.match(deep ?? "", /at most 3/);

  const chain = workflowNestError(
    "11111111-1111-1111-1111-111111111111",
    "owner",
    new Map([
      ["11111111-1111-1111-1111-111111111111", node([callStep("s_abcd1234", CHILD)])],
      [CHILD, node([callStep("s_abcd1235", OTHER)])],
      [OTHER, node([])],
    ]),
  );
  assert.equal(chain, null);
});

test("the test input is text within the job limit", () => {
  assert.equal(workflowTestInputError("{}"), null);
  assert.equal(workflowTestInputError(1), "Send the test input as text.");
  assert.equal(workflowTestInputError("x".repeat(100_001)), "The input is too long.");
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

test("a workflow step accepts a tool preset callable key", () => {
  const definition = readWorkflowDefinition({
    name: "Vendor Sync",
    description: "",
    inputSchema: "{}",
    outputMap: "",
    steps: [
      {
        name: "Search Vendor Mail",
        toolKey: "t0123456789abcdef0123_vendor_search",
        args: { keywords: "{{input.term}}" },
        retries: 0,
      },
    ],
  });
  assert.equal("error" in definition, false);
  if ("error" in definition) return;
  assert.equal(definition.steps[0]?.toolKey, "t0123456789abcdef0123_vendor_search");
});
