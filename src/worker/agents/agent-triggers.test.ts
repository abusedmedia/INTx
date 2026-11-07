import assert from "node:assert/strict";
import test from "node:test";
import { agentTriggerFlags, enabledAgentTriggers, EMPTY_AGENT_TRIGGERS } from "../../agent-triggers.ts";

test("an agent with no trigger row shows no icons", () => {
  assert.deepEqual(agentTriggerFlags(null), EMPTY_AGENT_TRIGGERS);
  assert.deepEqual(enabledAgentTriggers(EMPTY_AGENT_TRIGGERS), []);
});

test("enabled triggers keep the Triggers panel order", () => {
  assert.deepEqual(
    enabledAgentTriggers({
      functionEnabled: true,
      mcpEnabled: true,
      webhookEnabled: false,
      apiEnabled: true,
      scheduleEnabled: true,
    }).map((mark) => mark.label),
    ["Schedule", "API", "MCP", "Function"],
  );
});

test("only a saved on switch counts as enabled", () => {
  assert.deepEqual(
    agentTriggerFlags({
      schedule_enabled: 1,
      api_enabled: 0,
      webhook_enabled: null,
      function_enabled: 1,
      mcp_enabled: 0,
    }),
    {
      scheduleEnabled: true,
      apiEnabled: false,
      webhookEnabled: false,
      functionEnabled: true,
      mcpEnabled: false,
    },
  );
});
