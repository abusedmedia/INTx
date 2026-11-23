import { getAgentByName } from "agents";
import { documentReadCall } from "./agent-documents.ts";
import { agentObjectName } from "./agent-name.ts";
import { storeCall, type AgentSqlValue, type OwnedTable } from "./agent-store";
import { deleteAgentForOwner, getAgentForOwner } from "./agents-db";
import type { TurnRequest, TurnStart } from "./agent-turn";
import type { PlatformAgent } from "./agent";

export async function startAgentTurn(
  env: Env,
  ownerId: string,
  agentId: string,
  request: TurnRequest,
): Promise<TurnStart> {
  const stub = await agentStub(env, ownerId, agentId);
  return stub.beginTurn(request);
}

export async function readAgentStoreSchema(env: Env, ownerId: string, agentId: string): Promise<string | null> {
  try {
    const stub = await agentStub(env, ownerId, agentId);
    return await stub.readStoreSchema();
  } catch {
    return null;
  }
}

/** Null when the agent's private database cannot be read. */
export async function readAgentStoreTables(
  env: Env,
  ownerId: string,
  agentId: string,
): Promise<OwnedTable[] | null> {
  try {
    const stub = await agentStub(env, ownerId, agentId);
    return await stub.readStoreTables();
  } catch {
    return null;
  }
}

/** Null when the call is not for the agent's database. */
export async function runAgentStore(
  env: Env,
  ownerId: string,
  agentId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<string | null> {
  const call = storeCall(name, args);
  if (call === null) return null;
  if ("error" in call) return JSON.stringify({ error: call.error });
  const stub = await agentStub(env, ownerId, agentId);
  return stub.runStore(call.kind, call.statement, call.params);
}

/** Rows from one saved INSERT, UPDATE, or DELETE that uses RETURNING. */
export async function writeAgentStore(
  env: Env,
  ownerId: string,
  agentId: string,
  statement: string,
  params: AgentSqlValue[],
): Promise<{ rows: Record<string, string | number | null>[] } | { error: string }> {
  try {
    const stub = await agentStub(env, ownerId, agentId);
    const text = await stub.returningStore(statement, params);
    return rowsFromStore(text, "The call failed.");
  } catch {
    return { error: "The call failed." };
  }
}

export async function queryAgentStore(
  env: Env,
  ownerId: string,
  agentId: string,
  statement: string,
  params: AgentSqlValue[],
): Promise<{ rows: Record<string, string | number | null>[] } | { error: string }> {
  try {
    const stub = await agentStub(env, ownerId, agentId);
    const text = await stub.queryStore(statement, params);
    return rowsFromStore(text, "The query failed.");
  } catch {
    return { error: "The query failed." };
  }
}

function rowsFromStore(
  text: string,
  failed: string,
): { rows: Record<string, string | number | null>[] } | { error: string } {
  const parsed = JSON.parse(text) as { rows?: unknown; error?: unknown };
  if (typeof parsed.error === "string") return { error: parsed.error };
  if (!Array.isArray(parsed.rows)) return { error: failed };
  return { rows: parsed.rows as Record<string, string | number | null>[] };
}

/** Null when the call is not document_read. */
export async function runAgentDocumentRead(
  env: Env,
  ownerId: string,
  agentId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<string | null> {
  const call = documentReadCall(name, args);
  if (call === null) return null;
  if ("error" in call) return JSON.stringify({ error: call.error });
  const stub = await agentStub(env, ownerId, agentId);
  return stub.readDocumentSlice(call.id, call.offset);
}

export async function ensureAgentChat(env: Env, ownerId: string, agentId: string): Promise<void> {
  const stub = await agentStub(env, ownerId, agentId);
  await stub.ensureChat();
}

export async function clearAgentChat(env: Env, ownerId: string, agentId: string): Promise<boolean> {
  const stub = await agentStub(env, ownerId, agentId);
  return stub.clearChat();
}

export async function agentHasChat(env: Env, ownerId: string, agentId: string, messageId: string): Promise<boolean> {
  try {
    const stub = await agentStub(env, ownerId, agentId);
    return await stub.hasChat(messageId);
  } catch {
    return false;
  }
}

export async function readAgentChatMessage(
  env: Env,
  ownerId: string,
  agentId: string,
  messageId: string,
): Promise<{ role: "user" | "assistant"; content: string } | null> {
  try {
    const stub = await agentStub(env, ownerId, agentId);
    const row = await stub.readChat(messageId);
    if (!row || (row.role !== "user" && row.role !== "assistant")) return null;
    return { role: row.role, content: row.content };
  } catch {
    return null;
  }
}

export async function deleteOwnedAgent(env: Env, ownerId: string, agentId: string): Promise<boolean> {
  const agent = await getAgentForOwner(env, ownerId, agentId);
  if (!agent) return false;
  try {
    const stub = await agentStub(env, ownerId, agentId);
    await stub.discardStore();
  } catch {
    // The agent record is still removed when the object cannot be reached.
  }
  return deleteAgentForOwner(env, ownerId, agentId);
}

export function agentStub(env: Env, ownerId: string, agentId: string) {
  return getAgentByName<Env, PlatformAgent>(env.PLATFORM_AGENT, agentObjectName(ownerId, agentId));
}
