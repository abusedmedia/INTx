export const APP_BUILDER_MCP_NAMES = [
  "apps_guide",
  "apps_list",
  "app_read",
  "app_save",
  "app_bind",
  "app_data",
] as const;

export type AppBuilderMcpName = (typeof APP_BUILDER_MCP_NAMES)[number];

export function isAppBuilderMcpName(name: string): name is AppBuilderMcpName {
  return (APP_BUILDER_MCP_NAMES as readonly string[]).includes(name);
}

export function appsGuideText(): string {
  return [
    "You write React source for an INTx app. INTx compiles and saves it. Do not call an INTx chat builder.",
    "Export default function Interface(). Import only from react, @mantine/core, @mantine/dates, echarts, and echarts-for-react. intx is already available; do not import it.",
    "Call tools with intx.callTool(key, args). When a tool preset is granted, call it with that preset's key from app_read and only its listed parameters. Call agents with intx.callAgent(agentId, input) where input is a string and that agent has plainLanguage. Call database calls with intx.callAgentDb(agentId, name, payload) when that call is granted. Call file calls with intx.callAgentFiles(agentId, name, payload) when that call is granted. Call workflows with intx.callWorkflow(id, input) where input is an object. Use the key and id values from app_read, not display names. app_bind tools are objects { key, full?, presets? } (or bare tool key strings for full tool); app_bind agents are objects { id, plainLanguage, calls }.",
    "intx.input is the page input object or null. intx.setInput(values) asks the parent shell to keep those input fields on the Apps URL so another app with the same field names can read them. intx.activity(name) records a named visit activity. intx.connection(name) returns JSON for a tool sign-in: mode, connected, usingSecret, canConnect, and connectedBy. intx.connect(name) starts that sign-in. intx.disconnect(name) removes this person's connection. intx.openExternal(url) opens an https URL, or http on localhost, in a new browser tab from a click handler; plain anchors do not work in the sandbox. Persist app state with intx.callAgentDb when a database call is granted.",
    "An input model is at most 16 fields. Each field has name, type (string, number, or boolean), and description.",
    "Data model: app_data creates or updates an agent with one CREATE TABLE (create) or one ALTER/CREATE/DROP TABLE or INDEX (update), plus up to 16 calls. Each call is one SELECT, or one INSERT, UPDATE, or DELETE with RETURNING. Do not name tables that start with cf_, _cf_, sqlite_, __, or pragma.",
    "Order: apps_guide, apps_list or app_read, app_data when needed, app_bind for tools and agents, then app_save with the full component source. A compile error does not save.",
    "When app_read shows editingLocked true, app_save, app_bind, and app_data refuse changes until the owner turns Editing locked off in Settings.",
  ].join("\n");
}
