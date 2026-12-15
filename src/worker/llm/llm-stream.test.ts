import assert from "node:assert/strict";
import test from "node:test";
import { readAnthropicContent, readPartialThought, readResponsesOutput } from "./llm-reasoning.ts";
import {
  anthropicContentBlocks,
  noteAnthropicEvent,
  noteChatChunk,
  noteCloudflareChunk,
  noteGoogleChunk,
  noteResponsesEvent,
  readSseStream,
  streamErrorMessage,
  takeSseEvents,
  type ChatAccum,
  type CloudflareAccum,
  type GoogleAccum,
  type ResponsesAccum,
} from "./llm-stream.ts";

test("reads an SSE event that arrives in two chunks", () => {
  const first = takeSseEvents("event: content_block_delta\ndata: {\"ty");
  assert.equal(first.events.length, 0);
  const second = takeSseEvents(`${first.rest}pe":"x"}\n\n`);
  assert.equal(second.events[0]?.event, "content_block_delta");
  assert.equal(second.events[0]?.raw, "{\"type\":\"x\"}");
});

test("assembles Anthropic thinking, text, and a tool call", () => {
  const blocks: Array<Record<string, unknown> | undefined> = [];
  const thoughts: string[] = [];
  const events: Array<{ event: string; data: unknown }> = [
    {
      event: "content_block_start",
      data: { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    },
    {
      event: "content_block_delta",
      data: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "The user wants " } },
    },
    {
      event: "content_block_delta",
      data: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "the time." } },
    },
    {
      event: "content_block_delta",
      data: { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
    },
    {
      event: "content_block_start",
      data: { type: "content_block_start", index: 1, content_block: { type: "redacted_thinking", data: "secret" } },
    },
    {
      event: "content_block_start",
      data: { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_1", name: "clock", input: {} } },
    },
    {
      event: "content_block_delta",
      data: { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: "{\"tz\":\"UTC\"}" } },
    },
  ];
  for (const item of events) {
    const thought = noteAnthropicEvent(blocks, item.event, item.data);
    if (thought) thoughts.push(thought);
  }
  const parsed = readAnthropicContent(anthropicContentBlocks(blocks));
  assert.equal(parsed.thought, "The user wants the time.");
  assert.equal(parsed.toolCalls[0]?.name, "clock");
  assert.deepEqual(parsed.toolCalls[0]?.arguments, { tz: "UTC" });
  assert.equal((parsed.blocks[0] as { signature?: string }).signature, "sig");
  assert.deepEqual(thoughts.slice(0, 2), ["The user wants", "The user wants the time."]);
});

test("keeps an OpenAI reasoning summary until the response completes", () => {
  const state: ResponsesAccum = { summary: "", reasoning: "", done: false };
  assert.equal(
    noteResponsesEvent(state, "response.reasoning_summary_text.delta", {
      type: "response.reasoning_summary_text.delta",
      delta: "Add the ",
    }),
    "Add the",
  );
  noteResponsesEvent(state, "response.reasoning_summary_text.delta", {
    type: "response.reasoning_summary_text.delta",
    delta: "numbers.",
  });
  noteResponsesEvent(state, "response.completed", {
    type: "response.completed",
    response: {
      output: [
        { type: "reasoning", summary: [{ type: "summary_text", text: "Add the numbers." }] },
        { type: "message", content: [{ type: "output_text", text: "4" }] },
      ],
      output_text: "4",
      usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
    },
  });
  const parsed = readResponsesOutput(state.output, state.outputText);
  assert.equal(state.summary, "Add the numbers.");
  assert.equal(parsed.thought, "Add the numbers.");
  assert.equal(parsed.text, "4");
  assert.equal(state.done, true);
  assert.deepEqual(state.usage, { promptTokens: 12, completionTokens: 3, totalTokens: 15 });
});

test("grows a Workers AI think tag and keeps the tool call", () => {
  const state: CloudflareAccum = { response: "", reasoning: "" };
  assert.equal(noteCloudflareChunk(state, { response: "<think>Check" }), "Check");
  assert.equal(noteCloudflareChunk(state, { response: " the clock.</think>Noon" }), "Check the clock.");
  noteCloudflareChunk(state, {
    response: "",
    tool_calls: [{ name: "clock", arguments: {} }],
    usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
  });
  assert.equal(readPartialThought(state.response, state.reasoning), "Check the clock.");
  assert.deepEqual(state.tool_calls, [{ name: "clock", arguments: {} }]);
  assert.deepEqual(state.usage, { promptTokens: 8, completionTokens: 2, totalTokens: 10 });
});

test("reads a model error without the raw payload", async () => {
  assert.equal(
    streamErrorMessage("error", { type: "error", error: { message: "Too many tokens." } }),
    "Too many tokens.",
  );
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"response":"Hi"}\n\n'));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  const seen: unknown[] = [];
  await readSseStream(stream, (_event, data) => seen.push(data));
  assert.deepEqual(seen, [{ response: "Hi" }]);
});

test("assembles a chat-completions stream with tool-call fragments", () => {
  const state: ChatAccum = { content: "", reasoning: "", toolCalls: [] };
  assert.equal(noteChatChunk(state, { choices: [{ delta: { reasoning_content: "Look up" } }] }), "Look up");
  noteChatChunk(state, {
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, id: "call-1", function: { name: "clock", arguments: '{"city":' } }],
        },
      },
    ],
  });
  noteChatChunk(state, {
    choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }] } }],
    usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 },
  });
  assert.equal(state.content, "");
  assert.deepEqual(state.toolCalls, [{ id: "call-1", name: "clock", arguments: '{"city":"Paris"}' }]);
  assert.deepEqual(state.usage, { promptTokens: 4, completionTokens: 3, totalTokens: 7 });
});

test("assembles a Gemini stream with a thought and a function call", () => {
  const state: GoogleAccum = { text: "", thought: "", toolCalls: [] };
  assert.equal(
    noteGoogleChunk(state, { candidates: [{ content: { parts: [{ text: "Check", thought: true }] } }] }),
    "Check",
  );
  noteGoogleChunk(state, {
    candidates: [
      {
        content: {
          parts: [{ text: "Noon" }, { functionCall: { name: "clock", args: { city: "Paris" } } }],
        },
      },
    ],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 },
  });
  assert.equal(state.text, "Noon");
  assert.equal(state.thought, "Check");
  assert.deepEqual(state.toolCalls, [{ name: "clock", args: { city: "Paris" } }]);
  assert.deepEqual(state.usage, { promptTokens: 5, completionTokens: 2, totalTokens: 7 });
});
