export const TOOL_BUILDER_MCP_NAMES = [
  "tools_guide",
  "tools_list",
  "tool_read",
  "tool_save",
  "tool_presets",
  "tool_triggers",
] as const;

export type ToolBuilderMcpName = (typeof TOOL_BUILDER_MCP_NAMES)[number];

export function isToolBuilderMcpName(name: string): name is ToolBuilderMcpName {
  return (TOOL_BUILDER_MCP_NAMES as readonly string[]).includes(name);
}

export function toolsGuideText(): string {
  return [
    "You edit an INTx tool. INTx saves the instance. Do not call a model to write it. Secret values stay on the Worker. This guide never returns a secret value.",
    "Order: tools_guide, tools_list, tool_read for one tool, tool_save to create or update, tool_presets to replace presets, tool_triggers for Schedule, API, Webhook, and MCP.",
    "Listing and reading need the Tools section. Creating, editing, presets, triggers, and delete need Editing on Tools. A closed section still lists these tools and returns an error on the call. A super admin can open and edit Tools.",
    "tool_save creates when key is omitted. plugin is code, http_request, postgres, mcp_server, browser, artifacts, dropbox, drive, sheets, docs, gmail, trello, hubspot, or intx_bridge. api is http_request, pg is postgres, mcp is mcp_server, and bridge is intx_bridge.",
    "On an update, omitted fields stay as they are. code is the code-tool source, or the follow-up on any other kind. settings is the instance settings object. secrets is the list of TOOL_ names on a code tool. Instance secret names belong in settings.",
    "delete true removes that tool. OAuth connect, Picker, Test, cache, and sidebar placement stay on the Tools page.",
    "When a tool names a Worker secret, the result lists each name and whether it is set. A missing name is set with wrangler secret put NAME, and that name is added to secrets.required. The value is never returned.",
    "tool_presets replaces the full list. At most 16. A preset name matches ^[a-z][a-z0-9_]{0,39}$. Code tools and MCP servers have no presets.",
    "tool_triggers reads when the trigger fields are omitted. Sending them replaces Schedule, API, Webhook, and MCP. scheduleCron is a five-field cron in UTC. rotateApiToken true returns a new API token once, after the API is on.",
    "Running a tool from an agent is separate. Turn the tool on, grant it on the agent, and turn the tool's MCP trigger on when an external client should call it.",
  ].join("\n");
}
