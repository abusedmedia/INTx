import assert from "node:assert/strict";
import test from "node:test";
import { runWorkflowCall } from "./nested-call.ts";

const CHILD = "22222222-2222-2222-2222-222222222222";

test("a workflow call returns the child job output", async () => {
  let started = 0;
  const result = await runWorkflowCall({
    workflowId: CHILD,
    depth: 1,
    visited: ["11111111-1111-1111-1111-111111111111"],
    start: async () => {
      started += 1;
      return { jobId: "job-1" };
    },
    read: async () => ({ status: "done", output: { inserted: 50 }, error: null }),
    sleep: async () => {},
    now: () => 0,
  });
  assert.equal(started, 1);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.output, {
    jobId: "job-1",
    status: "done",
    output: { inserted: 50 },
    error: null,
  });
});

test("a child workflow error fails the call and can be retried", async () => {
  const result = await runWorkflowCall({
    workflowId: CHILD,
    depth: 1,
    visited: ["11111111-1111-1111-1111-111111111111"],
    start: async () => ({ jobId: "job-2" }),
    read: async () => ({ status: "error", output: null, error: "The sheet was missing." }),
    sleep: async () => {},
    now: () => 0,
  });
  assert.deepEqual(result, { ok: false, error: "The sheet was missing.", retry: true });
});

test("a workflow call refuses a cycle before it starts", async () => {
  let started = 0;
  const result = await runWorkflowCall({
    workflowId: CHILD,
    depth: 2,
    visited: ["11111111-1111-1111-1111-111111111111", CHILD],
    start: async () => {
      started += 1;
      return { jobId: "job-3" };
    },
    read: async () => ({ status: "done", output: null, error: null }),
  });
  assert.equal(started, 0);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.retry, false);
  assert.match(result.error, /cannot call itself/);
});
