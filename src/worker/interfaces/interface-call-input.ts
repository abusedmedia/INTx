import { INTX_CALL_AGENT, INTX_CALL_TOOL } from "../../interface-runtime/messages.ts";
import { isToolKey } from "../../tools/select.ts";
import { INTERFACE_STORE_KEY, MAX_INTERFACE_STORE_VALUE } from "./interface-store.ts";

const MAX_AGENT_INPUT = 4000;
const MAX_ARGS = 8000;
/** Room for action plus a value at the store cap. */
const MAX_INTERFACE_STORE_ARGS = MAX_INTERFACE_STORE_VALUE + 500;

export type InterfaceCall =
  | { kind: typeof INTX_CALL_TOOL; name: string; args: Record<string, unknown> }
  | { kind: typeof INTX_CALL_AGENT; agentId: string; input: string };

export function readInterfaceCall(value: unknown): InterfaceCall | { error: string } {
  if (!value || typeof value !== "object") return { error: "That call is not available." };
  const body = value as { kind?: unknown; name?: unknown; args?: unknown; agentId?: unknown; input?: unknown };
  if (body.kind === INTX_CALL_TOOL) return readToolCall(body);
  if (body.kind === INTX_CALL_AGENT) return readAgentCall(body);
  return { error: "That call is not available." };
}

function readToolCall(body: { name?: unknown; args?: unknown }): InterfaceCall | { error: string } {
  if (typeof body.name !== "string" || !isToolKey(body.name)) return { error: "That tool is not available." };
  const args = body.args === undefined ? {} : body.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) return { error: "The tool input must be an object." };
  let encoded = "";
  try {
    encoded = JSON.stringify(args);
  } catch {
    return { error: "The tool input could not be read." };
  }
  const maxArgs = body.name === INTERFACE_STORE_KEY ? MAX_INTERFACE_STORE_ARGS : MAX_ARGS;
  if (encoded.length > maxArgs) return { error: "The tool input is too large." };
  return { kind: INTX_CALL_TOOL, name: body.name, args: args as Record<string, unknown> };
}

function readAgentCall(body: { agentId?: unknown; input?: unknown }): InterfaceCall | { error: string } {
  if (typeof body.agentId !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(body.agentId)) {
    return { error: "Agent not found." };
  }
  const input = typeof body.input === "string" ? body.input.trim() : "";
  if (input.length < 1 || input.length > MAX_AGENT_INPUT) {
    return { error: "Write an input of 4000 characters or fewer." };
  }
  return { kind: INTX_CALL_AGENT, agentId: body.agentId, input };
}
