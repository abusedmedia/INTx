import { createAgent, getAgentAccess, type AgentRow } from "./agents-db";
import { agentStub, deleteOwnedAgent, ensureAgentChat } from "./agent-stub";
import { insertChatMessages, listChatMessagePage, listChatMessages, type ChatMessage } from "../chat/chat";
import { forkAgentName, messagesThrough } from "./fork-chat";
import { toolAgentClosed } from "../../tools/select.ts";
import {
  readAgentAgentSelection,
  readAgentToolSelection,
  writeAgentAgentSelection,
  writeAgentToolSelection,
} from "../tools/tools-db";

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

  const kept = messagesThrough(await listChatMessages(env, agentId), messageId);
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
    }
    const agents = await readAgentAgentSelection(env, agentId);
    if (agents.configured) {
      await writeAgentAgentSelection(
        env,
        created.id,
        agents.ids.filter((id) => id !== created.id),
      );
    }
    await insertChatMessages(env, created.id, kept);
    const sourceStub = await agentStub(env, access.ownerId, agentId);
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
