import { INTERFACE_STORE_KEY } from "../../tools/interface-store/tool.ts";

export { INTERFACE_STORE_KEY };

export const MAX_INTERFACE_STORE_VALUE = 20_000;

export type StoreKind = "interface" | "agent";

export type StoreRecordRow = {
  id: string;
  kind: StoreKind;
  name: string;
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
  value: string;
  /** `user` is one person on an app. `app` is shared by everyone who can open it. Agents stay empty. */
  scope: "app" | "user" | "";
};

/** An app row is the app id. A user row is that id plus the signed-in person. The page does not choose the person. */
export function storeScope(
  kind: StoreKind,
  scope: unknown,
  userId: string,
): { userId: string } | { error: string } {
  if (kind === "agent") return { userId: "" };
  if (scope === undefined || scope === "app") return { userId: "" };
  if (scope === "user") {
    if (!userId) return { error: "This save needs the signed-in person." };
    return { userId };
  }
  return { error: 'Use scope "app" or "user".' };
}

export function interfaceRecordKey(interfaceId: string, userId: string): string {
  return userId ? `${interfaceId}:${userId}` : interfaceId;
}

export function readInterfaceRecordKey(id: string): { interfaceId: string; userId: string } {
  const split = id.indexOf(":");
  if (split <= 0 || split === id.length - 1) return { interfaceId: id, userId: "" };
  return { interfaceId: id.slice(0, split), userId: id.slice(split + 1) };
}

export function isStoreKind(value: string): value is StoreKind {
  return value === "interface" || value === "agent";
}

export function encodeInterfaceStoreValue(value: unknown): { value: string } | { error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "The value must be a JSON object." };
  }
  let encoded = "";
  try {
    encoded = JSON.stringify(value);
  } catch {
    return { error: "The value could not be saved." };
  }
  if (encoded.length > MAX_INTERFACE_STORE_VALUE) {
    return { error: `The value must be ${MAX_INTERFACE_STORE_VALUE} characters or fewer.` };
  }
  return { value: encoded };
}

export async function runStore(
  env: Env,
  kind: StoreKind,
  subjectId: string,
  args: Record<string, unknown>,
  userId = "",
): Promise<string> {
  const scope = storeScope(kind, args.scope, userId);
  if ("error" in scope) throw new Error(scope.error);
  const action = args.action;
  if (action === "read") {
    const value = await readStoreRecord(env, kind, subjectId, scope.userId);
    return value ?? "null";
  }
  if (action === "write") {
    const result = await writeStoreRecord(env, kind, subjectId, scope.userId, args.value);
    if ("error" in result) throw new Error(result.error);
    return result.value;
  }
  throw new Error('Use action "read" or "write".');
}

export async function listStoreRecords(
  env: Env,
  codeApps: { id: string; name: string }[],
): Promise<StoreRecordRow[]> {
  const [interfaces, agents] = await Promise.all([listInterfaceRows(env, codeApps), listAgentRows(env)]);
  return [...interfaces, ...agents].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

export async function deleteStoreRecord(env: Env, kind: StoreKind, subjectId: string): Promise<boolean> {
  const statement = env.DB.prepare(deleteSql(kind));
  const key = kind === "interface" ? readInterfaceRecordKey(subjectId) : null;
  const result = await (key ? statement.bind(key.interfaceId, key.userId) : statement.bind(subjectId)).run();
  return (result.meta.changes ?? 0) > 0;
}

async function readStoreRecord(env: Env, kind: StoreKind, subjectId: string, userId: string): Promise<string | null> {
  const statement = env.DB.prepare(readSql(kind));
  const row = await (kind === "agent" ? statement.bind(subjectId) : statement.bind(subjectId, userId)).first<{
    value: string;
  }>();
  return row?.value ?? null;
}

async function writeStoreRecord(
  env: Env,
  kind: StoreKind,
  subjectId: string,
  userId: string,
  value: unknown,
): Promise<{ value: string } | { error: string }> {
  const encoded = encodeInterfaceStoreValue(value);
  if ("error" in encoded) return encoded;
  const updatedAt = new Date().toISOString();
  const statement = env.DB.prepare(writeSql(kind));
  await (kind === "agent"
    ? statement.bind(subjectId, encoded.value, updatedAt, updatedAt)
    : statement.bind(subjectId, userId, encoded.value, updatedAt, updatedAt)
  ).run();
  return encoded;
}

type InterfaceListRow = {
  interface_id: string;
  user_id: string | null;
  value: string;
  created_at: string;
  updated_at: string;
  interface_name: string | null;
  owner_email: string | null;
  user_email: string | null;
};

export function visibleInterfaceRecords(
  rows: InterfaceListRow[],
  codeApps: { id: string; name: string }[],
): StoreRecordRow[] {
  const codeNames = new Map(codeApps.map((app) => [app.id, app.name]));
  const records: StoreRecordRow[] = [];
  for (const row of rows) {
    const personal = Boolean(row.user_id);
    const codeName = codeNames.get(row.interface_id) ?? "";
    const name = row.interface_name || codeName;
    if (personal) {
      if (!name) continue;
      records.push({
        id: interfaceRecordKey(row.interface_id, row.user_id ?? ""),
        kind: "interface",
        name,
        ownerEmail: row.user_email ?? "",
        createdAt: row.created_at || row.updated_at,
        updatedAt: row.updated_at,
        value: row.value,
        scope: "user",
      });
      continue;
    }
    if (row.interface_name && row.owner_email) {
      records.push({
        id: row.interface_id,
        kind: "interface",
        name: row.interface_name,
        ownerEmail: row.owner_email,
        createdAt: row.created_at || row.updated_at,
        updatedAt: row.updated_at,
        value: row.value,
        scope: "app",
      });
      continue;
    }
    if (!codeName) continue;
    records.push({
      id: row.interface_id,
      kind: "interface",
      name: codeName,
      ownerEmail: "",
      createdAt: row.created_at || row.updated_at,
      updatedAt: row.updated_at,
      value: row.value,
      scope: "app",
    });
  }
  return records;
}

async function listInterfaceRows(env: Env, codeApps: { id: string; name: string }[]): Promise<StoreRecordRow[]> {
  const result = await env.DB.prepare(
    `SELECT r.interface_id, r.user_id, r.value, r.created_at, r.updated_at,
            i.name AS interface_name, owner.email AS owner_email, person.email AS user_email
     FROM interface_records r
     LEFT JOIN interfaces i ON i.id = r.interface_id
     LEFT JOIN users owner ON owner.id = i.owner_id
     LEFT JOIN users person ON person.id = r.user_id AND r.user_id != ''`,
  ).all<InterfaceListRow>();
  return visibleInterfaceRecords(result.results, codeApps);
}

async function listAgentRows(env: Env): Promise<StoreRecordRow[]> {
  const result = await env.DB.prepare(
    `SELECT r.agent_id, r.value, r.created_at, r.updated_at, a.name AS agent_name, u.email AS owner_email
     FROM agent_records r
     INNER JOIN agents a ON a.id = r.agent_id
     INNER JOIN users u ON u.id = a.owner_id`,
  ).all<{
    agent_id: string;
    value: string;
    created_at: string;
    updated_at: string;
    agent_name: string;
    owner_email: string;
  }>();
  return result.results.map((row) => ({
    id: row.agent_id,
    kind: "agent",
    name: row.agent_name,
    ownerEmail: row.owner_email,
    createdAt: row.created_at || row.updated_at,
    updatedAt: row.updated_at,
    value: row.value,
    scope: "",
  }));
}

function readSql(kind: StoreKind): string {
  return kind === "agent"
    ? "SELECT value FROM agent_records WHERE agent_id = ?"
    : "SELECT value FROM interface_records WHERE interface_id = ? AND user_id = ?";
}

function writeSql(kind: StoreKind): string {
  return kind === "agent"
    ? `INSERT INTO agent_records (agent_id, value, updated_at, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(agent_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    : `INSERT INTO interface_records (interface_id, user_id, value, updated_at, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(interface_id, user_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;
}

function deleteSql(kind: StoreKind): string {
  return kind === "agent"
    ? "DELETE FROM agent_records WHERE agent_id = ?"
    : "DELETE FROM interface_records WHERE interface_id = ? AND user_id = ?";
}
