import { deleteOwnedAgent, discardUserAgentStores } from "../agents/agent-stub";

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
  await discardUserAgentStores(env, userId);

  const interfaces = await env.DB.prepare("SELECT id FROM apps WHERE owner_id = ?")
    .bind(userId)
    .all<{ id: string }>();
  const statements = interfaces.results.map((record) =>
    env.DB.prepare("DELETE FROM app_messages WHERE app_id = ?").bind(record.id),
  );
  statements.push(
    env.DB.prepare(
      "DELETE FROM app_records WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare("DELETE FROM app_records WHERE user_id = ?").bind(userId),
    env.DB.prepare(
      "DELETE FROM app_tools WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_agent_db_calls WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_agents WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare("DELETE FROM apps WHERE owner_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM agent_workflows WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM app_workflows WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM workflow_jobs WHERE owner_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM workflow_messages WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM workflow_triggers WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM workflows WHERE owner_id = ?").bind(userId),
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
