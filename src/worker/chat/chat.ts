import type { AgentChatRow } from "../agents/agent-chat";
import { CHAT_PAGE_SIZE } from "../agents/agent-chat";
import { agentStub, clearAgentChat, startAgentTurn } from "../agents/agent-stub";
import { getAgentAccess, getAgentById } from "../agents/agents-db";
import { parseChatSteps, serializeChatSteps, type ChatStep } from "./chat-steps";
import { clipChatRow } from "./chat-store";
import { agentIsRunning, finishRun, readRunningRunId } from "../activities/runs-db";

export type { ChatStep };
export { CHAT_PAGE_SIZE };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  steps: ChatStep[];
  thought: string;
};

export type ChatMessagePage = {
  messages: ChatMessage[];
  hasMore: boolean;
};

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;

export async function listChatMessages(env: Env, agentId: string): Promise<ChatMessage[]> {
  const agent = await getAgentById(env, agentId);
  if (!agent) return [];
  const stub = await agentStub(env, agent.owner_id, agentId);
  const rows = await stub.listChat();
  return rows.map(messageFromRow);
}

export async function listChatMessagePage(
  env: Env,
  agentId: string,
  options: { limit?: number; beforeId?: string } = {},
): Promise<ChatMessagePage | { error: string }> {
  const agent = await getAgentById(env, agentId);
  if (!agent) return { messages: [], hasMore: false };
  const stub = await agentStub(env, agent.owner_id, agentId);
  const page = await stub.listChatPage({
    limit: options.limit ?? CHAT_PAGE_SIZE,
    ...(options.beforeId ? { beforeId: options.beforeId } : {}),
  });
  if ("error" in page) return page;
  return { messages: page.rows.map(messageFromRow), hasMore: page.hasMore };
}

export async function insertChatMessages(env: Env, agentId: string, messages: ChatMessage[]): Promise<void> {
  const agent = await getAgentById(env, agentId);
  if (!agent) throw new Error("Agent not found.");
  const stub = await agentStub(env, agent.owner_id, agentId);
  const rows = messages.map((message) =>
    clipChatRow({
      id: crypto.randomUUID(),
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
      stepsJson: serializeChatSteps(message.steps),
      thought: message.thought,
    }),
  );
  for (let start = 0; start < rows.length; start += 40) {
    await stub.writeChat(rows.slice(start, start + 40));
  }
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
  const stored = clipChatRow({
    id,
    role,
    content,
    createdAt: new Date().toISOString(),
    stepsJson: serializeChatSteps(role === "assistant" ? steps : []),
    thought,
  });
  const agent = await getAgentById(env, agentId);
  if (!agent) throw new Error("Agent not found.");
  const stub = await agentStub(env, agent.owner_id, agentId);
  await stub.appendChat(stored);
  return messageFromRow(stored);
}

export async function acceptChatTurn(
  env: Env,
  userId: string,
  agentId: string,
  userText: string,
  editMessageId?: string,
): Promise<(ChatMessagePage & { running: true }) | { error: string; status: 400 | 404 | 409 }> {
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
    chatUserId: userId,
    ...(editMessageId ? { replaceMessageId: editMessageId } : {}),
  });
  if (!started.started) {
    const status = started.reason === "This agent is already running." ? 409 : 400;
    return { error: started.reason ?? "The message could not be sent.", status };
  }
  const page = await listChatMessagePage(env, agentId);
  if ("error" in page) return { error: page.error, status: 400 };
  return { ...page, running: true };
}

export async function clearChatMessages(
  env: Env,
  userId: string,
  agentId: string,
): Promise<ChatMessagePage | { error: string; status: 404 | 409 }> {
  const access = await getAgentAccess(env, userId, agentId);
  if (!access) return { error: "Agent not found.", status: 404 };
  if (await agentIsRunning(env, agentId)) {
    return { error: "This agent is already running.", status: 409 };
  }
  const cleared = await clearAgentChat(env, access.ownerId, agentId);
  if (!cleared) return { error: "This agent is already running.", status: 409 };
  return { messages: [], hasMore: false };
}

/** Ends the run that is blocking this chat. The message stays, and the reply is not saved. */
export async function stopChatTurn(
  env: Env,
  userId: string,
  agentId: string,
): Promise<ChatMessagePage | { error: string; status: 404 }> {
  const access = await getAgentAccess(env, userId, agentId);
  if (!access) return { error: "Agent not found.", status: 404 };
  const runId = await readRunningRunId(env, agentId);
  if (runId) {
    await finishRun(env, runId, "error", "Stopped.", "");
    try {
      const instance = await env.AGENT_TURN.get(runId);
      await instance.terminate();
    } catch {
      // The workflow already finished, or it has not started.
    }
    try {
      const stub = await agentStub(env, access.ownerId, agentId);
      await stub.markRunFinished(runId);
    } catch {
      // The next turn clears a finished run id.
    }
  }
  const page = await listChatMessagePage(env, agentId);
  if ("error" in page) return { error: page.error, status: 404 };
  return page;
}

function messageFromRow(row: AgentChatRow): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.createdAt,
    steps: parseChatSteps(row.stepsJson),
    thought: row.thought,
  };
}
