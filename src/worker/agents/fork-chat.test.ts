import assert from "node:assert/strict";
import test from "node:test";
import { forkAgentName, messagesThrough } from "./fork-chat.ts";

test("a fork name keeps the original and stays within 80 characters", () => {
  assert.equal(forkAgentName("Agent 1"), "Agent 1 fork");
  assert.equal(forkAgentName("  "), "fork");
  const long = forkAgentName("a".repeat(80));
  assert.equal(long.length, 80);
  assert.equal(long.endsWith(" fork"), true);
});

test("a fork keeps messages through the chosen one", () => {
  const messages = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(messagesThrough(messages, "a"), [{ id: "a" }]);
  assert.deepEqual(messagesThrough(messages, "b"), [{ id: "a" }, { id: "b" }]);
  assert.equal(messagesThrough(messages, "missing"), null);
});
