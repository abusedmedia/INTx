import { isAdminEmail } from "../auth/admins";
import { readUser } from "./users-db";
import {
  DEFAULT_GROUP_SECTIONS,
  editableSections,
  normalizeGroupEditing,
  isMainSection,
  MAIN_SECTIONS,
  visibleSections,
  type MainSection,
} from "./sections";
import {
  editableSettingsPages,
  GRANTABLE_SETTINGS_PAGES,
  normalizeGroupSettingsEditing,
  visibleSettingsPages,
  type GrantableSettingsPageId,
  type SettingsPageId,
} from "./settings-pages";

export type GroupRecord = {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
  appBuilderMcp: boolean;
};

export type GroupMember = {
  id: string;
  email: string;
  name: string;
};

type GroupRow = {
  id: string;
  name: string;
  created_at: string;
  member_count: number;
  app_builder_mcp: number;
};

function isUniqueError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("UNIQUE");
}

const GROUP_COLUMNS = `g.id, g.name, g.created_at, g.app_builder_mcp,
            (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) AS member_count`;

function toRecord(row: GroupRow): GroupRecord {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    memberCount: Number(row.member_count),
    appBuilderMcp: Number(row.app_builder_mcp) === 1,
  };
}

export async function listGroups(env: Env): Promise<GroupRecord[]> {
  const result = await env.DB.prepare(
    `SELECT ${GROUP_COLUMNS}
     FROM groups g
     ORDER BY g.name COLLATE NOCASE`,
  ).all<GroupRow>();
  return result.results.map(toRecord);
}

/** Groups this person belongs to (id and name). */
export async function listGroupsForUser(
  env: Env,
  userId: string,
): Promise<{ id: string; name: string }[]> {
  const result = await env.DB.prepare(
    `SELECT g.id AS id, g.name AS name
     FROM group_members m
     JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = ?
     ORDER BY g.name COLLATE NOCASE`,
  )
    .bind(userId)
    .all<{ id: string; name: string }>();
  return result.results;
}

export async function readGroup(env: Env, groupId: string): Promise<GroupRecord | null> {
  const row = await env.DB.prepare(
    `SELECT ${GROUP_COLUMNS}
     FROM groups g
     WHERE g.id = ?`,
  )
    .bind(groupId)
    .first<GroupRow>();
  return row ? toRecord(row) : null;
}

export async function createGroup(env: Env, name: string): Promise<GroupRecord | { error: string }> {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  try {
    await env.DB.prepare("INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, createdAt).run();
  } catch (error) {
    if (isUniqueError(error)) return { error: "A group with that name already exists." };
    throw error;
  }
  await replaceGroupSections(env, id, DEFAULT_GROUP_SECTIONS, DEFAULT_GROUP_SECTIONS);
  return { id, name, createdAt, memberCount: 0, appBuilderMcp: false };
}

export async function renameGroup(
  env: Env,
  groupId: string,
  name: string,
): Promise<GroupRecord | { error: string } | null> {
  const current = await readGroup(env, groupId);
  if (!current) return null;
  if (current.name === name) return current;
  try {
    await env.DB.prepare("UPDATE groups SET name = ? WHERE id = ?").bind(name, groupId).run();
  } catch (error) {
    if (isUniqueError(error)) return { error: "A group with that name already exists." };
    throw error;
  }
  return { ...current, name };
}

export async function setGroupAppBuilderMcp(env: Env, groupId: string, enabled: boolean): Promise<GroupRecord | null> {
  const current = await readGroup(env, groupId);
  if (!current) return null;
  if (current.appBuilderMcp === enabled) return current;
  await env.DB.prepare("UPDATE groups SET app_builder_mcp = ? WHERE id = ?")
    .bind(enabled ? 1 : 0, groupId)
    .run();
  return { ...current, appBuilderMcp: enabled };
}

/** Admins always have App Builder on MCP. Anyone else needs a group with the switch on. */
export async function userMayUseAppBuilderMcp(env: Env, userId: string): Promise<boolean> {
  const user = await readUser(env, userId);
  if (!user) return false;
  if (isAdminEmail(env.ADMIN_EMAILS, user.email)) return true;
  const row = await env.DB.prepare(
    `SELECT 1 AS ok
     FROM group_members m
     JOIN groups g ON g.id = m.group_id
     WHERE m.user_id = ? AND g.app_builder_mcp = 1
     LIMIT 1`,
  )
    .bind(userId)
    .first();
  return Boolean(row);
}

export async function deleteGroup(env: Env, groupId: string): Promise<boolean> {
  const current = await readGroup(env, groupId);
  if (!current) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM group_members WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_tools WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_agents WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_apps WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_widgets WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_settings_pages WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_sections WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM group_cost_limits WHERE group_id = ?").bind(groupId),
    env.DB.prepare("DELETE FROM groups WHERE id = ?").bind(groupId),
  ]);
  return true;
}

export async function listGroupMembers(env: Env, groupId: string): Promise<GroupMember[]> {
  const result = await env.DB.prepare(
    `SELECT u.id, u.email, u.name
     FROM group_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.group_id = ?
     ORDER BY u.email`,
  )
    .bind(groupId)
    .all<GroupMember>();
  return result.results;
}

export async function addGroupMember(
  env: Env,
  groupId: string,
  email: string,
): Promise<GroupMember | { error: string }> {
  const found = await env.DB.prepare("SELECT id, email, name FROM users WHERE email = ?")
    .bind(email)
    .all<GroupMember>();
  if (found.results.length < 1) {
    return { error: "That Google account has not signed in yet. Invite them instead." };
  }
  if (found.results.length > 1) return { error: "More than one person uses that email." };
  const member = found.results[0];
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO group_members (group_id, user_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(group_id, user_id) DO NOTHING`,
  )
    .bind(groupId, member.id, now)
    .run();
  return member;
}

export async function removeGroupMember(env: Env, groupId: string, userId: string): Promise<boolean> {
  const result = await env.DB.prepare("DELETE FROM group_members WHERE group_id = ? AND user_id = ?")
    .bind(groupId, userId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function listGroupToolKeys(env: Env, groupId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT tool_key FROM group_tools WHERE group_id = ? ORDER BY tool_key")
    .bind(groupId)
    .all<{ tool_key: string }>();
  return result.results.map((row) => row.tool_key);
}

/** Union of tools recorded on every group this person belongs to. */
export async function listMembershipToolKeys(env: Env, userId: string): Promise<string[]> {
  const result = await env.DB.prepare(
    `SELECT DISTINCT gt.tool_key AS tool_key
     FROM group_members gm
     JOIN group_tools gt ON gt.group_id = gm.group_id
     WHERE gm.user_id = ?
     ORDER BY tool_key`,
  )
    .bind(userId)
    .all<{ tool_key: string }>();
  return result.results.map((row) => row.tool_key);
}

/** Group-recorded tools for the picker. Admins get every enabled tool; `null` means no group filter. */
export async function toolPickerKeysForUser(env: Env, userId: string): Promise<Set<string> | null> {
  const user = await readUser(env, userId);
  if (!user) return new Set();
  if (isAdminEmail(env.ADMIN_EMAILS, user.email)) return null;
  return new Set(await listMembershipToolKeys(env, userId));
}

export async function replaceGroupToolKeys(env: Env, groupId: string, keys: string[]): Promise<void> {
  const now = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM group_tools WHERE group_id = ?").bind(groupId)];
  for (const key of keys) {
    statements.push(
      env.DB.prepare("INSERT INTO group_tools (group_id, tool_key, created_at) VALUES (?, ?, ?)").bind(
        groupId,
        key,
        now,
      ),
    );
  }
  await env.DB.batch(statements);
}

export async function listGroupAgentIds(env: Env, groupId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT agent_id FROM group_agents WHERE group_id = ?")
    .bind(groupId)
    .all<{ agent_id: string }>();
  return result.results.map((row) => row.agent_id);
}

export async function replaceGroupAgentIds(env: Env, groupId: string, agentIds: string[]): Promise<void> {
  const now = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM group_agents WHERE group_id = ?").bind(groupId)];
  for (const agentId of agentIds) {
    statements.push(
      env.DB.prepare("INSERT INTO group_agents (group_id, agent_id, created_at) VALUES (?, ?, ?)").bind(
        groupId,
        agentId,
        now,
      ),
    );
  }
  await env.DB.batch(statements);
}

export async function listGroupAppIds(env: Env, groupId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT app_id FROM group_apps WHERE group_id = ? ORDER BY app_id")
    .bind(groupId)
    .all<{ app_id: string }>();
  return result.results.map((row) => row.app_id);
}

export async function replaceGroupAppIds(env: Env, groupId: string, appIds: string[]): Promise<void> {
  const now = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM group_apps WHERE group_id = ?").bind(groupId)];
  for (const appId of appIds) {
    statements.push(
      env.DB.prepare("INSERT INTO group_apps (group_id, app_id, created_at) VALUES (?, ?, ?)").bind(
        groupId,
        appId,
        now,
      ),
    );
  }
  await env.DB.batch(statements);
}

export async function listGroupWidgetTypes(env: Env, groupId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT widget_type FROM group_widgets WHERE group_id = ? ORDER BY widget_type")
    .bind(groupId)
    .all<{ widget_type: string }>();
  return result.results.map((row) => row.widget_type);
}

export async function replaceGroupWidgetTypes(env: Env, groupId: string, types: string[]): Promise<void> {
  const now = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM group_widgets WHERE group_id = ?").bind(groupId)];
  for (const type of types) {
    statements.push(
      env.DB.prepare("INSERT INTO group_widgets (group_id, widget_type, created_at) VALUES (?, ?, ?)").bind(
        groupId,
        type,
        now,
      ),
    );
  }
  await env.DB.batch(statements);
}

export async function readGroupSections(env: Env, groupId: string): Promise<MainSection[]> {
  const result = await env.DB.prepare("SELECT section FROM group_sections WHERE group_id = ? ORDER BY section")
    .bind(groupId)
    .all<{ section: string }>();
  return result.results.map((row) => row.section).filter(isMainSection);
}

export async function readGroupEditing(env: Env, groupId: string): Promise<MainSection[]> {
  const result = await env.DB.prepare(
    "SELECT section FROM group_sections WHERE group_id = ? AND editing = 1 ORDER BY section",
  )
    .bind(groupId)
    .all<{ section: string }>();
  return result.results
    .map((row) => row.section)
    .filter(
      (section): section is MainSection =>
        isMainSection(section) && section !== "activities" && section !== "models",
    );
}

export async function replaceGroupSections(
  env: Env,
  groupId: string,
  sections: readonly MainSection[],
  editing: readonly MainSection[],
): Promise<void> {
  const now = new Date().toISOString();
  const editable = new Set(normalizeGroupEditing(sections, editing));
  const statements = [env.DB.prepare("DELETE FROM group_sections WHERE group_id = ?").bind(groupId)];
  for (const section of sections) {
    if (section === "settings") continue;
    statements.push(
      env.DB.prepare(
        "INSERT INTO group_sections (group_id, section, created_at, editing) VALUES (?, ?, ?, ?)",
      ).bind(groupId, section, now, editable.has(section) ? 1 : 0),
    );
  }
  await env.DB.batch(statements);
}

export async function readGroupSettingsPages(env: Env, groupId: string): Promise<GrantableSettingsPageId[]> {
  const result = await env.DB.prepare(
    "SELECT page FROM group_settings_pages WHERE group_id = ? ORDER BY page",
  )
    .bind(groupId)
    .all<{ page: string }>();
  return result.results
    .map((row) => row.page)
    .filter((page): page is GrantableSettingsPageId =>
      page === "users" ||
      page === "groups" ||
      page === "agents" ||
      page === "model" ||
      page === "cost",
    );
}

export async function readGroupSettingsEditing(env: Env, groupId: string): Promise<GrantableSettingsPageId[]> {
  const result = await env.DB.prepare(
    "SELECT page FROM group_settings_pages WHERE group_id = ? AND editing = 1 ORDER BY page",
  )
    .bind(groupId)
    .all<{ page: string }>();
  return result.results
    .map((row) => row.page)
    .filter((page): page is GrantableSettingsPageId =>
      page === "users" ||
      page === "groups" ||
      page === "agents" ||
      page === "model" ||
      page === "cost",
    );
}

export async function replaceGroupSettingsPages(
  env: Env,
  groupId: string,
  pages: readonly GrantableSettingsPageId[],
  editing: readonly GrantableSettingsPageId[],
): Promise<void> {
  const now = new Date().toISOString();
  const editable = new Set(normalizeGroupSettingsEditing(pages, editing));
  const statements = [env.DB.prepare("DELETE FROM group_settings_pages WHERE group_id = ?").bind(groupId)];
  for (const page of pages) {
    statements.push(
      env.DB.prepare(
        "INSERT INTO group_settings_pages (group_id, page, created_at, editing) VALUES (?, ?, ?, ?)",
      ).bind(groupId, page, now, editable.has(page) ? 1 : 0),
    );
  }
  await env.DB.batch(statements);
}

export async function listMembershipSettingsPages(env: Env, userId: string): Promise<(string | null)[]> {
  const result = await env.DB.prepare(
    `SELECT gsp.page AS page
     FROM group_members gm
     LEFT JOIN group_settings_pages gsp ON gsp.group_id = gm.group_id
     WHERE gm.user_id = ?`,
  )
    .bind(userId)
    .all<{ page: string | null }>();
  return result.results.map((row) => row.page);
}

async function membershipSettingsEditing(env: Env, userId: string) {
  const result = await env.DB.prepare(
    `SELECT gsp.page AS page, gsp.editing AS editing
     FROM group_members gm
     LEFT JOIN group_settings_pages gsp ON gsp.group_id = gm.group_id
     WHERE gm.user_id = ?`,
  )
    .bind(userId)
    .all<{ page: string | null; editing: number | null }>();
  return result.results.map((row) => ({ page: row.page, editing: row.editing === 1 }));
}

export async function settingsPagesForUser(env: Env, userId: string, admin: boolean): Promise<SettingsPageId[]> {
  return visibleSettingsPages(admin, await listMembershipSettingsPages(env, userId));
}

export async function settingsEditingForUser(
  env: Env,
  userId: string,
  admin: boolean,
): Promise<GrantableSettingsPageId[]> {
  if (admin) return [...GRANTABLE_SETTINGS_PAGES];
  return editableSettingsPages(false, await membershipSettingsEditing(env, userId));
}

function withSettingsSection(sections: MainSection[]): MainSection[] {
  return sections.includes("settings") ? sections : [...sections, "settings"];
}

export async function sectionsForUser(env: Env, userId: string, admin: boolean): Promise<MainSection[]> {
  if (admin) return [...MAIN_SECTIONS];
  return withSettingsSection(visibleSections(false, await listMembershipSections(env, userId)));
}

export async function editingForUser(env: Env, userId: string, admin: boolean): Promise<MainSection[]> {
  if (admin) return [...MAIN_SECTIONS];
  const result = await env.DB.prepare(
    `SELECT gs.section AS section, gs.editing AS editing
     FROM group_members gm
     LEFT JOIN group_sections gs ON gs.group_id = gm.group_id
     WHERE gm.user_id = ?`,
  )
    .bind(userId)
    .all<{ section: string | null; editing: number | null }>();
  return editableSections(
    false,
    result.results.map((row) => ({ section: row.section, editing: row.editing === 1 })),
  );
}

export async function listMembershipSections(env: Env, userId: string): Promise<(string | null)[]> {
  const result = await env.DB.prepare(
    `SELECT gs.section AS section
     FROM group_members gm
     LEFT JOIN group_sections gs ON gs.group_id = gm.group_id
     WHERE gm.user_id = ?`,
  )
    .bind(userId)
    .all<{ section: string | null }>();
  return result.results.map((row) => row.section);
}

export async function groupIdsExist(env: Env, groupIds: string[]): Promise<boolean> {
  if (groupIds.length < 1) return false;
  const result = await env.DB.prepare(
    `SELECT id FROM groups WHERE id IN (${groupIds.map(() => "?").join(",")})`,
  )
    .bind(...groupIds)
    .all<{ id: string }>();
  return result.results.length === groupIds.length;
}
