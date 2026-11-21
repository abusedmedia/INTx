import type { StoreSql } from "./agent-store";

/** Reserved for the platform. The model cannot see, change, or drop it. */
export const DOCUMENTS_TABLE = "cf_intx_documents";

export const MAX_DOCUMENTS_PER_MESSAGE = 5;
export const MAX_DOCUMENT_CHARS = 200_000;
export const MAX_DOCUMENT_TITLE = 80;
export const MAX_DOCUMENT_READ = 8_000;
export const DOCUMENT_READ = "document_read";

const MAX_ID = 200;

export type ChatDocumentMeta = {
  id: string;
  title: string;
  characters: number;
};

export type AgentDocumentRow = ChatDocumentMeta & {
  messageId: string;
  body: string;
  createdAt: string;
};

export type DocumentDraft = {
  title: string;
  body: string;
};

export const DOCUMENT_READ_TOOL: AiTextGenerationToolLegacyInput = {
  name: DOCUMENT_READ,
  description:
    "Read a slice of a document attached to a chat message. Pass the document id and a character offset. Returns at most 8000 characters from that offset, plus how many characters remain.",
  parameters: {
    type: "object",
    properties: {
      id: { type: "string", description: "The document id from the attached documents list." },
      offset: {
        type: "number",
        description: "Character offset to start from. Use 0 for the beginning.",
      },
    },
    required: ["id"],
  },
};

export const DOCUMENT_READ_LABEL = "Read document";

export function ensureDocumentsSchema(sql: StoreSql): void {
  sql
    .exec(
      `CREATE TABLE IF NOT EXISTS ${DOCUMENTS_TABLE} (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        characters INTEGER NOT NULL,
        created_at TEXT NOT NULL
      )`,
    )
    .toArray();
  sql
    .exec(
      `CREATE INDEX IF NOT EXISTS cf_intx_documents_message ON ${DOCUMENTS_TABLE} (message_id, created_at, id)`,
    )
    .toArray();
}

export function documentTitleFromBody(body: string): string {
  const first = body.split(/\r?\n/, 1)[0]?.trim() ?? "";
  const title = first.replace(/\s+/g, " ").trim();
  if (!title) return "Pasted text";
  if (title.length <= MAX_DOCUMENT_TITLE) return title;
  return `${title.slice(0, MAX_DOCUMENT_TITLE - 1).trimEnd()}…`;
}

export function documentTitleFromFileName(name: string): string {
  const base = name.replace(/^.*[/\\]/, "").trim() || "Attached file";
  if (base.length <= MAX_DOCUMENT_TITLE) return base;
  return `${base.slice(0, MAX_DOCUMENT_TITLE - 1).trimEnd()}…`;
}

/** Validates drafts from a chat send. Empty bodies are refused. */
export function parseDocumentDrafts(
  value: unknown,
): { documents: DocumentDraft[] } | { error: string } {
  if (value === undefined || value === null) return { documents: [] };
  if (!Array.isArray(value)) return { error: "Attach documents as a list." };
  if (value.length > MAX_DOCUMENTS_PER_MESSAGE) {
    return { error: `Attach at most ${MAX_DOCUMENTS_PER_MESSAGE} documents.` };
  }
  const documents: DocumentDraft[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return { error: "Each document needs a title and body." };
    const row = item as { title?: unknown; body?: unknown };
    const body = typeof row.body === "string" ? row.body : "";
    if (body.length < 1) return { error: "A document was empty." };
    if (body.length > MAX_DOCUMENT_CHARS) {
      return { error: `Keep each document within ${MAX_DOCUMENT_CHARS} characters.` };
    }
    const title =
      typeof row.title === "string" && row.title.trim()
        ? row.title.trim().slice(0, MAX_DOCUMENT_TITLE)
        : documentTitleFromBody(body);
    documents.push({ title, body });
  }
  return { documents };
}

export function insertDocuments(
  sql: StoreSql,
  messageId: string,
  drafts: readonly DocumentDraft[],
  createdAt = new Date().toISOString(),
): ChatDocumentMeta[] {
  ensureDocumentsSchema(sql);
  const id = messageId.trim();
  if (!id || id.length > MAX_ID || drafts.length === 0) return [];
  const metas: ChatDocumentMeta[] = [];
  for (const draft of drafts) {
    const documentId = crypto.randomUUID();
    const characters = draft.body.length;
    sql
      .exec(
        `INSERT INTO ${DOCUMENTS_TABLE} (id, message_id, title, body, characters, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        documentId,
        id,
        draft.title.slice(0, MAX_DOCUMENT_TITLE),
        draft.body,
        characters,
        createdAt.slice(0, 40),
      )
      .toArray();
    metas.push({ id: documentId, title: draft.title.slice(0, MAX_DOCUMENT_TITLE), characters });
  }
  return metas;
}

export function writeDocumentRows(sql: StoreSql, rows: readonly AgentDocumentRow[]): void {
  ensureDocumentsSchema(sql);
  for (const row of rows) {
    const id = row.id.trim();
    const messageId = row.messageId.trim();
    if (!id || id.length > MAX_ID || !messageId || messageId.length > MAX_ID) continue;
    if (!row.body) continue;
    sql
      .exec(
        `INSERT INTO ${DOCUMENTS_TABLE} (id, message_id, title, body, characters, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
        id,
        messageId,
        row.title.slice(0, MAX_DOCUMENT_TITLE),
        row.body.slice(0, MAX_DOCUMENT_CHARS),
        Math.min(row.characters, row.body.length),
        (row.createdAt || new Date().toISOString()).slice(0, 40),
      )
      .toArray();
  }
}

export function listDocumentMetaForMessages(
  sql: StoreSql,
  messageIds: readonly string[],
): Map<string, ChatDocumentMeta[]> {
  ensureDocumentsSchema(sql);
  const grouped = new Map<string, ChatDocumentMeta[]>();
  const ids = [...new Set(messageIds.map((id) => id.trim()).filter((id) => id && id.length <= MAX_ID))];
  if (ids.length === 0) return grouped;
  for (const messageId of ids) {
    const rows = sql
      .exec(
        `SELECT id, title, characters FROM ${DOCUMENTS_TABLE}
         WHERE message_id = ?
         ORDER BY created_at, id`,
        messageId,
      )
      .toArray();
    const metas: ChatDocumentMeta[] = [];
    for (const row of rows) {
      if (typeof row.id !== "string" || typeof row.title !== "string") continue;
      const characters = typeof row.characters === "number" ? row.characters : Number(row.characters);
      if (!Number.isFinite(characters)) continue;
      metas.push({ id: row.id, title: row.title, characters });
    }
    if (metas.length > 0) grouped.set(messageId, metas);
  }
  return grouped;
}

export function listDocumentsForMessages(
  sql: StoreSql,
  messageIds: readonly string[],
): AgentDocumentRow[] {
  ensureDocumentsSchema(sql);
  const rows: AgentDocumentRow[] = [];
  const ids = [...new Set(messageIds.map((id) => id.trim()).filter((id) => id && id.length <= MAX_ID))];
  for (const messageId of ids) {
    const found = sql
      .exec(
        `SELECT id, message_id, title, body, characters, created_at FROM ${DOCUMENTS_TABLE}
         WHERE message_id = ?
         ORDER BY created_at, id`,
        messageId,
      )
      .toArray();
    for (const row of found) {
      const parsed = readDocumentRow(row);
      if (parsed) rows.push(parsed);
    }
  }
  return rows;
}

export function readDocumentBody(sql: StoreSql, documentId: string): AgentDocumentRow | null {
  ensureDocumentsSchema(sql);
  const id = documentId.trim();
  if (!id || id.length > MAX_ID) return null;
  const row = sql
    .exec(
      `SELECT id, message_id, title, body, characters, created_at FROM ${DOCUMENTS_TABLE} WHERE id = ?`,
      id,
    )
    .toArray()[0];
  return row ? readDocumentRow(row) : null;
}

export function readDocumentSlice(
  sql: StoreSql,
  documentId: string,
  offset: number,
): string {
  const row = readDocumentBody(sql, documentId);
  if (!row) return JSON.stringify({ error: "Document not found." });
  const start = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  if (start >= row.body.length) {
    return JSON.stringify({
      id: row.id,
      title: row.title,
      offset: start,
      characters: row.characters,
      text: "",
      remaining: 0,
    });
  }
  const text = row.body.slice(start, start + MAX_DOCUMENT_READ);
  const remaining = Math.max(0, row.body.length - (start + text.length));
  return JSON.stringify({
    id: row.id,
    title: row.title,
    offset: start,
    characters: row.characters,
    text,
    remaining,
  });
}

export function documentReadCall(
  name: string,
  args: Record<string, unknown>,
): { id: string; offset: number } | { error: string } | null {
  if (name !== DOCUMENT_READ) return null;
  if (typeof args.id !== "string" || !args.id.trim()) return { error: "Choose a document to read." };
  const id = args.id.trim();
  if (id.length > MAX_ID) return { error: "Choose a document to read." };
  let offset = 0;
  if (args.offset !== undefined && args.offset !== null) {
    if (typeof args.offset !== "number" || !Number.isFinite(args.offset) || args.offset < 0) {
      return { error: "Use a non-negative offset." };
    }
    offset = Math.floor(args.offset);
  }
  return { id, offset };
}

export function dropDocumentsForMessages(sql: StoreSql, messageIds: readonly string[]): void {
  ensureDocumentsSchema(sql);
  for (const messageId of messageIds) {
    const id = messageId.trim();
    if (!id || id.length > MAX_ID) continue;
    sql.exec(`DELETE FROM ${DOCUMENTS_TABLE} WHERE message_id = ?`, id).toArray();
  }
}

export function clearDocuments(sql: StoreSql): void {
  ensureDocumentsSchema(sql);
  sql.exec(`DELETE FROM ${DOCUMENTS_TABLE}`).toArray();
}

export function formatAttachedDocuments(documents: readonly ChatDocumentMeta[]): string {
  if (documents.length === 0) return "";
  const lines = documents.map(
    (document) =>
      `- "${document.title}" (id: ${document.id}, ${document.characters} characters)`,
  );
  return [
    "Attached documents. Call document_read with the id and an offset to read a slice.",
    ...lines,
  ].join("\n");
}

const MAX_MODEL_CONTENT = 8000;

/** Short note plus document names for the model. The body stays out of history. */
export function modelMessageContent(content: string, documents: readonly ChatDocumentMeta[] = []): string {
  const listing = formatAttachedDocuments(documents);
  if (!listing) return content;
  const note = content.trim();
  if (!note) return listing;
  const budget = Math.max(0, MAX_MODEL_CONTENT - listing.length - 2);
  return `${content.slice(0, budget)}\n\n${listing}`;
}

function readDocumentRow(row: Record<string, unknown>): AgentDocumentRow | null {
  if (typeof row.id !== "string" || typeof row.message_id !== "string") return null;
  if (typeof row.title !== "string" || typeof row.body !== "string") return null;
  const characters = typeof row.characters === "number" ? row.characters : Number(row.characters);
  if (!Number.isFinite(characters)) return null;
  return {
    id: row.id,
    messageId: row.message_id,
    title: row.title,
    body: row.body,
    characters,
    createdAt: typeof row.created_at === "string" ? row.created_at : "",
  };
}
