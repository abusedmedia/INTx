import assert from "node:assert/strict";
import test from "node:test";
import {
  replyForTrigger,
  resolveTurnInput,
  turnCallUserId,
  turnInputMessageId,
  turnVisitError,
} from "./turn-input.ts";
import { emptyTriggerSettings } from "../triggers/triggers.ts";

test("a disabled schedule does not start a turn", () => {
  assert.deepEqual(resolveTurnInput("schedule", emptyTriggerSettings(), ""), { skip: true });
});

test("a schedule uses its saved input", () => {
  const settings = { ...emptyTriggerSettings(), scheduleEnabled: true, scheduleInput: " Summarize yesterday. " };
  assert.deepEqual(resolveTurnInput("schedule", settings, "ignored"), { input: "Summarize yesterday." });
});

test("an empty schedule input is a scheduled run", () => {
  const settings = { ...emptyTriggerSettings(), scheduleEnabled: true, scheduleInput: " " };
  assert.deepEqual(resolveTurnInput("schedule", settings, ""), { input: "Scheduled run." });
});

test("a schedule test uses the given input", () => {
  const settings = { ...emptyTriggerSettings(), scheduleEnabled: true, scheduleInput: "Saved." };
  assert.deepEqual(resolveTurnInput("schedule", settings, " Check the queue. ", { scheduleTest: true }), {
    input: "Check the queue.",
  });
  assert.deepEqual(resolveTurnInput("schedule", emptyTriggerSettings(), " ", { scheduleTest: true }), {
    input: "Scheduled run.",
  });
});

test("chat requires a message", () => {
  assert.deepEqual(resolveTurnInput("chat", emptyTriggerSettings(), "  "), {
    error: "Write a message of 4000 characters or fewer.",
  });
  assert.deepEqual(resolveTurnInput("chat", emptyTriggerSettings(), "Hello"), { input: "Hello" });
  assert.deepEqual(resolveTurnInput("chat", emptyTriggerSettings(), "  ", { allowEmpty: true }), {
    input: "",
  });
});

test("an API call can start with an empty input", () => {
  const settings = { ...emptyTriggerSettings(), apiEnabled: true };
  assert.deepEqual(resolveTurnInput("api", settings, " "), { input: "Run now." });
  assert.deepEqual(resolveTurnInput("api", emptyTriggerSettings(), "Hello"), {
    error: "This agent does not accept API calls.",
  });
});

test("an MCP call does not require the API or function switch", () => {
  assert.deepEqual(resolveTurnInput("mcp", emptyTriggerSettings(), "Check the queue."), {
    input: "Check the queue.",
  });
  assert.deepEqual(resolveTurnInput("mcp", emptyTriggerSettings(), " "), { input: "Run now." });
});

test("an app call without API returns plain text", () => {
  assert.deepEqual(replyForTrigger("app", emptyTriggerSettings()), {
    replyMode: "text",
    jsonSchema: null,
  });
});

test("an app call with API on uses the JSON reply schema", () => {
  const settings = {
    ...emptyTriggerSettings(),
    apiEnabled: true,
    apiResponseSchema: JSON.stringify({
      type: "object",
      properties: { answer: { type: "string" } },
      required: ["answer"],
      additionalProperties: false,
    }),
  };
  const reply = replyForTrigger("app", settings);
  assert.equal("error" in reply, false);
  if ("error" in reply) return;
  assert.equal(reply.replyMode, "json");
  assert.ok(reply.jsonSchema);
});

test("an app call with API on and no schema is refused", () => {
  const settings = { ...emptyTriggerSettings(), apiEnabled: true, apiResponseSchema: "" };
  assert.deepEqual(replyForTrigger("app", settings), {
    error: "This agent API has no JSON reply schema.",
  });
});

test("a function call stays inside the call chain", () => {
  assert.equal(turnVisitError("agent-b", ["agent-a"]), null);
  assert.equal(turnVisitError("agent-a", ["agent-a"]), "This agent is already in the call.");
  assert.equal(turnVisitError("agent-e", ["a", "b", "c", "d"]), "This agent is already in the call.");
});

test("a chat input message id is stable for the run", () => {
  assert.equal(turnInputMessageId("run-1"), "run-1:input");
});

test("schedule and API tool calls act as the agent owner", () => {
  assert.equal(turnCallUserId("schedule", "", "owner-1"), "owner-1");
  assert.equal(turnCallUserId("api", "", "owner-1"), "owner-1");
  assert.equal(turnCallUserId("chat", "user-9", "owner-1"), "user-9");
  assert.equal(turnCallUserId("mcp", "user-9", "owner-1"), "user-9");
  assert.equal(turnCallUserId("function", "", "owner-1"), "");
});
