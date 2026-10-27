import { commitCraftedTurn, listCraftedMessages, readCraftedTool } from "./crafted-db.ts";
import {
  craftedChatReply,
  craftedTurnPrompt,
  serializeCraftedDraft,
  type CraftedDraft,
} from "./crafted-source.ts";
import { completeText } from "../llm/llm-complete.ts";
import { resolveStoredInterfaceModel } from "../llm/llm-config.ts";

const MAX_HISTORY = 24;
const MAX_CONTENT = 8000;
const MAX_REPLY = 8000;

export async function replyCraftedTool(
  env: Env,
  key: string,
  content: string,
): Promise<{ ok: true } | { error: string }> {
  const tool = await readCraftedTool(env, key);
  if (!tool) return { error: "That tool is not on this deployment." };

  const history = await listCraftedMessages(env, key);
  const current = draftFromTool(tool);
  const model = await resolveStoredInterfaceModel(env);
  if (!model.model.trim()) return { error: "Add a model in Settings." };

  let text = "";
  try {
    text = await completeText(
      env,
      [
        { role: "system", content: craftedTurnPrompt(current, tool.secrets) },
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
    return { error: error instanceof Error ? error.message : "The tool could not be written." };
  }

  const turned = craftedChatReply(text);
  if (!turned.draft) {
    if (!current) return { error: turned.error ?? "The model did not return a tool." };
    const assistant = [turned.reply, turned.error, "The previous tool was kept."].filter(Boolean).join(" ");
    const saved = await saveTurn(env, key, content, assistant, null, false);
    if (!saved) return { error: "That tool is not on this deployment." };
    return { ok: true };
  }

  const changed = !current || serializeCraftedDraft(current) !== serializeCraftedDraft(turned.draft);
  const saved = await saveTurn(env, key, content, turned.reply.slice(0, MAX_REPLY), turned.draft, changed);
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
): Promise<boolean> {
  const saved = await commitCraftedTurn(env, key, {
    userContent,
    assistantContent: assistantContent.slice(0, MAX_REPLY),
    changed,
    draft,
  });
  return saved !== null;
}
