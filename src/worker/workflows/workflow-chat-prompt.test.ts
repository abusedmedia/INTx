import assert from "node:assert/strict";
import test from "node:test";
import { workflowSavePlan } from "./workflow-builder-plan.ts";
import {
  mergeWorkflowTestNotes,
  readWorkflowTestNote,
  workflowChatPrompt,
  workflowChatReply,
  workflowChatView,
  workflowTestFromJob,
} from "./workflow-chat-prompt.ts";

const CURRENT = {
  name: "Sync",
  description: "Copies rows.",
  inputSchema: '{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}',
  steps: [
    { id: "s_abcd1234", name: "Fetch", toolKey: "sheets_read", args: { q: "{{input.city}}" }, retries: 1 },
  ],
  outputMap: "",
  enabled: true,
};

test("a workflow chat reply keeps prose and applies a fenced workflow", () => {
  const turned = workflowChatReply(
    [
      "The fetch step now uses the city.",
      "```json",
      JSON.stringify({
        name: "Sync",
        steps: [{ id: "s_abcd1234", name: "Fetch", toolKey: "sheets_read", args: { q: "{{input.city}}" }, retries: 1 }],
        enabled: false,
      }),
      "```",
    ].join("\n"),
  );
  assert.equal(turned.error, null);
  assert.match(turned.reply, /fetch step/);
  assert.equal(turned.draft?.name, "Sync");
  assert.equal("enabled" in (turned.draft ?? {}), false);
  const plan = workflowSavePlan(CURRENT, turned.draft ?? {});
  assert.equal("error" in plan, false);
  if ("error" in plan) return;
  assert.equal(plan.definition.steps[0]?.id, "s_abcd1234");
  assert.equal(plan.definition.description, "Copies rows.");
});

test("a workflow chat reply without a workflow stays text", () => {
  const turned = workflowChatReply("The first step reads the sheet.");
  assert.equal(turned.draft, null);
  assert.equal(turned.error, null);
  assert.match(turned.reply, /reads the sheet/);
});

test("a workflow chat choice is stored as the widget", () => {
  const turned = workflowChatReply(
    JSON.stringify({
      type: "selection",
      content: {
        multiple: false,
        prompt: "Which step should change?",
        options: [
          { value: "fetch", label: "Fetch" },
          { value: "write", label: "Write" },
        ],
      },
    }),
  );
  assert.equal(turned.draft, null);
  assert.equal(turned.error, null);
  assert.match(turned.reply, /"type":"selection"/);
});

test("a workflow chat reply reports steps that are not a list", () => {
  const turned = workflowChatReply('```json\n{"steps":"later"}\n```');
  assert.equal(turned.draft, null);
  assert.equal(turned.error, "Send the steps as a list.");
});

test("the workflow chat prompt includes the workflow and the test output", () => {
  const prompt = workflowChatPrompt({
    workflow: workflowChatView(CURRENT),
    tools: [{ key: "sheets_read", name: "Sheets", description: "Reads a sheet.", parameters: ["q"] }],
    databaseCalls: [],
    workflows: [],
    test: {
      status: "error",
      error: "The sheet was empty.",
      input: { city: "Lisbon" },
      output: null,
      steps: [{ id: "s_abcd1234", name: "Fetch", status: "error", output: null, error: "The sheet was empty." }],
    },
  });
  assert.match(prompt, /does not call a model/);
  assert.match(prompt, /s_abcd1234/);
  assert.match(prompt, /sheets_read/);
  assert.match(prompt, /The sheet was empty/);
  assert.match(prompt, /"type":"selection"/);
  assert.match(prompt, /No enabled database calls/);
});

test("a missing test is named in the workflow chat prompt", () => {
  const prompt = workflowChatPrompt({
    workflow: workflowChatView(CURRENT),
    tools: [],
    databaseCalls: [],
    workflows: [],
    test: null,
  });
  assert.match(prompt, /No test has been run/);
  assert.match(prompt, /No enabled tools are available/);
  assert.match(prompt, /No other enabled workflows are available/);
  assert.match(prompt, /workflowId from the workflows list/);
});

test("a test note keeps step output and drops a step with no id", () => {
  const note = readWorkflowTestNote({
    status: "done",
    output: { count: 2 },
    steps: [
      { id: "nope", output: { hidden: true } },
      { id: "s_abcd1234", name: "Fetch", status: "done", output: { rows: [1, 2] }, error: null },
    ],
  });
  assert.equal(note?.status, "done");
  assert.deepEqual(note?.output, { count: 2 });
  assert.equal(note?.steps?.length, 1);
  assert.deepEqual(note?.steps?.[0]?.output, { rows: [1, 2] });
});

test("a test note clips a long step output", () => {
  const note = readWorkflowTestNote({
    status: "done",
    steps: [{ id: "s_abcd1234", output: "x".repeat(20_000) }],
  });
  const output = note?.steps?.[0]?.output;
  assert.equal(typeof output, "string");
  assert.ok(typeof output === "string" && output.length < 20_000);
  assert.ok(JSON.stringify(note).length <= 8000);
});

test("a step test overlays the stored job and keeps the other steps", () => {
  const merged = mergeWorkflowTestNotes(
    {
      status: "done",
      input: { city: "Lisbon" },
      output: { ok: true },
      steps: [
        { id: "s_abcd1234", name: "Fetch", status: "done", output: { rows: 1 } },
        { id: "s_abcd5678", name: "Write", status: "done", output: { wrote: true } },
      ],
    },
    {
      input: { city: "Porto" },
      steps: [{ id: "s_abcd5678", status: "error", output: null, error: "The row was missing." }],
    },
  );
  assert.equal(merged?.status, "done");
  assert.deepEqual(merged?.input, { city: "Porto" });
  assert.deepEqual(merged?.output, { ok: true });
  assert.equal(merged?.steps?.[0]?.output && typeof merged.steps[0].output === "object" ? (merged.steps[0].output as { rows: number }).rows : null, 1);
  assert.equal(merged?.steps?.[1]?.error, "The row was missing.");
});

test("a page job replaces the stored run", () => {
  const merged = mergeWorkflowTestNotes(
    { status: "done", output: { old: true }, steps: [{ id: "s_abcd1234", output: { old: true } }] },
    { status: "error", output: null, error: "Stopped.", steps: [{ id: "s_abcd5678", status: "error", error: "Stopped." }] },
  );
  assert.equal(merged?.status, "error");
  assert.equal(merged?.steps?.length, 1);
  assert.equal(merged?.steps?.[0]?.id, "s_abcd5678");
});

test("a stored job becomes the test note", () => {
  const note = workflowTestFromJob({
    status: "done",
    input: { city: "Lisbon" },
    output: { ok: true },
    error: null,
    steps: [
      {
        id: "s_abcd1234",
        name: "Fetch",
        status: "done",
        input: { q: "Lisbon" },
        output: { ok: true },
        error: null,
      },
    ],
  });
  assert.equal(note?.status, "done");
  assert.deepEqual(note?.output, { ok: true });
  assert.equal(note?.steps?.[0]?.name, "Fetch");
});
