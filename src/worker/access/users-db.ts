import { deleteOwnedAgent } from "../agents/agent-stub";

export type Person = {
  id: string;
  email: string;
  name: string;
  createdAt: string;
};

export async function readUser(env: Env, userId: string): Promise<Person | null> {
  const row = await env.DB.prepare("SELECT id, email, name, created_at FROM users WHERE id = ?")
    .bind(userId)
    .first<{ id: string; email: string; name: string; created_at: string }>();
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

export async function listUserGroupIds(env: Env, userId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT group_id FROM group_members WHERE user_id = ?")
    .bind(userId)
    .all<{ group_id: string }>();
  return result.results.map((row) => row.group_id);
}

export async function replaceUserGroups(env: Env, userId: string, groupIds: string[]): Promise<boolean> {
  const current = await readUser(env, userId);
  if (!current) return false;
  const now = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM group_members WHERE user_id = ?").bind(userId)];
  for (const groupId of groupIds) {
    statements.push(
      env.DB.prepare("INSERT INTO group_members (group_id, user_id, created_at) VALUES (?, ?, ?)").bind(
        groupId,
        userId,
        now,
      ),
    );
  }
  await env.DB.batch(statements);
  return true;
}

export async function listUsers(env: Env): Promise<Person[]> {
  const result = await env.DB.prepare(
    "SELECT id, email, name, created_at FROM users ORDER BY email COLLATE NOCASE",
  ).all<{ id: string; email: string; name: string; created_at: string }>();
  return result.results.map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at,
  }));
}

export async function deleteUser(env: Env, userId: string): Promise<boolean> {
  const found = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(userId).first<{ id: string }>();
  if (!found) return false;

  const agents = await env.DB.prepare("SELECT id FROM agents WHERE owner_id = ?").bind(userId).all<{ id: string }>();
  for (const agent of agents.results) {
    await deleteOwnedAgent(env, userId, agent.id);
  }

  const interfaces = await env.DB.prepare("SELECT id FROM interfaces WHERE owner_id = ?")
    .bind(userId)
    .all<{ id: string }>();
  const statements = interfaces.results.map((record) =>
    env.DB.prepare("DELETE FROM interface_messages WHERE interface_id = ?").bind(record.id),
  );
  statements.push(
    env.DB.prepare(
      "DELETE FROM interface_records WHERE interface_id IN (SELECT id FROM interfaces WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare("DELETE FROM interface_records WHERE user_id = ?").bind(userId),
    env.DB.prepare(
      "DELETE FROM interface_tools WHERE interface_id IN (SELECT id FROM interfaces WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM interface_agents WHERE interface_id IN (SELECT id FROM interfaces WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare("DELETE FROM interfaces WHERE owner_id = ?").bind(userId),
    env.DB.prepare(
      "DELETE FROM skill_shares WHERE skill_id IN (SELECT id FROM skills WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM skill_files WHERE skill_id IN (SELECT id FROM skills WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare("DELETE FROM skills WHERE owner_id = ?").bind(userId),
    env.DB.prepare(
      "DELETE FROM grants WHERE connector_id IN (SELECT id FROM connectors WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare("DELETE FROM connectors WHERE owner_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM mcp_codes WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM mcp_grants WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM group_members WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM agent_audience WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM user_resources WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  );
  await env.DB.batch(statements);
  return true;
}
