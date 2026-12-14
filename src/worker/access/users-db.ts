import { deleteOwnedAgent, discardUserAgentStores } from "../agents/agent-stub";
import { isAdminEmail } from "../auth/admins";
import { randomToken } from "../auth/crypto";

export type Person = {
  id: string;
  email: string;
  name: string;
  createdAt: string;
};

export type UserGroupBrief = {
  id: string;
  name: string;
};

export type ListedUser = Person & {
  signedIn: boolean;
  lastLoginAt: string;
  admin: boolean;
  groups: UserGroupBrief[];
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

async function listUserGroups(env: Env, userId: string): Promise<UserGroupBrief[]> {
  const result = await env.DB.prepare(
    `SELECT g.id, g.name
     FROM group_members m
     JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = ?
     ORDER BY g.name COLLATE NOCASE`,
  )
    .bind(userId)
    .all<{ id: string; name: string }>();
  return result.results;
}

async function groupMembershipsByUserId(env: Env): Promise<Map<string, UserGroupBrief[]>> {
  const result = await env.DB.prepare(
    `SELECT m.user_id, g.id, g.name
     FROM group_members m
     JOIN groups g ON g.id = m.group_id
     ORDER BY g.name COLLATE NOCASE`,
  ).all<{ user_id: string; id: string; name: string }>();
  const map = new Map<string, UserGroupBrief[]>();
  for (const row of result.results) {
    const list = map.get(row.user_id) ?? [];
    list.push({ id: row.id, name: row.name });
    map.set(row.user_id, list);
  }
  return map;
}

export async function listUsers(env: Env): Promise<ListedUser[]> {
  const [result, memberships] = await Promise.all([
    env.DB.prepare(
      "SELECT id, email, name, created_at, last_login_at, signed_in FROM users ORDER BY email COLLATE NOCASE",
    ).all<{ id: string; email: string; name: string; created_at: string; last_login_at: string; signed_in: number }>(),
    groupMembershipsByUserId(env),
  ]);
  return result.results.map((row) => {
    const base = withAdmin(env, listedFromRow(row));
    return { ...base, groups: memberships.get(base.id) ?? [] };
  });
}

export async function findUserByEmail(env: Env, email: string): Promise<Person | null> {
  const row = await env.DB.prepare(
    "SELECT id, email, name, created_at FROM users WHERE email = ? COLLATE NOCASE",
  )
    .bind(email)
    .first<{ id: string; email: string; name: string; created_at: string }>();
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

export async function addListedUser(
  env: Env,
  input: { name: string; email: string; groupIds: string[] },
): Promise<ListedUser | { error: string }> {
  if (await findUserByEmail(env, input.email)) return { error: "That email is already on the list." };
  const id = randomToken(16);
  if (await readUser(env, id)) return { error: "The user could not be saved." };
  const now = new Date().toISOString();
  const statements = [
    env.DB.prepare(
      `INSERT INTO users (id, email, name, created_at, last_login_at, last_access_at, signed_in)
       VALUES (?, ?, ?, ?, '', '', 0)`,
    ).bind(id, input.email, input.name, now),
  ];
  for (const groupId of input.groupIds) {
    statements.push(
      env.DB.prepare("INSERT INTO group_members (group_id, user_id, created_at) VALUES (?, ?, ?)").bind(
        groupId,
        id,
        now,
      ),
    );
  }
  try {
    await env.DB.batch(statements);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE constraint failed/i.test(message)) return { error: "That email is already on the list." };
    throw error;
  }
  const user = withAdmin(env, {
    id,
    email: input.email,
    name: input.name,
    createdAt: now,
    signedIn: false,
    lastLoginAt: "",
  });
  return { ...user, groups: await listUserGroups(env, id) };
}

function normalizePictureUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return "";
  if (!/^https:\/\//i.test(trimmed)) return "";
  return trimmed;
}

/** Signs in an address already on the list. An admin who is not listed yet is added. */
export async function admitGoogleUser(
  env: Env,
  input: { googleSub: string; email: string; googleName: string; pictureUrl: string; admin: boolean },
): Promise<{ id: string } | { error: string }> {
  const now = new Date().toISOString();
  const pictureUrl = normalizePictureUrl(input.pictureUrl);
  const existing = await findUserByEmail(env, input.email);
  if (existing) {
    await env.DB.prepare(
      "UPDATE users SET last_login_at = ?, last_access_at = ?, signed_in = 1, picture_url = ? WHERE id = ?",
    )
      .bind(now, now, pictureUrl, existing.id)
      .run();
    return { id: existing.id };
  }
  if (!input.admin) return { error: "This Google account is not on the user list." };
  const taken = await readUser(env, input.googleSub);
  const id = taken ? randomToken(16) : input.googleSub;
  const name = input.googleName.trim().replace(/[\r\n]+/g, " ").slice(0, 80);
  await env.DB.prepare(
    `INSERT INTO users (id, email, name, created_at, last_login_at, last_access_at, signed_in, picture_url)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
  )
    .bind(id, input.email, name, now, now, now, pictureUrl)
    .run();
  return { id };
}

type ListedUserBase = Person & {
  signedIn: boolean;
  lastLoginAt: string;
};

function listedFromRow(row: {
  id: string;
  email: string;
  name: string;
  created_at: string;
  last_login_at: string;
  signed_in: number;
}): ListedUserBase {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at,
    signedIn: row.signed_in === 1,
    lastLoginAt: row.last_login_at,
  };
}

function withAdmin(env: Env, user: ListedUserBase): Omit<ListedUser, "groups"> {
  return { ...user, admin: isAdminEmail(env.ADMIN_EMAILS, user.email) };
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
      "DELETE FROM app_tools WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_tool_presets WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_agent_db_calls WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_agent_file_calls WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_agents WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_workflows WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_versions WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM app_database_agents WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare(
      "DELETE FROM group_apps WHERE app_id IN (SELECT id FROM apps WHERE owner_id = ?)",
    ).bind(userId),
    env.DB.prepare("DELETE FROM apps WHERE owner_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM agent_workflows WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM app_workflows WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM workflow_jobs WHERE owner_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM workflow_messages WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM workflow_triggers WHERE workflow_id IN (SELECT id FROM workflows WHERE owner_id = ?)").bind(userId),
    env.DB.prepare("DELETE FROM workflows WHERE owner_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM tool_oauth_grants WHERE subject = ?").bind(userId),
    env.DB.prepare("DELETE FROM tool_oauth_pending WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM mcp_codes WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM mcp_grants WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM group_members WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM agent_audience WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM sidebar_order WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  );
  await env.DB.batch(statements);
  return true;
}
