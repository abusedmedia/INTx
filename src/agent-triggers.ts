export type AgentTriggerFlags = {
  scheduleEnabled: boolean;
  apiEnabled: boolean;
  webhookEnabled: boolean;
  functionEnabled: boolean;
  mcpEnabled: boolean;
};

export const EMPTY_AGENT_TRIGGERS: AgentTriggerFlags = {
  scheduleEnabled: false,
  apiEnabled: false,
  webhookEnabled: false,
  functionEnabled: false,
  mcpEnabled: false,
};

const MARKS = [
  ["scheduleEnabled", "Schedule"],
  ["apiEnabled", "API"],
  ["webhookEnabled", "Webhook"],
  ["mcpEnabled", "MCP"],
  ["functionEnabled", "Function"],
] as const;

export type AgentTriggerMark = (typeof MARKS)[number][0];

export function enabledAgentTriggers(flags: AgentTriggerFlags): { key: AgentTriggerMark; label: string }[] {
  return MARKS.filter(([key]) => flags[key]).map(([key, label]) => ({ key, label }));
}

export function agentTriggerFlags(
  row: {
    schedule_enabled?: number | null;
    api_enabled?: number | null;
    webhook_enabled?: number | null;
    function_enabled?: number | null;
    mcp_enabled?: number | null;
  } | null,
): AgentTriggerFlags {
  return {
    scheduleEnabled: row?.schedule_enabled === 1,
    apiEnabled: row?.api_enabled === 1,
    webhookEnabled: row?.webhook_enabled === 1,
    functionEnabled: row?.function_enabled === 1,
    mcpEnabled: row?.mcp_enabled === 1,
  };
}
