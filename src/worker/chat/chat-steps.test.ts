import assert from "node:assert/strict";
import test from "node:test";
import { parseChatSteps, serializeChatSteps } from "./chat-steps.ts";

test("round-trips a tool step", () => {
  const raw = serializeChatSteps([
    {
      name: "Current DateTime",
      arguments: "{}",
      result: '{"datetime":"2026-10-20T08:00:00.000Z"}',
      note: "Checking the clock.",
    },
  ]);
  assert.deepEqual(parseChatSteps(raw), [
    {
      name: "Current DateTime",
      arguments: "{}",
      result: '{"datetime":"2026-10-20T08:00:00.000Z"}',
      note: "Checking the clock.",
    },
  ]);
});

test("empty and broken step payloads stay empty", () => {
  assert.equal(serializeChatSteps([]), "");
  assert.deepEqual(parseChatSteps(""), []);
  assert.deepEqual(parseChatSteps("not-json"), []);
  assert.deepEqual(parseChatSteps("[]"), []);
});
