import assert from "node:assert/strict";
import test from "node:test";
import { readAnthropicContent, readPartialThought, readResponsesOutput, splitPartialThink, splitThinkTags } from "./llm-reasoning.ts";

test("splits think tags out of a Workers AI answer", () => {
  const split = splitThinkTags("Hello\n<think>Check the clock first.</think>\n\nThe time is noon.");
  assert.equal(split.thought, "Check the clock first.");
  assert.equal(split.answer, "Hello\n\nThe time is noon.");
});

test("keeps an unclosed think tag as reasoning", () => {
  const split = splitPartialThink("Before <think>still going");
  assert.equal(split.thought, "still going");
  assert.equal(split.answer, "Before");
  assert.equal(readPartialThought("<think>Check", "Look first."), "Look first.\n\nCheck");
});

test("reads Anthropic thinking blocks and ignores redacted data", () => {
  const parsed = readAnthropicContent([
    { type: "thinking", thinking: "The user wants the time.", signature: "sig" },
    { type: "redacted_thinking", data: "secret" },
    { type: "text", text: "It is noon UTC." },
  ]);
  assert.equal(parsed.thought, "The user wants the time.");
  assert.equal(parsed.text, "It is noon UTC.");
  assert.equal(parsed.toolCalls.length, 0);
});

test("prefers OpenAI reasoning text over the summary", () => {
  const parsed = readResponsesOutput(
    [
      {
        type: "reasoning",
        content: [{ type: "reasoning_text", text: "Add the two numbers." }],
        summary: [{ type: "summary_text", text: "Did arithmetic." }],
      },
      { type: "message", content: [{ type: "output_text", text: "4" }] },
    ],
    "",
  );
  assert.equal(parsed.thought, "Add the two numbers.");
  assert.equal(parsed.text, "4");
});
