import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractToolCalls } from "./tool-calls.ts";

describe("tool calls", () => {
  it("reads flat Llama tool_calls", () => {
    const calls = extractToolCalls({
      tool_calls: [{ name: "current_datetime", arguments: {} }],
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.name, "current_datetime");
  });

  it("reads OpenAI-shaped tool_calls", () => {
    const calls = extractToolCalls({
      tool_calls: [
        {
          id: "1",
          type: "function",
          function: { name: "current_datetime", arguments: "{}" },
        },
      ],
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.name, "current_datetime");
  });
});
