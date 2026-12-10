import { isToolKey } from "../../tools/select.ts";
import { isPresetName } from "./tool-preset.ts";

const MAX_GRANTS = 200;

export type ToolGrantInput = {
  key: string;
  /** When true, the caller may invoke the full tool instance. */
  full: boolean;
  presets: string[];
};

/**
 * Parses tool grants from HTTP or MCP requests.
 * Accepts either `{ key, full?, presets? }` objects or bare tool key strings
 * (shorthand for `{ key, full: true, presets: [] }`).
 */
export function readToolGrantsInput(value: unknown): ToolGrantInput[] | null {
  if (!Array.isArray(value) || value.length > MAX_GRANTS) return null;
  const grants: ToolGrantInput[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item === "string") {
      const key = item.trim();
      if (!isToolKey(key)) return null;
      if (seen.has(key)) continue;
      seen.add(key);
      grants.push({ key, full: true, presets: [] });
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const body = item as { key?: unknown; full?: unknown; presets?: unknown };
    if (typeof body.key !== "string") return null;
    const key = body.key.trim();
    if (!isToolKey(key) || seen.has(key)) return null;
    const presets = body.presets === undefined ? [] : readPresetNames(body.presets);
    if (!presets) return null;
    const full =
      body.full === undefined
        ? presets.length === 0
        : body.full === true
          ? true
          : body.full === false
            ? false
            : null;
    if (full === null) return null;
    if (!full && presets.length === 0) continue;
    seen.add(key);
    grants.push({ key, full, presets });
  }
  return grants;
}

function readPresetNames(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_GRANTS) return null;
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const name = item.trim().toLowerCase();
    if (!isPresetName(name) || names.includes(name)) return null;
    names.push(name);
  }
  return names;
}

export async function readAgentToolPresets(env: Env, agentId: string): Promise<Map<string, string[]>> {
  const result = await env.DB.prepare(
    `SELECT tool_key, preset_name
     FROM agent_tool_presets
     WHERE agent_id = ?
     ORDER BY tool_key, preset_name`,
  )
    .bind(agentId)
    .all<{ tool_key: string; preset_name: string }>();
  const map = new Map<string, string[]>();
  for (const row of result.results) {
    const list = map.get(row.tool_key) ?? [];
    list.push(row.preset_name);
    map.set(row.tool_key, list);
  }
  return map;
}

export async function writeAgentToolPresets(
  env: Env,
  agentId: string,
  grants: readonly { key: string; presets: readonly string[] }[],
): Promise<void> {
  const statements = [env.DB.prepare("DELETE FROM agent_tool_presets WHERE agent_id = ?").bind(agentId)];
  for (const grant of grants) {
    for (const presetName of grant.presets) {
      statements.push(
        env.DB.prepare(
          "INSERT INTO agent_tool_presets (agent_id, tool_key, preset_name) VALUES (?, ?, ?)",
        ).bind(agentId, grant.key, presetName),
      );
    }
  }
  await env.DB.batch(statements);
}

export async function readAppToolPresets(env: Env, appId: string): Promise<Map<string, string[]>> {
  const result = await env.DB.prepare(
    `SELECT tool_key, preset_name
     FROM app_tool_presets
     WHERE app_id = ?
     ORDER BY tool_key, preset_name`,
  )
    .bind(appId)
    .all<{ tool_key: string; preset_name: string }>();
  const map = new Map<string, string[]>();
  for (const row of result.results) {
    const list = map.get(row.tool_key) ?? [];
    list.push(row.preset_name);
    map.set(row.tool_key, list);
  }
  return map;
}

export async function writeAppToolPresets(
  env: Env,
  appId: string,
  grants: readonly { key: string; presets: readonly string[] }[],
): Promise<void> {
  const statements = [env.DB.prepare("DELETE FROM app_tool_presets WHERE app_id = ?").bind(appId)];
  for (const grant of grants) {
    for (const presetName of grant.presets) {
      statements.push(
        env.DB.prepare(
          "INSERT INTO app_tool_presets (app_id, tool_key, preset_name) VALUES (?, ?, ?)",
        ).bind(appId, grant.key, presetName),
      );
    }
  }
  await env.DB.batch(statements);
}
