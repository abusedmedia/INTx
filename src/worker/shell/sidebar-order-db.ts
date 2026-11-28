import { parseSidebarOrderEntries, type SidebarOrderEntry, type SidebarOrderSection } from "../../sidebar-order.ts";

export async function readSidebarOrder(
  env: Env,
  userId: string,
  section: SidebarOrderSection,
): Promise<SidebarOrderEntry[]> {
  const row = await env.DB.prepare("SELECT entries FROM sidebar_order WHERE user_id = ? AND section = ?")
    .bind(userId, section)
    .first<{ entries: string }>();
  if (!row) return [];
  try {
    const parsed = parseSidebarOrderEntries(JSON.parse(row.entries));
    return "error" in parsed ? [] : parsed;
  } catch {
    return [];
  }
}

export async function writeSidebarOrder(
  env: Env,
  userId: string,
  section: SidebarOrderSection,
  entries: readonly SidebarOrderEntry[],
): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO sidebar_order (user_id, section, entries, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, section) DO UPDATE SET entries = excluded.entries, updated_at = excluded.updated_at`,
  )
    .bind(userId, section, JSON.stringify(entries), now)
    .run();
}
