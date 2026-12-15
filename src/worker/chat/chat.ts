import type { AgentChatRow } from "../agents/agent-chat";
import { CHAT_PAGE_SIZE } from "../agents/agent-chat";
import {
  modelMessageContent,
  parseDocumentDrafts,
  type ChatDocumentMeta,
  type DocumentDraft,
} from "../agents/agent-documents.ts";
import { agentStub, clearAgentChat, startAgentTurn } from "../agents/agent-stub";
import { interactionUserId, runMatchesStore } from "../agents/agent-sharing.ts";
import { getAgentAccess, getAgentById, type AgentRow } from "../agents/agents-db";
import { parseChatSteps, serializeChatSteps, type ChatStep } from "./chat-steps";
import { clipChatRow } from "./chat-store";
import { closeOpenRun, listOpenRuns, readQueuePosition } from "../activities/runs-db";
import { cancelTurnSeat } from "../agents/turn-dispatch";
import { turnStartFailure } from "../agents/turn-start";

export type { ChatStep, ChatDocumentMeta };
export { CHAT_PAGE_SIZE };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  steps: ChatStep[];
  thought: string;
  documents?: ChatDocumentMeta[];
};

export type ChatMessagePage = {
  messages: ChatMessage[];
  hasMore: boolean;
};

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;
const MAX_MESSAGE = 4000;

export async function listChatMessages(env: Env, agentId: string, personId = ""): Promise<ChatMessage[]> {
  const opened = await openChat(env, agentId, personId);
  if (!opened) return [];
  const stub = opened.stub;
  const rows = await stub.listChat();
  return withDocumentMeta(stub, rows.map(messageFromRow));
}

export async function listChatMessagePage(
  env: Env,
  agentId: string,
  options: { limit?: number; beforeId?: string } = {},
  personId = "",
): Promise<ChatMessagePage | { error: string }> {
  const opened = await openChat(env, agentId, personId);
  if (!opened) return { messages: [], hasMore: false };
  const stub = opened.stub;
  const page = await stub.listChatPage({
    limit: options.limit ?? CHAT_PAGE_SIZE,
    ...(options.beforeId ? { beforeId: options.beforeId } : {}),
  });
  if ("error" in page) return page;
  return {
    messages: await withDocumentMeta(stub, page.rows.map(messageFromRow)),
    hasMore: page.hasMore,
  };
}

export async function insertChatMessages(env: Env, agentId: string, messages: ChatMessage[]): Promise<void> {
  const opened = await openChat(env, agentId, "");
  if (!opened) throw new Error("Agent not found.");
  const stub = opened.stub;
  const rows = messages.map((message) =>
    clipChatRow({
      id: message.id?.trim() || crypto.randomUUID(),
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
    content: modelMessageContent(message.content, message.documents).slice(0, MAX_CONTENT),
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
  personId = "",
): Promise<ChatMessage> {
  const stored = clipChatRow({
    id,
    role,
    content,
    createdAt: new Date().toISOString(),
    stepsJson: serializeChatSteps(role === "assistant" ? steps : []),
    thought,
  });
  const opened = await openChat(env, agentId, personId);
  if (!opened) throw new Error("Agent not found.");
  const stub = opened.stub;
  await stub.appendChat(stored);
  return messageFromRow(stored);
}

export async function acceptChatTurn(
  env: Env,
  userId: string,
  agentId: string,
  userText: string,
  editMessageId?: string,
  documentDrafts?: unknown,
): Promise<
  (ChatMessagePage & { running: true; queued: boolean; queuePosition: number | null })
  | { error: string; status: 400 | 404 | 409 }
> {
  const parsed = parseDocumentDrafts(documentDrafts);
  if ("error" in parsed) return { error: parsed.error, status: 400 };
  const documents: DocumentDraft[] = parsed.documents;
  const trimmed = userText.trim();
  if (trimmed.length > MAX_MESSAGE) {
    return { error: "Write a message of 4000 characters or fewer.", status: 400 };
  }
  if (trimmed.length < 1 && documents.length < 1) {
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
    ...(documents.length > 0 ? { documents } : {}),
  });
  const failed = turnStartFailure(started);
  if (failed) {
    return { error: failed.error === "The run did not start." ? "The message could not be sent." : failed.error, status: failed.status };
  }
  const page = await listChatMessagePage(env, agentId, {}, userId);
  if ("error" in page) return { error: page.error, status: 400 };
  return {
    ...page,
    running: true,
    queued: started.queued === true,
    queuePosition: started.queued ? await readQueuePosition(env, started.runId) : null,
  };
}

export async function readChatDocument(
  env: Env,
  userId: string,
  agentId: string,
  documentId: string,
): Promise<
  | { id: string; title: string; characters: number; body: string; messageId: string }
  | { error: string; status: 400 | 404 }
> {
  const access = await getAgentAccess(env, userId, agentId);
  if (!access) return { error: "Agent not found.", status: 404 };
  const id = documentId.trim();
  if (!id || id.length > 200) return { error: "Choose a document to open.", status: 400 };
  const opened = await openChat(env, agentId, userId);
  if (!opened) return { error: "Agent not found.", status: 404 };
  const stub = opened.stub;
  const row = await stub.readDocument(id);
  if (!row) return { error: "Document not found.", status: 404 };
  return {
    id: row.id,
    title: row.title,
    characters: row.characters,
    body: row.body,
    messageId: row.messageId,
  };
}

export async function clearChatMessages(
  env: Env,
  userId: string,
  agentId: string,
): Promise<ChatMessagePage | { error: string; status: 403 | 404 | 409 }> {
  const access = await getAgentAccess(env, userId, agentId);
  if (!access) return { error: "Agent not found.", status: 404 };
  if (access.agent.sharing !== "personal" && access.role !== "owner") {
    return { error: "Only the owner can clear this chat.", status: 403 };
  }
  if ((await openRunsForViewer(env, access.agent, access.ownerId, userId)).length > 0) {
    return { error: "This agent is already running.", status: 409 };
  }
  const storeUserId = interactionUserId(access.agent.sharing, access.ownerId, userId);
  const cleared = await clearAgentChat(env, access.ownerId, agentId, storeUserId);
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
  const runId = (await openRunsForViewer(env, access.agent, access.ownerId, userId))[0]?.id ?? null;
  if (runId) {
    await closeOpenRun(env, runId, "error", "Stopped.", "");
    try {
      const instance = await env.AGENT_TURN.get(runId);
      await instance.terminate();
    } catch {
      // The workflow already finished, or it has not started.
    }
    await cancelTurnSeat(env, runId);
    try {
      const storeUserId = interactionUserId(access.agent.sharing, access.ownerId, userId);
      const stub = await agentStub(env, access.ownerId, agentId, storeUserId);
      await stub.markRunFinished(runId);
    } catch {
      // The next turn clears a finished run id.
    }
  }
  const page = await listChatMessagePage(env, agentId, {}, userId);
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

async function openChat(env: Env, agentId: string, personId: string) {
  const agent = await getAgentById(env, agentId);
  if (!agent) return null;
  const userId = interactionUserId(agent.sharing, agent.owner_id, personId);
  return { agent, userId, stub: await agentStub(env, agent.owner_id, agentId, userId) };
}

async function openRunsForViewer(env: Env, agent: AgentRow, ownerId: string, viewerId: string) {
  const storeUserId = interactionUserId(agent.sharing, ownerId, viewerId);
  const runs = await listOpenRuns(env, agent.id);
  return runs.filter((run) => runMatchesStore(agent.sharing, ownerId, storeUserId, run));
}

async function withDocumentMeta(
  stub: Awaited<ReturnType<typeof agentStub>>,
  messages: ChatMessage[],
): Promise<ChatMessage[]> {
  if (messages.length === 0) return messages;
  const grouped = await stub.listDocumentMeta(messages.map((message) => message.id));
  return messages.map((message) => {
    const documents = grouped[message.id];
    return documents && documents.length > 0 ? { ...message, documents } : message;
  });
}
