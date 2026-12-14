import { agentRepoName, personAgentRepoName } from "../../tools/artifacts/paths.ts";
import { deleteArtifactsRepo, deleteArtifactsRepos } from "../../tools/artifacts/provision.ts";
import { getAgentByName } from "agents";
import { documentReadCall } from "./agent-documents.ts";
import { agentObjectName } from "./agent-name.ts";
import { interactionUserId } from "./agent-sharing.ts";
import { storeCall, type AgentSqlValue, type OwnedTable } from "./agent-store";
import {
  deleteAgentForOwner,
  deleteAgentStoresForUser,
  getAgentById,
  getAgentForOwner,
  listAgentStoresForUser,
  listAgentStoreUsers,
  rememberAgentStore,
} from "./agents-db";
import type { TurnRequest, TurnStart } from "./agent-turn";
import type { PlatformAgent } from "./agent";

export async function startAgentTurn(
  env: Env,
  ownerId: string,
  agentId: string,
  request: TurnRequest,
): Promise<TurnStart> {
  const agent = await getAgentById(env, agentId);
  const named = (request.chatUserId || request.launcherUserId || "").trim();
  const person = request.trigger === "schedule" || request.trigger === "api" ? "" : named;
  const userId = interactionUserId(agent?.sharing ?? "shared", ownerId, person);
  const stub =
    userId === ownerId
      ? await agentStub(env, ownerId, agentId)
      : await openAgentStore(env, ownerId, agentId, userId);
  return stub.beginTurn(request);
}

export async function readAgentStoreSchema(
  env: Env,
  ownerId: string,
  agentId: string,
  storeUserId = ownerId,
): Promise<string | null> {
  try {
    const stub = await storeHandle(env, ownerId, agentId, storeUserId);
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
  storeUserId = ownerId,
): Promise<OwnedTable[] | null> {
  try {
    const stub = await storeHandle(env, ownerId, agentId, storeUserId);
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
  storeUserId = ownerId,
): Promise<string | null> {
  const call = storeCall(name, args);
  if (call === null) return null;
  if ("error" in call) return JSON.stringify({ error: call.error });
  const stub = await storeHandle(env, ownerId, agentId, storeUserId);
  return stub.runStore(call.kind, call.statement, call.params);
}

/** Rows from one saved INSERT, UPDATE, or DELETE that uses RETURNING. */
export async function writeAgentStore(
  env: Env,
  ownerId: string,
  agentId: string,
  statement: string,
  params: AgentSqlValue[],
  storeUserId = ownerId,
): Promise<{ rows: Record<string, string | number | null>[] } | { error: string }> {
  try {
    const stub = await storeHandle(env, ownerId, agentId, storeUserId);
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
  storeUserId = ownerId,
): Promise<{ rows: Record<string, string | number | null>[] } | { error: string }> {
  try {
    const stub = await storeHandle(env, ownerId, agentId, storeUserId);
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
  storeUserId = ownerId,
): Promise<string | null> {
  const call = documentReadCall(name, args);
  if (call === null) return null;
  if ("error" in call) return JSON.stringify({ error: call.error });
  const stub = await agentStub(env, ownerId, agentId, storeUserId);
  return stub.readDocumentSlice(call.id, call.offset);
}

export async function ensureAgentChat(env: Env, ownerId: string, agentId: string): Promise<void> {
  const stub = await agentStub(env, ownerId, agentId);
  await stub.ensureChat();
}

export async function clearAgentChat(
  env: Env,
  ownerId: string,
  agentId: string,
  storeUserId = ownerId,
): Promise<boolean> {
  const stub = await agentStub(env, ownerId, agentId, storeUserId);
  return stub.clearChat();
}

export async function agentHasChat(
  env: Env,
  ownerId: string,
  agentId: string,
  messageId: string,
  storeUserId = ownerId,
): Promise<boolean> {
  try {
    const stub = await agentStub(env, ownerId, agentId, storeUserId);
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
  const people = await listAgentStoreUsers(env, agentId).catch(() => [] as string[]);
  for (const userId of people) {
    try {
      const stub = await agentStub(env, ownerId, agentId, userId);
      await stub.discardStore();
    } catch {
      // The agent record is still removed when an object cannot be reached.
    }
  }
  try {
    const stub = await agentStub(env, ownerId, agentId);
    await stub.discardStore();
  } catch {
    // The agent record is still removed when the object cannot be reached.
  }
  const removed = await deleteAgentForOwner(env, ownerId, agentId);
  const base = agentRepoName(agentId);
  if (!("error" in base)) await deleteArtifactsRepos(env, base.name);
  return removed;
}

/** Removes personal chats this person has on agents they do not own. */
export async function discardUserAgentStores(env: Env, userId: string): Promise<void> {
  const stores = await listAgentStoresForUser(env, userId).catch(() => []);
  for (const store of stores) {
    if (store.ownerId === userId) continue;
    try {
      const stub = await agentStub(env, store.ownerId, store.agentId, userId);
      await stub.discardStore();
    } catch {
      // The account is still removed when an object cannot be reached.
    }
    const person = personAgentRepoName(store.agentId, userId);
    if (!("error" in person)) await deleteArtifactsRepo(env, person.name);
  }
  await deleteAgentStoresForUser(env, userId);
}

/** Creates missing custom tables on the owner's database. Does not copy rows or clear the chat. */
export async function promoteAgentSchema(
  env: Env,
  ownerId: string,
  agentId: string,
  statements: readonly string[],
): Promise<{ created: string[]; mismatched: string[] } | { error: string }> {
  if (statements.length === 0) return { created: [], mismatched: [] };
  try {
    const stub = await agentStub(env, ownerId, agentId);
    return await stub.promoteOwnedSchema([...statements]);
  } catch {
    return { error: "The private database could not be updated." };
  }
}

export function agentStub(env: Env, ownerId: string, agentId: string, userId = ownerId) {
  return getAgentByName<Env, PlatformAgent>(env.PLATFORM_AGENT, agentObjectName(ownerId, agentId, userId));
}

/** Opens another person's store and creates any tables the owner has added. */
export async function openAgentStore(env: Env, ownerId: string, agentId: string, userId: string) {
  const stub = await agentStub(env, ownerId, agentId, userId);
  if (!userId || userId === ownerId) return stub;
  await rememberAgentStore(env, agentId, userId);
  try {
    const creates = await (await agentStub(env, ownerId, agentId)).readStoreCreates();
    if (creates.length > 0) await stub.applyMissingSchema(creates);
  } catch {
    // The person's database still opens when the owner's cannot be read.
  }
  return stub;
}

async function storeHandle(env: Env, ownerId: string, agentId: string, storeUserId: string) {
  if (storeUserId && storeUserId !== ownerId) return openAgentStore(env, ownerId, agentId, storeUserId);
  return agentStub(env, ownerId, agentId);
}
