import assert from "node:assert/strict";
import test from "node:test";
import {
  admit,
  cancel,
  emptyGate,
  isTopLevelTurn,
  reconcile,
  release,
  TURN_QUEUE_LIMIT,
  type GateState,
} from "./turn-gate.ts";

test("top-level turns take a slot and function does not", () => {
  assert.equal(isTopLevelTurn("chat"), true);
  assert.equal(isTopLevelTurn("schedule"), true);
  assert.equal(isTopLevelTurn("api"), true);
  assert.equal(isTopLevelTurn("mcp"), true);
  assert.equal(isTopLevelTurn("app"), true);
  assert.equal(isTopLevelTurn("function"), false);
});

test("admit grants until the cap, then queues in order", () => {
  let state = emptyGate();
  const first = admit(state, "a", 2);
  state = first.state;
  assert.deepEqual(first.result, { kind: "granted" });
  const second = admit(state, "b", 2);
  state = second.state;
  assert.deepEqual(second.result, { kind: "granted" });
  const third = admit(state, "c", 2);
  state = third.state;
  assert.deepEqual(third.result, { kind: "queued", position: 1 });
  const fourth = admit(state, "d", 2);
  state = fourth.state;
  assert.deepEqual(fourth.result, { kind: "queued", position: 2 });
  assert.deepEqual(state, { active: ["a", "b"], queue: ["c", "d"] });
});

test("admit is idempotent and refuses a full queue", () => {
  const granted = admit({ active: ["a"], queue: [] }, "a", 1);
  assert.deepEqual(granted.result, { kind: "granted" });
  assert.deepEqual(granted.state.active, ["a"]);
  const queued = admit({ active: ["a"], queue: ["b"] }, "b", 1);
  assert.deepEqual(queued.result, { kind: "queued", position: 1 });
  const full = fullQueue();
  const refused = admit(full, "overflow", 1);
  assert.deepEqual(refused.result, { kind: "refused" });
  assert.equal(refused.state.queue.length, TURN_QUEUE_LIMIT);
});

test("release promotes the oldest waiter once", () => {
  const state: GateState = { active: ["a", "b"], queue: ["c", "d"] };
  const first = release(state, "a", 2);
  assert.equal(first.nextRunId, "c");
  assert.deepEqual(first.state, { active: ["b", "c"], queue: ["d"] });
  const again = release(first.state, "a", 2);
  assert.equal(again.nextRunId, null);
  assert.deepEqual(again.state, first.state);
});

test("cancel of a queued id does not promote", () => {
  const state: GateState = { active: ["a"], queue: ["b", "c"] };
  const dropped = cancel(state, "b", 1);
  assert.equal(dropped.nextRunId, null);
  assert.deepEqual(dropped.state, { active: ["a"], queue: ["c"] });
});

test("cancel of an active id promotes the next waiter", () => {
  const dropped = cancel({ active: ["a"], queue: ["b"] }, "a", 1);
  assert.equal(dropped.nextRunId, "b");
  assert.deepEqual(dropped.state, { active: ["b"], queue: [] });
});

test("reconcile drops queue ids that are no longer waiting", () => {
  const next = reconcile(
    { active: [], queue: ["gone", "still"] },
    new Map([
      ["gone", "missing"],
      ["still", "queued"],
    ]),
    1,
  );
  assert.deepEqual(next.state, { active: ["still"], queue: [] });
  assert.deepEqual(next.resume, ["still"]);
});

test("reconcile drops finished ids and resumes queued ones up to the cap", () => {
  const state: GateState = { active: ["gone", "live", "waiting"], queue: ["next", "later"] };
  const phases = new Map([
    ["gone", "finished" as const],
    ["live", "running" as const],
    ["waiting", "queued" as const],
  ]);
  const next = reconcile(state, phases, 2);
  assert.deepEqual(next.state.active, ["live", "waiting"]);
  assert.deepEqual(next.resume, ["waiting"]);
  const raised = reconcile(next.state, new Map([["live", "running"], ["waiting", "queued"]]), 3);
  assert.deepEqual(raised.state, { active: ["live", "waiting", "next"], queue: ["later"] });
  assert.deepEqual(raised.resume, ["waiting", "next"]);
});

function fullQueue(): GateState {
  const queue: string[] = [];
  for (let index = 0; index < TURN_QUEUE_LIMIT; index += 1) queue.push(`q${index}`);
  return { active: ["a"], queue };
}
