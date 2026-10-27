import {
  chatImportDone,
  ensureChatSchema,
  importChatRows,
  insertChatRows,
  type AgentChatRow,
} from "../agents/agent-chat";
import type { StoreSql } from "../agents/agent-store";

const MAX_CONTENT = 8000;

type LegacyRow = {
  id: string;
  role: string;
  content: string;
  created_at: string;
  steps_json: string | null;
  thought: string | null;
};

/** Copies this agent's D1 messages once. Later messages are written only on the object. */
export async function adoptLegacyChat(env: Env, agentId: string, sql: StoreSql): Promise<void> {
  ensureChatSchema(sql);
  if (chatImportDone(sql)) return;
  const result = await env.DB.prepare(
    `SELECT id, role, content, created_at, steps_json, thought
     FROM chat_messages WHERE agent_id = ? ORDER BY created_at`,
  )
    .bind(agentId)
    .all<LegacyRow>();
  importChatRows(sql, result.results.flatMap(legacyRow));
}

export async function writeChatRow(env: Env, agentId: string, sql: StoreSql, row: AgentChatRow): Promise<void> {
  await adoptLegacyChat(env, agentId, sql);
  insertChatRows(sql, [clipChatRow(row)]);
}

export function clipChatRow(row: AgentChatRow): AgentChatRow {
  return {
    ...row,
    content: row.content.slice(0, MAX_CONTENT),
    stepsJson: row.role === "assistant" ? row.stepsJson : "",
    thought: row.role === "assistant" ? row.thought.slice(0, MAX_CONTENT) : "",
  };
}

function legacyRow(row: LegacyRow): AgentChatRow[] {
  if (row.role !== "user" && row.role !== "assistant") return [];
  if (!row.id) return [];
  return [
    {
      id: row.id,
      role: row.role,
      content: row.content ?? "",
      createdAt: row.created_at,
      stepsJson: row.steps_json ?? "",
      thought: row.thought ?? "",
    },
  ];
}
