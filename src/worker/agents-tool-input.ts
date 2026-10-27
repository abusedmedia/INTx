import { DEFAULT_AGENT_INSTRUCTIONS, MAX_AGENT_INSTRUCTIONS } from "./agents-defaults.ts";

const MAX_NAME = 80;
const MAX_INPUT = 4000;
const ID = /^[A-Za-z0-9-]{1,80}$/;

export type AgentsToolCall =
  | { action: "list" }
  | { action: "create"; name: string; instructions: string }
  | { action: "get"; agentId: string }
  | { action: "run"; agentId: string; input: string }
  | { action: "read"; runId: string };

export function readAgentsTool(args: Record<string, unknown>): AgentsToolCall | { error: string } {
  const action = args.action;
  if (action === "list") return { action: "list" };
  if (action === "create") return readCreate(args);
  if (action === "get") {
    const agentId = readId(args.agentId);
    if ("error" in agentId) return agentId;
    return { action: "get", agentId: agentId.id };
  }
  if (action === "run") return readRun(args);
  if (action === "read") {
    const runId = readId(args.runId, "Run not found.");
    if ("error" in runId) return runId;
    return { action: "read", runId: runId.id };
  }
  return { error: 'Use action "list", "create", "get", "run", or "read".' };
}

function readCreate(args: Record<string, unknown>): AgentsToolCall | { error: string } {
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (name.length < 1 || name.length > MAX_NAME) {
    return { error: "Name the agent in 80 characters or fewer." };
  }
  let instructions = DEFAULT_AGENT_INSTRUCTIONS;
  if (args.instructions !== undefined) {
    if (typeof args.instructions !== "string") return { error: "Write instructions for the agent." };
    instructions = args.instructions.trim();
    if (instructions.length < 1 || instructions.length > MAX_AGENT_INSTRUCTIONS) {
      return { error: `Keep instructions within ${MAX_AGENT_INSTRUCTIONS} characters.` };
    }
  }
  return { action: "create", name, instructions };
}

function readRun(args: Record<string, unknown>): AgentsToolCall | { error: string } {
  const agentId = readId(args.agentId);
  if ("error" in agentId) return agentId;
  const input = typeof args.input === "string" ? args.input.trim() : "";
  if (input.length < 1 || input.length > MAX_INPUT) {
    return { error: "Write an input of 4000 characters or fewer." };
  }
  return { action: "run", agentId: agentId.id, input };
}

function readId(value: unknown, missing = "Agent not found."): { id: string } | { error: string } {
  if (typeof value !== "string" || !ID.test(value)) return { error: missing };
  return { id: value };
}
