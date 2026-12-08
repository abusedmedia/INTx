import { commitCraftedTurn, listCraftedMessages, readCraftedTool } from "./crafted-db.ts";
import { editedHistory } from "../chat/edit-message.ts";
import { asksForEntityConfig, withEntityConfig } from "../chat/entity-config.ts";
import { loadToolEntityConfig } from "../chat/entity-config-load.ts";
import {
  craftedChatReply,
  craftedTurnPrompt,
  serializeCraftedDraft,
  type CraftedDraft,
} from "./crafted-source.ts";
import { completeText } from "../llm/llm-complete.ts";
import { resolveStoredAppModel } from "../llm/llm-config.ts";

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;
const MAX_REPLY = 8000;

export async function replyCraftedTool(
  env: Env,
  key: string,
  content: string,
  messageId?: string,
  signal?: AbortSignal,
  personId = "",
): Promise<{ ok: true } | { error: string }> {
  const tool = await readCraftedTool(env, key);
  if (!tool) return { error: "That tool is not on this deployment." };

  const listed = await listCraftedMessages(env, key);
  const history = editedHistory(listed, messageId);
  if ("error" in history) return history;
  const current = draftFromTool(tool);
  const model = await resolveStoredAppModel(env);
  if (!model.model.trim()) return { error: "Add a model in Settings." };
  const config = asksForEntityConfig(content) ? await loadToolEntityConfig(env, key) : null;
  const system = withEntityConfig(craftedTurnPrompt(current, tool.secrets), config);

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
    return { error: error instanceof Error ? error.message : "The tool could not be written." };
  }

  const turned = craftedChatReply(text);
  if (signal?.aborted) return { error: "Stopped." };
  if (!turned.draft) {
    const assistant = [turned.reply, turned.error].filter(Boolean).join(" ").trim();
    if (!assistant) return { error: turned.error ?? "The model did not return a tool." };
    const saved = await saveTurn(env, key, content, assistant.slice(0, MAX_REPLY), null, false, history.dropIds);
    if (!saved) return { error: "That tool is not on this deployment." };
    return { ok: true };
  }

  const changed = !current || serializeCraftedDraft(current) !== serializeCraftedDraft(turned.draft);
  const saved = await saveTurn(env, key, content, turned.reply.slice(0, MAX_REPLY), turned.draft, changed, history.dropIds);
  if (!saved) return { error: "That tool is not on this deployment." };
  return { ok: true };
}

function draftFromTool(tool: { name: string; description: string; parameters: CraftedDraft["parameters"]; code: string }): CraftedDraft | null {
  if (tool.code.trim().length < 1) return null;
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    code: tool.code,
  };
}

async function saveTurn(
  env: Env,
  key: string,
  userContent: string,
  assistantContent: string,
  draft: CraftedDraft | null,
  changed: boolean,
  dropIds: readonly string[],
): Promise<boolean> {
  const saved = await commitCraftedTurn(env, key, {
    userContent,
    assistantContent: assistantContent.slice(0, MAX_REPLY),
    changed,
    draft,
    dropIds,
  });
  return saved !== null;
}
