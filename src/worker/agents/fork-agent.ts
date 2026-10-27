import { createAgent, getAgentAccess, type AgentRow } from "./agents-db";
import { deleteOwnedAgent, ensureAgentChat } from "./agent-stub";
import { insertChatMessages, listChatMessages, type ChatMessage } from "../chat/chat";
import { forkAgentName, messagesThrough } from "./fork-chat";
import { readAgentToolSelection, writeAgentToolSelection } from "../tools/tools-db";

export type ForkedAgent =
  | { agent: AgentRow; messages: ChatMessage[] }
  | { error: string; status: 400 | 404 };

/** A new agent owned by the person who forked. Triggers stay on the original. */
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
    source.response_schema,
  );

  try {
    await ensureAgentChat(env, userId, created.id);
    const selection = await readAgentToolSelection(env, agentId);
    if (selection.configured) await writeAgentToolSelection(env, created.id, selection.keys);
    await insertChatMessages(env, created.id, kept);
  } catch (error) {
    await deleteOwnedAgent(env, userId, created.id).catch(() => false);
    throw error;
  }

  return { agent: created, messages: await listChatMessages(env, created.id) };
}
