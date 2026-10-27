import { z, type ZodType } from "zod";
import { fieldsFromSchema, withReplyShape } from "../../response-model.ts";
import { toolMcpClosed } from "../../tools/select.ts";
import type { ToolParameters } from "../../tools/types.ts";
import { DEFAULT_FUNCTION_PARAMETERS, readFunctionParameters, type FunctionParameters } from "../triggers/triggers.ts";

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

export type McpAgentRow = {
  id: string;
  name: string;
  instructions: string;
  response_schema: string;
  function_enabled: number;
  function_name: string;
  function_description: string;
  function_parameters: string;
};

export type McpCall = { kind: "tool"; key: string } | { kind: "agent"; agentId: string };

export type McpToolSource = {
  key: string;
  name: string;
  description: string;
  parameters: ToolParameters;
  mcpEnabled: boolean;
};

export type McpAgentSource = {
  id: string;
  name: string;
  instructions: string;
  responseSchema: string;
  functionEnabled: boolean;
  functionName: string;
  functionDescription: string;
  functionParameters: string;
};

export type McpToolView = {
  name: string;
  title: string;
  description: string;
  parameters: FunctionParameters;
  call: McpCall;
};

export function buildMcpCatalog(tools: McpToolSource[], agents: McpAgentSource[]): McpToolView[] {
  const taken = new Set(tools.map((tool) => tool.key));
  const views: McpToolView[] = [];
  const listed = tools
    .filter((tool) => tool.mcpEnabled && !toolMcpClosed(tool.key) && TOOL_NAME.test(tool.key))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  for (const tool of listed) {
    views.push({
      name: tool.key,
      title: tool.name.slice(0, 80),
      description: tool.description.replace(/\s+/g, " ").trim().slice(0, 500),
      parameters: {
        type: "object",
        properties: tool.parameters.properties,
        required: tool.parameters.required.filter((name) => name in tool.parameters.properties),
      },
      call: { kind: "tool", key: tool.key },
    });
  }
  const sorted = [...agents].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const agent of sorted) {
    const preferred =
      agent.functionEnabled && TOOL_NAME.test(agent.functionName) ? agent.functionName : slug(agent.name);
    const name = uniqueName(preferred, agent.id, taken);
    views.push({
      name,
      title: agent.name.replace(/\s+/g, " ").trim().slice(0, 80) || "Agent",
      description: agentDescription(agent),
      parameters: agentParameters(agent),
      call: { kind: "agent", agentId: agent.id },
    });
  }
  return views;
}

export function zodParameters(parameters: FunctionParameters): ZodType {
  const shape: Record<string, ZodType> = {};
  for (const [name, prop] of Object.entries(parameters.properties)) {
    let field = zodType(prop.type);
    if (prop.description) field = field.describe(prop.description);
    if (!parameters.required.includes(name)) field = field.optional();
    shape[name] = field;
  }
  return z.object(shape);
}

function agentDescription(agent: McpAgentSource): string {
  const written =
    agent.functionEnabled && agent.functionDescription.trim()
      ? agent.functionDescription
      : agent.instructions.trim() || `Ask ${agent.name}.`;
  const base = written.replace(/\s+/g, " ").trim().slice(0, 500);
  return withReplyShape(base, fieldsFromSchema(agent.responseSchema));
}

function agentParameters(agent: McpAgentSource): FunctionParameters {
  if (!agent.functionEnabled) return DEFAULT_FUNCTION_PARAMETERS;
  const parsed = readFunctionParameters(agent.functionParameters);
  if ("error" in parsed) return DEFAULT_FUNCTION_PARAMETERS;
  return parsed.parameters;
}

function slug(name: string): string {
  const lowered = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const start = lowered.replace(/^[^a-z]+/, "").replace(/_+$/g, "");
  return (start || "agent").slice(0, 40).replace(/_+$/g, "") || "agent";
}

function uniqueName(preferred: string, id: string, taken: Set<string>): string {
  const stem = TOOL_NAME.test(preferred) ? preferred : slug(preferred);
  if (!taken.has(stem)) {
    taken.add(stem);
    return stem;
  }
  const suffix = id.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8) || "2";
  let name = fitName(stem, suffix);
  let n = 2;
  while (taken.has(name)) {
    name = fitName(stem, `${suffix}_${n}`);
    n += 1;
  }
  taken.add(name);
  return name;
}

function fitName(stem: string, suffix: string): string {
  const room = 63 - suffix.length - 1;
  const base = stem.slice(0, Math.max(room, 1)).replace(/_+$/g, "") || "agent";
  const name = `${base}_${suffix}`.slice(0, 64);
  return TOOL_NAME.test(name) ? name : `agent_${suffix}`.slice(0, 64);
}

function zodType(type: string): ZodType {
  if (type === "number" || type === "integer") return z.number();
  if (type === "boolean") return z.boolean();
  if (type === "array") return z.array(z.unknown());
  if (type === "object") return z.record(z.string(), z.unknown());
  if (type === "string") return z.string();
  return z.unknown();
}
