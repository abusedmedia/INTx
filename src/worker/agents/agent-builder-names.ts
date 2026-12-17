export const AGENT_BUILDER_MCP_NAMES = [
  "agents_guide",
  "agents_list",
  "agent_read",
  "agent_save",
  "agent_calls",
  "agent_interface_read",
  "agent_interface_save",
] as const;

export type AgentBuilderMcpName = (typeof AGENT_BUILDER_MCP_NAMES)[number];

export function isAgentBuilderMcpName(name: string): name is AgentBuilderMcpName {
  return (AGENT_BUILDER_MCP_NAMES as readonly string[]).includes(name);
}

export function agentsGuideText(): string {
  return [
    "You edit an INTx agent. INTx saves the agent and its database calls. Do not call a model to write them.",
    "Order: agents_guide, agents_list, agent_read for one agent, agent_save to create or update, agent_calls to replace the database calls, agent_interface_read and agent_interface_save for the optional page.",
    "agents_list returns agents this account owns, plus the models and tools a save may use.",
    "agent_read returns one owned agent: name, instructions, provider, model, sharing, selected tools, calls, and tables. It also returns models and tools.",
    "agent_save creates when agentId is omitted and updates when it is set. Omitted fields stay as they are on an update. Sending tools replaces the whole selection. An empty tools list clears it.",
    "Listing and reading need the Agents section. Creating, editing, and saving calls need Editing on Agents. Writes stay with the owner.",
    "name is required when creating and is at most 80 characters. instructions are text, at most 8000 characters. Omit instructions on create to use the prompt saved for a new agent.",
    "provider and model come from models. Send both, or omit both. A new agent uses the model saved for new agents when they are omitted.",
    "sharing is shared or personal. A new agent is shared when sharing is omitted.",
    "Each tool grant in tools is either a bare tool key string (full tool) or { key, full?, presets? } where presets lists enabled preset names on that tool instance. Code tools and MCP servers have no presets. Private tools are not offered. Until tools are saved, the agent calls none.",
    "agent_calls replaces every database call on that agent. Send the full list. An empty list removes them. At most 16 calls.",
    "A call has name, enabled, inputSchema, outputSchema, statement, and params. name uses letters, numbers, and underscores, and is empty only when it is the only call. A call stays off until enabled is true.",
    "inputSchema is a JSON object schema, or that schema as text, with at most 16 fields. Each field is string, number, or boolean. outputSchema is one object or a list of objects, or that schema as text.",
    "statement is one SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING. params names the input fields in the order of the ? placeholders. A name that starts with cf_, _cf_, sqlite_, __, or pragma is refused.",
    "agent_read lists tables on that agent's private database. These tools do not create or change tables. A table is created from the agent chat.",
    "agent_interface_save writes the optional React page on this agent. Omit it and the agent stays a chat. The page calls this agent's enabled database calls and file calls, and the tools, other agents, and workflows checked on this agent. A compile error does not save. One interface per agent.",
    "Preferred placement, triggers, the Agents checklist, and workflows stay on the agent page.",
    "Running an agent is separate. Turn its MCP trigger on, then call the tool named for that agent. agent_save does not run it.",
  ].join("\n");
}
