import { INTERFACE_STORE_KEY } from "../../tools/interface-store/tool.ts";

export { INTERFACE_STORE_KEY };

export const MAX_INTERFACE_STORE_VALUE = 20_000;

export type StoreKind = "interface" | "agent";

export type StoreRecordRow = {
  id: string;
  kind: StoreKind;
  name: string;
  ownerEmail: string;
  updatedAt: string;
  value: string;
};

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
): Promise<string> {
  const action = args.action;
  if (action === "read") {
    const value = await readStoreRecord(env, kind, subjectId);
    return value ?? "null";
  }
  if (action === "write") {
    const result = await writeStoreRecord(env, kind, subjectId, args.value);
    if ("error" in result) throw new Error(result.error);
    return result.value;
  }
  throw new Error('Use action "read" or "write".');
}

export async function listStoreRecords(env: Env): Promise<StoreRecordRow[]> {
  const [interfaces, agents] = await Promise.all([listInterfaceRows(env), listAgentRows(env)]);
  return [...interfaces, ...agents].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export async function deleteStoreRecord(env: Env, kind: StoreKind, subjectId: string): Promise<boolean> {
  const result = await env.DB.prepare(deleteSql(kind)).bind(subjectId).run();
  return (result.meta.changes ?? 0) > 0;
}

async function readStoreRecord(env: Env, kind: StoreKind, subjectId: string): Promise<string | null> {
  const row = await env.DB.prepare(readSql(kind)).bind(subjectId).first<{ value: string }>();
  return row?.value ?? null;
}

async function writeStoreRecord(
  env: Env,
  kind: StoreKind,
  subjectId: string,
  value: unknown,
): Promise<{ value: string } | { error: string }> {
  const encoded = encodeInterfaceStoreValue(value);
  if ("error" in encoded) return encoded;
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(writeSql(kind)).bind(subjectId, encoded.value, updatedAt).run();
  return encoded;
}

async function listInterfaceRows(env: Env): Promise<StoreRecordRow[]> {
  const result = await env.DB.prepare(
    `SELECT r.interface_id, r.value, r.updated_at, i.name AS interface_name, u.email AS owner_email
     FROM interface_records r
     INNER JOIN interfaces i ON i.id = r.interface_id
     INNER JOIN users u ON u.id = i.owner_id`,
  ).all<{
    interface_id: string;
    value: string;
    updated_at: string;
    interface_name: string;
    owner_email: string;
  }>();
  return result.results.map((row) => ({
    id: row.interface_id,
    kind: "interface",
    name: row.interface_name,
    ownerEmail: row.owner_email,
    updatedAt: row.updated_at,
    value: row.value,
  }));
}

async function listAgentRows(env: Env): Promise<StoreRecordRow[]> {
  const result = await env.DB.prepare(
    `SELECT r.agent_id, r.value, r.updated_at, a.name AS agent_name, u.email AS owner_email
     FROM agent_records r
     INNER JOIN agents a ON a.id = r.agent_id
     INNER JOIN users u ON u.id = a.owner_id`,
  ).all<{
    agent_id: string;
    value: string;
    updated_at: string;
    agent_name: string;
    owner_email: string;
  }>();
  return result.results.map((row) => ({
    id: row.agent_id,
    kind: "agent",
    name: row.agent_name,
    ownerEmail: row.owner_email,
    updatedAt: row.updated_at,
    value: row.value,
  }));
}

function readSql(kind: StoreKind): string {
  return kind === "agent"
    ? "SELECT value FROM agent_records WHERE agent_id = ?"
    : "SELECT value FROM interface_records WHERE interface_id = ?";
}

function writeSql(kind: StoreKind): string {
  return kind === "agent"
    ? `INSERT INTO agent_records (agent_id, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(agent_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    : `INSERT INTO interface_records (interface_id, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(interface_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;
}

function deleteSql(kind: StoreKind): string {
  return kind === "agent"
    ? "DELETE FROM agent_records WHERE agent_id = ?"
    : "DELETE FROM interface_records WHERE interface_id = ?";
}
