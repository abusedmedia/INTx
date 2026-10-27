const MODEL_ID = /^@[A-Za-z0-9][A-Za-z0-9._/-]{0,158}$/;

export function isModelId(value: string): boolean {
  return MODEL_ID.test(value);
}

export async function readAiModelOverride(env: Env): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind("ai_model")
    .first<{ value: string }>();
  const value = row?.value?.trim() ?? "";
  return value ? value : null;
}

export async function resolveAiModel(env: Env): Promise<string> {
  return (await readAiModelOverride(env)) ?? env.AI_MODEL;
}

export async function writeAiModelOverride(env: Env, model: string | null): Promise<void> {
  if (!model) {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind("ai_model").run();
    return;
  }
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('ai_model', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(model, now)
    .run();
}
