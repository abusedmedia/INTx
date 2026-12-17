export const APP_BUILDER_MCP_NAMES = [
  "apps_guide",
  "apps_list",
  "app_read",
  "app_save",
] as const;

export type AppBuilderMcpName = (typeof APP_BUILDER_MCP_NAMES)[number];

export function isAppBuilderMcpName(name: string): name is AppBuilderMcpName {
  return (APP_BUILDER_MCP_NAMES as readonly string[]).includes(name);
}

export function appsGuideText(): string {
  return [
    "You write React source for an INTx app. INTx compiles and saves it. Do not call an INTx chat builder.",
    "Export default function Interface(). Import only from react, @mantine/core, @mantine/dates, echarts, and echarts-for-react. intx is already available; do not import it.",
    "The page calls the host agent's checks. intx.callTool uses a tool checked on that agent. intx.callAgent uses another agent checked on it. intx.callAgentDb and intx.callAgentFiles use an enabled call on the host agent, or on another checked agent, with no second grant. intx.callWorkflow uses a workflow checked on the host agent. Use ids from the agent, not display names.",
    "intx.input is the page input object or null. intx.setInput(values) asks the parent shell to keep those input fields on the Apps URL so another app with the same field names can read them. intx.activity(name) records a named visit activity. intx.connection(name) returns JSON for a tool sign-in: mode, connected, usingSecret, canConnect, and connectedBy. intx.connect(name) starts that sign-in. intx.disconnect(name) removes this person's connection. intx.openExternal(url) opens an https URL, or http on localhost, in a new browser tab from a click handler; plain anchors do not work in the sandbox. Persist app state with intx.callAgentDb when a database call is granted.",
    "An input model is at most 16 fields. Each field has name, type (string, number, or boolean), and description.",
    "Database calls and tables stay on the agent. agent_calls replaces the calls. These tools do not create a second agent to hold rows.",
    "Order: apps_guide, then agent_interface_read or app_read, then agent_interface_save or app_save with the full component source. A compile error does not save.",
    "When app_read shows editingLocked true, app_save and agent_interface_save refuse changes until the owner turns Editing locked off.",
  ].join("\n");
}
