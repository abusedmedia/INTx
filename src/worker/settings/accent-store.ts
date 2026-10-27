import { DEFAULT_ACCENT, isAccentColor, type AccentColor } from "../../accent";

export async function readAccent(env: Env): Promise<AccentColor> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?")
    .bind("accent")
    .first<{ value: string }>();
  const value = row?.value?.trim() ?? "";
  return isAccentColor(value) ? value : DEFAULT_ACCENT;
}

export async function writeAccent(env: Env, accent: AccentColor): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('accent', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(accent, now)
    .run();
}
