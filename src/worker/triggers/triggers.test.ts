import assert from "node:assert/strict";
import test from "node:test";
import {
  bearerToken,
  isAgentRunRequest,
  hashToken,
  inputFromToolArguments,
  isTriggerInput,
  normalizeTriggerInput,
  readFunctionParameters,
  tokenHashMatches,
  triggerError,
  type TriggerInput,
} from "./triggers.ts";

function input(patch: Partial<TriggerInput> = {}): TriggerInput {
  return normalizeTriggerInput({
    scheduleEnabled: false,
    scheduleCron: "",
    scheduleInput: "",
    apiEnabled: false,
    apiResponseSchema: "",
    webhookEnabled: false,
    webhookUrl: "",
    mcpEnabled: false,
    ...patch,
  });
}

test("accepts a schedule, webhook, and MCP together", () => {
  const error = triggerError(
    input({
      scheduleEnabled: true,
      scheduleCron: "0 8 * * 1-5",
      scheduleInput: "Summarize yesterday.",
      webhookEnabled: true,
      webhookUrl: "https://example.com/hooks/agent",
      mcpEnabled: true,
    }),
  );
  assert.equal(error, null);
});

test("rejects a schedule without a five-field cron", () => {
  assert.equal(
    triggerError(input({ scheduleEnabled: true, scheduleCron: "@daily" })),
    "Use a five-field cron expression in UTC.",
  );
});

test("rejects a webhook that is not http or https", () => {
  assert.equal(
    triggerError(input({ webhookEnabled: true, webhookUrl: "ftp://example.com/hook" })),
    "Enter an http or https webhook URL.",
  );
});

test("requires a JSON reply schema when the API is on", () => {
  assert.equal(
    triggerError(input({ apiEnabled: true, apiResponseSchema: "" })),
    "Paste a JSON schema for the API reply.",
  );
  assert.equal(
    triggerError(
      input({
        apiEnabled: true,
        apiResponseSchema: JSON.stringify({
          type: "object",
          properties: { summary: { type: "string" } },
          required: ["summary"],
        }),
      }),
    ),
    null,
  );
  assert.equal(
    triggerError(
      input({
        apiEnabled: true,
        apiResponseSchema: JSON.stringify({
          type: "object",
          properties: {
            items: { type: "array", items: { type: "string" } },
            meta: { type: "object", additionalProperties: true },
          },
        }),
      }),
    ),
    null,
  );
});

test("reads an empty parameter list as one string input", () => {
  const parsed = readFunctionParameters("");
  assert.ok("parameters" in parsed);
  if (!("parameters" in parsed)) return;
  assert.deepEqual(parsed.parameters.required, ["input"]);
  assert.equal(parsed.parameters.properties.input?.type, "string");
});

test("rejects required parameters that are not declared", () => {
  const parsed = readFunctionParameters(
    JSON.stringify({ properties: { input: { type: "string" } }, required: ["missing"] }),
  );
  assert.deepEqual(parsed, { error: "Required parameters must be listed in properties." });
});

test("uses a string input argument as the agent input", () => {
  assert.equal(inputFromToolArguments({ input: "Check the queue." }), "Check the queue.");
  assert.equal(inputFromToolArguments({}), "");
  assert.equal(inputFromToolArguments({ day: "Monday" }), '{"day":"Monday"}');
});

test("treats the agent run routes as bearer-token calls", () => {
  assert.equal(isAgentRunRequest("POST", "/api/agents/abc/run"), true);
  assert.equal(isAgentRunRequest("GET", "/api/agents/abc/runs/run-1"), true);
  assert.equal(isAgentRunRequest("GET", "/api/agents/abc/run"), false);
  assert.equal(isAgentRunRequest("POST", "/api/agents/abc/messages"), false);
  assert.equal(isAgentRunRequest("POST", "/api/agents/abc/schedule/test"), false);
  assert.equal(isAgentRunRequest("POST", "/api/agents/abc/runs/run-1"), false);
});

test("reads a bearer token", () => {
  assert.equal(bearerToken("Bearer secret-token"), "secret-token");
  assert.equal(bearerToken("basic secret"), null);
  assert.equal(bearerToken(undefined), null);
});

test("hashes API tokens and matches them", async () => {
  const hash = await hashToken("agent-token");
  assert.equal(hash.length, 64);
  assert.equal(await tokenHashMatches(hash, "agent-token"), true);
  assert.equal(await tokenHashMatches(hash, "other-token"), false);
  assert.equal(await tokenHashMatches("", "agent-token"), false);
});

test("recognizes a trigger settings body", () => {
  assert.equal(isTriggerInput(input({ apiEnabled: true })), true);
  assert.equal(isTriggerInput({ apiEnabled: true }), false);
});
