import { getToolPlugin } from "../../tools/index.ts";
import { isTemplatePlugin } from "../../tools/instance-settings.ts";
import { completeText } from "../llm/llm-complete.ts";
import { resolveStoredInterfaceModel } from "../llm/llm-config.ts";
import { listCraftedMessages, readCraftedTool } from "./crafted-db.ts";
import { replyCraftedTool } from "./crafted-turn.ts";
import { readFollowupCode, saveFollowupCode } from "./followup-db.ts";
import { DEFAULT_FOLLOWUP_CODE, followupChatReply, followupTurnPrompt } from "./followup-source.ts";
import { readToolInstance } from "./tool-instances-db.ts";

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;
const MAX_REPLY = 8000;

export async function replyToolBuilder(
  env: Env,
  key: string,
  content: string,
): Promise<{ ok: true } | { error: string }> {
  const crafted = await readCraftedTool(env, key);
  if (crafted) return replyCraftedTool(env, key, content);
  return replyFollowup(env, key, content);
}

async function replyFollowup(env: Env, key: string, content: string): Promise<{ ok: true } | { error: string }> {
  const owned = await followupToolExists(env, key);
  if (!owned) return { error: "That tool is not on this deployment." };

  const history = await listCraftedMessages(env, key);
  const current = (await readFollowupCode(env, key)) ?? DEFAULT_FOLLOWUP_CODE;
  const model = await resolveStoredInterfaceModel(env);
  if (!model.model.trim()) return { error: "Add a model in Settings." };

  let text = "";
  try {
    text = await completeText(
      env,
      [
        { role: "system", content: followupTurnPrompt(current) },
        ...history.slice(-MAX_HISTORY).map((message) => ({
          role: message.role,
          content: message.content.slice(0, MAX_CONTENT),
        })),
        { role: "user", content: content.slice(0, MAX_CONTENT) },
      ],
      model,
      { maxTokens: 4096 },
    );
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The follow-up could not be written." };
  }

  const turned = followupChatReply(text);
  const next = turned.code;
  const assistant = next
    ? turned.reply.slice(0, MAX_REPLY)
    : [turned.reply, turned.error, "The previous follow-up was kept."].filter(Boolean).join(" ");
  const saved = await saveFollowupMessages(env, key, content, assistant, next && next !== current ? next : null);
  if (saved) return { error: saved };
  return { ok: true };
}

async function followupToolExists(env: Env, key: string): Promise<boolean> {
  if (await readToolInstance(env, key)) return true;
  const plugin = getToolPlugin(key);
  return Boolean(plugin && plugin.private === true && !isTemplatePlugin(plugin));
}

async function saveFollowupMessages(
  env: Env,
  key: string,
  userContent: string,
  assistantContent: string,
  code: string | null,
): Promise<string | null> {
  if (code) {
    const saved = await saveFollowupCode(env, key, code);
    if ("error" in saved) return saved.error;
  }
  const now = new Date().toISOString();
  const assistantAt = new Date(Date.now() + 1).toISOString();
  await env.DB.batch([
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
