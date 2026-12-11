const RESERVED_PREFIX_HINT = "cf_, _cf_, sqlite_, __, or pragma";
const RESERVED_CALL = `Do not name a table that starts with ${RESERVED_PREFIX_HINT}. That call fails.`;

const STATEMENT_LIMIT = 12_000;
const PARAM_LIMIT = 100;
const VALUE_LIMIT = 100_000;
const ROW_LIMIT = 50;
const CELL_LIMIT = 200;
const PROMPT_SCHEMA_LIMIT = 6_000;
const RESULT_LIMIT = 6_000;
const RESULT_SCHEMA_LIMIT = 4_000;

const SCHEMA_VERBS = new Set(["create", "alter", "drop"]);
const WRITE_VERBS = new Set(["insert", "update", "delete", "replace"]);
const QUERY_VERBS = new Set(["select"]);
const MAIN_VERBS = new Set([...QUERY_VERBS, ...WRITE_VERBS]);

export type StoreKind = "schema" | "write" | "query";

export type AgentSqlValue = string | number | null;

export type StoreCursor = {
  toArray(): readonly Record<string, unknown>[];
  readonly rowsWritten: number;
};

export type StoreSql = {
  exec(query: string, ...bindings: AgentSqlValue[]): StoreCursor;
};

export const STORE_SCHEMA = "agent_schema";
export const STORE_WRITE = "agent_write";
export const STORE_QUERY = "agent_query";

const STORE_KINDS = new Map<string, StoreKind>([
  [STORE_SCHEMA, "schema"],
  [STORE_WRITE, "write"],
  [STORE_QUERY, "query"],
]);

export const AGENT_STORE_LABELS: ReadonlyMap<string, string> = new Map([
  [STORE_SCHEMA, "Database schema"],
  [STORE_WRITE, "Database write"],
  [STORE_QUERY, "Database query"],
]);

const statementParameter = {
  type: "string",
  description: "One SQL statement.",
};

const valueParameter = {
  type: "array",
  description: "Values for ? placeholders, in order. Each value is a string, a number, or null.",
};

export const AGENT_STORE_TOOLS: AiTextGenerationToolLegacyInput[] = [
  {
    name: STORE_SCHEMA,
    description:
      `Call when this agent needs a new table or a change to its tables. One CREATE TABLE, CREATE INDEX, ALTER TABLE, DROP TABLE, or DROP INDEX statement. Returns the schema after the change. ${RESERVED_CALL}`,
    parameters: {
      type: "object",
      properties: { statement: statementParameter },
      required: ["statement"],
    },
  },
  {
    name: STORE_WRITE,
    description:
      `Call when rows in this agent's database should be inserted, updated, or deleted. One INSERT, UPDATE, DELETE, or REPLACE statement. Use ? placeholders and pass the values in params. Returns the rows the statement produced and the schema. ${RESERVED_CALL}`,
    parameters: {
      type: "object",
      properties: { statement: statementParameter, params: valueParameter },
      required: ["statement"],
    },
  },
  {
    name: STORE_QUERY,
    description:
      `Call when the answer depends on rows in this agent's database. One SELECT statement. Use ? placeholders and pass the values in params. Returns the rows and the schema. ${RESERVED_CALL}`,
    parameters: {
      type: "object",
      properties: { statement: statementParameter, params: valueParameter },
      required: ["statement"],
    },
  },
];

type StoreCall = {
  kind: StoreKind;
  statement: string;
  params: AgentSqlValue[];
};

type Token =
  | { t: "word"; v: string }
  | { t: "ident"; v: string }
  | { t: "punct"; v: string }
  | { t: "param" };

export function storePrompt(schema: string | null): string {
  const lead = [
    "Private database on this agent. agent_schema creates or changes tables. agent_write changes rows. agent_query reads rows.",
    "One statement per call. Use ? and params for values.",
    "Only tables you create here. Chat and platform tables are reserved and cannot be read, changed, or dropped.",
    RESERVED_CALL,
    "Adding a column leaves existing rows empty until you write them. Dropping a column removes those values.",
  ].join(" ");
  if (schema === null) return `${lead}\nThe private database could not be read.`;
  if (!schema.trim()) return `${lead}\nThis agent has no tables yet.`;
  return `${lead}\n${schema.trim()}`;
}

export function storeCall(
  name: string,
  args: Record<string, unknown>,
): StoreCall | { error: string } | null {
  const kind = STORE_KINDS.get(name);
  if (!kind) return null;
  if (typeof args.statement !== "string") return { error: "Write one SQL statement." };
  const params = readParams(args.params);
  if ("error" in params) return params;
  if (kind === "schema" && params.values.length > 0) {
    return { error: "A schema statement has no placeholders." };
  }
  return { kind, statement: args.statement, params: params.values };
}

export type OwnedColumn = {
  name: string;
  type: string;
};

export type OwnedTable = {
  name: string;
  columns: OwnedColumn[];
};

export function readOwnedSchema(sql: StoreSql): string {
  const lines = ownedCreateStatements(sql).map((create) => `${create.replace(/;+\s*$/, "")};`);
  return clipSchema(lines.join("\n"), PROMPT_SCHEMA_LIMIT);
}

/** Custom tables only; reserved chat and platform names stay out. */
export function readOwnedTables(sql: StoreSql): OwnedTable[] {
  const cursor = sql.exec(
    `SELECT name FROM sqlite_schema
     WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
     ORDER BY name`,
  );
  const tables: OwnedTable[] = [];
  for (const row of cursor.toArray()) {
    const name = typeof row.name === "string" ? row.name : "";
    if (!name || reservedIdent(name)) continue;
    const columns: OwnedColumn[] = [];
    for (const col of sql.exec(`PRAGMA table_info(${quoteIdent(name)})`).toArray()) {
      const colName = typeof col.name === "string" ? col.name : "";
      if (!colName) continue;
      const type = typeof col.type === "string" ? col.type.trim() : "";
      columns.push({ name: colName, type });
    }
    tables.push({ name, columns });
  }
  return tables;
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** CREATE statements for custom tables, indexes, and triggers. Platform names stay out. */
export function ownedCreateStatements(sql: StoreSql): string[] {
  return ownedSchemaEntries(sql).map((row) => row.sql);
}

export type OwnedSchemaRow = {
  name: string;
  sql: string;
};

/** Custom tables, indexes, and triggers. Reserved chat and platform names stay out. */
export function readOwnedSchemaRows(sql: StoreSql): OwnedSchemaRow[] {
  return ownedSchemaEntries(sql);
}

const SCHEMA_OBJECT =
  /^\s*create\s+(?:unique\s+)?(?:table|index|trigger)\s+(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][\w]*))/i;

function ownedSchemaEntries(sql: StoreSql): OwnedSchemaRow[] {
  const rows: OwnedSchemaRow[] = [];
  for (const name of customTableNames(sql)) {
    try {
      const create = schemaSqlFor(sql, "table", name) || synthesizeCreateTable(sql, name);
      if (create) rows.push({ name, sql: create });
      rows.push(...schemaSqlForTable(sql, "index", name));
      rows.push(...schemaSqlForTable(sql, "trigger", name));
    } catch {
      // One table that cannot be read leaves the others in the file.
    }
  }
  return rows;
}

/** Same listing the database panel uses. One name at a time so a large statement cannot drop the rest. */
function customTableNames(sql: StoreSql): string[] {
  try {
    const names: string[] = [];
    for (const row of sql
      .exec(`SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .toArray()) {
      const name = typeof row.name === "string" ? row.name : "";
      if (name && !reservedIdent(name)) names.push(name);
    }
    return names;
  } catch {
    return [];
  }
}

function schemaSqlFor(sql: StoreSql, type: "table" | "index" | "trigger", name: string): string {
  try {
    const row = sql.exec(`SELECT sql FROM sqlite_schema WHERE type = ? AND name = ?`, type, name).toArray()[0];
    return createText(row?.sql, type);
  } catch {
    return "";
  }
}

function schemaSqlForTable(sql: StoreSql, type: "index" | "trigger", table: string): OwnedSchemaRow[] {
  try {
    const rows: OwnedSchemaRow[] = [];
    for (const row of sql
      .exec(`SELECT name, sql FROM sqlite_schema WHERE type = ? AND tbl_name = ? ORDER BY name`, type, table)
      .toArray()) {
      const name = typeof row.name === "string" ? row.name : "";
      const create = createText(row.sql, type);
      if (!name || reservedIdent(name) || !create) continue;
      rows.push({ name, sql: create });
    }
    return rows;
  } catch {
    return [];
  }
}

function createText(value: unknown, type: "table" | "index" | "trigger"): string {
  const sql = schemaSqlText(value);
  if (type === "table" && /^\s*create\s+table\b/i.test(sql)) return sql;
  if (type === "index" && /^\s*create\s+(?:unique\s+)?index\b/i.test(sql)) return sql;
  if (type === "trigger" && /^\s*create\s+trigger\b/i.test(sql)) return sql;
  return "";
}

function schemaSqlText(value: unknown): string {
  if (typeof value === "string") return value.trim().replace(/;+\s*$/, "");
  if (typeof value !== "object" || value === null) return "";
  const decoded = decodeSqlBytes(value);
  return decoded ? decoded.trim().replace(/;+\s*$/, "") : "";
}

/** Long CREATE text can come back as bytes, including from another realm where instanceof fails. */
function decodeSqlBytes(value: object): string {
  try {
    const decoded = new TextDecoder().decode(value as ArrayBuffer);
    return decoded.includes("\u0000") ? "" : decoded;
  } catch {
    return "";
  }
}

/** Used when the stored CREATE text did not come back as text. Columns only. */
function synthesizeCreateTable(sql: StoreSql, name: string): string {
  const columns = sql.exec(`PRAGMA table_info(${quoteIdent(name)})`).toArray();
  const parts: { order: number; piece: string }[] = [];
  const primary: { name: string; order: number }[] = [];
  for (const column of columns) {
    const colName = typeof column.name === "string" ? column.name : "";
    if (!colName) continue;
    const order = typeof column.pk === "number" ? column.pk : Number(column.pk ?? 0);
    if (order > 0) primary.push({ name: colName, order });
    const type = typeof column.type === "string" && column.type.trim() ? column.type.trim() : "TEXT";
    let piece = `${quoteIdent(colName)} ${type}`;
    const notNull = column.notnull === 1 || column.notnull === "1";
    if (notNull) piece += " NOT NULL";
    if (column.dflt_value !== null && column.dflt_value !== undefined) {
      piece += ` DEFAULT ${String(column.dflt_value)}`;
    }
    parts.push({ order, piece });
  }
  if (parts.length === 0) return "";
  const rendered = parts.map((column) =>
    primary.length === 1 && column.order === 1 ? `${column.piece} PRIMARY KEY` : column.piece,
  );
  if (primary.length > 1) {
    const keys = primary.sort((left, right) => left.order - right.order).map((column) => quoteIdent(column.name));
    rendered.push(`PRIMARY KEY (${keys.join(", ")})`);
  }
  return `CREATE TABLE ${quoteIdent(name)} (${rendered.join(", ")})`;
}

/**
 * Tables and indexes to add. A name that already exists is left alone.
 * A different CREATE for that name is reported and not applied. Rows are not copied.
 */
export function planOwnedSchema(
  existing: readonly OwnedSchemaRow[],
  statements: readonly string[],
): { create: string[]; mismatch: string[] } {
  const present = new Map<string, string>();
  for (const row of existing) {
    if (!row.name || reservedIdent(row.name)) continue;
    present.set(row.name, normalizeSchemaSql(row.sql));
  }
  const create: string[] = [];
  const mismatch: string[] = [];
  for (const statement of statements) {
    const name = schemaObjectName(statement);
    if (!name || reservedIdent(name)) continue;
    const current = present.get(name);
    const next = normalizeSchemaSql(statement);
    if (!current) {
      create.push(statement.trim().replace(/;+\s*$/, ""));
      present.set(name, next);
      continue;
    }
    if (current !== next) mismatch.push(name);
  }
  return { create, mismatch };
}

function normalizeSchemaSql(sql: string): string {
  return sql.trim().replace(/;+\s*$/, "").replace(/\s+/g, " ").toLowerCase();
}

/** Creates tables and indexes that are not already on this database. Rows are not copied. */
export function applyMissingSchema(sql: StoreSql, statements: readonly string[]): void {
  const present = new Set<string>();
  const cursor = sql.exec(
    `SELECT name FROM sqlite_schema WHERE type IN ('table', 'index', 'trigger') AND name NOT LIKE 'sqlite_%'`,
  );
  for (const row of cursor.toArray()) {
    if (typeof row.name === "string" && row.name) present.add(row.name);
  }
  for (const statement of statements) {
    const name = schemaObjectName(statement);
    if (!name || reservedIdent(name) || present.has(name)) continue;
    try {
      sql.exec(statement).toArray();
      present.add(name);
    } catch {
      // A statement that does not apply leaves that table for a later change.
    }
  }
}

function schemaObjectName(statement: string): string | null {
  const match = statement.match(SCHEMA_OBJECT);
  if (!match) return null;
  return match[1] || match[2] || match[3] || match[4] || null;
}

export function runOwnedStatement(
  sql: StoreSql,
  kind: StoreKind,
  statement: string,
  params: readonly AgentSqlValue[],
): string {
  const prepared = prepareStatement(kind, statement, params);
  if ("error" in prepared) return jsonError(prepared.error);
  const executable =
    prepared.kind === "query"
      ? `SELECT * FROM (${prepared.statement}) AS agent_rows LIMIT ${ROW_LIMIT + 1}`
      : prepared.statement;
  try {
    const cursor = sql.exec(executable, ...prepared.params);
    const listed = cursor.toArray();
    const written = cursor.rowsWritten;
    let truncated = listed.length > ROW_LIMIT;
    const rows = listed.slice(0, ROW_LIMIT).map((row) => {
      const plain = plainRow(row);
      if (plain.cut) truncated = true;
      return plain.values;
    });
    const schema = clipSchema(safeSchema(sql), RESULT_SCHEMA_LIMIT);
    return fitResult(prepared.kind, rows, truncated, written, schema);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The statement failed.";
    return jsonError(message.replace(/\s+/g, " ").trim().slice(0, 300) || "The statement failed.");
  }
}

const QUERY_CELL_LIMIT = 8_000;
const QUERY_RESULT_LIMIT = 20_000;

const DB_CALL_STATEMENT = "Write one SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING.";

/** Null when the statement is one SELECT with the same number of values. */
export function ownedQueryError(statement: string, params: readonly AgentSqlValue[]): string | null {
  const prepared = prepareStatement("query", statement, params);
  return "error" in prepared ? prepared.error : null;
}

/** Null when the statement is one CREATE TABLE and has no placeholders. */
export function ownedCreateTableError(statement: string): string | null {
  const prepared = prepareStatement("schema", statement, []);
  if ("error" in prepared) return prepared.error;
  const tokens = tokenize(prepared.statement);
  if ("error" in tokens) return tokens.error;
  const words = tokens.tokens.filter((token) => token.t === "word").map((token) => token.v.toLowerCase());
  const next = words.slice(1).find((word) => word !== "temp" && word !== "temporary");
  if (words[0] !== "create" || next !== "table") return "Use CREATE TABLE.";
  return null;
}

/** Null when the statement is one CREATE/ALTER/DROP table or index and has no placeholders. */
export function ownedSchemaChangeError(statement: string): string | null {
  const prepared = prepareStatement("schema", statement, []);
  return "error" in prepared ? prepared.error : null;
}

/** Null when the statement is one SELECT, or one INSERT, UPDATE, or DELETE that returns rows. */
export function ownedDbCallError(statement: string, params: readonly AgentSqlValue[]): string | null {
  const query = prepareStatement("query", statement, params);
  if (!("error" in query)) return null;
  if (query.error !== "Use agent_write to change rows.") {
    return query.error === "Use agent_schema to change tables." ? DB_CALL_STATEMENT : query.error;
  }
  const write = prepareStatement("write", statement, params);
  if ("error" in write) return write.error === "Use agent_query to read rows." ? DB_CALL_STATEMENT : write.error;
  const returning = statementReturnsRows(write.statement);
  return "error" in returning ? returning.error : null;
}

/** Rows from one INSERT, UPDATE, or DELETE that uses RETURNING. */
export function runOwnedReturning(
  sql: StoreSql,
  statement: string,
  params: readonly AgentSqlValue[],
): string {
  const prepared = prepareStatement("write", statement, params);
  if ("error" in prepared) return jsonError(prepared.error);
  const returning = statementReturnsRows(prepared.statement);
  if ("error" in returning) return jsonError(returning.error);
  try {
    const listed = sql.exec(prepared.statement, ...prepared.params).toArray();
    if (listed.length > ROW_LIMIT) return jsonError("The call returned too many rows.");
    const rows: Record<string, string | number | null>[] = [];
    for (const row of listed) {
      const plain = queryRow(row);
      if ("error" in plain) return jsonError(plain.error);
      rows.push(plain.values);
    }
    const json = JSON.stringify({ rows });
    if (json.length > QUERY_RESULT_LIMIT) return jsonError("The result is too long.");
    return json;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The call failed.";
    return jsonError(message.replace(/\s+/g, " ").trim().slice(0, 300) || "The call failed.");
  }
}

/** Rows from one SELECT. A result that would be cut short is an error. */
export function runOwnedQuery(
  sql: StoreSql,
  statement: string,
  params: readonly AgentSqlValue[],
): string {
  const prepared = prepareStatement("query", statement, params);
  if ("error" in prepared) return jsonError(prepared.error);
  const executable = `SELECT * FROM (${prepared.statement}) AS agent_rows LIMIT ${ROW_LIMIT + 1}`;
  try {
    const listed = sql.exec(executable, ...prepared.params).toArray();
    if (listed.length > ROW_LIMIT) return jsonError("The query returned too many rows.");
    const rows: Record<string, string | number | null>[] = [];
    for (const row of listed) {
      const plain = queryRow(row);
      if ("error" in plain) return jsonError(plain.error);
      rows.push(plain.values);
    }
    const json = JSON.stringify({ rows });
    if (json.length > QUERY_RESULT_LIMIT) return jsonError("The result is too long.");
    return json;
  } catch (error) {
    const message = error instanceof Error ? error.message : "The query failed.";
    return jsonError(message.replace(/\s+/g, " ").trim().slice(0, 300) || "The query failed.");
  }
}

function prepareStatement(
  kind: StoreKind,
  statement: string,
  params: readonly AgentSqlValue[],
): StoreCall | { error: string } {
  if (statement.length > STATEMENT_LIMIT) return { error: "The statement is too long." };
  if (params.length > PARAM_LIMIT) return { error: `Pass at most ${PARAM_LIMIT} values.` };
  for (const value of params) {
    if (!isSqlValue(value)) return { error: "Each value must be a string, a number, or null." };
    if (typeof value === "string" && value.length > VALUE_LIMIT) return { error: "A value is too long." };
  }
  const stripped = stripComments(statement);
  if ("error" in stripped) return stripped;
  const tokens = tokenize(stripped.sql);
  if ("error" in tokens) return tokens;
  const body = tokens.tokens;
  if (body.length === 0) return { error: "Write one SQL statement." };
  const semis = body.filter((token) => token.t === "punct" && token.v === ";");
  if (semis.length > 1 || (semis.length === 1 && body[body.length - 1] !== semis[0])) {
    return { error: "Use one SQL statement." };
  }
  for (const token of body) {
    if (token.t !== "word" && token.t !== "ident") continue;
    if (token.v.length === 0) return { error: "Use a name." };
    if (reservedIdent(token.v)) return { error: reservedIdentError() };
    if (token.t === "word" && token.v.toLowerCase() === "load_extension") {
      return { error: "This statement is not available on the agent's database." };
    }
  }
  const verb = mainVerb(body);
  const actual = verb ? kindOf(verb) : null;
  if (!verb || !actual) {
    return { error: "Use CREATE, ALTER, DROP, INSERT, UPDATE, DELETE, REPLACE, or SELECT." };
  }
  if (actual !== kind) return { error: kindMismatch(actual) };
  if (actual === "schema" && !schemaShape(body, verb)) {
    return { error: schemaShapeError(verb) };
  }
  const placeholders = body.filter((token) => token.t === "param").length;
  if (actual === "schema" && placeholders > 0) return { error: "A schema statement has no placeholders." };
  if (placeholders !== params.length) {
    return { error: `The statement has ${placeholders} placeholders and ${params.length} values.` };
  }
  const cleaned = stripped.sql.replace(/;\s*$/, "").trim();
  if (!cleaned) return { error: "Write one SQL statement." };
  return { kind, statement: cleaned, params: [...params] };
}

function kindOf(verb: string): StoreKind | null {
  if (QUERY_VERBS.has(verb)) return "query";
  if (WRITE_VERBS.has(verb)) return "write";
  if (SCHEMA_VERBS.has(verb)) return "schema";
  return null;
}

function kindMismatch(actual: StoreKind): string {
  if (actual === "schema") return "Use agent_schema to change tables.";
  if (actual === "write") return "Use agent_write to change rows.";
  return "Use agent_query to read rows.";
}

function schemaShape(tokens: Token[], verb: string): boolean {
  const words = tokens.filter((token) => token.t === "word").map((token) => token.v.toLowerCase());
  if (verb === "alter") return words[1] === "table";
  if (verb === "drop") return words[1] === "table" || words[1] === "index";
  const next = words.slice(1).find((word) => word !== "temp" && word !== "temporary" && word !== "unique");
  return next === "table" || next === "index";
}

function schemaShapeError(verb: string): string {
  if (verb === "alter") return "Use ALTER TABLE.";
  if (verb === "drop") return "Use DROP TABLE or DROP INDEX.";
  return "Use CREATE TABLE or CREATE INDEX.";
}

function statementReturnsRows(statement: string): { ok: true } | { error: string } {
  const tokens = tokenize(statement);
  if ("error" in tokens) return tokens;
  const verb = mainVerb(tokens.tokens);
  if (verb === "replace") return { error: DB_CALL_STATEMENT };
  let depth = 0;
  for (const token of tokens.tokens) {
    if (token.t === "punct" && token.v === "(") depth += 1;
    else if (token.t === "punct" && token.v === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && token.t === "word" && token.v.toLowerCase() === "returning") return { ok: true };
  }
  return { error: "A change returns rows with RETURNING." };
}

function mainVerb(tokens: Token[]): string | null {
  const first = tokens.find((token) => token.t === "word");
  if (!first || first.t !== "word") return null;
  const verb = first.v.toLowerCase();
  if (verb !== "with") return verb;

  let depth = 0;
  let closed = false;
  let seenWith = false;
  let allowRecursive = false;
  for (const token of tokens) {
    if (!seenWith) {
      if (token.t === "word" && token.v.toLowerCase() === "with") {
        seenWith = true;
        allowRecursive = true;
      }
      continue;
    }
    if (
      allowRecursive &&
      depth === 0 &&
      !closed &&
      token.t === "word" &&
      token.v.toLowerCase() === "recursive"
    ) {
      allowRecursive = false;
      continue;
    }
    allowRecursive = false;
    if (token.t === "punct" && token.v === "(") {
      depth += 1;
      continue;
    }
    if (token.t === "punct" && token.v === ")") {
      if (depth === 0) return null;
      depth -= 1;
      if (depth === 0) closed = true;
      continue;
    }
    if (depth === 0 && closed && token.t === "word") {
      const next = token.v.toLowerCase();
      if (MAIN_VERBS.has(next)) return next;
    }
  }
  return null;
}

export function reservedIdent(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === "pragma" || lower.startsWith("pragma_")) return true;
  if (lower.startsWith("cf_") || lower.startsWith("_cf_")) return true;
  if (lower.startsWith("sqlite_")) return true;
  if (lower.startsWith("__")) return true;
  return false;
}

function reservedIdentError(): string {
  return `A name cannot start with ${RESERVED_PREFIX_HINT}.`;
}

function readParams(value: unknown): { values: AgentSqlValue[] } | { error: string } {
  if (value === undefined) return { values: [] };
  if (!Array.isArray(value)) return { error: "Pass values as a list." };
  if (value.length > PARAM_LIMIT) return { error: `Pass at most ${PARAM_LIMIT} values.` };
  const values: AgentSqlValue[] = [];
  for (const item of value) {
    if (!isSqlValue(item)) return { error: "Each value must be a string, a number, or null." };
    if (typeof item === "string" && item.length > VALUE_LIMIT) return { error: "A value is too long." };
    values.push(item);
  }
  return { values };
}

function isSqlValue(value: unknown): value is AgentSqlValue {
  if (value === null || typeof value === "string") return true;
  return typeof value === "number" && Number.isFinite(value);
}

function stripComments(sql: string): { sql: string } | { error: string } {
  let out = "";
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    const next = sql[i + 1];
    if (char === "'") {
      const end = endOfQuote(sql, i, "'");
      if (end < 0) return { error: "A quote is not closed." };
      out += sql.slice(i, end);
      i = end - 1;
      continue;
    }
    if (char === '"') {
      const end = endOfQuote(sql, i, '"');
      if (end < 0) return { error: "A quote is not closed." };
      out += sql.slice(i, end);
      i = end - 1;
      continue;
    }
    if (char === "[") {
      const end = endOfBracket(sql, i);
      if (end < 0) return { error: "A quote is not closed." };
      out += sql.slice(i, end);
      i = end - 1;
      continue;
    }
    if (char === "-" && next === "-") {
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i += 1;
      if (i < sql.length) out += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end < 0) return { error: "A comment is not closed." };
      out += " ";
      i = end + 1;
      continue;
    }
    out += char;
  }
  return { sql: out };
}

function endOfQuote(sql: string, start: number, quote: "'" | '"'): number {
  for (let i = start + 1; i < sql.length; i += 1) {
    if (sql[i] !== quote) continue;
    if (sql[i + 1] === quote) {
      i += 1;
      continue;
    }
    return i + 1;
  }
  return -1;
}

function endOfBracket(sql: string, start: number): number {
  for (let i = start + 1; i < sql.length; i += 1) {
    if (sql[i] !== "]") continue;
    if (sql[i + 1] === "]") {
      i += 1;
      continue;
    }
    return i + 1;
  }
  return -1;
}

function tokenize(sql: string): { tokens: Token[] } | { error: string } {
  const tokens: Token[] = [];
  for (let i = 0; i < sql.length; ) {
    const char = sql[i] ?? "";
    if (/\s/u.test(char)) {
      i += 1;
      continue;
    }
    if (char === "'") {
      const end = endOfQuote(sql, i, "'");
      if (end < 0) return { error: "A quote is not closed." };
      i = end;
      continue;
    }
    if (char === '"') {
      const end = endOfQuote(sql, i, '"');
      if (end < 0) return { error: "A quote is not closed." };
      const ident = unescapeQuote(sql.slice(i + 1, end - 1), '"');
      tokens.push({ t: "ident", v: ident });
      i = end;
      continue;
    }
    if (char === "[") {
      const end = endOfBracket(sql, i);
      if (end < 0) return { error: "A quote is not closed." };
      tokens.push({ t: "ident", v: sql.slice(i + 1, end - 1).replaceAll("]]", "]") });
      i = end;
      continue;
    }
    if (char === "`") return { error: "Use a double-quoted name." };
    if (char === "?") {
      if (/\d/u.test(sql[i + 1] ?? "")) return { error: "Use ? placeholders, not ?1." };
      tokens.push({ t: "param" });
      i += 1;
      continue;
    }
    if (/[A-Za-z_]/u.test(char)) {
      let end = i + 1;
      while (end < sql.length && /[A-Za-z0-9_]/u.test(sql[end] ?? "")) end += 1;
      tokens.push({ t: "word", v: sql.slice(i, end) });
      i = end;
      continue;
    }
    if (/[0-9]/u.test(char) || (char === "." && /[0-9]/u.test(sql[i + 1] ?? ""))) {
      let end = i + 1;
      while (end < sql.length && /[0-9.]/u.test(sql[end] ?? "")) end += 1;
      i = end;
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (two === "||" || two === "<=" || two === ">=" || two === "!=" || two === "<>") {
      tokens.push({ t: "punct", v: two });
      i += 2;
      continue;
    }
    if ("().,;=*<>+-/%|&".includes(char)) {
      tokens.push({ t: "punct", v: char });
      i += 1;
      continue;
    }
    return { error: "This statement is not available on the agent's database." };
  }
  return { tokens };
}

function unescapeQuote(value: string, quote: '"'): string {
  return value.replaceAll(`${quote}${quote}`, quote);
}

function plainRow(row: Record<string, unknown>): {
  values: Record<string, string | number | null>;
  cut: boolean;
} {
  const values: Record<string, string | number | null> = {};
  let cut = false;
  for (const [key, value] of Object.entries(row)) {
    const next = cell(value);
    values[key] = next.value;
    if (next.cut) cut = true;
  }
  return { values, cut };
}

function queryRow(row: Record<string, unknown>): {
  values: Record<string, string | number | null>;
} | { error: string } {
  const values: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(row)) {
    const next = queryCell(value);
    if ("error" in next) return next;
    values[key] = next.value;
  }
  return { values };
}

function queryCell(value: unknown): { value: string | number | null } | { error: string } {
  if (value === null || value === undefined) return { value: null };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { error: "The query returned a value this call cannot return." };
    return { value };
  }
  if (typeof value === "bigint") {
    const asNumber = Number(value);
    if (Number.isSafeInteger(asNumber)) return { value: asNumber };
    return { error: "The query returned a value this call cannot return." };
  }
  if (typeof value === "string") {
    if (value.length > QUERY_CELL_LIMIT) return { error: "A value is too long." };
    return { value };
  }
  return { error: "The query returned a value this call cannot return." };
}

function cell(value: unknown): { value: string | number | null; cut: boolean } {
  if (value === null || value === undefined) return { value: null, cut: false };
  if (typeof value === "number") return { value: Number.isFinite(value) ? value : null, cut: false };
  if (typeof value === "bigint") return { value: value.toString(), cut: false };
  if (typeof value === "string") {
    if (value.length <= CELL_LIMIT) return { value, cut: false };
    return { value: `${value.slice(0, CELL_LIMIT)}…`, cut: true };
  }
  if (value instanceof ArrayBuffer) return { value: "[binary]", cut: true };
  const text = String(value);
  if (text.length <= CELL_LIMIT) return { value: text, cut: false };
  return { value: text.slice(0, CELL_LIMIT), cut: true };
}

function safeSchema(sql: StoreSql): string {
  try {
    return readOwnedSchema(sql);
  } catch {
    return "";
  }
}

function clipSchema(schema: string, limit: number): string {
  if (schema.length <= limit) return schema;
  return `${schema.slice(0, limit)}\nThe rest of the schema was left out.`;
}

function fitResult(
  kind: StoreKind,
  rows: Record<string, string | number | null>[],
  truncated: boolean,
  written: number,
  schema: string,
): string {
  let kept = rows;
  let cut = truncated;
  let shownSchema = schema;
  const build = () => {
    const body: Record<string, unknown> = {};
    if (kind !== "schema") body.rows = kept;
    if (cut) body.truncated = true;
    if (kind === "write") body.written = written;
    body.schema = shownSchema;
    return JSON.stringify(body);
  };
  let json = build();
  while (json.length > RESULT_LIMIT && kept.length > 0) {
    kept = kept.slice(0, -1);
    cut = true;
    json = build();
  }
  if (json.length > RESULT_LIMIT) {
    shownSchema = clipSchema(shownSchema, 1_000);
    json = build();
  }
  if (json.length > RESULT_LIMIT) return jsonError("The result is too long.");
  return json;
}

function jsonError(error: string): string {
  return JSON.stringify({ error });
}
