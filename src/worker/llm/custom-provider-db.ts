import { isCustomProviderId } from "../../llm-custom-provider.ts";

export type CustomProviderRow = {
  id: string;
  name: string;
  baseUrl: string;
  secretName: string;
  createdAt: string;
};

type ProviderSqlRow = {
  id: string;
  name: string;
  base_url: string;
  secret_name: string;
  created_at: string;
};

function toRow(row: ProviderSqlRow): CustomProviderRow {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    secretName: row.secret_name,
    createdAt: row.created_at,
  };
}

export async function listCustomProviders(env: Env): Promise<CustomProviderRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, name, base_url, secret_name, created_at
     FROM llm_providers
     ORDER BY created_at ASC, id ASC`,
  ).all<ProviderSqlRow>();
  return result.results.map(toRow);
}

export async function readCustomProvider(env: Env, id: string): Promise<CustomProviderRow | null> {
  if (!isCustomProviderId(id)) return null;
  const row = await env.DB.prepare(
    `SELECT id, name, base_url, secret_name, created_at FROM llm_providers WHERE id = ?`,
  )
    .bind(id)
    .first<ProviderSqlRow>();
  return row ? toRow(row) : null;
}

export async function insertCustomProvider(
  env: Env,
  row: { id: string; name: string; baseUrl: string; secretName: string },
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO llm_providers (id, name, base_url, secret_name, created_at) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(row.id, row.name, row.baseUrl, row.secretName, new Date().toISOString())
    .run();
}

export async function updateCustomProvider(
  env: Env,
  id: string,
  row: { name: string; baseUrl: string; secretName: string },
): Promise<void> {
  await env.DB.prepare(`UPDATE llm_providers SET name = ?, base_url = ?, secret_name = ? WHERE id = ?`)
    .bind(row.name, row.baseUrl, row.secretName, id)
    .run();
}

export async function deleteCustomProvider(env: Env, id: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM settings WHERE key IN (?, ?, ?)`).bind(
    `llm_allowed_${id}`,
    `llm_model_${id}`,
    `llm_default_${id}`,
  ).run();
  await env.DB.prepare(`DELETE FROM llm_providers WHERE id = ?`).bind(id).run();
}
