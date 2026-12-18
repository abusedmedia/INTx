import { sectionAccessError } from "../access/builder-access.ts";
import { secretNamesOnTool, secretSetup } from "./tool-secrets.ts";
import { readToolPresets, readToolPresetsInput, writeToolPresets } from "./tool-preset.ts";
import { issueToolApiToken, readToolTriggerView, saveToolTriggers } from "./tool-trigger-run.ts";
import {
  createCraftedTool,
  createInstanceTool,
  deleteCraftedTool,
  listAdminTools,
  saveCraftedToolCode,
  saveCraftedToolSettings,
  saveFollowupToolCode,
  saveInstanceTool,
  setToolEnabled,
  type ToolAdminView,
} from "./tools.ts";

const KIND_PLUGIN: Record<string, string> = {
  code: "code",
  api: "http_request",
  http_request: "http_request",
  pg: "postgres",
  postgres: "postgres",
  mcp: "mcp_server",
  mcp_server: "mcp_server",
  browser: "browser",
  artifacts: "artifacts",
  dropbox: "dropbox",
  drive: "drive",
  sheets: "sheets",
  docs: "docs",
  gmail: "gmail",
  trello: "trello",
  hubspot: "hubspot",
  bridge: "intx_bridge",
  intx_bridge: "intx_bridge",
};

export const TOOL_BUILDER_KINDS = [
  "code",
  "http_request",
  "postgres",
  "mcp_server",
  "browser",
  "artifacts",
  "dropbox",
  "drive",
  "sheets",
  "docs",
  "gmail",
  "trello",
  "hubspot",
  "intx_bridge",
] as const;

const TRIGGER_KEYS = [
  "scheduleEnabled",
  "scheduleCron",
  "scheduleInput",
  "apiEnabled",
  "webhookEnabled",
  "webhookUrl",
  "mcpEnabled",
] as const;

export { secretNamesOnTool, secretSetup } from "./tool-secrets.ts";

export async function listToolsForBuilder(env: Env, userId: string) {
  const closed = await sectionAccessError(env, userId, "tools", "read");
  if (closed) return { error: closed };
  const tools = (await listAdminTools(env)).filter((tool) => !tool.private);
  return {
    kinds: [...TOOL_BUILDER_KINDS],
    tools: tools.map(toolListItem),
  };
}

export async function readToolForBuilder(env: Env, userId: string, key: string) {
  const closed = await sectionAccessError(env, userId, "tools", "read");
  if (closed) return { error: closed };
  const tool = await oneTool(env, key);
  if ("error" in tool) return tool;
  const [presets, triggers] = await Promise.all([
    tool.presetCapable ? readToolPresets(env, tool.key) : Promise.resolve([]),
    readToolTriggerView(env, tool.key),
  ]);
  return {
    tool: toolDetail(tool),
    presets,
    triggers,
    ...secretSetup(env, secretNamesOnTool(tool)),
  };
}

export async function saveToolForBuilder(env: Env, userId: string, args: Record<string, unknown>) {
  const closed = await sectionAccessError(env, userId, "tools", "write");
  if (closed) return { error: closed };
  const key = typeof args.key === "string" ? args.key.trim() : "";
  if (args.delete === true) {
    if (!key) return { error: "Name the tool." };
    const removed = await deleteCraftedTool(env, key);
    if ("error" in removed) return removed;
    return { deleted: true, key };
  }
  const saved = key ? await updateTool(env, key, args) : await createTool(env, args);
  if ("error" in saved) return saved;
  return { tool: toolDetail(saved), ...secretSetup(env, secretNamesOnTool(saved)) };
}

export async function saveToolPresetsForBuilder(env: Env, userId: string, args: Record<string, unknown>) {
  const closed = await sectionAccessError(env, userId, "tools", "write");
  if (closed) return { error: closed };
  const key = typeof args.key === "string" ? args.key.trim() : "";
  const tool = await oneTool(env, key);
  if ("error" in tool) return tool;
  if (!tool.presetCapable) return { error: "This tool does not support presets." };
  const read = readToolPresetsInput({ presets: args.presets }, tool.parameters);
  if ("error" in read) return read;
  await writeToolPresets(env, tool.key, read.presets);
  return { presets: read.presets };
}

export async function saveToolTriggersForBuilder(env: Env, userId: string, args: Record<string, unknown>) {
  const writing = TRIGGER_KEYS.some((key) => key in args) || args.rotateApiToken === true;
  const closed = await sectionAccessError(env, userId, "tools", writing ? "write" : "read");
  if (closed) return { error: closed };
  const key = typeof args.key === "string" ? args.key.trim() : "";
  const tool = await oneTool(env, key);
  if ("error" in tool) return tool;
  if (!writing) return { triggers: await readToolTriggerView(env, tool.key) };
  let saved: { triggers: Awaited<ReturnType<typeof readToolTriggerView>>; apiToken?: string } | { error: string } = {
    triggers: await readToolTriggerView(env, tool.key),
  };
  if (TRIGGER_KEYS.some((name) => name in args)) {
    const wrote = await saveToolTriggers(env, tool.key, args);
    if ("error" in wrote && !("triggers" in wrote)) return wrote;
    if ("error" in wrote) return wrote;
    saved = wrote;
  }
  if (args.rotateApiToken === true) {
    const rotated = await issueToolApiToken(env, tool.key);
    if ("error" in rotated) return rotated;
    const triggers = await readToolTriggerView(env, tool.key);
    return { triggers, apiToken: rotated.apiToken };
  }
  return saved;
}

async function createTool(env: Env, args: Record<string, unknown>): Promise<ToolAdminView | { error: string }> {
  const plugin = typeof args.plugin === "string" ? KIND_PLUGIN[args.plugin.trim()] : "";
  if (!plugin) return { error: "Choose a tool kind." };
  if (plugin === "code" && "settings" in args) return { error: "Send code and secrets for a code tool." };
  if (plugin === "code") {
    const created = await createCraftedTool(env);
    if ("error" in created) return created;
    return updateTool(env, created.tool.key, args);
  }
  const created = await createInstanceTool(env, plugin);
  if ("error" in created) return created;
  return updateTool(env, created.tool.key, args);
}

async function updateTool(
  env: Env,
  key: string,
  args: Record<string, unknown>,
): Promise<ToolAdminView | { error: string }> {
  let tool = await oneTool(env, key);
  if ("error" in tool) return tool;
  const name = typeof args.name === "string" ? args.name : undefined;
  const description = typeof args.description === "string" ? args.description : undefined;
  const hasSettings = "settings" in args;
  const hasSecrets = "secrets" in args;
  if (tool.crafted && hasSettings) return { error: "Send code and secrets for a code tool." };
  if (tool.instance && hasSecrets) return { error: "Put secret names in settings." };
  if (!tool.crafted && !tool.instance && (hasSettings || hasSecrets)) {
    return { error: "That tool is installed with the deployment." };
  }
  if (tool.instance && (name !== undefined || description !== undefined || hasSettings)) {
    const saved = await saveInstanceTool(env, tool.key, {
      name: name ?? tool.name,
      description: description ?? tool.description,
      settings: hasSettings ? args.settings : tool.settings,
    });
    if ("error" in saved) return saved;
    tool = saved.tool;
  }
  if (tool.crafted && (name !== undefined || description !== undefined || hasSecrets)) {
    const saved = await saveCraftedToolSettings(env, tool.key, {
      name: name ?? tool.name,
      description: description ?? tool.description,
      secrets: hasSecrets ? args.secrets : tool.secrets,
    });
    if ("error" in saved) return saved;
    tool = saved.tool;
  }
  if (typeof args.code === "string") {
    const saved = tool.crafted
      ? await saveCraftedToolCode(env, tool.key, args.code)
      : await saveFollowupToolCode(env, tool.key, args.code);
    if ("error" in saved) return saved;
    tool = saved.tool;
  }
  if (typeof args.enabled === "boolean") {
    const error = await setToolEnabled(env, tool.key, args.enabled);
    if (error) return { error };
    const next = await oneTool(env, tool.key);
    if ("error" in next) return next;
    tool = next;
  }
  return tool;
}

async function oneTool(env: Env, key: string): Promise<ToolAdminView | { error: string }> {
  if (!key) return { error: "Name the tool." };
  const tool = (await listAdminTools(env)).find((item) => item.key === key);
  if (!tool || tool.private) return { error: "That tool is not on this deployment." };
  return tool;
}

function toolListItem(tool: ToolAdminView) {
  return {
    key: tool.key,
    name: tool.name,
    description: tool.description,
    pluginKey: tool.pluginKey,
    crafted: tool.crafted,
    enabled: tool.enabled,
    mcpEnabled: tool.mcpEnabled,
    presetCapable: tool.presetCapable,
    secrets: secretNamesOnTool(tool),
  };
}

function toolDetail(tool: ToolAdminView) {
  return {
    key: tool.key,
    name: tool.name,
    description: tool.description,
    pluginKey: tool.pluginKey,
    crafted: tool.crafted,
    instance: tool.instance,
    enabled: tool.enabled,
    mcpEnabled: tool.mcpEnabled,
    presetCapable: tool.presetCapable,
    parameters: tool.parameters,
    settings: tool.settings,
    fields: tool.fields,
    code: tool.code,
    secrets: secretNamesOnTool(tool),
  };
}
