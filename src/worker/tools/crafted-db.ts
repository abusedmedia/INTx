import { readCodeSecretNames } from "../../tools/instance-settings.ts";
import type { ToolParameters } from "../../tools/types.ts";
import {
  applySidebarPlacement,
  placementFromRow,
} from "../shell/sidebar-placement.ts";
import { acceptCraftedCode, acceptParameters, type CraftedDraft } from "./crafted-source.ts";
import { bumpToolCacheGeneration } from "./tool-cache.ts";

export type CraftedToolRecord = {
  key: string;
  name: string;
  description: string;
  parameters: ToolParameters;
  code: string;
  secrets: string[];
  enabled: boolean;
  mcpEnabled: boolean;
  folder: string;
  starred: boolean;
  cacheEnabled: boolean;
  cacheTtlSeconds: number;
  createdAt: string;
  updatedAt: string;
};

export type CraftedMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

type CraftedRow = {
  key: string;
  name: string;
  description: string;
  parameters: string;
  code: string;
  secrets: string;
  enabled: number;
  mcp_enabled: number;
  folder: string;
  starred: number;
  cache_enabled: number;
  cache_ttl_seconds: number;
  created_at: string;
  updated_at: string;
};

type MessageRow = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

const TOOL_COLUMNS =
  "key, name, description, parameters, code, secrets, enabled, mcp_enabled, folder, starred, cache_enabled, cache_ttl_seconds, created_at, updated_at";

export async function listCraftedTools(env: Env): Promise<CraftedToolRecord[]> {
  const result = await env.DB.prepare(
    `SELECT ${TOOL_COLUMNS} FROM crafted_tools ORDER BY name, key`,
  ).all<CraftedRow>();
  const tools: CraftedToolRecord[] = [];
  for (const row of result.results) {
    const tool = craftedFromRow(row);
    if (tool) tools.push(tool);
  }
  return tools;
}

export async function readCraftedTool(env: Env, key: string): Promise<CraftedToolRecord | null> {
  const row = await env.DB.prepare(`SELECT ${TOOL_COLUMNS} FROM crafted_tools WHERE key = ?`)
    .bind(key)
    .first<CraftedRow>();
  return row ? craftedFromRow(row) : null;
}

export async function insertEmptyCraftedTool(env: Env, tool: { key: string; name: string }): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO crafted_tools (key, name, description, parameters, code, secrets, enabled, created_at, updated_at)
     VALUES (?, ?, '', '{"type":"object","properties":{},"required":[]}', '', '[]', 1, ?, ?)`,
  )
    .bind(tool.key, tool.name, now, now)
    .run();
}

export async function insertCraftedTool(
  env: Env,
  tool: { key: string; name: string; description: string; parameters: ToolParameters; code: string },
): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO crafted_tools (key, name, description, parameters, code, secrets, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '[]', 1, ?, ?)`,
  )
    .bind(tool.key, tool.name, tool.description, JSON.stringify(tool.parameters), tool.code, now, now)
    .run();
}

export async function writeCraftedMcp(env: Env, key: string, mcpEnabled: boolean): Promise<boolean> {
  const result = await env.DB.prepare("UPDATE crafted_tools SET mcp_enabled = ? WHERE key = ?")
    .bind(mcpEnabled ? 1 : 0, key)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function writeCraftedEnabled(env: Env, key: string, enabled: boolean): Promise<boolean> {
  const result = await env.DB.prepare("UPDATE crafted_tools SET enabled = ? WHERE key = ?")
    .bind(enabled ? 1 : 0, key)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function writeCraftedCode(env: Env, key: string, code: string): Promise<boolean> {
  const result = await env.DB.prepare("UPDATE crafted_tools SET code = ?, updated_at = ? WHERE key = ?")
    .bind(code, new Date().toISOString(), key)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function saveCraftedCode(
  env: Env,
  key: string,
  value: string,
): Promise<{ code: string } | { error: string }> {
  const accepted = acceptCraftedCode(value);
  if ("error" in accepted) return accepted;
  const updated = await writeCraftedCode(env, key, accepted.code);
  if (!updated) return { error: "That tool is not on this deployment." };
  await bumpToolCacheGeneration(env, key);
  return accepted;
}

export async function writeCraftedSettings(
  env: Env,
  key: string,
  settings: { name: string; description: string; secrets: string[] },
): Promise<boolean> {
  const result = await env.DB.prepare(
    "UPDATE crafted_tools SET name = ?, description = ?, secrets = ? WHERE key = ?",
  )
    .bind(settings.name, settings.description, JSON.stringify(settings.secrets), key)
    .run();
  const wrote = (result.meta.changes ?? 0) > 0;
  if (wrote) await bumpToolCacheGeneration(env, key);
  return wrote;
}

export async function listCraftedMessages(env: Env, key: string): Promise<CraftedMessage[]> {
  const result = await env.DB.prepare(
    `SELECT id, role, content, created_at
     FROM crafted_tool_messages
     WHERE tool_key = ?
     ORDER BY created_at`,
  )
    .bind(key)
    .all<MessageRow>();
  return result.results.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export type CommitCraftedTurnInput = {
  userContent: string;
  assistantContent: string;
  changed: boolean;
  draft: CraftedDraft | null;
  dropIds?: readonly string[];
};

export async function commitCraftedTurn(
  env: Env,
  key: string,
  input: CommitCraftedTurnInput,
): Promise<CraftedToolRecord | null> {
  const owned = await readCraftedTool(env, key);
  if (!owned) return null;

  const now = new Date().toISOString();
  const assistantAt = new Date(Date.now() + 1).toISOString();
  const userId = crypto.randomUUID();
  const assistantId = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [
    ...messageDeletes(env, key, input.dropIds ?? []),
    env.DB.prepare(
      `INSERT INTO crafted_tool_messages (id, tool_key, role, content, created_at)
       VALUES (?, ?, 'user', ?, ?)`,
    ).bind(userId, key, input.userContent, now),
    env.DB.prepare(
      `INSERT INTO crafted_tool_messages (id, tool_key, role, content, created_at)
       VALUES (?, ?, 'assistant', ?, ?)`,
    ).bind(assistantId, key, input.assistantContent, assistantAt),
  ];

  if (input.changed && input.draft) {
    statements.push(
      env.DB.prepare(
        `UPDATE crafted_tools
         SET name = ?, description = ?, parameters = ?, code = ?, updated_at = ?
         WHERE key = ?`,
      ).bind(
        input.draft.name,
        input.draft.description,
        JSON.stringify(input.draft.parameters),
        input.draft.code,
        now,
        key,
      ),
    );
  } else {
    statements.push(env.DB.prepare("UPDATE crafted_tools SET updated_at = ? WHERE key = ?").bind(now, key));
  }

  await env.DB.batch(statements);
  if (input.changed && input.draft) await bumpToolCacheGeneration(env, key);
  return readCraftedTool(env, key);
}

function messageDeletes(env: Env, key: string, ids: readonly string[]): D1PreparedStatement[] {
  return ids.map((id) =>
    env.DB.prepare("DELETE FROM crafted_tool_messages WHERE tool_key = ? AND id = ?").bind(key, id),
  );
}

export async function deleteCraftedToolRow(env: Env, key: string): Promise<boolean> {
  const existing = await env.DB.prepare("SELECT key FROM crafted_tools WHERE key = ?").bind(key).first<{ key: string }>();
  if (!existing) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_tools WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM app_tools WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM group_tools WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM crafted_tool_messages WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM tool_triggers WHERE tool_key = ?").bind(key),
    env.DB.prepare("DELETE FROM crafted_tools WHERE key = ?").bind(key),
  ]);
  return true;
}

export async function writeCraftedPlacement(
  env: Env,
  key: string,
  patch: { folder?: unknown; starred?: unknown },
): Promise<CraftedToolRecord | { error: string } | null> {
  const current = await readCraftedTool(env, key);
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
    "UPDATE crafted_tools SET folder = ?, starred = ?, updated_at = ? WHERE key = ?",
  )
    .bind(placement.folder, placement.starred ? 1 : 0, new Date().toISOString(), key)
    .run();
  if ((result.meta.changes ?? 0) < 1) return null;
  return { ...current, folder: placement.folder, starred: placement.starred };
}

function craftedFromRow(row: CraftedRow): CraftedToolRecord | null {
  const parameters = acceptParameters(parseJson(row.parameters));
  if ("error" in parameters) return null;
  const placement = placementFromRow(row);
  return {
    key: row.key,
    name: row.name,
    description: row.description,
    parameters,
    code: row.code,
    secrets: secretNames(row.secrets),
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

function secretNames(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const read = readCodeSecretNames(parsed);
  return "error" in read ? [] : read.secrets;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}
