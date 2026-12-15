import assert from "node:assert/strict";
import test from "node:test";
import { TURN_QUEUE_FULL, turnStartFailure, type TurnStartLike } from "./turn-start.ts";

test("a queued start is accepted", () => {
  const started: TurnStartLike = { started: true, runId: "run-1" };
  assert.equal(turnStartFailure(started), null);
});

test("an agent that is already running is a conflict", () => {
  const failed = turnStartFailure({
    started: false,
    runId: "run-1",
    reason: "This agent is already running.",
  });
  assert.deepEqual(failed, {
    error: "This agent is already running.",
    status: 409,
    runId: "run-1",
  });
});

test("a full wait list is refused", () => {
  const failed = turnStartFailure({ started: false, runId: "", reason: TURN_QUEUE_FULL });
  assert.equal(failed?.status, 400);
  assert.equal(failed?.error, TURN_QUEUE_FULL);
  assert.equal(failed?.runId, undefined);
});
