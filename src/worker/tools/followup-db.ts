import { acceptFollowupCode } from "./followup-source.ts";
import { bumpToolCacheGeneration } from "./tool-cache.ts";

export async function listFollowupCodes(env: Env): Promise<Map<string, string>> {
  const result = await env.DB.prepare("SELECT key, code FROM tool_followups").all<{ key: string; code: string }>();
  return new Map(result.results.map((row) => [row.key, row.code]));
}

export async function readFollowupCode(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT code FROM tool_followups WHERE key = ?").bind(key).first<{ code: string }>();
  return row?.code ?? null;
}

export async function saveFollowupCode(
  env: Env,
  key: string,
  value: string,
): Promise<{ code: string } | { error: string }> {
  const accepted = acceptFollowupCode(value);
  if ("error" in accepted) return accepted;
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO tool_followups (key, code, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET code = excluded.code, updated_at = excluded.updated_at`,
  )
    .bind(key, accepted.code, now)
    .run();
  await bumpToolCacheGeneration(env, key);
  return accepted;
}
