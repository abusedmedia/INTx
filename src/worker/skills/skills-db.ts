import { groupIdsExist } from "../access/groups-db";
import {
  availableSkillName,
  defaultSkillBody,
  formatSkillContext,
  MAX_SKILL_FILES,
  MAX_SKILLS_PER_TURN,
  mentionedSkillNames,
  nextSkillName,
  normalizeSkillBody,
  normalizeSkillDescription,
  normalizeSkillName,
  readSkillFile,
  slashSkills,
  type SkillContext,
  type SkillDraft,
  type SkillDraftFile,
} from "./skills";

export const SKILL_OWNER_ONLY = "The owner can change this skill.";

export type SkillRole = "owner" | "member";

export type SkillSummary = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  role: SkillRole;
  ownerEmail: string;
};

export type SkillGroupShare = {
  id: string;
  name: string;
  shared: boolean;
};

export type SkillFileRecord = {
  id: string;
  name: string;
  content: string;
};

export type SkillRecord = SkillSummary & {
  body: string;
  createdAt: string;
  files: SkillFileRecord[];
};

type SkillRow = {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  body: string;
  created_at: string;
  updated_at: string;
  owner_email: string;
};

type SkillFileRow = {
  id: string;
  skill_id: string;
  name: string;
  content: string;
};

const VISIBLE_SKILL = `s.owner_id = ?
   OR EXISTS (
     SELECT 1
     FROM skill_shares ss
     JOIN group_members gm ON gm.group_id = ss.group_id
     WHERE ss.skill_id = s.id AND gm.user_id = ?
   )`;

export async function listSkills(env: Env, userId: string): Promise<SkillSummary[]> {
  const result = await env.DB.prepare(
    `SELECT s.id, s.owner_id, s.name, s.description, s.created_at, s.updated_at, u.email AS owner_email
     FROM skills s
     JOIN users u ON u.id = s.owner_id
     WHERE ${VISIBLE_SKILL}
     ORDER BY s.created_at, s.name`,
  )
    .bind(userId, userId)
    .all<{
      id: string;
      owner_id: string;
      name: string;
      description: string;
      created_at: string;
      updated_at: string;
      owner_email: string;
    }>();
  return result.results.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    role: row.owner_id === userId ? "owner" : "member",
    ownerEmail: row.owner_email,
  }));
}

export async function readSkill(env: Env, userId: string, skillId: string): Promise<SkillRecord | null> {
  const row = await env.DB.prepare(
    `SELECT s.id, s.owner_id, s.name, s.description, s.body, s.created_at, s.updated_at, u.email AS owner_email
     FROM skills s
     JOIN users u ON u.id = s.owner_id
     WHERE s.id = ? AND (${VISIBLE_SKILL})`,
  )
    .bind(skillId, userId, userId)
    .first<SkillRow>();
  if (!row) return null;
  return { ...toSkill(row, userId), files: await listSkillFiles(env, row.id) };
}

export async function listSkillGroupShares(env: Env, skillId: string): Promise<SkillGroupShare[]> {
  const result = await env.DB.prepare(
    `SELECT g.id, g.name, CASE WHEN ss.group_id IS NULL THEN 0 ELSE 1 END AS shared
     FROM groups g
     LEFT JOIN skill_shares ss ON ss.group_id = g.id AND ss.skill_id = ?
     ORDER BY g.name COLLATE NOCASE`,
  )
    .bind(skillId)
    .all<{ id: string; name: string; shared: number }>();
  return result.results.map((row) => ({
    id: row.id,
    name: row.name,
    shared: Number(row.shared) === 1,
  }));
}

export async function replaceSkillShares(
  env: Env,
  userId: string,
  skillId: string,
  groupIds: string[],
): Promise<SkillGroupShare[] | { error: string } | null> {
  const row = await env.DB.prepare("SELECT owner_id FROM skills WHERE id = ?")
    .bind(skillId)
    .first<{ owner_id: string }>();
  if (!row) return null;
  if (row.owner_id !== userId) {
    const visible = await readSkill(env, userId, skillId);
    if (!visible) return null;
    return { error: SKILL_OWNER_ONLY };
  }
  if (groupIds.length > 0 && !(await groupIdsExist(env, groupIds))) {
    return { error: "Choose groups from this deployment." };
  }
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM skill_shares WHERE skill_id = ?").bind(skillId),
    ...groupIds.map((groupId) =>
      env.DB.prepare("INSERT INTO skill_shares (skill_id, group_id, created_at) VALUES (?, ?, ?)").bind(
        skillId,
        groupId,
        now,
      ),
    ),
  ]);
  return listSkillGroupShares(env, skillId);
}

export async function createSkill(env: Env, ownerId: string): Promise<SkillRecord> {
  const existing = await listOwnedNames(env, ownerId);
  const name = nextSkillName(existing);
  return insertSkill(env, ownerId, {
    name,
    description: "",
    body: defaultSkillBody(name),
    files: [],
    skipped: [],
  });
}

export async function createSkillFromDraft(env: Env, ownerId: string, draft: SkillDraft): Promise<SkillRecord | { error: string }> {
  const name = normalizeSkillName(draft.name);
  if ("error" in name) return name;
  const description = normalizeSkillDescription(draft.description);
  if ("error" in description) return description;
  const body = normalizeSkillBody(draft.body);
  if ("error" in body) return body;
  if (draft.files.length > MAX_SKILL_FILES) {
    return { error: `A skill keeps ${MAX_SKILL_FILES} files.` };
  }
  const files: SkillDraftFile[] = [];
  const seen = new Set<string>();
  for (const file of draft.files) {
    const read = readSkillFile(file);
    if ("error" in read) return read;
    const key = read.name;
    if (seen.has(key)) return { error: "This skill already has that file." };
    seen.add(key);
    files.push(read);
  }
  const existing = await listOwnedNames(env, ownerId);
  const available = availableSkillName(name.name, existing);
  return insertSkill(env, ownerId, {
    name: available,
    description: description.description,
    body: body.body,
    files,
    skipped: [],
  });
}

export async function updateSkill(
  env: Env,
  ownerId: string,
  skillId: string,
  patch: { name?: string; description?: string; body?: string },
): Promise<SkillRecord | { error: string } | null> {
  const current = await readSkill(env, ownerId, skillId);
  if (!current) return null;
  if (current.role !== "owner") return { error: SKILL_OWNER_ONLY };
  const name = patch.name === undefined ? { name: current.name } : normalizeSkillName(patch.name);
  if ("error" in name) return name;
  const description =
    patch.description === undefined ? { description: current.description } : normalizeSkillDescription(patch.description);
  if ("error" in description) return description;
  const body = patch.body === undefined ? { body: current.body } : normalizeSkillBody(patch.body);
  if ("error" in body) return body;
  if (name.name !== current.name) {
    const taken = await env.DB.prepare("SELECT id FROM skills WHERE owner_id = ? AND name = ? AND id <> ?")
      .bind(ownerId, name.name, skillId)
      .first<{ id: string }>();
    if (taken) return { error: "That name is already used." };
  }
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE skills SET name = ?, description = ?, body = ?, updated_at = ? WHERE id = ? AND owner_id = ?`,
  )
    .bind(name.name, description.description, body.body, updatedAt, skillId, ownerId)
    .run();
  return {
    ...current,
    name: name.name,
    description: description.description,
    body: body.body,
    updatedAt,
  };
}

export async function deleteSkill(
  env: Env,
  ownerId: string,
  skillId: string,
): Promise<true | { error: string } | false> {
  const current = await readSkill(env, ownerId, skillId);
  if (!current) return false;
  if (current.role !== "owner") return { error: SKILL_OWNER_ONLY };
  await env.DB.batch([
    env.DB.prepare("DELETE FROM skill_shares WHERE skill_id = ?").bind(skillId),
    env.DB.prepare("DELETE FROM skill_files WHERE skill_id = ?").bind(skillId),
    env.DB.prepare("DELETE FROM skills WHERE id = ? AND owner_id = ?").bind(skillId, ownerId),
  ]);
  return true;
}

export async function addSkillFile(
  env: Env,
  ownerId: string,
  skillId: string,
  input: { name?: unknown; content?: unknown },
): Promise<SkillRecord | { error: string } | null> {
  const current = await readSkill(env, ownerId, skillId);
  if (!current) return null;
  if (current.role !== "owner") return { error: SKILL_OWNER_ONLY };
  const file = readSkillFile(input);
  if ("error" in file) return file;
  if (current.files.some((item) => item.name === file.name)) {
    return { error: "This skill already has that file." };
  }
  if (current.files.length >= MAX_SKILL_FILES) {
    return { error: `A skill keeps ${MAX_SKILL_FILES} files.` };
  }
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO skill_files (id, skill_id, name, content, created_at) VALUES (?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), skillId, file.name, file.content, now),
    env.DB.prepare("UPDATE skills SET updated_at = ? WHERE id = ? AND owner_id = ?").bind(now, skillId, ownerId),
  ]);
  const saved = await readSkill(env, ownerId, skillId);
  return saved;
}

export async function updateSkillFile(
  env: Env,
  ownerId: string,
  skillId: string,
  fileId: string,
  content: unknown,
): Promise<SkillRecord | { error: string } | null> {
  const current = await readSkill(env, ownerId, skillId);
  if (!current) return null;
  if (current.role !== "owner") return { error: SKILL_OWNER_ONLY };
  const file = current.files.find((item) => item.id === fileId);
  if (!file) return null;
  const read = readSkillFile({ name: file.name, content });
  if ("error" in read) return read;
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE skill_files SET content = ? WHERE id = ? AND skill_id = ?").bind(read.content, fileId, skillId),
    env.DB.prepare("UPDATE skills SET updated_at = ? WHERE id = ? AND owner_id = ?").bind(now, skillId, ownerId),
  ]);
  const saved = await readSkill(env, ownerId, skillId);
  return saved;
}

export async function deleteSkillFile(
  env: Env,
  ownerId: string,
  skillId: string,
  fileId: string,
): Promise<SkillRecord | { error: string } | null> {
  const current = await readSkill(env, ownerId, skillId);
  if (!current) return null;
  if (current.role !== "owner") return { error: SKILL_OWNER_ONLY };
  if (!current.files.some((file) => file.id === fileId)) return null;
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM skill_files WHERE id = ? AND skill_id = ?").bind(fileId, skillId),
    env.DB.prepare("UPDATE skills SET updated_at = ? WHERE id = ? AND owner_id = ?").bind(now, skillId, ownerId),
  ]);
  return readSkill(env, ownerId, skillId);
}

export async function skillPromptForMessages(
  env: Env,
  userId: string,
  messages: readonly { content: string }[],
): Promise<string> {
  const catalog = await env.DB.prepare(
    `SELECT s.id, s.owner_id, s.name, s.description, s.body, s.updated_at
     FROM skills s
     WHERE ${VISIBLE_SKILL}`,
  )
    .bind(userId, userId)
    .all<{
      id: string;
      owner_id: string;
      name: string;
      description: string;
      body: string;
      updated_at: string;
    }>();
  const visible = slashSkills(
    catalog.results.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      body: row.body,
      role: (row.owner_id === userId ? "owner" : "member") as SkillRole,
      updatedAt: row.updated_at,
    })),
  );
  if (visible.length === 0) return "";
  const wanted: string[] = [];
  for (const message of messages) {
    for (const name of mentionedSkillNames(
      message.content,
      visible.map((skill) => skill.name),
    )) {
      if (!wanted.includes(name)) wanted.push(name);
      if (wanted.length >= MAX_SKILLS_PER_TURN) break;
    }
    if (wanted.length >= MAX_SKILLS_PER_TURN) break;
  }
  if (wanted.length === 0) return "";
  const byName = new Map(visible.map((skill) => [skill.name, skill]));
  const ordered = wanted.flatMap((name) => {
    const row = byName.get(name);
    return row ? [row] : [];
  });
  if (ordered.length === 0) return "";
  const filePlaceholders = ordered.map(() => "?").join(", ");
  const files = await env.DB.prepare(
    `SELECT id, skill_id, name, content FROM skill_files
     WHERE skill_id IN (${filePlaceholders}) ORDER BY name`,
  )
    .bind(...ordered.map((row) => row.id))
    .all<SkillFileRow>();
  const contexts: SkillContext[] = ordered.map((row) => ({
    name: row.name,
    description: row.description,
    body: row.body,
    files: files.results.flatMap((file) => {
      if (file.skill_id !== row.id) return [];
      return [{ name: file.name, content: file.content }];
    }),
  }));
  return formatSkillContext(contexts);
}

async function insertSkill(env: Env, ownerId: string, draft: SkillDraft): Promise<SkillRecord> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const files = draft.files.map((file) => ({ ...file, id: crypto.randomUUID() }));
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO skills (id, owner_id, name, description, body, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, ownerId, draft.name, draft.description, draft.body, now, now),
    ...files.map((file) =>
      env.DB.prepare(
        `INSERT INTO skill_files (id, skill_id, name, content, created_at) VALUES (?, ?, ?, ?, ?)`,
      ).bind(file.id, id, file.name, file.content, now),
    ),
  ]);
  return {
    id,
    name: draft.name,
    description: draft.description,
    body: draft.body,
    createdAt: now,
    updatedAt: now,
    role: "owner",
    ownerEmail: "",
    files: files.map((file) => ({ id: file.id, name: file.name, content: file.content })),
  };
}

async function listOwnedNames(env: Env, ownerId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT name FROM skills WHERE owner_id = ?")
    .bind(ownerId)
    .all<{ name: string }>();
  return result.results.map((row) => row.name);
}

async function listSkillFiles(env: Env, skillId: string): Promise<SkillFileRecord[]> {
  const result = await env.DB.prepare(
    `SELECT id, name, content FROM skill_files WHERE skill_id = ? ORDER BY name`,
  )
    .bind(skillId)
    .all<{ id: string; name: string; content: string }>();
  return result.results.map((row) => ({ id: row.id, name: row.name, content: row.content }));
}

function toSkill(row: SkillRow, userId: string): Omit<SkillRecord, "files"> {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    role: row.owner_id === userId ? "owner" : "member",
    ownerEmail: row.owner_email,
  };
}
