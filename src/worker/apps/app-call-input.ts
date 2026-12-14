import { INTX_CALL_AGENT, INTX_CALL_AGENT_DB, INTX_CALL_AGENT_FILES, INTX_CALL_TOOL, INTX_CALL_WORKFLOW } from "../../app-runtime/messages.ts";
import { isToolKey } from "../../tools/select.ts";

const MAX_AGENT_INPUT = 4000;
const MAX_ARGS = 8000;
const MAX_JOB_INPUT = 100_000;

export type InterfaceCall =
  | { kind: typeof INTX_CALL_TOOL; name: string; args: Record<string, unknown> }
  | { kind: typeof INTX_CALL_AGENT; agentId: string; input: string }
  | { kind: typeof INTX_CALL_AGENT_DB; agentId: string; name: string; args: Record<string, unknown> }
  | { kind: typeof INTX_CALL_AGENT_FILES; agentId: string; name: string; args: Record<string, unknown> }
  | { kind: typeof INTX_CALL_WORKFLOW; workflowId: string; args: Record<string, unknown> };

export function readAppCall(value: unknown): InterfaceCall | { error: string } {
  if (!value || typeof value !== "object") return { error: "That call is not available." };
  const body = value as {
    kind?: unknown;
    name?: unknown;
    args?: unknown;
    agentId?: unknown;
    input?: unknown;
    workflowId?: unknown;
  };
  if (body.kind === INTX_CALL_TOOL) return readToolCall(body);
  if (body.kind === INTX_CALL_AGENT) return readAgentCall(body);
  if (body.kind === INTX_CALL_AGENT_DB) return readAgentDbCall(body);
  if (body.kind === INTX_CALL_AGENT_FILES) return readAgentFileCall(body);
  if (body.kind === INTX_CALL_WORKFLOW) return readWorkflowCall(body);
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
  if (encoded.length > MAX_ARGS) return { error: "The tool input is too large." };
  return { kind: INTX_CALL_TOOL, name: body.name, args: args as Record<string, unknown> };
}

function readAgentCall(body: { agentId?: unknown; input?: unknown }): InterfaceCall | { error: string } {
  if (typeof body.agentId !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(body.agentId)) {
    return { error: "Agent not found." };
  }
  const input = agentInputText(body.input);
  if (input === null) return { error: "The agent input must be a string." };
  if (input.length > MAX_AGENT_INPUT) {
    return { error: "Write an input of 4000 characters or fewer." };
  }
  return { kind: INTX_CALL_AGENT, agentId: body.agentId, input };
}

function readWorkflowCall(body: { workflowId?: unknown; args?: unknown }): InterfaceCall | { error: string } {
  if (typeof body.workflowId !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(body.workflowId)) {
    return { error: "Workflow not found." };
  }
  const args = body.args === undefined ? {} : body.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) return { error: "The workflow input must be an object." };
  let encoded = "";
  try {
    encoded = JSON.stringify(args);
  } catch {
    return { error: "The workflow input could not be read." };
  }
  if (encoded.length > MAX_JOB_INPUT) return { error: "The workflow input is too large." };
  return { kind: INTX_CALL_WORKFLOW, workflowId: body.workflowId, args: args as Record<string, unknown> };
}

function readAgentFileCall(body: { agentId?: unknown; name?: unknown; args?: unknown }): InterfaceCall | { error: string } {
  if (typeof body.agentId !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(body.agentId)) {
    return { error: "Agent not found." };
  }
  const name = body.name === undefined ? "" : body.name;
  if (typeof name !== "string" || (name !== "" && !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name))) {
    return { error: "Name the file call." };
  }
  const args = body.args === undefined ? {} : body.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { error: "The file input must be an object." };
  }
  let encoded = "";
  try {
    encoded = JSON.stringify(args);
  } catch {
    return { error: "The file input could not be read." };
  }
  if (encoded.length > MAX_ARGS) return { error: "The file input is too large." };
  return { kind: INTX_CALL_AGENT_FILES, agentId: body.agentId, name, args: args as Record<string, unknown> };
}

function readAgentDbCall(body: { agentId?: unknown; name?: unknown; args?: unknown }): InterfaceCall | { error: string } {
  if (typeof body.agentId !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(body.agentId)) {
    return { error: "Agent not found." };
  }
  const name = body.name === undefined ? "" : body.name;
  if (typeof name !== "string" || (name !== "" && !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name))) {
    return { error: "Name the database call." };
  }
  const args = body.args === undefined ? {} : body.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { error: "The database input must be an object." };
  }
  let encoded = "";
  try {
    encoded = JSON.stringify(args);
  } catch {
    return { error: "The database input could not be read." };
  }
  if (encoded.length > MAX_ARGS) return { error: "The database input is too large." };
  return { kind: INTX_CALL_AGENT_DB, agentId: body.agentId, name, args: args as Record<string, unknown> };
}

export function refuseAppFileCall(
  actor: { database?: boolean } | undefined,
  fileAgentIds: readonly string[],
  granted: readonly string[],
  call: { agentId: string; name: string },
): string | null {
  if (actor?.database === false) return "This page cannot call a file.";
  if (!fileAgentIds.includes(call.agentId)) return "This app cannot call that agent.";
  if (call.name) {
    if (!granted.includes(call.name)) return "This app cannot call that file call.";
  } else if (granted.length !== 1) {
    return granted.length === 0 ? "This app cannot call that file call." : "Name the file call.";
  }
  return null;
}

/** String input as written. An object is JSON text so a mistaken callAgent(id, {}) still runs. */
function agentInputText(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return null;
    }
  }
  return null;
}
