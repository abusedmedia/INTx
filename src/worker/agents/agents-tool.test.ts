import assert from "node:assert/strict";
import test from "node:test";
import tool, { AGENTS_KEY } from "../../tools/agents/tool.ts";
import { toolMcpClosed } from "../../tools/select.ts";
import { readAgentsTool } from "./agents-tool-input.ts";

test("agents is a plugin that needs the person who called it", () => {
  assert.equal(AGENTS_KEY, "intx_agents");
  assert.equal(tool.key, AGENTS_KEY);
  assert.equal(tool.name, "INTx Agents");
  assert.equal(toolMcpClosed(tool.key), true);
  assert.match(tool.description, /action list/);
  assert.match(tool.description, /action create/);
  assert.match(tool.description, /action run/);
  assert.match(tool.description, /Function on as a direct tool/);
  assert.equal(tool.run({}, {} as Env), JSON.stringify({ error: "INTx Agents needs the person who called it." }));
});

test("reads a list, create, get, run, and read", () => {
  assert.deepEqual(readAgentsTool({ action: "list" }), { action: "list" });
  assert.deepEqual(readAgentsTool({ action: "create", name: " Notes ", instructions: " Keep them short. " }), {
    action: "create",
    name: "Notes",
    instructions: "Keep them short.",
  });
  assert.deepEqual(readAgentsTool({ action: "create", name: "Notes" }), {
    action: "create",
    name: "Notes",
    instructions: null,
  });
  assert.deepEqual(readAgentsTool({ action: "get", agentId: "abc-123" }), { action: "get", agentId: "abc-123" });
  assert.deepEqual(readAgentsTool({ action: "run", agentId: "abc-123", input: " Summarize " }), {
    action: "run",
    agentId: "abc-123",
    input: "Summarize",
  });
  assert.deepEqual(readAgentsTool({ action: "read", runId: "run-1" }), { action: "read", runId: "run-1" });
});

test("rejects an agents call that is missing its fields", () => {
  assert.equal("error" in readAgentsTool({ action: "drop" }), true);
  assert.equal("error" in readAgentsTool({ action: "create", name: " " }), true);
  assert.equal("error" in readAgentsTool({ action: "get", agentId: "has space" }), true);
  assert.equal("error" in readAgentsTool({ action: "run", agentId: "abc", input: " " }), true);
  assert.equal("error" in readAgentsTool({ action: "read" }), true);
});
