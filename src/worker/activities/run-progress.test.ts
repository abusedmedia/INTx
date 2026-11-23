import assert from "node:assert/strict";
import test from "node:test";
import { createProgressWriter, parseRunProgress, serializeRunProgress, type RunProgress } from "./run-progress.ts";

const thinking: RunProgress = {
  thought: "Look it up.",
  steps: [],
  status: "Thinking…",
  turns: null,
  turnLog: [],
};

test("round-trips run progress and drops a broken payload", () => {
  const progress: RunProgress = {
    thought: "Check the clock.",
    status: "Calling Clock…",
    steps: [{ name: "Clock", arguments: "{}", result: "noon", note: "The time.", turn: 1 }],
    turns: 2,
    turnLog: [
      {
        turn: 1,
        thought: "Plan.",
        text: "Checking.",
        reply: "",
        usage: {
          promptTokens: 100,
          completionTokens: 40,
          totalTokens: 140,
          provider: "openai",
          model: "gpt-4o-mini",
          costUsd: 0.0012,
        },
      },
    ],
  };
  assert.deepEqual(parseRunProgress(serializeRunProgress(progress)), progress);
  assert.equal(parseRunProgress(""), null);
  assert.equal(parseRunProgress("nope"), null);
  assert.equal(parseRunProgress(serializeRunProgress({ ...thinking, thought: "x".repeat(9000) }))?.thought.length, 8000);
  assert.equal(parseRunProgress('{"thought":"","steps":[],"status":"Thinking…"}')?.turns, null);
  assert.deepEqual(parseRunProgress('{"thought":"","steps":[],"status":"Thinking…"}')?.turnLog, []);
  assert.equal(parseRunProgress(serializeRunProgress({ ...thinking, turns: 1.5 }))?.turns, null);
  assert.equal(parseRunProgress(serializeRunProgress({ ...thinking, turns: 99 }))?.turns, 32);
});

test("keeps the latest progress and writes a status change immediately", async () => {
  let now = 1_000;
  const writes: string[] = [];
  const writer = createProgressWriter(async (progress) => {
    writes.push(`${progress.status}:${progress.thought}`);
  }, { intervalMs: 60_000, now: () => now });

  writer.update(thinking);
  writer.update({ ...thinking, thought: "Look it up. Then add." });
  await writer.finish();
  assert.deepEqual(writes, ["Thinking…:Look it up. Then add."]);

  now = 1_100;
  writer.update({ ...thinking, thought: "Still going." });
  await Promise.resolve();
  assert.deepEqual(writes, ["Thinking…:Look it up. Then add."]);

  writer.update({ thought: "Still going.", steps: [], status: "Calling Clock…", turns: null, turnLog: [] });
  await writer.finish();
  assert.deepEqual(writes, ["Thinking…:Look it up. Then add.", "Calling Clock…:Still going."]);
});
