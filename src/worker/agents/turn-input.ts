import { parseApiResponseSchema, type ResponseSchema } from "../../response-model.ts";
import type { AgentReplyMode } from "../chat/chat-prompt.ts";
import { MAX_TRIGGER_INPUT, type TriggerSettings } from "../triggers/triggers.ts";

const MAX_CALLS = 4;

export type TurnTrigger = "chat" | "schedule" | "api" | "function" | "app" | "mcp";

/** Reply shape for a trigger. App plain-language calls need no API; API on adds the JSON schema. */
export function replyForTrigger(
  trigger: string,
  triggers: TriggerSettings,
): { replyMode: AgentReplyMode; jsonSchema: ResponseSchema | null } | { error: string } {
  if (trigger === "app") {
    if (!triggers.apiEnabled) return { replyMode: "text", jsonSchema: null };
    const schema = parseApiResponseSchema(triggers.apiResponseSchema);
    if (!schema) return { error: "This agent API has no JSON reply schema." };
    return { replyMode: "json", jsonSchema: schema };
  }
  if (trigger === "api") {
    const schema = parseApiResponseSchema(triggers.apiResponseSchema);
    if (!schema) return { error: "This agent API has no JSON reply schema." };
    return { replyMode: "json", jsonSchema: schema };
  }
  if (trigger === "mcp") return { replyMode: "text", jsonSchema: null };
  return { replyMode: "widget", jsonSchema: null };
}

export function turnInputMessageId(runId: string): string {
  return `${runId}:input`;
}

export function resolveTurnInput(
  trigger: TurnTrigger,
  settings: TriggerSettings,
  rawInput: string,
  options: { allowEmpty?: boolean; scheduleTest?: boolean } = {},
): { input: string } | { skip: true } | { error: string } {
  if (trigger === "schedule") {
    if (!settings.scheduleEnabled && !options.scheduleTest) return { skip: true };
    const input = (options.scheduleTest ? rawInput : settings.scheduleInput).trim() || "Scheduled run.";
    if (input.length > MAX_TRIGGER_INPUT) {
      return { error: `Write an input of ${MAX_TRIGGER_INPUT} characters or fewer.` };
    }
    return { input };
  }
  if (trigger === "api" && !settings.apiEnabled) {
    return { error: "This agent does not accept API calls." };
  }
  const trimmed = rawInput.trim();
  if (trigger === "chat") {
    if (trimmed.length > MAX_TRIGGER_INPUT) {
      return { error: `Write a message of ${MAX_TRIGGER_INPUT} characters or fewer.` };
    }
    if (trimmed.length < 1 && !options.allowEmpty) {
      return { error: `Write a message of ${MAX_TRIGGER_INPUT} characters or fewer.` };
    }
    return { input: trimmed };
  }
  if (trimmed.length > MAX_TRIGGER_INPUT) {
    return { error: `Write an input of ${MAX_TRIGGER_INPUT} characters or fewer.` };
  }
  return { input: trimmed || "Run now." };
}

export function turnVisitError(agentId: string, visited: readonly string[]): string | null {
  if (visited.includes(agentId) || visited.length >= MAX_CALLS) {
    return "This agent is already in the call.";
  }
  return null;
}

/**
 * Person for bridges and other person-scoped tools.
 * Schedule and API keep Activities launcher empty and act as the agent owner.
 * `trigger` is a string because runs store it that way in D1.
 */
export function turnCallUserId(trigger: string, launcherUserId: string, ownerId: string): string {
  if (trigger === "schedule" || trigger === "api") return ownerId;
  return launcherUserId;
}
