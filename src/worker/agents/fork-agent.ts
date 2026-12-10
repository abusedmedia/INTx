import { createAgent, getAgentAccess, type AgentRow } from "./agents-db";
import { interactionUserId } from "./agent-sharing.ts";
import { agentStub, deleteOwnedAgent, ensureAgentChat } from "./agent-stub";
import { insertChatMessages, listChatMessagePage, listChatMessages, type ChatMessage } from "../chat/chat";
import { forkAgentName, messagesThrough } from "./fork-chat";
import { toolAgentClosed } from "../../tools/select.ts";
import {
  listAgentAgentDbGrantCalleeIds,
  readAgentAgentDbCalls,
  writeAgentAgentDbCalls,
} from "./agent-db-call-grants.ts";
import {
  readAgentAgentSelection,
  readAgentToolSelection,
  writeAgentAgentSelection,
  writeAgentToolSelection,
} from "../tools/tools-db";
import { readAgentToolPresets, writeAgentToolPresets } from "../tools/tool-preset-grants.ts";

export type ForkedAgent =
  | { agent: AgentRow; messages: ChatMessage[]; hasMore: boolean }
  | { error: string; status: 400 | 404 };

/** A new agent owned by the person who forked. Triggers and the database calls stay on the original. */
export async function forkAgentChat(
  env: Env,
  userId: string,
  agentId: string,
  messageId: string,
): Promise<ForkedAgent> {
  const access = await getAgentAccess(env, userId, agentId);
  if (!access) return { error: "Agent not found.", status: 404 };

  const kept = messagesThrough(await listChatMessages(env, agentId, userId), messageId);
  if (!kept) return { error: "Choose a message to fork.", status: 400 };

  const source = access.agent;
  const created = await createAgent(
    env,
    userId,
    forkAgentName(source.name),
    source.instructions,
    source.provider,
    source.model,
  );

  try {
    await ensureAgentChat(env, userId, created.id);
    const selection = await readAgentToolSelection(env, agentId);
    if (selection.configured) {
      await writeAgentToolSelection(
        env,
        created.id,
        selection.keys.filter((key) => !toolAgentClosed(key)),
      );
      const presets = await readAgentToolPresets(env, agentId);
      await writeAgentToolPresets(
        env,
        created.id,
        [...presets.entries()]
          .filter(([key]) => !toolAgentClosed(key))
          .map(([key, names]) => ({ key, presets: names })),
      );
    }
    const agents = await readAgentAgentSelection(env, agentId);
    if (agents.configured) {
      const plainIds = agents.ids.filter((id) => id !== created.id);
      await writeAgentAgentSelection(env, created.id, plainIds);
      const dbCalleeIds = (await listAgentAgentDbGrantCalleeIds(env, agentId)).filter((id) => id !== created.id);
      const grantIds = [...new Set([...plainIds, ...dbCalleeIds])];
      const granted = await readAgentAgentDbCalls(env, agentId, grantIds);
      await writeAgentAgentDbCalls(
        env,
        created.id,
        grantIds.map((calleeId) => ({
          calleeId,
          calls: granted.get(calleeId) ?? [],
        })),
      );
    }
    await insertChatMessages(env, created.id, kept);
    const sourceUserId = interactionUserId(access.agent.sharing, access.ownerId, userId);
    const sourceStub = await agentStub(env, access.ownerId, agentId, sourceUserId);
    const documents = await sourceStub.listDocuments(kept.map((message) => message.id));
    if (documents.length > 0) {
      const destStub = await agentStub(env, userId, created.id);
      await destStub.writeDocuments(documents);
    }
  } catch (error) {
    await deleteOwnedAgent(env, userId, created.id).catch(() => false);
    throw error;
  }

  const page = await listChatMessagePage(env, created.id);
  if ("error" in page) return { error: page.error, status: 400 };
  return { agent: created, messages: page.messages, hasMore: page.hasMore };
}
