import { getToolPlugin } from "../../tools/index.ts";
import { isTemplatePlugin, normalizeInstanceSettings, readCodeSecretNames } from "../../tools/instance-settings.ts";
import { isToolKey, toolPickerClosed } from "../../tools/select.ts";
import { acceptCraftedCode, acceptParameters, generateToolId, normalizeCraftedDescription, normalizeCraftedName } from "../tools/crafted-source.ts";
import { insertCraftedTool, readCraftedTool } from "../tools/crafted-db.ts";
import { saveFollowupCode } from "../tools/followup-db.ts";
import { acceptFollowupCode } from "../tools/followup-source.ts";
import { createToolInstance, saveToolInstance } from "../tools/tool-instances.ts";
import { readToolPresetInput, writeToolPresets, type ToolPreset } from "../tools/tool-preset.ts";
import { CACHE_TTL_DEFAULT } from "../tools/tool-cache.ts";
import { deleteCraftedTool, listAdminTools } from "../tools/tools.ts";
import { WORKER_LOADERS_REQUIRED, workerLoadersEnabled } from "../tools/worker-loader.ts";
import { applySidebarPlacement } from "../shell/sidebar-placement.ts";
import type { ExportDocument, ToolCodePayload, ToolInstancePayload, ToolPayload } from "./format.ts";

export async function createImportedTool(
  env: Env,
  payload: ToolPayload,
): Promise<{ key: string; name: string } | { error: string }> {
  const tools = await listAdminTools(env);
  const names = tools.map((tool) => tool.name);
  const importName = uniqueImportName(names, payload.name);
  if (payload.kind === "code") {
    return createImportedCodeTool(env, { ...payload, name: importName }, new Set(tools.map((tool) => tool.key)));
  }
  return createImportedInstanceTool(env, { ...payload, name: importName });
}

export async function rollbackImportedTool(env: Env, key: string): Promise<void> {
  try {
    await deleteCraftedTool(env, key);
  } catch {
    // Best effort.
  }
}

async function createImportedInstanceTool(
  env: Env,
  payload: ToolInstancePayload,
): Promise<{ key: string; name: string } | { error: string }> {
  const plugin = getToolPlugin(payload.pluginKey);
  if (!plugin || !isTemplatePlugin(plugin)) return { error: "That tool kind is not on this deployment." };
  const created = await createToolInstance(env, payload.pluginKey);
  if ("error" in created) return created;
  const key = created.key;
  try {
    const settings = normalizeInstanceSettings(plugin, payload.settings, "save");
    if ("error" in settings) {
      await rollbackImportedTool(env, key);
      return settings;
    }
    const saved = await saveToolInstance(env, key, {
      name: payload.name,
      description: payload.description,
      settings: settings.values,
    });
    if ("error" in saved) {
      await rollbackImportedTool(env, key);
      return saved;
    }
    const placement = applySidebarPlacement(
      { folder: "", starred: false },
      { folder: payload.folder, starred: payload.starred },
    );
    if ("error" in placement) {
      await rollbackImportedTool(env, key);
      return placement;
    }
    await env.DB.prepare(
      "UPDATE tool_instances SET folder = ?, starred = ?, enabled = ?, cache_enabled = ?, cache_ttl_seconds = ? WHERE key = ?",
    )
      .bind(
        placement.folder,
        placement.starred ? 1 : 0,
        payload.enabled ? 1 : 0,
        payload.cacheEnabled ? 1 : 0,
        payload.cacheTtlSeconds ?? CACHE_TTL_DEFAULT,
        key,
      )
      .run();
    const presets: ToolPreset[] = [];
    for (const preset of payload.presets) {
      const read = readToolPresetInput(preset, plugin.parameters);
      if ("error" in read || !read.preset) continue;
      presets.push(read.preset);
    }
    await writeToolPresets(env, key, presets);
    if (payload.followup !== null) {
      const followup = acceptFollowupCode(payload.followup);
      if ("error" in followup) {
        await rollbackImportedTool(env, key);
        return followup;
      }
      const stored = await saveFollowupCode(env, key, followup.code);
      if ("error" in stored) {
        await rollbackImportedTool(env, key);
        return stored;
      }
    }
    return { key, name: payload.name };
  } catch {
    await rollbackImportedTool(env, key);
    return { error: "The tool could not be saved." };
  }
}

async function createImportedCodeTool(
  env: Env,
  payload: ToolCodePayload,
  taken: Set<string>,
): Promise<{ key: string; name: string } | { error: string }> {
  if (!workerLoadersEnabled(env)) return { error: WORKER_LOADERS_REQUIRED };
  const parameters = acceptParameters(payload.parameters);
  if ("error" in parameters) return parameters;
  const secrets = readCodeSecretNames(payload.secrets);
  if ("error" in secrets) return secrets;
  const named = normalizeCraftedName(payload.name);
  if ("error" in named) return named;
  const described = normalizeCraftedDescription(payload.description);
  if ("error" in described) return described;
  const code = payload.code.trim() ? acceptCraftedCode(payload.code) : { code: "" };
  if ("error" in code) return code;
  const key = generateToolId(taken);
  if (!key) return { error: "The tool could not be saved." };
  const placement = applySidebarPlacement(
    { folder: "", starred: false },
    { folder: payload.folder, starred: payload.starred },
  );
  if ("error" in placement) return { error: placement.error };
  try {
    await insertCraftedTool(env, {
      key,
      name: named.name,
      description: described.description,
      parameters,
      code: code.code,
    });
    await env.DB.prepare(
      "UPDATE crafted_tools SET secrets = ?, enabled = ?, folder = ?, starred = ?, cache_enabled = ?, cache_ttl_seconds = ? WHERE key = ?",
    )
      .bind(
        JSON.stringify(secrets.secrets),
        payload.enabled ? 1 : 0,
        placement.folder,
        placement.starred ? 1 : 0,
        payload.cacheEnabled ? 1 : 0,
        payload.cacheTtlSeconds ?? CACHE_TTL_DEFAULT,
        key,
      )
      .run();
    const row = await readCraftedTool(env, key);
    if (!row) return { error: "The tool could not be saved." };
    return { key, name: row.name };
  } catch (error) {
    await rollbackImportedTool(env, key);
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE constraint failed/i.test(message)) {
      return { error: "Choose a different tool. That name is already in use." };
    }
    return { error: "The tool could not be saved." };
  }
}

function uniqueImportName(existing: readonly string[], base: string): string {
  const lower = new Set(existing.map((name) => name.toLowerCase()));
  const trimmed = base.trim();
  if (!lower.has(trimmed.toLowerCase())) return trimmed;
  for (let n = 2; n < 100; n += 1) {
    const suffix = n === 2 ? " copy" : ` copy ${n}`;
    const candidate = `${trimmed.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return `${trimmed.slice(0, 70)} copy`;
}

export function toolExportItem(doc: ExportDocument): ToolPayload | { error: string } {
  if (doc.primary.kind !== "tool") return { error: "The export is missing its main item." };
  const item = doc.items.find((entry) => entry.kind === "tool" && entry.ref === doc.primary.ref);
  if (!item || item.kind !== "tool") return { error: "The export is missing its main item." };
  if (doc.items.some((entry) => entry.kind !== "tool")) {
    return { error: "Import one tool at a time." };
  }
  return item.payload;
}

export function exportableToolKey(key: string): boolean {
  return isToolKey(key) && !toolPickerClosed(key) && !getToolPlugin(key);
}