import assert from "node:assert/strict";
import test from "node:test";
import { nextRunWait, TURN_WAIT_MS, type WaitClock } from "./turn-wait.ts";

test("queued waiting does not start the run budget", () => {
  const clock: WaitClock = { now: 0, queueDeadline: TURN_WAIT_MS, runDeadline: null };
  const waiting = nextRunWait("queued", clock);
  assert.equal(waiting.action, "poll");
  if (waiting.action === "poll") assert.equal(waiting.clock.runDeadline, null);
  const timedOut = nextRunWait("queued", { ...clock, now: TURN_WAIT_MS });
  assert.deepEqual(timedOut, { action: "timeout", error: "The run is still waiting." });
});

test("the run budget starts when the status becomes running", () => {
  const started = nextRunWait("running", { now: 50_000, queueDeadline: TURN_WAIT_MS, runDeadline: null });
  assert.equal(started.action, "poll");
  if (started.action !== "poll") return;
  assert.equal(started.clock.runDeadline, 50_000 + TURN_WAIT_MS);
  const still = nextRunWait("running", { ...started.clock, now: started.clock.runDeadline! - 1 });
  assert.equal(still.action, "poll");
  const done = nextRunWait("done", started.clock);
  assert.equal(done.action, "finish");
  const expired = nextRunWait("running", { ...started.clock, now: started.clock.runDeadline! });
  assert.deepEqual(expired, { action: "timeout", error: "The run is still going." });
});
