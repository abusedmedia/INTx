import { getAgentByName } from "agents";
import { documentReadCall } from "./agent-documents.ts";
import { agentObjectName } from "./agent-name";
import { storeCall } from "./agent-store";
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
