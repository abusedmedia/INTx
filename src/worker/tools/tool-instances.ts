import { BRIDGE_PLUGIN_KEY } from "../../tools/bridge/key.ts";
import {
  bridgeIdentity,
  bridgeSurface,
  isBridgeDefaultDescription,
  isBridgeDefaultName,
} from "../../tools/bridge/tool.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { canonicalUrl } from "../../tools/mcp/oauth.ts";
import { BROWSER_PLUGIN_KEY, BROWSER_RUN_REQUIRED, browserRunEnabled } from "../../tools/browser/binding.ts";
import { ARTIFACTS_PLUGIN_KEY, ARTIFACTS_REQUIRED, artifactsEnabled } from "../../tools/artifacts/binding.ts";
import { lockRepoName } from "../../tools/artifacts/paths.ts";
import { deleteArtifactsRepos, ensureArtifactsRepo, readArtifactsSettings } from "../../tools/artifacts/provision.ts";
import { describeFileTool } from "../../tools/google-access.ts";
import { getToolPlugin, listToolPlugins } from "../../tools/index.ts";
import {
  defaultSettingValues,
  isTemplatePlugin,
  normalizeInstanceSettings,
  readStoredSettings,
} from "../../tools/instance-settings.ts";
import type { ToolCallContext, ToolPlugin, ToolSetting, ToolSettingValue } from "../../tools/types.ts";
import { runBridgeTool } from "./bridge-run.ts";
import { runGmailTool } from "./gmail-oauth.ts";
import { runDocsTool, runDriveTool, runSheetsTool } from "./google-file-run.ts";
import { listCraftedTools } from "./crafted-db.ts";
import { generateToolId, normalizeCraftedDescription, normalizeCraftedName } from "./crafted-source.ts";
import {
  deleteToolInstanceRow,
  insertToolInstance,
  listToolInstances,
  readToolInstance,
  writeInstanceEnabled,
  writeInstanceMcp,
  writeToolInstance,
  type ToolInstanceRecord,
} from "./tool-instances-db.ts";
import { clearMcpClientAuth } from "./mcp-client-oauth.ts";

export type InstanceSwitch = { found: false } | { found: true; error: string | null };

export type InstanceMeta = {
  pluginKey: string;
  pluginName: string | null;
  settings: Record<string, ToolSettingValue>;
  fields: ToolSetting[] | null;
};

export function instanceAsPlugin(template: ToolPlugin, row: ToolInstanceRecord, values: Record<string, ToolSettingValue>): ToolPlugin {
  return {
    key: row.key,
    name: row.name,
    description: describeFileTool(template.key, row.description.trim() || template.description, values),
    parameters: template.parametersFor ? template.parametersFor(values) : template.parameters,
    code: template.code,
    run(args, env, _settings, context?: ToolCallContext) {
      if (template.key === BRIDGE_PLUGIN_KEY) return runBridgeTool(env, values, args, context);
      if (template.key === "gmail") return runGmailTool(env, row.key, row.name, values, args, context);
      if (template.key === "drive") return runDriveTool(env, row.key, row.name, values, args, context);
      if (template.key === "sheets") return runSheetsTool(env, row.key, row.name, values, args, context);
      if (template.key === "docs") return runDocsTool(env, row.key, row.name, values, args, context);
      return template.run(args, env, values, context);
    },
  };
}

export function instanceMeta(template: ToolPlugin, values: Record<string, ToolSettingValue>): InstanceMeta {
  return {
    pluginKey: template.key,
    pluginName: template.name,
    settings: values,
    fields: template.settings ? [...template.settings] : null,
  };
}

export async function createToolInstance(env: Env, pluginKey: string): Promise<{ key: string } | { error: string }> {
  const template = getToolPlugin(pluginKey);
  if (!template || !isTemplatePlugin(template)) return { error: "That tool has no instances." };
  if (template.key === BROWSER_PLUGIN_KEY && !browserRunEnabled(env)) return { error: BROWSER_RUN_REQUIRED };
  if (template.key === ARTIFACTS_PLUGIN_KEY && !artifactsEnabled(env)) return { error: ARTIFACTS_REQUIRED };
  const taken = await takenKeys(env);
  const key = generateToolId(taken);
  if (!key) return { error: "The tool could not be saved." };
  const values = defaultSettingValues(template.settings ?? []);
  if (template.key === ARTIFACTS_PLUGIN_KEY) {
    const repoName = lockRepoName(key, "", "");
    values.repoName = repoName;
    const ensured = await ensureArtifactsRepo(env, repoName, false);
    if ("error" in ensured) return ensured;
  }
  const identity =
    template.key === BRIDGE_PLUGIN_KEY ? bridgeIdentity(bridgeSurface(values)) : { name: template.name, description: template.description };
  const settings = JSON.stringify(values);
  try {
    await insertToolInstance(env, {
      key,
      pluginKey: template.key,
      name: identity.name,
      description: identity.description,
      settings,
    });
  } catch (error) {
    if (template.key === ARTIFACTS_PLUGIN_KEY && typeof values.repoName === "string") {
      await deleteArtifactsRepos(env, values.repoName);
    }
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE constraint failed/i.test(message)) return { error: "Choose a different tool. That name is already in use." };
    throw error;
  }
  return { key };
}

export async function saveToolInstance(
  env: Env,
  key: string,
  input: { name: string; description: string; settings: unknown },
): Promise<{ key: string } | { error: string }> {
  const current = await readToolInstance(env, key);
  if (!current) return { error: "That tool is not on this deployment." };
  const template = getToolPlugin(current.pluginKey);
  if (!template || !isTemplatePlugin(template)) return { error: "That plugin is no longer installed." };
  const named = normalizeCraftedName(input.name);
  if ("error" in named) return named;
  const described = normalizeCraftedDescription(input.description);
  if ("error" in described) return described;
  const settings = normalizeInstanceSettings(template, input.settings, "save");
  if ("error" in settings) return settings;
  let nextName = named.name;
  let nextDescription = described.description;
  if (current.pluginKey === BRIDGE_PLUGIN_KEY) {
    const identity = bridgeIdentity(bridgeSurface(settings.values));
    if (isBridgeDefaultName(named.name)) nextName = identity.name;
    if (isBridgeDefaultDescription(described.description) || described.description === "") {
      nextDescription = identity.description;
    }
  }
  if (current.pluginKey === ARTIFACTS_PLUGIN_KEY) {
    const prior = storedInstanceValues(template, current);
    const repoName = lockRepoName(key, prior.repoName, settings.values.repoName);
    settings.values = { ...settings.values, repoName };
    const ensured = await ensureArtifactsRepo(env, repoName, readArtifactsSettings(settings.values).access === "read_only");
    if ("error" in ensured) return ensured;
  }
  const updated = await writeToolInstance(env, key, {
    key,
    name: nextName,
    description: nextDescription,
    settings: JSON.stringify(settings.values),
  });
  if (!updated) return { error: "That tool is not on this deployment." };
  if (current.pluginKey === MCP_PLUGIN_KEY && canonicalUrl(settingUrl(current.settings)) !== canonicalUrl(settingUrl(settings.values))) {
    await clearMcpClientAuth(env, key);
  }
  return { key };
}

export async function setInstanceEnabled(env: Env, key: string, enabled: boolean): Promise<InstanceSwitch> {
  const current = await readToolInstance(env, key);
  if (!current) return { found: false };
  if (enabled) {
    const ready = await instanceReady(current);
    if (ready) return { found: true, error: ready };
    if (current.pluginKey === ARTIFACTS_PLUGIN_KEY) {
      const template = getToolPlugin(current.pluginKey);
      if (!template) return { found: true, error: "That plugin is no longer installed." };
      const values = storedInstanceValues(template, current);
      const repoName = lockRepoName(current.key, values.repoName, values.repoName);
      const ensured = await ensureArtifactsRepo(env, repoName, readArtifactsSettings(values).access === "read_only");
      if ("error" in ensured) return { found: true, error: ensured.error };
    }
  }
  const updated = await writeInstanceEnabled(env, key, enabled);
  if (!updated) return { found: true, error: "That tool is not on this deployment." };
  return { found: true, error: null };
}

export async function setInstanceMcp(env: Env, key: string, mcpEnabled: boolean): Promise<InstanceSwitch> {
  const current = await readToolInstance(env, key);
  if (!current) return { found: false };
  if (mcpEnabled) {
    const ready = await instanceReady(current);
    if (ready) return { found: true, error: ready };
  }
  const updated = await writeInstanceMcp(env, key, mcpEnabled);
  if (!updated) return { found: true, error: "That tool is not on this deployment." };
  return { found: true, error: null };
}

export async function removeToolInstance(env: Env, key: string): Promise<boolean> {
  const current = await readToolInstance(env, key);
  if (!current) return false;
  if (current.pluginKey === ARTIFACTS_PLUGIN_KEY) {
    const template = getToolPlugin(current.pluginKey);
    const values = template ? storedInstanceValues(template, current) : {};
    const repoName = lockRepoName(key, values.repoName, "");
    await deleteArtifactsRepos(env, repoName);
  }
  return deleteToolInstanceRow(env, key);
}

export function storedInstanceValues(template: ToolPlugin, row: ToolInstanceRecord): Record<string, ToolSettingValue> {
  return readStoredSettings(template, row.settings);
}

async function instanceReady(row: ToolInstanceRecord): Promise<string | null> {
  const template = getToolPlugin(row.pluginKey);
  if (!template || !isTemplatePlugin(template)) return "That plugin is no longer installed.";
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.settings);
  } catch {
    return "Enter the tool settings.";
  }
  const settings = normalizeInstanceSettings(template, parsed, "enable");
  if ("error" in settings) return settings.error;
  return null;
}

function settingUrl(value: unknown): string {
  if (typeof value === "string") {
    try {
      return settingUrl(JSON.parse(value));
    } catch {
      return "";
    }
  }
  if (!value || typeof value !== "object") return "";
  const url = (value as { url?: unknown }).url;
  return typeof url === "string" ? url : "";
}

async function takenKeys(env: Env): Promise<Set<string>> {
  const taken = new Set<string>(listToolPlugins().map((plugin) => plugin.key));
  for (const row of await listToolInstances(env)) taken.add(row.key);
  for (const tool of await listCraftedTools(env)) taken.add(tool.key);
  return taken;
}
