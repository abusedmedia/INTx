import {
  applySidebarPlacement,
  placementFromRow,
} from "../shell/sidebar-placement.ts";
import { bumpToolCacheGeneration } from "./tool-cache.ts";

export type ToolInstanceRecord = {
  key: string;
  pluginKey: string;
  name: string;
  description: string;
  settings: string;
  enabled: boolean;
  mcpEnabled: boolean;
  folder: string;
  starred: boolean;
  cacheEnabled: boolean;
  cacheTtlSeconds: number;
  createdAt: string;
  updatedAt: string;
};

type InstanceRow = {
  key: string;
  plugin_key: string;
  name: string;
  description: string;
  settings: string;
  enabled: number;
  mcp_enabled: number;
  folder: string;
  starred: number;
  cache_enabled: number;
  cache_ttl_seconds: number;
  created_at: string;
  updated_at: string;
};

const INSTANCE_COLUMNS =
  "key, plugin_key, name, description, settings, enabled, mcp_enabled, folder, starred, cache_enabled, cache_ttl_seconds, created_at, updated_at";

export async function listToolInstances(env: Env): Promise<ToolInstanceRecord[]> {
  const result = await env.DB.prepare(
    `SELECT ${INSTANCE_COLUMNS}
     FROM tool_instances
     ORDER BY name, key`,
  ).all<InstanceRow>();
  return result.results.map(instanceFromRow);
}

export async function readToolInstance(env: Env, key: string): Promise<ToolInstanceRecord | null> {
  const row = await env.DB.prepare(
    `SELECT ${INSTANCE_COLUMNS}
     FROM tool_instances
     WHERE key = ?`,
  )
    .bind(key)
    .first<InstanceRow>();
  return row ? instanceFromRow(row) : null;
}

export async function insertToolInstance(
  env: Env,
  instance: { key: string; pluginKey: string; name: string; description: string; settings: string },
): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO tool_instances (key, plugin_key, name, description, settings, enabled, mcp_enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
  )
    .bind(instance.key, instance.pluginKey, instance.name, instance.description, instance.settings, now, now)
    .run();
}

export async function writeToolInstance(
  env: Env,
  key: string,
  next: { key: string; name: string; description: string; settings: string },
): Promise<boolean> {
  const existing = await env.DB.prepare("SELECT key FROM tool_instances WHERE key = ?").bind(key).first<{ key: string }>();
  if (!existing) return false;
  const now = new Date().toISOString();
  if (next.key === key) {
    const result = await env.DB.prepare(
      "UPDATE tool_instances SET name = ?, description = ?, settings = ?, updated_at = ? WHERE key = ?",
    )
      .bind(next.name, next.description, next.settings, now, key)
      .run();
    const wrote = (result.meta.changes ?? 0) > 0;
    if (wrote) await bumpToolCacheGeneration(env, key);
    return wrote;
  }
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE agent_tools SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE app_tools SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE agent_tool_presets SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE app_tool_presets SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE tool_presets SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE group_tools SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE tool_followups SET key = ? WHERE key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE crafted_tool_messages SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE tool_triggers SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE tool_oauth_grants SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare("UPDATE tool_oauth_pending SET tool_key = ? WHERE tool_key = ?").bind(next.key, key),
      env.DB.prepare(
        "UPDATE tool_instances SET key = ?, name = ?, description = ?, settings = ?, updated_at = ? WHERE key = ?",
      ).bind(next.key, next.name, next.description, next.settings, now, key),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE constraint failed/i.test(message)) return false;
    throw error;
  }
  await bumpToolCacheGeneration(env, next.key);
  return true;
}

export async function writeInstanceEnabled(env: Env, key: string, enabled: boolean): Promise<boolean> {
  const result = await env.DB.prepare("UPDATE tool_instances SET enabled = ?, updated_at = ? WHERE key = ?")
    .bind(enabled ? 1 : 0, new Date().toISOString(), key)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function writeInstanceMcp(env: Env, key: string, mcpEnabled: boolean): Promise<boolean> {
  const result = await env.DB.prepare("UPDATE tool_instances SET mcp_enabled = ?, updated_at = ? WHERE key = ?")
    .bind(mcpEnabled ? 1 : 0, new Date().toISOString(), key)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function deleteToolInstanceRow(env: Env, key: string): Promise<boolean> {
  const existing = await env.DB.prepare("SELECT key FROM tool_instances WHERE key = ?").bind(key).first<{ key: string }>();
  if (!existing) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_tools WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM app_tools WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM agent_tool_presets WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM app_tool_presets WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM tool_presets WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM group_tools WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM tool_followups WHERE key = ?").bind(key),
    env.DB.prepare("DELETE FROM crafted_tool_messages WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM tool_triggers WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM tool_oauth_grants WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM tool_oauth_pending WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM tool_instances WHERE key = ?").bind(key),
  ]);
  return true;
}

export async function writeInstancePlacement(
  env: Env,
  key: string,
  patch: { folder?: unknown; starred?: unknown },
): Promise<ToolInstanceRecord | { error: string } | null> {
  const current = await readToolInstance(env, key);
  if (!current) return null;
  const placement = applySidebarPlacement(
    { folder: current.folder, starred: current.starred },
    {
      ...(patch.folder !== undefined ? { folder: patch.folder } : {}),
      ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
    },
  );
  if ("error" in placement) return placement;
  const result = await env.DB.prepare(
    "UPDATE tool_instances SET folder = ?, starred = ?, updated_at = ? WHERE key = ?",
  )
    .bind(placement.folder, placement.starred ? 1 : 0, new Date().toISOString(), key)
    .run();
  if ((result.meta.changes ?? 0) < 1) return null;
  return { ...current, folder: placement.folder, starred: placement.starred };
}

function instanceFromRow(row: InstanceRow): ToolInstanceRecord {
  const placement = placementFromRow(row);
  return {
    key: row.key,
    pluginKey: row.plugin_key,
    name: row.name,
    description: row.description,
    settings: row.settings,
    enabled: row.enabled === 1,
    mcpEnabled: row.mcp_enabled === 1,
    folder: placement.folder,
    starred: placement.starred,
    cacheEnabled: row.cache_enabled === 1,
    cacheTtlSeconds: row.cache_ttl_seconds ?? 3600,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
