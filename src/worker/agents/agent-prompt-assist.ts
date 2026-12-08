import { completeText } from "../llm/llm-complete.ts";
import { resolveStoredAppModel } from "../llm/llm-config.ts";
import { MAX_AGENT_INSTRUCTIONS } from "./agents-defaults.ts";
import {
  agentInstructionsAssistPrompt,
  parseAgentInstructionsAssist,
  type AgentPromptAssistMessage,
} from "./agent-prompt-assist-prompt.ts";

export type { AgentPromptAssistMessage } from "./agent-prompt-assist-prompt.ts";
export { agentInstructionsAssistPrompt, parseAgentInstructionsAssist } from "./agent-prompt-assist-prompt.ts";

const MAX_HISTORY = 24;
const MAX_CONTENT = 4000;
const MAX_MESSAGE = 4000;

function userTurn(name: string, instructions: string, message: string): string {
  const parts = ["Help with this agent's system prompt."];
  const trimmedName = name.trim();
  if (trimmedName) parts.push(`Agent name: ${trimmedName}`);
  const trimmedInstructions = instructions.trim();
  if (trimmedInstructions) {
    parts.push("Current instructions:", "```instructions", trimmedInstructions, "```");
  } else {
    parts.push("There are no instructions yet.");
  }
  parts.push("Person's message:", message.trim());
  return parts.join("\n");
}

export async function replyAgentInstructionsAssist(
  env: Env,
  input: {
    name?: string;
    instructions?: string;
    message: string;
    history?: AgentPromptAssistMessage[];
  },
  signal?: AbortSignal,
  personId = "",
): Promise<{ reply: string; instructions: string | null } | { error: string }> {
  const message = input.message?.trim() ?? "";
  if (message.length < 1) return { error: "Write a message for the assistant." };
  if (message.length > MAX_MESSAGE) return { error: `Keep the message within ${MAX_MESSAGE} characters.` };

  const model = await resolveStoredAppModel(env);
  if (!model.model.trim()) return { error: "Add a model in Settings." };

  const history = (input.history ?? []).filter(
    (row) =>
      (row.role === "user" || row.role === "assistant") &&
      typeof row.content === "string" &&
      row.content.trim().length > 0,
  );

  const turn = userTurn(input.name ?? "", input.instructions ?? "", message);
  let text = "";
  try {
    text = await completeText(
      env,
      [
        { role: "system", content: agentInstructionsAssistPrompt() },
        ...history.slice(-MAX_HISTORY).map((row) => ({
          role: row.role,
          content: row.content.slice(0, MAX_CONTENT),
        })),
        { role: "user", content: turn.slice(0, MAX_CONTENT) },
      ],
      model,
      {
        maxTokens: 2048,
        signal,
        spend: { consumerKind: "build", consumerId: "assist", personId, trigger: "build" },
      },
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : "The model did not respond.";
    return { error: msg };
  }

  const parsed = parseAgentInstructionsAssist(text);
  if (parsed.instructions && parsed.instructions.length > MAX_AGENT_INSTRUCTIONS) {
    return { error: `Keep instructions within ${MAX_AGENT_INSTRUCTIONS} characters.` };
  }
  return {
    reply: parsed.reply || (parsed.instructions ? "Updated the instructions." : ""),
    instructions: parsed.instructions,
  };
}
