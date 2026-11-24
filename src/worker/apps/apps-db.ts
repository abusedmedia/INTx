import { getCodeApp, listCodeApps } from "../../apps/index.ts";
import { fieldsFromSchema, type ResponseField } from "../../response-model.ts";
import { isAdminEmail } from "../auth/admins.ts";
import {
  applySidebarPlacement,
  EMPTY_SIDEBAR_PLACEMENT,
  placementFromRow,
} from "../shell/sidebar-placement.ts";
import { codeAppRecord } from "./code-apps.ts";
import { nextPublicId, normalizePublicId } from "./public-app.ts";
import { readUser } from "../access/users-db.ts";
import {
  formatAppContext,
  MAX_APPS_PER_TURN,
  mentionedApps,
  type NamedApp,
} from "./app-mentions";
import type { InterfaceParts } from "./app-source";

export type AppSummary = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  folder: string;
  starred: boolean;
};

export type InterfaceKind = "code" | "record";

export type InterfaceRole = "owner" | "member";

export type VisibleApp = AppSummary & {
  kind: InterfaceKind;
  role: InterfaceRole;
};

export type InterfaceAccess = {
  record: AppRecord;
  kind: InterfaceKind;
  role: InterfaceRole;
  ownerId: string;
};

export type AppMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

export type AppRecord = AppSummary &
  InterfaceParts & {
    source: string;
    compiled: string;
    inputSchema: string;
    prompt: string;
    provider: string;
    model: string;
    headVersionId: string | null;
    publicId: string | null;
    editingLocked: boolean;
  };

export type AppVersionRow = {
  id: string;
  appId: string;
  seq: number;
  source: string;
  inputSchema: string;
  userMessageId: string | null;
  assistantMessageId: string | null;
  createdAt: string;
};

export type AppVersionSummary = {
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
  public_id: string | null;
  editing_locked: number;
  folder: string;
  starred: number;
  created_at: string;
  updated_at: string;
};

type VersionRow = {
  id: string;
  app_id: string;
  seq: number;
  source: string;
  input_schema: string;
  user_message_id: string | null;
  assistant_message_id: string | null;
  created_at: string;
};

function toSummary(
  row: Pick<InterfaceRow, "id" | "name" | "created_at" | "updated_at" | "folder" | "starred">,
): AppSummary {
  const placement = placementFromRow(row);
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    folder: placement.folder,
    starred: placement.starred,
  };
}

function toRecord(row: InterfaceRow): AppRecord {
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
    publicId: row.public_id ? row.public_id : null,
    editingLocked: row.editing_locked === 1,
  };
}

export { appEditingLockedError } from "./app-editing-locked.ts";

function toVersion(row: VersionRow): AppVersionRow {
  return {
    id: row.id,
    appId: row.app_id,
    seq: row.seq,
    source: row.source,
    inputSchema: row.input_schema,
    userMessageId: row.user_message_id,
    assistantMessageId: row.assistant_message_id,
    createdAt: row.created_at,
  };
}

export async function listApps(env: Env, ownerId: string): Promise<AppSummary[]> {
  const result = await env.DB.prepare(
    `SELECT id, name, folder, starred, created_at, updated_at
     FROM apps
     WHERE owner_id = ?
     ORDER BY created_at`,
  )
    .bind(ownerId)
    .all<Pick<InterfaceRow, "id" | "name" | "folder" | "starred" | "created_at" | "updated_at">>();
  return result.results.map(toSummary);
}

type VisibleRow = {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  owner_id: string;
  input_schema: string;
  public_id: string | null;
  folder: string;
  starred: number;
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
    `SELECT id, name, created_at, updated_at, owner_id, input_schema, public_id, folder, starred
     FROM apps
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

export async function listVisibleApps(env: Env, userId: string): Promise<VisibleApp[]> {
  const [rows, code] = await Promise.all([visibleRows(env, userId), codeAppsFor(env, userId)]);
  return [
    ...rows.map((row) => {
      const placement = placementFromRow(row);
      return {
        id: row.id,
        name: row.name,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        folder: placement.folder,
        starred: placement.starred,
        kind: "record" as const,
        role: row.owner_id === userId ? ("owner" as const) : ("member" as const),
      };
    }),
    ...code.map((app) => ({
      id: app.id,
      name: app.name,
      createdAt: "",
      updatedAt: app.id,
      folder: EMPTY_SIDEBAR_PLACEMENT.folder,
      starred: EMPTY_SIDEBAR_PLACEMENT.starred,
      kind: "code" as const,
      role: "member" as const,
    })),
  ];
}

/** Apps the person can open, shaped for the Bridge Apps surface. */
export async function listBridgeApps(
  env: Env,
  userId: string,
): Promise<
  {
    id: string;
    name: string;
    builtIn: boolean;
    folder: string;
    starred: boolean;
    public: boolean;
    input: ResponseField[];
  }[]
> {
  const [rows, code] = await Promise.all([visibleRows(env, userId), codeAppsFor(env, userId)]);
  return [
    ...rows.map((row) => {
      const placement = placementFromRow(row);
      return {
        id: row.id,
        name: row.name,
        builtIn: false,
        folder: placement.folder,
        starred: placement.starred,
        public: Boolean(row.public_id),
        input: fieldsFromSchema(row.input_schema),
      };
    }),
    ...code.map((app) => ({
      id: app.id,
      name: app.name,
      builtIn: true,
      folder: EMPTY_SIDEBAR_PLACEMENT.folder,
      starred: EMPTY_SIDEBAR_PLACEMENT.starred,
      public: false,
      input: app.input,
    })),
  ];
}

export async function openInterface(
  env: Env,
  userId: string,
  appId: string,
): Promise<InterfaceAccess | { error: string } | null> {
  const code = getCodeApp(appId);
  if (code) {
    const allowed = await codeAppsFor(env, userId);
    if (!allowed.some((app) => app.id === code.id)) return null;
    const record = codeAppRecord(code);
    if ("error" in record) return record;
    return { record, kind: "code", role: "member", ownerId: userId };
  }
  const row = await env.DB.prepare(
    `SELECT id, name, prompt, html, css, js, source, compiled, input_schema, interactive, provider, model, head_version_id, public_id, editing_locked, folder, starred, created_at, updated_at, owner_id
     FROM apps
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
    .bind(appId, userId, userId)
    .first<InterfaceRow & { owner_id: string }>();
  if (!row) return null;
  return {
    record: toRecord(row),
    kind: "record",
    role: row.owner_id === userId ? "owner" : "member",
    ownerId: row.owner_id,
  };
}

export async function listDeploymentInterfaces(
  env: Env,
): Promise<{ id: string; name: string; ownerEmail: string }[]> {
  const result = await env.DB.prepare(
    `SELECT i.id, i.name, u.email AS owner_email
     FROM apps i
     JOIN users u ON u.id = i.owner_id
     ORDER BY i.created_at`,
  ).all<{ id: string; name: string; owner_email: string }>();
  return result.results.map((row) => ({ id: row.id, name: row.name, ownerEmail: row.owner_email }));
}

export async function appIdsExist(env: Env, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const result = await env.DB.prepare(`SELECT id FROM apps WHERE id IN (${ids.map(() => "?").join(",")})`)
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
  const found: NamedApp[] = [];
  for (const message of messages) {
    for (const item of mentionedApps(message.content, catalog)) {
      if (!found.some((entry) => entry.id === item.id)) found.push(item);
      if (found.length >= MAX_APPS_PER_TURN) break;
    }
    if (found.length >= MAX_APPS_PER_TURN) break;
  }
  const named = found.map((item) => ({ ...item, id: item.id.toLowerCase() }));
  const inputs = new Map<string, ResponseField[]>();
  for (const item of named) {
    const fields = item.inputFields ?? [];
    if (fields.length > 0) inputs.set(item.id, fields);
  }
  return { prompt: formatAppContext(named), ids: named.map((item) => item.id), inputs };
}

async function listNameableInterfaces(env: Env, userId: string): Promise<NamedApp[]> {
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

export async function readApp(env: Env, ownerId: string, appId: string): Promise<AppRecord | null> {
  const row = await env.DB.prepare(
    `SELECT id, name, prompt, html, css, js, source, compiled, input_schema, interactive, provider, model, head_version_id, public_id, editing_locked, folder, starred, created_at, updated_at
     FROM apps
     WHERE id = ? AND owner_id = ?`,
  )
    .bind(appId, ownerId)
    .first<InterfaceRow>();
  return row ? toRecord(row) : null;
}

/** Any app record by id. Callers that are not admins should use readApp instead. */
export async function readAppById(env: Env, appId: string): Promise<AppRecord | null> {
  const row = await env.DB.prepare(
    `SELECT id, name, prompt, html, css, js, source, compiled, input_schema, interactive, provider, model, head_version_id, public_id, editing_locked, folder, starred, created_at, updated_at
     FROM apps
     WHERE id = ?`,
  )
    .bind(appId)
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
): Promise<AppRecord> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO apps (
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
    publicId: null,
    editingLocked: false,
    createdAt: now,
    updatedAt: now,
    folder: "",
    starred: false,
  };
}

export type PublicPage = {
  name: string;
  html: string;
  css: string;
  js: string;
  compiled: string;
};

export async function readPublicApp(
  env: Env,
  publicId: string,
): Promise<{ appId: string; ownerId: string; page: PublicPage } | null> {
  const id = normalizePublicId(publicId);
  if (!id) return null;
  const row = await env.DB.prepare(
    `SELECT id, owner_id, name, html, css, js, compiled
     FROM apps
     WHERE public_id = ?`,
  )
    .bind(id)
    .first<{ id: string; owner_id: string; name: string; html: string; css: string; js: string; compiled: string }>();
  if (!row) return null;
  return {
    appId: row.id,
    ownerId: row.owner_id,
    page: { name: row.name, html: row.html, css: row.css, js: row.js, compiled: row.compiled },
  };
}

export async function setAppPublic(
  env: Env,
  ownerId: string,
  appId: string,
  enabled: boolean,
): Promise<AppRecord | null> {
  const current = await readApp(env, ownerId, appId);
  if (!current) return null;
  const publicId = nextPublicId(current.publicId, enabled, () => crypto.randomUUID());
  if (publicId === current.publicId) return current;
  if (enabled && !publicId) return null;
  const updatedAt = new Date().toISOString();
  await env.DB.prepare("UPDATE apps SET public_id = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
    .bind(publicId, updatedAt, appId, ownerId)
    .run();
  return { ...current, publicId, updatedAt };
}

export async function setAppEditingLocked(
  env: Env,
  ownerId: string,
  appId: string,
  locked: boolean,
): Promise<AppRecord | null> {
  const current = await readApp(env, ownerId, appId);
  if (!current) return null;
  if (current.editingLocked === locked) return current;
  const updatedAt = new Date().toISOString();
  await env.DB.prepare("UPDATE apps SET editing_locked = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
    .bind(locked ? 1 : 0, updatedAt, appId, ownerId)
    .run();
  return { ...current, editingLocked: locked, updatedAt };
}

export async function listAppVersions(env: Env, appId: string): Promise<AppVersionRow[]> {
  const result = await env.DB.prepare(
    `SELECT id, app_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
     FROM app_versions
     WHERE app_id = ?
     ORDER BY seq`,
  )
    .bind(appId)
    .all<VersionRow>();
  return result.results.map(toVersion);
}

export async function readAppVersion(
  env: Env,
  appId: string,
  versionId: string,
): Promise<AppVersionRow | null> {
  const row = await env.DB.prepare(
    `SELECT id, app_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
     FROM app_versions
     WHERE id = ? AND app_id = ?`,
  )
    .bind(versionId, appId)
    .first<VersionRow>();
  return row ? toVersion(row) : null;
}

export async function listAppMessages(env: Env, appId: string): Promise<AppMessage[]> {
  const result = await env.DB.prepare(
    `SELECT id, role, content, created_at
     FROM app_messages
     WHERE app_id = ?
     ORDER BY created_at`,
  )
    .bind(appId)
    .all<{ id: string; role: "user" | "assistant"; content: string; created_at: string }>();
  return result.results.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export async function appendAppMessage(
  env: Env,
  appId: string,
  role: "user" | "assistant",
  content: string,
): Promise<AppMessage> {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO app_messages (id, app_id, role, content, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(id, appId, role, content, createdAt)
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
  versions: AppVersionRow[];
  dropFromMessageId: string | null;
  dropVersionIds: string[];
  snapshotPriorSource: boolean;
  /** Page to restore when the edit removes versions and the reply keeps that page. */
  rewind: { source: string; compiled: string; inputSchema: string; headVersionId: string | null } | null;
};

export async function commitInterfaceTurn(
  env: Env,
  ownerId: string,
  record: AppRecord,
  input: CommitInterfaceTurnInput,
): Promise<{ record: AppRecord; user: AppMessage; assistant: AppMessage } | null> {
  const owned = await readApp(env, ownerId, record.id);
  if (!owned) return null;

  const now = new Date().toISOString();
  const userId = crypto.randomUUID();
  const assistantId = crypto.randomUUID();
  const userCreatedAt = now;
  const assistantCreatedAt = now;
  const statements: D1PreparedStatement[] = [];

  if (input.dropFromMessageId) {
    const cut = await env.DB.prepare(
      `SELECT created_at FROM app_messages WHERE id = ? AND app_id = ?`,
    )
      .bind(input.dropFromMessageId, record.id)
      .first<{ created_at: string }>();
    if (cut) {
      statements.push(
        env.DB.prepare(
          `DELETE FROM app_messages WHERE app_id = ? AND created_at >= ?`,
        ).bind(record.id, cut.created_at),
      );
    }
  }
  for (const versionId of input.dropVersionIds) {
    statements.push(env.DB.prepare("DELETE FROM app_versions WHERE id = ? AND app_id = ?").bind(versionId, record.id));
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO app_messages (id, app_id, role, content, created_at)
       VALUES (?, ?, 'user', ?, ?)`,
    ).bind(userId, record.id, input.userContent, userCreatedAt),
    env.DB.prepare(
      `INSERT INTO app_messages (id, app_id, role, content, created_at)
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
        `INSERT INTO app_versions (
          id, app_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
        ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
      ).bind(priorId, record.id, priorSeq, input.priorSource, owned.inputSchema, now),
    );
  }

  if (input.changed) {
    const versionId = crypto.randomUUID();
    const seq = input.snapshotPriorSource ? lastKeptSeq + 2 : lastKeptSeq + 1;
    statements.push(
      env.DB.prepare(
        `INSERT INTO app_versions (
          id, app_id, seq, source, input_schema, user_message_id, assistant_message_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(versionId, record.id, seq, input.source, input.inputSchema, userId, assistantId, now),
      env.DB.prepare(
        `UPDATE apps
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
  } else if (input.rewind) {
    headVersionId = input.rewind.headVersionId;
    statements.push(
      env.DB.prepare(
        `UPDATE apps
         SET source = ?, compiled = ?, html = '', css = '', js = '', input_schema = ?, head_version_id = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`,
      ).bind(
        input.rewind.source,
        input.rewind.compiled,
        input.rewind.inputSchema,
        input.rewind.headVersionId,
        now,
        record.id,
        ownerId,
      ),
    );
  } else {
    statements.push(
      env.DB.prepare(`UPDATE apps SET updated_at = ? WHERE id = ? AND owner_id = ?`).bind(
        now,
        record.id,
        ownerId,
      ),
    );
  }

  await env.DB.batch(statements);

  const user: AppMessage = { id: userId, role: "user", content: input.userContent, createdAt: userCreatedAt };
  const assistant: AppMessage = {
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
      : input.rewind
        ? {
            ...owned,
            source: input.rewind.source,
            compiled: input.rewind.compiled,
            html: "",
            css: "",
            js: "",
            inputSchema: input.rewind.inputSchema,
            headVersionId,
            updatedAt: now,
          }
        : { ...owned, headVersionId, updatedAt: now },
    user,
    assistant,
  };
}

export async function restoreAppVersion(
  env: Env,
  ownerId: string,
  appId: string,
  versionId: string,
  compiled: string,
): Promise<AppRecord | null> {
  const current = await readApp(env, ownerId, appId);
  if (!current) return null;
  const version = await readAppVersion(env, appId, versionId);
  if (!version) return null;
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE apps
     SET source = ?, compiled = ?, html = '', css = '', js = '', input_schema = ?, head_version_id = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  )
    .bind(version.source, compiled, version.inputSchema, versionId, updatedAt, appId, ownerId)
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

export async function renameApp(
  env: Env,
  ownerId: string,
  appId: string,
  name: string,
): Promise<AppRecord | null> {
  const current = await readApp(env, ownerId, appId);
  if (!current) return null;
  await env.DB.prepare("UPDATE apps SET name = ? WHERE id = ? AND owner_id = ?")
    .bind(name, appId, ownerId)
    .run();
  return { ...current, name };
}

export async function updateAppPlacement(
  env: Env,
  ownerId: string,
  appId: string,
  patch: { folder?: unknown; starred?: unknown },
): Promise<AppRecord | { error: string } | null> {
  const current = await readApp(env, ownerId, appId);
  if (!current) return null;
  const placement = applySidebarPlacement(
    { folder: current.folder, starred: current.starred },
    {
      ...(patch.folder !== undefined ? { folder: patch.folder } : {}),
      ...(patch.starred !== undefined ? { starred: patch.starred } : {}),
    },
  );
  if ("error" in placement) return placement;
  await env.DB.prepare("UPDATE apps SET folder = ?, starred = ? WHERE id = ? AND owner_id = ?")
    .bind(placement.folder, placement.starred ? 1 : 0, appId, ownerId)
    .run();
  return { ...current, folder: placement.folder, starred: placement.starred };
}

export async function deleteApp(env: Env, ownerId: string, appId: string): Promise<boolean> {
  const current = await readApp(env, ownerId, appId);
  if (!current) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM app_records WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM app_tools WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM app_agent_db_calls WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM app_agents WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM app_versions WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM app_messages WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM app_database_agents WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM group_apps WHERE app_id = ?").bind(appId),
    env.DB.prepare("DELETE FROM apps WHERE id = ? AND owner_id = ?").bind(appId, ownerId),
  ]);
  return true;
}

export type AppFocusRows = {
  toolsConfigured: boolean;
  toolKeys: string[];
  agentsConfigured: boolean;
  agentIds: string[];
};

export async function readAppFocus(env: Env, appId: string): Promise<AppFocusRows | null> {
  const row = await env.DB.prepare("SELECT tools_set, agents_set FROM apps WHERE id = ?")
    .bind(appId)
    .first<{ tools_set: number; agents_set: number }>();
  if (!row) return null;
  const toolsConfigured = row.tools_set === 1;
  const agentsConfigured = row.agents_set === 1;
  const [toolKeys, agentIds] = await Promise.all([
    toolsConfigured ? readAppToolKeys(env, appId) : Promise.resolve([] as string[]),
    agentsConfigured ? readAppAgentIds(env, appId) : Promise.resolve([] as string[]),
  ]);
  return { toolsConfigured, toolKeys, agentsConfigured, agentIds };
}

async function readAppToolKeys(env: Env, appId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT tool_key FROM app_tools WHERE app_id = ? ORDER BY tool_key")
    .bind(appId)
    .all<{ tool_key: string }>();
  return result.results.map((row) => row.tool_key);
}

async function readAppAgentIds(env: Env, appId: string): Promise<string[]> {
  const result = await env.DB.prepare("SELECT agent_id FROM app_agents WHERE app_id = ? ORDER BY agent_id")
    .bind(appId)
    .all<{ agent_id: string }>();
  return result.results.map((row) => row.agent_id);
}

export async function writeAppTools(env: Env, appId: string, keys: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM app_tools WHERE app_id = ?").bind(appId),
    ...keys.map((key) =>
      env.DB.prepare("INSERT INTO app_tools (app_id, tool_key, created_at) VALUES (?, ?, ?)").bind(
        appId,
        key,
        now,
      ),
    ),
    env.DB.prepare("UPDATE apps SET tools_set = 1 WHERE id = ?").bind(appId),
  ]);
}

export async function readCodeAppFocus(env: Env, appId: string): Promise<AppFocusRows> {
  const row = await env.DB.prepare("SELECT tools_set, agents_set FROM code_app_focus WHERE app_id = ?")
    .bind(appId)
    .first<{ tools_set: number; agents_set: number }>();
  if (!row) return { toolsConfigured: false, toolKeys: [], agentsConfigured: false, agentIds: [] };
  const toolsConfigured = row.tools_set === 1;
  const agentsConfigured = row.agents_set === 1;
  const [toolKeys, agentIds] = await Promise.all([
    toolsConfigured ? readAppToolKeys(env, appId) : Promise.resolve([] as string[]),
    agentsConfigured ? readAppAgentIds(env, appId) : Promise.resolve([] as string[]),
  ]);
  return { toolsConfigured, toolKeys, agentsConfigured, agentIds };
}

export async function writeCodeAppTools(env: Env, appId: string, keys: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM app_tools WHERE app_id = ?").bind(appId),
    ...keys.map((key) =>
      env.DB.prepare("INSERT INTO app_tools (app_id, tool_key, created_at) VALUES (?, ?, ?)").bind(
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
    env.DB.prepare("DELETE FROM app_agents WHERE app_id = ?").bind(appId),
    ...agentIds.map((agentId) =>
      env.DB.prepare("INSERT INTO app_agents (app_id, agent_id, created_at) VALUES (?, ?, ?)").bind(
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

export async function writeAppAgents(env: Env, appId: string, agentIds: string[]): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM app_agents WHERE app_id = ?").bind(appId),
    ...agentIds.map((agentId) =>
      env.DB.prepare("INSERT INTO app_agents (app_id, agent_id, created_at) VALUES (?, ?, ?)").bind(
        appId,
        agentId,
        now,
      ),
    ),
    env.DB.prepare("UPDATE apps SET agents_set = 1 WHERE id = ?").bind(appId),
  ]);
}
