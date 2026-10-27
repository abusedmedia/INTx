import { MAX_TRIGGER_INPUT, type TriggerSettings } from "../triggers/triggers.ts";

const MAX_CALLS = 4;

export type TurnTrigger = "chat" | "schedule" | "api" | "function" | "interface" | "mcp";

export function turnInputMessageId(runId: string): string {
  return `${runId}:input`;
}

export function resolveTurnInput(
  trigger: TurnTrigger,
  settings: TriggerSettings,
  rawInput: string,
): { input: string } | { skip: true } | { error: string } {
  if (trigger === "schedule") {
    if (!settings.scheduleEnabled) return { skip: true };
    const input = settings.scheduleInput.trim() || "Scheduled run.";
    if (input.length > MAX_TRIGGER_INPUT) {
      return { error: `Write an input of ${MAX_TRIGGER_INPUT} characters or fewer.` };
    }
    return { input };
  }
  if (trigger === "api" && !settings.apiEnabled) {
    return { error: "This agent does not accept API calls." };
  }
  if (trigger === "function" && !settings.functionEnabled) {
    return { error: "This function is turned off." };
  }
  const trimmed = rawInput.trim();
  if (trigger === "chat" && (trimmed.length < 1 || trimmed.length > MAX_TRIGGER_INPUT)) {
    return { error: `Write a message of ${MAX_TRIGGER_INPUT} characters or fewer.` };
  }
  if (trimmed.length > MAX_TRIGGER_INPUT) {
    return { error: `Write an input of ${MAX_TRIGGER_INPUT} characters or fewer.` };
  }
  if (trigger === "chat") return { input: trimmed };
  return { input: trimmed || "Run now." };
}

export function turnVisitError(agentId: string, visited: readonly string[]): string | null {
  if (visited.includes(agentId) || visited.length >= MAX_CALLS) {
    return "This agent is already in the call.";
  }
  return null;
}
