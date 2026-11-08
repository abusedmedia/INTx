import { responseModelPrompt, type ResponseField } from "../../response-model.ts";
import { widgetPrompt } from "../../widgets/registry.ts";
import { storePrompt } from "../agents/agent-store.ts";

const FALLBACK_INSTRUCTIONS = "You are a helpful assistant. Answer clearly and concisely.";
const MAX_TOOL_DESCRIPTION = 500;

export type AgentReplyMode = "widget" | "json" | "text";

export function plainTextReplyPrompt(): string {
  return "Your final reply is plain text and nothing else. Do not wrap it in JSON.";
}

export function buildAgentSystemPrompt(
  instructions: string,
  tools: AiTextGenerationToolLegacyInput[],
  responseModel: ResponseField[] = [],
  interfaces = "",
  widgetTypes?: readonly string[],
  storeSchema?: string | null,
  choices = true,
  replyMode: AgentReplyMode = responseModel.length > 0 ? "json" : "widget",
): string {
  const parts = [instructions.trim() || FALLBACK_INSTRUCTIONS];
  const listed = tools.flatMap((tool) => toolLine(tool));
  if (listed.length > 0) {
    parts.push(
      "",
      "Tools you can call. Use each name exactly.",
      ...listed,
      "Call a tool when it helps answer the user.",
    );
  }
  const mode = replyMode;
  const interfaceBlock = mode === "widget" ? interfaces.trim() : "";
  if (interfaceBlock) parts.push("", interfaceBlock);
  if (storeSchema !== undefined) parts.push("", storePrompt(storeSchema));
  const reply =
    mode === "json"
      ? responseModelPrompt(responseModel)
      : mode === "text"
        ? plainTextReplyPrompt()
        : widgetPrompt({
            named: Boolean(interfaceBlock),
            ...(widgetTypes ? { types: widgetTypes } : {}),
            choices,
          });
  parts.push("", reply);
  return parts.join("\n");
}

function toolLine(tool: AiTextGenerationToolLegacyInput): string[] {
  const name = tool.name.trim();
  if (!name) return [];
  const description = tool.description.replace(/\s+/g, " ").trim().slice(0, MAX_TOOL_DESCRIPTION);
  return [description ? `- ${name}: ${description}` : `- ${name}`];
}
