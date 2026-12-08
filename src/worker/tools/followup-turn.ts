import { completeText } from "../llm/llm-complete.ts";
import { resolveStoredAppModel } from "../llm/llm-config.ts";
import { asksForEntityConfig, withEntityConfig } from "../chat/entity-config.ts";
import { loadToolEntityConfig } from "../chat/entity-config-load.ts";
import { listCraftedMessages, readCraftedTool } from "./crafted-db.ts";
import { editedHistory } from "../chat/edit-message.ts";
import { replyCraftedTool } from "./crafted-turn.ts";
import { readFollowupCode, saveFollowupCode } from "./followup-db.ts";
import { DEFAULT_FOLLOWUP_CODE, followupChatReply, followupTurnPrompt } from "./followup-source.ts";
import { readToolInstance } from "./tool-instances-db.ts";
import { WORKER_LOADERS_REQUIRED, workerLoadersEnabled } from "./worker-loader.ts";

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;
const MAX_REPLY = 8000;

export async function replyToolBuilder(
  env: Env,
  key: string,
  content: string,
  messageId?: string,
  signal?: AbortSignal,
  personId = "",
): Promise<{ ok: true } | { error: string }> {
  if (!workerLoadersEnabled(env)) return { error: WORKER_LOADERS_REQUIRED };
  const crafted = await readCraftedTool(env, key);
  if (crafted) return replyCraftedTool(env, key, content, messageId, signal, personId);
  return replyFollowup(env, key, content, messageId, signal, personId);
}

async function replyFollowup(
  env: Env,
  key: string,
  content: string,
  messageId?: string,
  signal?: AbortSignal,
  personId = "",
): Promise<{ ok: true } | { error: string }> {
  const owned = await followupToolExists(env, key);
  if (!owned) return { error: "That tool is not on this deployment." };

  const listed = await listCraftedMessages(env, key);
  const history = editedHistory(listed, messageId);
  if ("error" in history) return history;
  const current = (await readFollowupCode(env, key)) ?? DEFAULT_FOLLOWUP_CODE;
  const model = await resolveStoredAppModel(env);
  if (!model.model.trim()) return { error: "Add a model in Settings." };
  const config = asksForEntityConfig(content) ? await loadToolEntityConfig(env, key) : null;
  const system = withEntityConfig(followupTurnPrompt(current), config);

  let text = "";
  try {
    text = await completeText(
      env,
      [
        { role: "system", content: system },
        ...history.history.slice(-MAX_HISTORY).map((message) => ({
          role: message.role,
          content: message.content.slice(0, MAX_CONTENT),
        })),
        { role: "user", content: content.slice(0, MAX_CONTENT) },
      ],
      model,
      {
        maxTokens: 4096,
        signal,
        spend: { consumerKind: "build", consumerId: key, personId, trigger: "build" },
      },
    );
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The follow-up could not be written." };
  }

  const turned = followupChatReply(text);
  if (signal?.aborted) return { error: "Stopped." };
  const next = turned.code;
  const assistant = [turned.reply, next ? null : turned.error].filter(Boolean).join(" ").trim();
  if (!assistant && !next) return { error: turned.error ?? "The model did not return a follow-up." };
  const saved = await saveFollowupMessages(
    env,
    key,
    content,
    (assistant || "Updated the follow-up.").slice(0, MAX_REPLY),
    next && next !== current ? next : null,
    history.dropIds,
  );
  if (saved) return { error: saved };
  return { ok: true };
}

async function followupToolExists(env: Env, key: string): Promise<boolean> {
  return Boolean(await readToolInstance(env, key));
}

async function saveFollowupMessages(
  env: Env,
  key: string,
  userContent: string,
  assistantContent: string,
  code: string | null,
  dropIds: readonly string[],
): Promise<string | null> {
  if (code) {
    const saved = await saveFollowupCode(env, key, code);
    if ("error" in saved) return saved.error;
  }
  const now = new Date().toISOString();
  const assistantAt = new Date(Date.now() + 1).toISOString();
  await env.DB.batch([
    ...dropIds.map((id) =>
      env.DB.prepare("DELETE FROM crafted_tool_messages WHERE tool_key = ? AND id = ?").bind(key, id),
    ),
    env.DB.prepare(
      `INSERT INTO crafted_tool_messages (id, tool_key, role, content, created_at)
       VALUES (?, ?, 'user', ?, ?)`,
    ).bind(crypto.randomUUID(), key, userContent, now),
    env.DB.prepare(
      `INSERT INTO crafted_tool_messages (id, tool_key, role, content, created_at)
       VALUES (?, ?, 'assistant', ?, ?)`,
    ).bind(crypto.randomUUID(), key, assistantContent.slice(0, MAX_REPLY), assistantAt),
  ]);
  return null;
}
