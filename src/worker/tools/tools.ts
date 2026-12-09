import { mcpCallTool } from "../../tools/mcp/client.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { mcpToolPlugins, parametersFromSchema } from "../../tools/mcp/offer.ts";
import type { McpOauthState } from "../../tools/mcp/oauth.ts";
import { getToolPlugin, listToolPlugins } from "../../tools/index.ts";
import { codeSecretValues, isTemplatePlugin, readCodeSecretNames } from "../../tools/instance-settings.ts";
import {
  isToolEnabled,
  selectAgentTools,
  toolAgentClosed,
  toolMcpClosed,
  toolPickerClosed,
} from "../../tools/select.ts";
import type { ToolCallContext, ToolParameters, ToolPlugin, ToolSetting, ToolSettingValue } from "../../tools/types.ts";
import {
  readAgentToolSelection,
  readToolEnabled,
  readToolMcp,
  writeAgentToolSelection,
  writeToolEnabled,
  writeToolMcp,
} from "./tools-db.ts";
import {
  deleteCraftedToolRow,
  insertEmptyCraftedTool,
  listCraftedMessages,
  listCraftedTools,
  readCraftedTool,
  saveCraftedCode,
  writeCraftedEnabled,
  writeCraftedMcp,
  writeCraftedPlacement,
  writeCraftedSettings,
  type CraftedMessage,
  type CraftedToolRecord,
} from "./crafted-db.ts";
import {
  defaultToolName,
  generateToolId,
  normalizeCraftedDescription,
  normalizeCraftedName,
} from "./crafted-source.ts";
import { executeCraftedTool } from "./crafted-run.ts";
import { listFollowupCodes, saveFollowupCode } from "./followup-db.ts";
import { DEFAULT_FOLLOWUP_CODE } from "./followup-source.ts";
import { applyFollowup, bindFollowKey, resolveFollowKey } from "./followup-run.ts";
import { toolOutbound } from "./tool-outbound.ts";
import { WORKER_LOADERS_REQUIRED, workerLoader, workerLoadersEnabled } from "./worker-loader.ts";
import {
  listToolInstances,
  writeInstancePlacement,
  type ToolInstanceRecord,
} from "./tool-instances-db.ts";
import { accountMode, connectionRequired, type AccountMode } from "../../tools/connection.ts";
import { listMcpServer, runMcpCall } from "./mcp-client-oauth.ts";
import {
  createToolInstance,
  instanceAsPlugin,
  instanceMeta,
  removeToolInstance,
  saveToolInstance,
  setInstanceEnabled,
  setInstanceMcp,
  storedInstanceValues,
  type InstanceMeta,
} from "./tool-instances.ts";
export type ToolAdminView = {
  key: string;
  name: string;
  description: string;
  parameters: ToolParameters;
  code: string;
  enabled: boolean;
  mcpEnabled: boolean;
  crafted: boolean;
  instance: boolean;
  pluginKey: string | null;
  pluginName: string | null;
  settings: Record<string, ToolSettingValue> | null;
  fields: ToolSetting[] | null;
  secrets: string[];
  folder: string;
  starred: boolean;
  createdAt: string;
  private: boolean;
};

export type AgentToolView = {
  key: string;
  name: string;
  description: string;
  selected: boolean;
};

export type ToolCatalog = {
  tools: ToolPlugin[];
  enabled: Map<string, boolean>;
  mcp: Map<string, boolean>;
  crafted: Set<string>;
  instances: Map<string, InstanceMeta>;
  orphans: ToolInstanceRecord[];
  craftedSecrets: Map<string, string[]>;
  created: Map<string, string>;
  placement: Map<string, { folder: string; starred: boolean }>;
  followups: Map<string, string>;
};

export async function loadToolCatalog(env: Env): Promise<ToolCatalog> {
  const [pluginEnabled, pluginMcp, crafted, instanceRows, followups] = await Promise.all([
    readToolEnabled(env),
    readToolMcp(env),
    listCraftedTools(env),
    listToolInstances(env),
    listFollowupCodes(env),
  ]);
  const enabled = new Map(pluginEnabled);
  const mcp = new Map(pluginMcp);
  const plugins = listToolPlugins();
  const pluginKeys = new Set(plugins.map((plugin) => plugin.key));
  const templates = new Map(plugins.filter((plugin) => isTemplatePlugin(plugin)).map((plugin) => [plugin.key, plugin]));
  const tools = plugins.filter((plugin) => plugin.private === true && !templates.has(plugin.key));
  const craftedKeys = new Set<string>();
  const craftedSecrets = new Map<string, string[]>();
  const created = new Map<string, string>();
  const placement = new Map<string, { folder: string; starred: boolean }>();
  for (const tool of crafted) {
    created.set(tool.key, tool.createdAt);
    placement.set(tool.key, { folder: tool.folder, starred: tool.starred });
    if (pluginKeys.has(tool.key)) continue;
    enabled.set(tool.key, tool.enabled);
    mcp.set(tool.key, tool.mcpEnabled);
    craftedKeys.add(tool.key);
    craftedSecrets.set(tool.key, tool.secrets);
    tools.push(craftedPlugin(tool));
  }
  const instances = new Map<string, InstanceMeta>();
  const orphans: ToolInstanceRecord[] = [];
  for (const row of instanceRows) {
    created.set(row.key, row.createdAt);
    placement.set(row.key, { folder: row.folder, starred: row.starred });
    const template = templates.get(row.pluginKey);
    if (!template) {
      orphans.push(row);
      continue;
    }
    const values = storedInstanceValues(template, row);
    enabled.set(row.key, row.enabled);
    mcp.set(row.key, row.mcpEnabled);
    instances.set(row.key, instanceMeta(template, values));
    tools.push(instanceAsPlugin(template, row, values));
  }
  tools.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return {
    tools,
    enabled,
    mcp,
    crafted: craftedKeys,
    instances,
    orphans,
    craftedSecrets,
    created,
    placement,
    followups,
  };
}

export async function listAdminTools(env: Env): Promise<ToolAdminView[]> {
  const catalog = await loadToolCatalog(env);
  const tools = catalog.tools
    .filter((plugin) => !toolPickerClosed(plugin.key))
    .map((plugin) => adminView(plugin, catalog));
  for (const row of catalog.orphans) {
    tools.push({
      key: row.key,
      name: row.name,
      description: row.description,
      parameters: { type: "object", properties: {}, required: [] },
      code: catalog.followups.get(row.key) ?? DEFAULT_FOLLOWUP_CODE,
      enabled: false,
      mcpEnabled: false,
      crafted: false,
      instance: true,
      pluginKey: row.pluginKey,
      pluginName: null,
      settings: null,
      fields: null,
      secrets: [],
      folder: row.folder,
      starred: row.starred,
      createdAt: row.createdAt,
      private: false,
    });
  }
  tools.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return tools;
}

function adminView(plugin: ToolPlugin, catalog: ToolCatalog): ToolAdminView {
  const instance = catalog.instances.get(plugin.key);
  const place = catalog.placement.get(plugin.key);
  return {
    key: plugin.key,
    name: plugin.name,
    description: plugin.description,
    parameters: plugin.parameters,
    code: catalog.crafted.has(plugin.key) ? plugin.code : (catalog.followups.get(plugin.key) ?? DEFAULT_FOLLOWUP_CODE),
    enabled: isToolEnabled(catalog.enabled, plugin.key),
    mcpEnabled: catalog.mcp.get(plugin.key) ?? false,
    crafted: catalog.crafted.has(plugin.key),
    instance: Boolean(instance),
    pluginKey: instance?.pluginKey ?? null,
    pluginName: instance?.pluginName ?? null,
    settings: instance?.settings ?? null,
    fields: instance?.fields ?? null,
    secrets: catalog.craftedSecrets.get(plugin.key) ?? [],
    folder: place?.folder ?? "",
    starred: place?.starred ?? false,
    createdAt: catalog.created.get(plugin.key) ?? "",
    private: plugin.private === true,
  };
}

export type CraftedTurnBody = {
  tool: ToolAdminView;
  messages: CraftedMessage[];
  tools: ToolAdminView[];
};

export async function setToolMcp(env: Env, key: string, mcpEnabled: boolean): Promise<string | null> {
  if (toolMcpClosed(key)) return `${getToolPlugin(key)?.name ?? "This tool"} is not exposed to MCP.`;
  const instance = await setInstanceMcp(env, key, mcpEnabled);
  if (instance.found) return instance.error;
  const plugin = getToolPlugin(key);
  if (plugin && isTemplatePlugin(plugin)) return "Save an instance of this tool.";
  if (plugin) {
    await writeToolMcp(env, key, mcpEnabled);
    return null;
  }
  const row = await readCraftedTool(env, key);
  if (!row) return "That tool is not on this deployment.";
  if (mcpEnabled && row.code.trim().length < 1) return "Describe the tool before exposing it to MCP.";
  const updated = await writeCraftedMcp(env, key, mcpEnabled);
  if (!updated) return "That tool is not on this deployment.";
  return null;
}

export async function setToolEnabled(env: Env, key: string, enabled: boolean): Promise<string | null> {
  const instance = await setInstanceEnabled(env, key, enabled);
  if (instance.found) return instance.error;
  const plugin = getToolPlugin(key);
  if (plugin && isTemplatePlugin(plugin)) return "Save an instance of this tool.";
  if (plugin) {
    await writeToolEnabled(env, key, enabled);
    return null;
  }
  const row = await readCraftedTool(env, key);
  if (!row) return "That tool is not on this deployment.";
  if (enabled && row.code.trim().length < 1) return "Describe the tool before enabling it.";
  const updated = await writeCraftedEnabled(env, key, enabled);
  if (!updated) return "That tool is not on this deployment.";
  return null;
}

export async function createCraftedTool(env: Env): Promise<CraftedTurnBody | { error: string }> {
  if (!workerLoadersEnabled(env)) return { error: WORKER_LOADERS_REQUIRED };
  const catalog = await loadToolCatalog(env);
  const name = defaultToolName(catalog.crafted.size);
  const taken = new Set(catalog.tools.map((tool) => tool.key));
  const key = generateToolId(taken);
  if (!key) return { error: "The tool could not be saved." };
  try {
    await insertEmptyCraftedTool(env, { key, name });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE constraint failed/i.test(message)) {
      return { error: "Choose a different tool. That name is already in use." };
    }
    throw error;
  }
  const turned = await readCraftedTurn(env, key);
  if (!turned) return { error: "The tool could not be saved." };
  return turned;
}

export async function readCraftedTurn(env: Env, key: string): Promise<CraftedTurnBody | null> {
  const row = await readCraftedTool(env, key);
  if (!row) return null;
  const [messages, tools] = await Promise.all([listCraftedMessages(env, key), listAdminTools(env)]);
  const tool = tools.find((item) => item.key === key);
  if (!tool) return null;
  return { tool, messages, tools };
}

export async function saveCraftedToolSettings(
  env: Env,
  key: string,
  input: { name: string; description: string; secrets: unknown },
): Promise<{ tool: ToolAdminView } | { error: string }> {
  if (getToolPlugin(key)) return { error: "That tool is installed with the deployment." };
  const named = normalizeCraftedName(input.name);
  if ("error" in named) return named;
  const described = normalizeCraftedDescription(input.description);
  if ("error" in described) return described;
  const secrets = readCodeSecretNames(input.secrets);
  if ("error" in secrets) return secrets;
  const updated = await writeCraftedSettings(env, key, {
    name: named.name,
    description: described.description,
    secrets: secrets.secrets,
  });
  if (!updated) return { error: "That tool is not on this deployment." };
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === key);
  if (!tool) return { error: "That tool is not on this deployment." };
  return { tool };
}

export async function saveCraftedToolCode(
  env: Env,
  key: string,
  code: string,
): Promise<{ tool: ToolAdminView } | { error: string }> {
  if (!workerLoadersEnabled(env)) return { error: WORKER_LOADERS_REQUIRED };
  if (getToolPlugin(key)) return { error: "That tool is installed with the deployment." };
  const current = await readCraftedTool(env, key);
  if (!current) return { error: "That tool is not on this deployment." };
  const saved = await saveCraftedCode(env, key, code);
  if ("error" in saved) return saved;
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === key);
  if (!tool) return { error: "That tool is not on this deployment." };
  return { tool };
}

export async function createInstanceTool(
  env: Env,
  pluginKey: string,
): Promise<{ tool: ToolAdminView; tools: ToolAdminView[] } | { error: string }> {
  const created = await createToolInstance(env, pluginKey);
  if ("error" in created) return created;
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === created.key);
  if (!tool) return { error: "The tool could not be saved." };
  return { tool, tools };
}

export async function readFollowupTurn(env: Env, key: string): Promise<CraftedTurnBody | null> {
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === key);
  if (!tool || tool.crafted) return null;
  const messages = await listCraftedMessages(env, key);
  return { tool, messages, tools };
}

export async function saveFollowupToolCode(
  env: Env,
  key: string,
  code: string,
): Promise<{ tool: ToolAdminView } | { error: string }> {
  if (!workerLoadersEnabled(env)) return { error: WORKER_LOADERS_REQUIRED };
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === key);
  if (!tool || tool.crafted || tool.private) return { error: "That tool is not on this deployment." };
  const saved = await saveFollowupCode(env, key, code);
  if ("error" in saved) return saved;
  const next = await listAdminTools(env);
  const updated = next.find((item) => item.key === key);
  if (!updated) return { error: "That tool is not on this deployment." };
  return { tool: updated };
}

export async function saveInstanceTool(
  env: Env,
  key: string,
  input: { name: string; description: string; settings: unknown },
): Promise<{ tool: ToolAdminView } | { error: string }> {
  const saved = await saveToolInstance(env, key, input);
  if ("error" in saved) return saved;
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === saved.key);
  if (!tool) return { error: "That tool is not on this deployment." };
  return { tool };
}

export async function saveToolPlacement(
  env: Env,
  key: string,
  patch: { folder?: unknown; starred?: unknown },
): Promise<{ tool: ToolAdminView } | { error: string }> {
  const instance = await writeInstancePlacement(env, key, patch);
  if (instance && "error" in instance) return instance;
  if (instance) {
    const tools = await listAdminTools(env);
    const tool = tools.find((item) => item.key === key);
    if (!tool) return { error: "That tool is not on this deployment." };
    return { tool };
  }
  const crafted = await writeCraftedPlacement(env, key, patch);
  if (!crafted) return { error: "That tool is not on this deployment." };
  if ("error" in crafted) return crafted;
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === key);
  if (!tool) return { error: "That tool is not on this deployment." };
  return { tool };
}

export async function deleteCraftedTool(env: Env, key: string): Promise<{ tools: ToolAdminView[] } | { error: string }> {
  if (getToolPlugin(key)) return { error: "That tool is installed with the deployment." };
  if (await removeToolInstance(env, key)) return { tools: await listAdminTools(env) };
  const deleted = await deleteCraftedToolRow(env, key);
  if (!deleted) return { error: "That tool is not on this deployment." };
  return { tools: await listAdminTools(env) };
}

export async function listAgentToolViews(env: Env, agentId: string): Promise<AgentToolView[]> {
  const [catalog, selection] = await Promise.all([loadToolCatalog(env), readAgentToolSelection(env, agentId)]);
  const selected = new Set(
    selectAgentTools(catalog.tools, catalog.enabled, selection.configured, selection.keys).map((plugin) => plugin.key),
  );
  return catalog.tools
    .filter(
      (plugin) =>
        isToolEnabled(catalog.enabled, plugin.key) &&
        !toolAgentClosed(plugin.key) &&
        !toolPickerClosed(plugin.key),
    )
    .map((plugin) => ({
      key: plugin.key,
      name: plugin.name,
      description: plugin.description,
      selected: selected.has(plugin.key),
    }));
}

export async function saveAgentTools(env: Env, agentId: string, keys: string[]): Promise<void> {
  const catalog = await loadToolCatalog(env);
  const allowed = new Set(
    catalog.tools
      .filter(
        (plugin) =>
          isToolEnabled(catalog.enabled, plugin.key) &&
          !toolAgentClosed(plugin.key) &&
          !toolPickerClosed(plugin.key),
      )
      .map((plugin) => plugin.key),
  );
  const chosen: string[] = [];
  for (const key of keys) {
    if (allowed.has(key) && !chosen.includes(key)) chosen.push(key);
  }
  await writeAgentToolSelection(env, agentId, chosen);
}

export async function listMcpTools(env: Env, userId = ""): Promise<ToolPlugin[]> {
  const catalog = await loadToolCatalog(env);
  const exposed = catalog.tools.filter(
    (plugin) =>
      !toolMcpClosed(plugin.key) &&
      isToolEnabled(catalog.enabled, plugin.key) &&
      catalog.mcp.get(plugin.key) === true,
  );
  return expandMcpServers(env, exposed, catalog, userId);
}

export async function listEnabledTools(env: Env): Promise<ToolPlugin[]> {
  const catalog = await loadToolCatalog(env);
  return catalog.tools.filter((plugin) => isToolEnabled(catalog.enabled, plugin.key));
}

export async function runEnabledTool(
  env: Env,
  key: string,
  args: Record<string, unknown>,
  context?: ToolCallContext,
): Promise<string | null> {
  const catalog = await loadToolCatalog(env);
  const plugin = catalog.tools.find((item) => item.key === key);
  if (!plugin || !isToolEnabled(catalog.enabled, key)) return null;
  return runPlugin(plugin, args, env, context);
}

export async function listToolsForAgent(env: Env, agentId: string, userId = ""): Promise<ToolPlugin[]> {
  const [catalog, selection] = await Promise.all([loadToolCatalog(env), readAgentToolSelection(env, agentId)]);
  const open = catalog.tools.filter((plugin) => !toolAgentClosed(plugin.key) && !toolPickerClosed(plugin.key));
  const selected = selectAgentTools(open, catalog.enabled, selection.configured, selection.keys);
  return expandMcpServers(env, selected, catalog, userId);
}

export async function readMcpServerTools(
  env: Env,
  key: string,
  userId = "",
): Promise<
  | {
      tools: { name: string; title: string; description: string; parameters: ToolParameters }[];
      truncated: boolean;
      oauth: McpOauthState;
    }
  | { error: string; oauth: McpOauthState }
> {
  const catalog = await loadToolCatalog(env);
  const meta = catalog.instances.get(key);
  if (!meta || meta.pluginKey !== MCP_PLUGIN_KEY) {
    if (catalog.orphans.some((row) => row.key === key)) return { error: "This plugin is no longer installed.", oauth: "off" };
    return { error: "That tool is not an MCP server.", oauth: "off" };
  }
  const listed = await listMcpServer(env, key, meta.settings, userId);
  if ("error" in listed) return listed;
  return {
    tools: listed.tools.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      parameters: parametersFromSchema(tool.inputSchema),
    })),
    truncated: listed.truncated,
    oauth: listed.oauth,
  };
}

export async function expandMcpServers(
  env: Env,
  plugins: ToolPlugin[],
  catalog: ToolCatalog,
  userId = "",
): Promise<ToolPlugin[]> {
  const expanded = await Promise.all(plugins.map((plugin) => expandOne(env, plugin, catalog, userId)));
  return expanded.flat();
}

async function expandOne(env: Env, plugin: ToolPlugin, catalog: ToolCatalog, userId: string): Promise<ToolPlugin[]> {
  const meta = catalog.instances.get(plugin.key);
  if (!meta || meta.pluginKey !== MCP_PLUGIN_KEY) return [plugin];
  const mode = accountMode(meta.settings, "shared");
  const listed = await listMcpServer(env, plugin.key, meta.settings, userId);
  if ("error" in listed) {
    if (listed.oauth === "required") return [connectionStub(plugin, mode)];
    return [];
  }
  const tools = mcpToolPlugins(plugin.key, plugin.name, plugin.description, listed.tools, async (name, args) => {
    const output = await runMcpCall(env, plugin.key, meta.settings, (auth) => mcpCallTool(auth, name, args), userId);
    return typeof output === "string" ? output : JSON.stringify({ error: output.error });
  });
  for (const tool of tools) bindFollowKey(tool, plugin.key);
  return tools;
}

function connectionStub(plugin: ToolPlugin, mode: AccountMode): ToolPlugin {
  return {
    key: plugin.key,
    name: plugin.name,
    description: `${plugin.description} The account is not connected. A call asks the person to connect.`,
    parameters: { type: "object", properties: {}, required: [] },
    code: "",
    run() {
      return connectionRequired(plugin.key, plugin.name, mode);
    },
  };
}

export function pluginToLlmTool(plugin: ToolPlugin): AiTextGenerationToolLegacyInput {
  return {
    name: plugin.key,
    description: plugin.description,
    parameters: plugin.parameters,
  };
}

export function finishService(env: Env, key: string, serviceResult: string): Promise<string> {
  if (getToolPlugin(key)?.private) return Promise.resolve(serviceResult);
  return applyFollowup(env, key, serviceResult, toolOutbound());
}

export async function runPlugin(
  plugin: ToolPlugin,
  args: Record<string, unknown>,
  env: Env,
  context?: ToolCallContext,
): Promise<string> {
  const result = await plugin.run(args, env, undefined, context);
  const text = typeof result === "string" ? result : JSON.stringify(result);
  return finishService(env, resolveFollowKey(plugin, plugin.key), text);
}

function craftedPlugin(tool: CraftedToolRecord): ToolPlugin {
  return {
    key: tool.key,
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    code: tool.code,
    run(args, env) {
      const resolved = codeSecretValues(env, tool.secrets);
      if ("error" in resolved) return JSON.stringify({ error: resolved.error });
      return executeCraftedTool(workerLoader(env), tool.code, args, toolOutbound(), resolved.secrets);
    },
  };
}
