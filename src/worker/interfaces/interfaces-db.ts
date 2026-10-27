import { getCodeApp, listCodeApps } from "../../apps/index.ts";
import { fieldsFromSchema, type ResponseField } from "../../response-model.ts";
import { isAdminEmail } from "../auth/admins.ts";
import { codeAppRecord } from "./code-apps.ts";
import { readUser } from "../access/users-db.ts";
import {
  formatInterfaceContext,
  MAX_INTERFACES_PER_TURN,
  mentionedInterfaces,
  type NamedInterface,
} from "./interface-mentions";
import type { InterfaceParts } from "./interface-source";

export type InterfaceSummary = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type InterfaceKind = "code" | "record";

export type InterfaceRole = "owner" | "member";

export type VisibleInterface = InterfaceSummary & {
  kind: InterfaceKind;
  role: InterfaceRole;
};

export type InterfaceAccess = {
  record: InterfaceRecord;
  kind: InterfaceKind;
  role: InterfaceRole;
};

export type InterfaceMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

export type InterfaceRecord = InterfaceSummary &
  InterfaceParts & {
    source: string;
    compiled: string;
    inputSchema: string;
    prompt: string;
    provider: string;
    model: string;
    headVersionId: string | null;
  };

export type InterfaceVersionRow = {
  id: string;
  interfaceId: string;
  seq: number;
  source: string;
  inputSchema: string;
  userMessageId: string | null;
  assistantMessageId: string | null;
  createdAt: string;
};

export type InterfaceVersionSummary = {
  id: string;
  seq: number;
  createdAt: string;
  label: string;
  current: boolean;
};

type InterfaceRow = {
  id: string;
  name: string;
  prompt: string;
  html: string;
  css: string;
  js: string;
  source: string;
  compiled: string;
  input_schema: string;
  interactive: number;
  provider: string;
  model: string;
  head_version_id: string | null;
  created_at: string;
  updated_at: string;
};

type VersionRow = {
  id: string;
  interface_id: string;
  seq: number;
  source: string;
  input_schema: string;
  user_message_id: string | null;
  assistant_message_id: string | null;
  created_at: string;
};

function toSummary(row: Pick<InterfaceRow, "id" | "name" | "created_at" | "updated_at">): InterfaceSummary {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRecord(row: InterfaceRow): InterfaceRecord {
  return {
    ...toSummary(row),
    prompt: row.prompt,
    html: row.html,
    css: row.css,
    js: row.js,
    source: row.source,
    compiled: row.compiled,
    inputSchema: row.input_schema,
    provider: row.provider,
    model: row.model,
    headVersionId: row.head_version_id,
  };
}

function toVersion(row: VersionRow): InterfaceVersionRow {
  return {
    id: row.id,
    interfaceId: row.interface_id,
    seq: row.seq,
    source: row.source,
    inputSchema: row.input_schema,
    userMessageId: row.user_message_id,
    assistantMessageId: row.assistant_message_id,
    createdAt: row.created_at,
  };
}

export async function listInterfaces(env: Env, ownerId: string): Promise<InterfaceSummary[]> {
  const result = await env.DB.prepare(
    `SELECT id, name, created_at, updated_at
     FROM interfaces
     WHERE owner_id = ?
     ORDER BY created_at`,
  )
    .bind(ownerId)
    .all<Pick<InterfaceRow, "id" | "name" | "created_at" | "updated_at">>();
  return result.results.map(toSummary);
}

type VisibleRow = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  owner_id: string;
  input_schema: string;
};

async function viewerIsAdmin(env: Env, userId: string): Promise<boolean> {
  const user = await readUser(env, userId);
  return user ? isAdminEmail(env.ADMIN_EMAILS, user.email) : false;
}

/** `null` when this person is in no group, so every code app is open. */
async function grantedAppIds(env: Env, userId: string): Promise<Set<string> | null> {
  const member = await env.DB.prepare("SELECT 1 AS ok FROM group_members WHERE user_id = ? LIMIT 1")
    .bind(userId)
    .first();
  if (!member) return null;
  const result = await env.DB.prepare(
    `SELECT ga.app_id AS app_id
     FROM group_apps ga
     JOIN group_members gm ON gm.group_id = ga.group_id
     WHERE gm.user_id = ?`,
  )
    .bind(userId)
    .all<{ app_id: string }>();
  return new Set(result.results.map((row) => row.app_id));
}

function visibleCodeApps(granted: Set<string> | null) {
  const apps = listCodeApps();
  if (!granted) return apps;
  return apps.filter((app) => granted.has(app.id));
}

async function codeAppsFor(env: Env, userId: string) {
  if (await viewerIsAdmin(env, userId)) return listCodeApps();
  return visibleCodeApps(await grantedAppIds(env, userId));
}

async function visibleRows(env: Env, userId: string): Promise<VisibleRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, name, created_at, updated_at, owner_id, input_schema
     FROM interfaces
     WHERE owner_id = ?
        OR id IN (
          SELECT ga.app_id
          FROM group_apps ga
          JOIN group_members gm ON gm.group_id = ga.group_id
          WHERE gm.user_id = ?
        )
     ORDER BY created_at`,
  )
    .bind(userId, userId)
    .all<VisibleRow>();
  return result.results;
}

export async function listVisibleInterfaces(env: Env, userId: string): Promise<VisibleInterface[]> {
  const [rows, code] = await Promise.all([visibleRows(env, userId), codeAppsFor(env, userId)]);
  return [
    ...rows.map((row) => ({
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      kind: "record" as const,
      role: row.owner_id === userId ? ("owner" as const) : ("member" as const),
    })),
    ...code.map((app) => ({
      id: app.id,
      name: app.name,
      createdAt: "",
      updatedAt: app.id,
      kind: "code" as const,
      role: "member" as const,
    })),
  ];
}

export async function openInterface(
  env: Env,
  userId: string,
  interfaceId: string,
): Promise<InterfaceAccess | { error: string } | null> {
  const code = getCodeApp(interfaceId);
  if (code) {
    const allowed = await codeAppsFor(env, userId);
    if (!allowed.some((app) => app.id === code.id)) return null;
    const record = codeAppRecord(code);
    if ("error" in record) return record;
    return { record, kind: "code", role: "member" };
  }
  const row = await env.DB.prepare(
    `SELECT id, name, prompt, html, css, js, source, compiled, input_schema, interactive, provider, model, head_version_id, created_at, updated_at, owner_id
     FROM interfaces
     WHERE id = ?
       AND (
         owner_id = ?
         OR id IN (
           SELECT ga.app_id
           FROM group_apps ga
           JOIN group_members gm ON gm.group_id = ga.group_id
           WHERE gm.user_id = ?
         )
       )`,
  )
    .bind(interfaceId, userId, userId)
    .first<InterfaceRow & { owner_id: string }>();
  if (!row) return null;
  return {
    record: toRecord(row),
    kind: "record",
    role: row.owner_id === userId ? "owner" : "member",
  };
}

export async function listDeploymentInterfaces(
  env: Env,
): Promise<{ id: string; name: string; ownerEmail: string }[]> {
  const result = await env.DB.prepare(
    `SELECT i.id, i.name, u.email AS owner_email
     FROM interfaces i
     JOIN users u ON u.id = i.owner_id
     ORDER BY i.created_at`,
  ).all<{ id: string; name: string; owner_email: string }>();
  return result.results.map((row) => ({ id: row.id, name: row.name, ownerEmail: row.owner_email }));
}

export async function interfaceIdsExist(env: Env, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const result = await env.DB.prepare(`SELECT id FROM interfaces WHERE id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ id: string }>();
  return result.results.length === ids.length;
}

export async function interfacePromptForMessages(
  env: Env,
  userId: string,
  messages: readonly { content: string }[],
): Promise<{ prompt: string; ids: string[]; inputs: Map<string, ResponseField[]> }> {
  const catalog = await listNameableInterfaces(env, userId);
  if (catalog.length === 0) return { prompt: "", ids: [], inputs: new Map() };
  const found: NamedInterface[] = [];
  for (const message of messages) {
    for (const item of mentionedInterfaces(message.content, catalog)) {
      if (!found.some((entry) => entry.id === item.id)) found.push(item);
      if (found.length >= MAX_INTERFACES_PER_TURN) break;
    }
    if (found.length >= MAX_INTERFACES_PER_TURN) break;
  }
  const named = found.map((item) => ({ ...item, id: item.id.toLowerCase() }));
  const inputs = new Map<string, ResponseField[]>();
  for (const item of named) {
    const fields = item.inputFields ?? [];
    if (fields.length > 0) inputs.set(item.id, fields);
  }
  return { prompt: formatInterfaceContext(named), ids: named.map((item) => item.id), inputs };
}

async function listNameableInterfaces(env: Env, userId: string): Promise<NamedInterface[]> {
  const [rows, code] = await Promise.all([visibleRows(env, userId), codeAppsFor(env, userId)]);
  return [
    ...rows.map((row) => ({
      id: row.id,
      name: row.name,
      inputFields: fieldsFromSchema(row.input_schema),
    })),
    ...code.map((app) => ({
      id: app.id,
      name: app.name,
      inputFields: app.input,
    })),
  ];
}

export async function readInterface(env: Env, ownerId: string, interfaceId: string): Promise<InterfaceRecord | null> {
  const row = await env.DB.prepare(
    `SELECT id, name, prompt, html, css, js, source, compiled, input_schema, interactive, provider, model, head_version_id, created_at, updated_at
     FROM interfaces
     WHERE id = ? AND owner_id = ?`,
  )
    .bind(interfaceId, ownerId)
    .first<InterfaceRow>();
  return row ? toRecord(row) : null;
}

export async function insertInterface(
  env: Env,
  ownerId: string,
  input: InterfaceParts & {
    name: string;
    prompt: string;
    provider: string;
    model: string;
  },
): Promise<InterfaceRecord> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO interfaces (
      id, owner_id, name, prompt, html, css, js, source, compiled, input_schema, interactive, provider, model, agents_set, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      ownerId,
      input.name,
      input.prompt,
      input.html,
      input.css,
      input.js,
      "",
      "",
      "",
      1,
      input.provider,
      input.model,
      1,
      now,
      now,
    )
    .run();
  return {
    id,
    name: input.name,
    prompt: input.prompt,
    html: input.html,
    css: input.css,
    js: input.js,
    source: "",
    compiled: "",
    inputSchema: "",
    provider: input.provider,
    model: input.model,
    headVersionId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function listInterfaceVersions(env: Env, interfaceId: string): Promise<InterfaceVersionRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, interface_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
     FROM interface_versions
     WHERE interface_id = ?
     ORDER BY seq`,
  )
    .bind(interfaceId)
    .all<VersionRow>();
  return result.results.map(toVersion);
}

export async function readInterfaceVersion(
  env: Env,
  interfaceId: string,
  versionId: string,
): Promise<InterfaceVersionRow | null> {
  const row = await env.DB.prepare(
    `SELECT id, interface_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
     FROM interface_versions
     WHERE id = ? AND interface_id = ?`,
  )
    .bind(versionId, interfaceId)
    .first<VersionRow>();
  return row ? toVersion(row) : null;
}

export async function listInterfaceMessages(env: Env, interfaceId: string): Promise<InterfaceMessage[]> {
  const result = await env.DB.prepare(
    `SELECT id, role, content, created_at
     FROM interface_messages
     WHERE interface_id = ?
     ORDER BY created_at`,
  )
    .bind(interfaceId)
    .all<{ id: string; role: "user" | "assistant"; content: string; created_at: string }>();
  return result.results.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export async function appendInterfaceMessage(
  env: Env,
  interfaceId: string,
  role: "user" | "assistant",
  content: string,
): Promise<InterfaceMessage> {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO interface_messages (id, interface_id, role, content, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(id, interfaceId, role, content, createdAt)
    .run();
  return { id, role, content, createdAt };
}

export type CommitInterfaceTurnInput = {
  userContent: string;
  assistantContent: string;
  changed: boolean;
  source: string;
  compiled: string;
  provider: string;
  model: string;
  priorSource: string;
  inputSchema: string;
  versions: InterfaceVersionRow[];
  dropFromMessageId: string | null;
  dropVersionIds: string[];
  snapshotPriorSource: boolean;
};

export async function commitInterfaceTurn(
  env: Env,
  ownerId: string,
  record: InterfaceRecord,
  input: CommitInterfaceTurnInput,
): Promise<{ record: InterfaceRecord; user: InterfaceMessage; assistant: InterfaceMessage } | null> {
  const owned = await readInterface(env, ownerId, record.id);
  if (!owned) return null;

  const now = new Date().toISOString();
  const userId = crypto.randomUUID();
  const assistantId = crypto.randomUUID();
  const userCreatedAt = now;
  const assistantCreatedAt = now;
  const statements: D1PreparedStatement[] = [];

  if (input.dropFromMessageId) {
    const cut = await env.DB.prepare(
      `SELECT created_at FROM interface_messages WHERE id = ? AND interface_id = ?`,
    )
      .bind(input.dropFromMessageId, record.id)
      .first<{ created_at: string }>();
    if (cut) {
      statements.push(
        env.DB.prepare(
          `DELETE FROM interface_messages WHERE interface_id = ? AND created_at >= ?`,
        ).bind(record.id, cut.created_at),
      );
    }
  }
  for (const versionId of input.dropVersionIds) {
    statements.push(env.DB.prepare("DELETE FROM interface_versions WHERE id = ? AND interface_id = ?").bind(versionId, record.id));
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO interface_messages (id, interface_id, role, content, created_at)
       VALUES (?, ?, 'user', ?, ?)`,
    ).bind(userId, record.id, input.userContent, userCreatedAt),
    env.DB.prepare(
      `INSERT INTO interface_messages (id, interface_id, role, content, created_at)
       VALUES (?, ?, 'assistant', ?, ?)`,
    ).bind(assistantId, record.id, input.assistantContent, assistantCreatedAt),
  );

  let headVersionId = owned.headVersionId;
  const keptVersions = input.versions.filter((row) => !input.dropVersionIds.includes(row.id));
  const lastKeptSeq = keptVersions.reduce((max, row) => (row.seq > max ? row.seq : max), 0);

  if (input.snapshotPriorSource) {
    const priorId = crypto.randomUUID();
    const priorSeq = lastKeptSeq + 1;
    statements.push(
      env.DB.prepare(
        `INSERT INTO interface_versions (
          id, interface_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
        ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
      ).bind(priorId, record.id, priorSeq, input.priorSource, owned.inputSchema, now),
    );
  }

  if (input.changed) {
    const versionId = crypto.randomUUID();
    const seq = input.snapshotPriorSource ? lastKeptSeq + 2 : lastKeptSeq + 1;
    statements.push(
      env.DB.prepare(
        `INSERT INTO interface_versions (
          id, interface_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(versionId, record.id, seq, input.source, input.inputSchema, userId, assistantId, now),
      env.DB.prepare(
        `UPDATE interfaces
         SET source = ?, compiled = ?, html = '', css = '', js = '', input_schema = ?, provider = ?, model = ?,
             head_version_id = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`,
      ).bind(
        input.source,
        input.compiled,
        input.inputSchema,
        input.provider,
        input.model,
        versionId,
        now,
        record.id,
        ownerId,
      ),
    );
    headVersionId = versionId;
  } else {
    statements.push(
      env.DB.prepare(`UPDATE interfaces SET updated_at = ? WHERE id = ? AND owner_id = ?`).bind(
        now,
        record.id,
        ownerId,
      ),
    );
  }

  await env.DB.batch(statements);

  const user: InterfaceMessage = { id: userId, role: "user", content: input.userContent, createdAt: userCreatedAt };
  const assistant: InterfaceMessage = {
    id: assistantId,
    role: "assistant",
    content: input.assistantContent,
    createdAt: assistantCreatedAt,
  };
  return {
    record: input.changed
      ? {
          ...owned,
          source: input.source,
          compiled: input.compiled,
          html: "",
          css: "",
          js: "",
          inputSchema: input.inputSchema,
          provider: input.provider,
          model: input.model,
          headVersionId,
          updatedAt: now,
        }
      : { ...owned, headVersionId, updatedAt: now },
    user,
    assistant,
  };
}

export async function restoreInterfaceVersion(
  env: Env,
  ownerId: string,
  interfaceId: string,
  versionId: string,
  compiled: string,
): Promise<InterfaceRecord | null> {
  const current = await readInterface(env, ownerId, interfaceId);
  if (!current) return null;
  const version = await readInterfaceVersion(env, interfaceId, versionId);
  if (!version) return null;
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE interfaces
     SET source = ?, compiled = ?, html = '', css = '', js = '', input_schema = ?, head_version_id = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  )
    .bind(version.source, compiled, version.inputSchema, versionId, updatedAt, interfaceId, ownerId)
    .run();
  return {
    ...current,
    source: version.source,
    compiled,
    html: "",
    css: "",
    js: "",
    inputSchema: version.inputSchema,
    headVersionId: versionId,
    updatedAt,
  };
}

export async function renameInterface(
  env: Env,
  ownerId: string,
  interfaceId: string,
  name: string,
): Promise<InterfaceRecord | null> {
  const current = await readInterface(env, ownerId, interfaceId);
  if (!current) return null;
  await env.DB.prepare("UPDATE interfaces SET name = ? WHERE id = ? AND owner_id = ?")
    .bind(name, interfaceId, ownerId)
    .run();
  return { ...current, name };
}

export async function deleteInterface(env: Env, ownerId: string, interfaceId: string): Promise<boolean> {
  const current = await readInterface(env, ownerId, interfaceId);
  if (!current) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM interface_records WHERE interface_id = ?").bind(interfaceId),
    env.DB.prepare("DELETE FROM interface_tools WHERE interface_id = ?").bind(interfaceId),
    env.DB.prepare("DELETE FROM interface_agents WHERE interface_id = ?").bind(interfaceId),
    env.DB.prepare("DELETE FROM interface_versions WHERE interface_id = ?").bind(interfaceId),
    env.DB.prepare("DELETE FROM interface_messages WHERE interface_id = ?").bind(interfaceId),
    env.DB.prepare("DELETE FROM group_apps WHERE app_id = ?").bind(interfaceId),
    env.DB.prepare("DELETE FROM interfaces WHERE id = ? AND owner_id = ?").bind(interfaceId, ownerId),
  ]);
  return true;
}

export type InterfaceFocusRows = {
  toolsConfigured: boolean;
  toolKeys: string[];
  agentsConfigured: boolean;
  agentIds: string[];
};

export async function readInterfaceFocus(env: Env, interfaceId: string): Promise<InterfaceFocusRows | null> {
  const row = await env.DB.prepare("SELECT tools_set, agents_set FROM interfaces WHERE id = ?")
    .bind(interfaceId)
    .first<{ tools_set: number; agents_set: number }>();
  if (!row) return null;
  const toolsConfigured = row.tools_set === 1;
  const agentsConfigured = row.agents_set === 1;
  const [toolKeys, agentIds] = await Promise.all([
    toolsConfigured ? readInterfaceToolKeys(env, interfaceId) : Promise.resolve([] as string[]),
    agentsConfigured ? readInterfaceAgentIds(env, interfaceId) : Promise.resolve([] as string[]),
  ]);
  return { toolsConfigured, toolKeys, agentsConfigured, agentIds };
}

async function readInterfaceToolKeys(env: Env, interfaceId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT tool_key FROM interface_tools WHERE interface_id = ? ORDER BY tool_key")
    .bind(interfaceId)
    .all<{ tool_key: string }>();
  return result.results.map((row) => row.tool_key);
}

async function readInterfaceAgentIds(env: Env, interfaceId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT agent_id FROM interface_agents WHERE interface_id = ? ORDER BY agent_id")
    .bind(interfaceId)
    .all<{ agent_id: string }>();
  return result.results.map((row) => row.agent_id);
}

export async function writeInterfaceTools(env: Env, interfaceId: string, keys: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM interface_tools WHERE interface_id = ?").bind(interfaceId),
    ...keys.map((key) =>
      env.DB.prepare("INSERT INTO interface_tools (interface_id, tool_key, created_at) VALUES (?, ?, ?)").bind(
        interfaceId,
        key,
        now,
      ),
    ),
    env.DB.prepare("UPDATE interfaces SET tools_set = 1 WHERE id = ?").bind(interfaceId),
  ]);
}

export async function readCodeAppFocus(env: Env, appId: string): Promise<InterfaceFocusRows> {
  const row = await env.DB.prepare("SELECT tools_set, agents_set FROM code_app_focus WHERE app_id = ?")
    .bind(appId)
    .first<{ tools_set: number; agents_set: number }>();
  if (!row) return { toolsConfigured: false, toolKeys: [], agentsConfigured: false, agentIds: [] };
  const toolsConfigured = row.tools_set === 1;
  const agentsConfigured = row.agents_set === 1;
  const [toolKeys, agentIds] = await Promise.all([
    toolsConfigured ? readInterfaceToolKeys(env, appId) : Promise.resolve([] as string[]),
    agentsConfigured ? readInterfaceAgentIds(env, appId) : Promise.resolve([] as string[]),
  ]);
  return { toolsConfigured, toolKeys, agentsConfigured, agentIds };
}

export async function writeCodeAppTools(env: Env, appId: string, keys: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM interface_tools WHERE interface_id = ?").bind(appId),
    ...keys.map((key) =>
      env.DB.prepare("INSERT INTO interface_tools (interface_id, tool_key, created_at) VALUES (?, ?, ?)").bind(
        appId,
        key,
        now,
      ),
    ),
    env.DB.prepare(
      `INSERT INTO code_app_focus (app_id, tools_set, agents_set) VALUES (?, 1, 0)
       ON CONFLICT(app_id) DO UPDATE SET tools_set = 1`,
    ).bind(appId),
  ]);
}

export async function writeCodeAppAgents(env: Env, appId: string, agentIds: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM interface_agents WHERE interface_id = ?").bind(appId),
    ...agentIds.map((agentId) =>
      env.DB.prepare("INSERT INTO interface_agents (interface_id, agent_id, created_at) VALUES (?, ?, ?)").bind(
        appId,
        agentId,
        now,
      ),
    ),
    env.DB.prepare(
      `INSERT INTO code_app_focus (app_id, tools_set, agents_set) VALUES (?, 0, 1)
       ON CONFLICT(app_id) DO UPDATE SET agents_set = 1`,
    ).bind(appId),
  ]);
}

export async function writeInterfaceAgents(env: Env, interfaceId: string, agentIds: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM interface_agents WHERE interface_id = ?").bind(interfaceId),
    ...agentIds.map((agentId) =>
      env.DB.prepare("INSERT INTO interface_agents (interface_id, agent_id, created_at) VALUES (?, ?, ?)").bind(
        interfaceId,
        agentId,
        now,
      ),
    ),
    env.DB.prepare("UPDATE interfaces SET agents_set = 1 WHERE id = ?").bind(interfaceId),
  ]);
}
