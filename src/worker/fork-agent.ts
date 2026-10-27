import { createAgent, deleteAgentForOwner, getAgentAccess, type AgentRow } from "./agents-db";
import { listChatMessages, type ChatMessage } from "./chat";
import { serializeChatSteps } from "./chat-steps";
import { forkAgentName, messagesThrough } from "./fork-chat";
import { readAgentToolSelection, writeAgentToolSelection } from "./tools-db";

const BATCH = 40;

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
    const selection = await readAgentToolSelection(env, agentId);
    if (selection.configured) await writeAgentToolSelection(env, created.id, selection.keys);
    await copyMessages(env, created.id, kept);
  } catch (error) {
    await deleteAgentForOwner(env, userId, created.id).catch(() => false);
    throw error;
  }

  return { agent: created, messages: await listChatMessages(env, created.id) };
}

async function copyMessages(env: Env, agentId: string, messages: ChatMessage[]): Promise<void> {
  for (let start = 0; start < messages.length; start += BATCH) {
    const slice = messages.slice(start, start + BATCH);
    await env.DB.batch(
      slice.map((message) =>
        env.DB.prepare(
          `INSERT INTO chat_messages (id, agent_id, role, content, created_at, steps_json, thought)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          crypto.randomUUID(),
          agentId,
          message.role,
          message.content,
          message.createdAt,
          serializeChatSteps(message.steps),
          message.thought,
        ),
      ),
    );
  }
}
