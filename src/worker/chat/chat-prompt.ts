import { jsonSchemaPrompt, type ResponseSchema } from "../../response-model.ts";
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
  jsonSchema: ResponseSchema | null = null,
  interfaces = "",
  widgetTypes?: readonly string[],
  storeSchema?: string | null,
  choices = true,
  replyMode: AgentReplyMode = jsonSchema ? "json" : "widget",
  databaseCalls = false,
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
  if (databaseCalls && mode === "widget") {
    parts.push(
      "",
      "When the person asks to expose this agent's database for apps, or to add named database calls, the reply is a database proposal and nothing else. Do not create the table with agent_schema in that turn. The proposal is {\"type\":\"database\",\"content\":{\"name\":\"this agent's name\",\"instructions\":\"what the records are\",\"statement\":\"CREATE TABLE places (name TEXT)\",\"calls\":[{\"name\":\"list\",\"inputSchema\":\"{\\\"type\\\":\\\"object\\\",\\\"properties\\\":{}}\",\"outputSchema\":\"{\\\"type\\\":\\\"array\\\",\\\"items\\\":{\\\"type\\\":\\\"object\\\",\\\"properties\\\":{\\\"name\\\":{\\\"type\\\":\\\"string\\\"}},\\\"required\\\":[\\\"name\\\"]}}\",\"statement\":\"SELECT name FROM places\",\"params\":[]}]}}. name is this agent's name, at most 80 characters. instructions describe the records. statement is one CREATE TABLE. Each call has name, inputSchema, outputSchema, statement, and params. A call statement is one SELECT, or one INSERT, UPDATE, or DELETE that uses RETURNING. Confirm saves the table and the calls. Do not claim the calls are saved until they confirm.",
    );
  }
  const reply =
    mode === "json" && jsonSchema
      ? jsonSchemaPrompt(jsonSchema)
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
