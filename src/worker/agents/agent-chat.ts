import { cutAtUserMessage } from "../chat/edit-message.ts";
import { clearDocuments, dropDocumentsForMessages, ensureDocumentsSchema } from "./agent-documents.ts";
import type { StoreSql } from "./agent-store";

/** Reserved for the platform. The model cannot see, change, or drop it. */
export const CHAT_TABLE = "cf_intx_chat";

const META_TABLE = "cf_intx_meta";
const IMPORTED_KEY = "chat_imported";
const MAX_CONTENT = 8000;
const MAX_STEPS = 100_000;
const MAX_ID = 200;

/** How many messages the chat opens with. Load older pages grow from this size on the client. */
export const CHAT_PAGE_SIZE = 10;
const CHAT_PAGE_MAX = 100;

export type AgentChatRow = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  stepsJson: string;
  thought: string;
};

export function ensureChatSchema(sql: StoreSql): void {
  sql
    .exec(
      `CREATE TABLE IF NOT EXISTS ${CHAT_TABLE} (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        steps_json TEXT NOT NULL DEFAULT '',
        thought TEXT NOT NULL DEFAULT ''
      )`,
    )
    .toArray();
  sql.exec(`CREATE INDEX IF NOT EXISTS cf_intx_chat_created ON ${CHAT_TABLE} (created_at, id)`).toArray();
  sql
    .exec(
      `CREATE TABLE IF NOT EXISTS ${META_TABLE} (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )`,
    )
    .toArray();
  ensureDocumentsSchema(sql);
}

export function chatImportDone(sql: StoreSql): boolean {
  ensureChatSchema(sql);
  return sql.exec(`SELECT value FROM ${META_TABLE} WHERE key = ?`, IMPORTED_KEY).toArray().length > 0;
}

export function listChatRows(sql: StoreSql): AgentChatRow[] {
  ensureChatSchema(sql);
  return sql
    .exec(
      `SELECT id, role, content, created_at, steps_json, thought
       FROM ${CHAT_TABLE} ORDER BY created_at, id`,
    )
    .toArray()
    .flatMap(readRow);
}

/** Latest page, or the page before a message. hasMore means an older page remains. */
export function listChatPage(
  sql: StoreSql,
  options: { limit: number; beforeId?: string } = { limit: CHAT_PAGE_SIZE },
): { rows: AgentChatRow[]; hasMore: boolean } | { error: string } {
  ensureChatSchema(sql);
  const limit = Math.min(CHAT_PAGE_MAX, Math.max(1, Math.floor(options.limit)));
  let beforeCreatedAt: string | undefined;
  let beforeId: string | undefined;
  if (options.beforeId) {
    const id = options.beforeId.trim();
    if (!id || id.length > MAX_ID) return { error: "Choose a message to continue from." };
    const found = sql.exec(`SELECT id, created_at FROM ${CHAT_TABLE} WHERE id = ?`, id).toArray()[0];
    if (!found || typeof found.id !== "string" || typeof found.created_at !== "string") {
      return { error: "Choose a message to continue from." };
    }
    beforeId = found.id;
    beforeCreatedAt = found.created_at;
  }

  const fetchLimit = limit + 1;
  const raw =
    beforeCreatedAt && beforeId
      ? sql
          .exec(
            `SELECT id, role, content, created_at, steps_json, thought
             FROM ${CHAT_TABLE}
             WHERE created_at < ? OR (created_at = ? AND id < ?)
             ORDER BY created_at DESC, id DESC
             LIMIT ?`,
            beforeCreatedAt,
            beforeCreatedAt,
            beforeId,
            fetchLimit,
          )
          .toArray()
      : sql
          .exec(
            `SELECT id, role, content, created_at, steps_json, thought
             FROM ${CHAT_TABLE}
             ORDER BY created_at DESC, id DESC
             LIMIT ?`,
            fetchLimit,
          )
          .toArray();

  const hasMore = raw.length > limit;
  const rows = (hasMore ? raw.slice(0, limit) : raw).flatMap(readRow).reverse();
  return { rows, hasMore };
}

export function insertChatRows(sql: StoreSql, rows: readonly AgentChatRow[]): void {
  ensureChatSchema(sql);
  for (const row of rows) {
    const stored = normalizeChatRow(row);
    if (!stored) continue;
    sql
      .exec(
        `INSERT INTO ${CHAT_TABLE} (id, role, content, created_at, steps_json, thought)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
        stored.id,
        stored.role,
        stored.content,
        stored.createdAt,
        stored.stepsJson,
        stored.thought,
      )
      .toArray();
  }
}

/** Copies rows once. A later call leaves the table as it is. */
export function importChatRows(sql: StoreSql, rows: readonly AgentChatRow[]): void {
  ensureChatSchema(sql);
  if (chatImportDone(sql)) return;
  insertChatRows(sql, rows);
  markChatImported(sql);
}

export function clearChatRows(sql: StoreSql): void {
  ensureChatSchema(sql);
  markChatImported(sql);
  sql.exec(`DELETE FROM ${CHAT_TABLE}`).toArray();
  clearDocuments(sql);
}

/** Removes the chosen user message and every message after it. */
export function dropChatFrom(sql: StoreSql, messageId: string): { ok: true } | { error: string } {
  const cut = cutAtUserMessage(listChatRows(sql), messageId);
  if ("error" in cut) return cut;
  markChatImported(sql);
  dropDocumentsForMessages(
    sql,
    cut.from.map((row) => row.id),
  );
  for (const row of cut.from) {
    sql.exec(`DELETE FROM ${CHAT_TABLE} WHERE id = ?`, row.id).toArray();
  }
  return { ok: true };
}

export function chatHasId(sql: StoreSql, id: string): boolean {
  ensureChatSchema(sql);
  if (!id) return false;
  return sql.exec(`SELECT 1 AS found FROM ${CHAT_TABLE} WHERE id = ? LIMIT 1`, id).toArray().length > 0;
}

export function readChatRow(sql: StoreSql, id: string): AgentChatRow | null {
  ensureChatSchema(sql);
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > MAX_ID) return null;
  const row = sql
    .exec(
      `SELECT id, role, content, created_at, steps_json, thought FROM ${CHAT_TABLE} WHERE id = ? LIMIT 1`,
      trimmed,
    )
    .toArray()[0];
  if (!row) return null;
  return readRow(row)[0] ?? null;
}

/** Marks the legacy D1 copy done without reading it. A personal chat starts empty. */
export function skipLegacyChatImport(sql: StoreSql): void {
  ensureChatSchema(sql);
  markChatImported(sql);
}

function markChatImported(sql: StoreSql): void {
  sql
    .exec(
      `INSERT INTO ${META_TABLE} (key, value) VALUES (?, '1')
       ON CONFLICT(key) DO UPDATE SET value = '1'`,
      IMPORTED_KEY,
    )
    .toArray();
}

function normalizeChatRow(row: AgentChatRow): AgentChatRow | null {
  if (!row || (row.role !== "user" && row.role !== "assistant")) return null;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  if (!id || id.length > MAX_ID) return null;
  const createdAt =
    typeof row.createdAt === "string" && row.createdAt.trim()
      ? row.createdAt.slice(0, 40)
      : new Date().toISOString();
  return {
    id,
    role: row.role,
    content: typeof row.content === "string" ? row.content.slice(0, MAX_CONTENT) : "",
    createdAt,
    stepsJson: typeof row.stepsJson === "string" && row.stepsJson.length <= MAX_STEPS ? row.stepsJson : "",
    thought: typeof row.thought === "string" ? row.thought.slice(0, MAX_CONTENT) : "",
  };
}

function readRow(row: Record<string, unknown>): AgentChatRow[] {
  const role = row.role === "user" || row.role === "assistant" ? row.role : null;
  if (!role || typeof row.id !== "string") return [];
  return [
    {
      id: row.id,
      role,
      content: typeof row.content === "string" ? row.content : "",
      createdAt: typeof row.created_at === "string" ? row.created_at : "",
      stepsJson: typeof row.steps_json === "string" ? row.steps_json : "",
      thought: typeof row.thought === "string" ? row.thought : "",
    },
  ];
}
