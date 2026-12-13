import { readStoredSettings } from "../../tools/instance-settings.ts";
import { getToolPlugin } from "../../tools/index.ts";
import { toolPickerClosed } from "../../tools/select.ts";
import { readCraftedTool } from "../tools/crafted-db.ts";
import { readFollowupCode } from "../tools/followup-db.ts";
import { readToolInstance } from "../tools/tool-instances-db.ts";
import { readToolPresets } from "../tools/tool-preset.ts";
import { assembleToolExport } from "./bundle.ts";
import { exportableToolKey } from "./create-imported-tool.ts";
import type { ExportDocument, ToolCodePayload, ToolExportPreset, ToolInstancePayload, ToolPayload } from "./format.ts";

export async function exportToolBundle(env: Env, toolKey: string): Promise<ExportDocument | { error: string }> {
  if (!exportableToolKey(toolKey)) return { error: "That tool is not on this deployment." };
  const loaded = await loadToolPayload(env, toolKey);
  if ("error" in loaded) return loaded;
  return assembleToolExport(loaded.payload);
}

async function loadToolPayload(env: Env, toolKey: string): Promise<{ payload: ToolPayload } | { error: string }> {
  const crafted = await readCraftedTool(env, toolKey);
  if (crafted) {
    const payload: ToolCodePayload = {
      kind: "code",
      name: crafted.name,
      description: crafted.description,
      parameters: crafted.parameters,
      code: crafted.code,
      secrets: crafted.secrets,
      folder: crafted.folder,
      starred: crafted.starred,
      enabled: crafted.enabled,
      cacheEnabled: crafted.cacheEnabled,
      cacheTtlSeconds: crafted.cacheTtlSeconds,
    };
    return { payload };
  }

  const instance = await readToolInstance(env, toolKey);
  if (!instance) return { error: "That tool is not on this deployment." };
  if (toolPickerClosed(toolKey)) return { error: "That tool is not on this deployment." };
  const template = getToolPlugin(instance.pluginKey);
  if (!template) return { error: "That plugin is no longer installed." };

  const settings = readStoredSettings(template, instance.settings) as Record<string, unknown>;
  const followup = await readFollowupCode(env, toolKey);
  const presets = (await readToolPresets(env, toolKey)).map(
    (preset): ToolExportPreset => ({
      name: preset.name,
      enabled: preset.enabled,
      description: preset.description,
      inputSchema: preset.inputSchema,
      fixedPayload: preset.fixedPayload,
    }),
  );
  const payload: ToolInstancePayload = {
    kind: "instance",
    name: instance.name,
    description: instance.description,
    pluginKey: instance.pluginKey,
    settings,
    folder: instance.folder,
    starred: instance.starred,
    enabled: instance.enabled,
    followup,
    presets,
    cacheEnabled: instance.cacheEnabled,
    cacheTtlSeconds: instance.cacheTtlSeconds,
  };
  return { payload };
}