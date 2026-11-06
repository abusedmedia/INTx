import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_AGENT_INSTRUCTIONS, MAX_AGENT_INSTRUCTIONS, normalizeAgentPrompt } from "./agents-defaults.ts";

test("a prompt is trimmed and an empty prompt is allowed", () => {
  assert.deepEqual(normalizeAgentPrompt("  Be brief.  "), { prompt: "Be brief." });
  assert.deepEqual(normalizeAgentPrompt("   "), { prompt: "" });
  assert.equal(DEFAULT_AGENT_INSTRUCTIONS.length > 0, true);
});

test("a prompt past the limit is refused", () => {
  const error = normalizeAgentPrompt("x".repeat(MAX_AGENT_INSTRUCTIONS + 1));
  assert.equal("error" in error, true);
});
