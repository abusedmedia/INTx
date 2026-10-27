import { isSecretName } from "../instance-settings.ts";

export const MAX_ROWS = 100;
export const MAX_RESULT = 12_000;

export type QueryParam = string | number | boolean | null;

export type QueryResult = {
  rows: unknown[];
  rowCount: number | null;
};

const MAX_SQL = 8_000;
const MAX_PARAMS = 32;
const MAX_PARAM = 2_000;

export function readQuery(args: Record<string, unknown>): { sql: string; params: QueryParam[] } | { error: string } {
  const sql = typeof args.sql === "string" ? args.sql.trim() : "";
  if (!sql) return { error: "Pass a SQL statement." };
  if (sql.length > MAX_SQL) return { error: "The SQL statement is too long." };
  if (args.params === undefined) return { sql, params: [] };
  if (!Array.isArray(args.params)) return { error: "Pass the values as a list." };
  if (args.params.length > MAX_PARAMS) return { error: "Pass at most 32 values." };
  const params: QueryParam[] = [];
  for (const item of args.params) {
    if (item === null) {
      params.push(null);
      continue;
    }
    if (typeof item === "number") {
      if (!Number.isFinite(item)) return { error: "Pass finite numbers." };
      params.push(item);
      continue;
    }
    if (typeof item === "boolean") {
      params.push(item);
      continue;
    }
    if (typeof item === "string") {
      if (item.length > MAX_PARAM) return { error: "A value is too long." };
      params.push(item);
      continue;
    }
    return { error: "Pass only text, numbers, yes or no, and null." };
  }
  return { sql, params };
}

export function connectionStringFrom(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (value && typeof value === "object" && "connectionString" in value) {
    const connectionString = (value as { connectionString?: unknown }).connectionString;
    if (typeof connectionString === "string" && connectionString.trim()) return connectionString.trim();
  }
  return null;
}

export type ConnectionLook = {
  connectionString: string | null;
  detail: string;
};

/** Names and kinds only. The connection string stays out of the detail. */
export function describeConnection(env: object, name: string, prefix: string): ConnectionLook {
  const bindings = Object.keys(env)
    .filter((key) => key.startsWith(prefix))
    .sort();
  const listed = bindings.length ? bindings.join(", ") : "none";
  const accepted = isSecretName(name, prefix);
  const value = accepted ? (env as Record<string, unknown>)[name] : undefined;
  const connectionString = accepted ? connectionStringFrom(value) : null;
  const kind = accepted ? connectionKind(value) : "rejected";
  const label = name || "(empty)";
  const detail = connectionString
    ? `${label} is on the Worker as ${kind}. ${prefix} bindings: ${listed}.`
    : `The connection is not set on the Worker. ${label} is ${kind}. ${prefix} bindings: ${listed}.`;
  return { connectionString, detail };
}

function connectionKind(value: unknown): string {
  if (typeof value === "string") return value.trim() ? "string" : "empty";
  if (value && typeof value === "object" && "connectionString" in value) {
    const inner = (value as { connectionString?: unknown }).connectionString;
    return typeof inner === "string" && inner.trim() ? "hyperdrive" : "hyperdrive-empty";
  }
  if (value === undefined) return "missing";
  if (value === null) return "null";
  return typeof value;
}

export function redactError(error: unknown): string {
  const message = error instanceof Error ? error.message : "The query failed.";
  const cleaned = message
    .replace(/postgres(?:ql)?:\/\/[^\s'")]+/gi, "postgres://…")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "The query failed.";
  return cleaned.slice(0, 240);
}

export function packQueryResult(rows: unknown[], rowCount: number | null): string {
  const limited = rows.slice(0, MAX_ROWS).map(plainValue);
  const body: { rows: unknown[]; rowCount: number; truncated: boolean } = {
    rows: limited,
    rowCount: rowCount ?? limited.length,
    truncated: rows.length > MAX_ROWS,
  };
  let json = JSON.stringify(body);
  while (json.length > MAX_RESULT && body.rows.length > 0) {
    body.rows.pop();
    body.truncated = true;
    json = JSON.stringify(body);
  }
  if (json.length > MAX_RESULT) return JSON.stringify({ error: "The result is too large.", truncated: true });
  return json;
}

export async function runPostgresQuery(
  args: Record<string, unknown>,
  connectionString: string | null,
  query: (sql: string, params: QueryParam[]) => Promise<QueryResult>,
): Promise<string> {
  const read = readQuery(args);
  if ("error" in read) return JSON.stringify({ error: read.error });
  if (!connectionString) return JSON.stringify({ error: "The connection is not set on the Worker." });
  try {
    const result = await query(read.sql, read.params);
    return packQueryResult(result.rows, result.rowCount);
  } catch (error) {
    return JSON.stringify({ error: redactError(error) });
  }
}

function plainValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return { bytes: value.byteLength };
  if (Array.isArray(value)) return value.map(plainValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = plainValue(item);
    return out;
  }
  return value;
}
