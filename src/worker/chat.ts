import { startAgentTurn } from "./agent-stub";
import { getAgentAccess } from "./agents-db";
import { parseChatSteps, serializeChatSteps, type ChatStep } from "./chat-steps";
import { agentIsRunning } from "./runs-db";

export type { ChatStep };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  steps: ChatStep[];
  thought: string;
};

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;

export async function listChatMessages(env: Env, agentId: string): Promise<ChatMessage[]> {
  const result = await env.DB.prepare(
    `SELECT id, role, content, created_at, steps_json, thought
     FROM chat_messages WHERE agent_id = ? ORDER BY created_at`,
  )
    .bind(agentId)
    .all<{
      id: string;
      role: "user" | "assistant";
      content: string;
      created_at: string;
      steps_json: string;
      thought: string;
    }>();
  return result.results.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
    steps: parseChatSteps(row.steps_json),
    thought: row.thought ?? "",
  }));
}

export function modelMessages(messages: ChatMessage[]): { role: "user" | "assistant"; content: string }[] {
  return messages.slice(-MAX_HISTORY).map((message) => ({
    role: message.role,
    content: message.content.slice(0, MAX_CONTENT),
  }));
}

export async function appendChatMessage(
  env: Env,
  agentId: string,
  role: "user" | "assistant",
  content: string,
  steps: ChatStep[] = [],
  thought = "",
  id: string = crypto.randomUUID(),
): Promise<ChatMessage> {
  const createdAt = new Date().toISOString();
  const stored = role === "assistant" ? steps : [];
  const storedThought = role === "assistant" ? thought.slice(0, MAX_CONTENT) : "";
  const storedContent = content.slice(0, MAX_CONTENT);
  await env.DB.prepare(
    `INSERT INTO chat_messages (id, agent_id, role, content, created_at, steps_json, thought)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  )
    .bind(id, agentId, role, storedContent, createdAt, serializeChatSteps(stored), storedThought)
    .run();
  return { id, role, content: storedContent, createdAt, steps: stored, thought: storedThought };
}

export async function acceptChatTurn(
  env: Env,
  userId: string,
  agentId: string,
  userText: string,
): Promise<{ messages: ChatMessage[]; running: true } | { error: string; status: 400 | 404 | 409 }> {
  const trimmed = userText.trim();
  if (trimmed.length < 1 || trimmed.length > 4000) {
    return { error: "Write a message of 4000 characters or fewer.", status: 400 };
  }

  const access = await getAgentAccess(env, userId, agentId);
  if (!access) return { error: "Agent not found.", status: 404 };

  const started = await startAgentTurn(env, access.ownerId, agentId, {
    trigger: "chat",
    input: trimmed,
    visited: [],
    skillUserId: userId,
  });
  if (!started.started) {
    const status = started.reason === "This agent is already running." ? 409 : 400;
    return { error: started.reason ?? "The message could not be sent.", status };
  }
  return { messages: await listChatMessages(env, agentId), running: true };
}

export async function clearChatMessages(
  env: Env,
  userId: string,
  agentId: string,
): Promise<{ messages: ChatMessage[] } | { error: string; status: 404 | 409 }> {
  const access = await getAgentAccess(env, userId, agentId);
  if (!access) return { error: "Agent not found.", status: 404 };
  if (await agentIsRunning(env, agentId)) {
    return { error: "This agent is already running.", status: 409 };
  }

  const deleted = await env.DB.prepare(
    `DELETE FROM chat_messages
     WHERE agent_id = ?
       AND NOT EXISTS (
         SELECT 1 FROM runs WHERE agent_id = ? AND status = 'running'
       )`,
  )
    .bind(agentId, agentId)
    .run();
  const messages = await listChatMessages(env, agentId);
  if (messages.length > 0 && (deleted.meta.changes ?? 0) === 0 && (await agentIsRunning(env, agentId))) {
    return { error: "This agent is already running.", status: 409 };
  }
  return { messages };
}
