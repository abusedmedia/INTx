import { allowedWidgetTypes } from "../../widgets/access.ts";

export async function widgetTypesForUser(env: Env, userId: string): Promise<string[]> {
  const member = await env.DB.prepare("SELECT 1 AS ok FROM group_members WHERE user_id = ? LIMIT 1")
    .bind(userId)
    .first();
  if (!member) return allowedWidgetTypes(null);
  const result = await env.DB.prepare(
    `SELECT DISTINCT gw.widget_type AS widget_type
     FROM group_widgets gw
     JOIN group_members gm ON gm.group_id = gw.group_id
     WHERE gm.user_id = ?`,
  )
    .bind(userId)
    .all<{ widget_type: string }>();
  return allowedWidgetTypes(result.results.map((row) => row.widget_type));
}
