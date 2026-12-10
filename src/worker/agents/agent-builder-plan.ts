import { readAgentDbCallsInput, type AgentDbCall } from "./agent-db-call.ts";
import type { AgentSharing } from "./agent-sharing.ts";
import { MAX_AGENT_INSTRUCTIONS } from "./agents-defaults.ts";
import { readToolGrantsInput, type ToolGrantInput } from "../tools/tool-preset-grants.ts";

export type AgentSaveCurrent = {
  name: string;
  instructions: string;
  provider: string;
  model: string;
  sharing: AgentSharing;
};

export type AgentSavePlan = {
  name: string;
  instructions?: string;
  model?: { provider: string; model: string };
  sharing?: AgentSharing;
  tools?: ToolGrantInput[];
};

export function agentSavePlan(
  current: AgentSaveCurrent | null,
  args: Record<string, unknown>,
): AgentSavePlan | { error: string } {
  const creating = current === null;
  if (args.name !== undefined && typeof args.name !== "string") return { error: "Name the agent." };
  if (creating && (typeof args.name !== "string" || !args.name.trim())) return { error: "Name the agent." };
  const name = (typeof args.name === "string" ? args.name : current?.name ?? "").trim();
  if (!name) return { error: "Name the agent." };
  if (name.length > 80) return { error: "Name the agent in 80 characters or fewer." };

  if (args.instructions !== undefined && typeof args.instructions !== "string") {
    return { error: "Write instructions for the agent." };
  }
  let instructions: string | undefined;
  if (typeof args.instructions === "string") {
    instructions = args.instructions.trim();
    if (!instructions) return { error: "Write instructions for the agent." };
    if (instructions.length > MAX_AGENT_INSTRUCTIONS) {
      return { error: `Keep instructions within ${MAX_AGENT_INSTRUCTIONS} characters.` };
    }
  }

  const model = modelField(args);
  if ("error" in model) return model;
  const sharing = sharingField(args.sharing);
  if ("error" in sharing) return sharing;
  const tools = toolsField(args.tools);
  if ("error" in tools) return tools;

  return {
    name,
    ...(instructions === undefined ? {} : { instructions }),
    ...(model.model ? { model: model.model } : {}),
    ...(sharing.sharing ? { sharing: sharing.sharing } : {}),
    ...(tools.tools ? { tools: tools.tools } : {}),
  };
}

export function agentToolKeysError(keys: readonly string[], allowed: ReadonlySet<string>): string | null {
  for (const key of keys) {
    if (!allowed.has(key)) return "Choose tools from the enabled list.";
  }
  return null;
}

export function agentToolGrantsError(
  grants: readonly ToolGrantInput[],
  allowed: ReadonlyMap<string, ReadonlySet<string>>,
): string | null {
  for (const grant of grants) {
    const presets = allowed.get(grant.key);
    if (!presets) return "Choose tools from the enabled list.";
    for (const name of grant.presets) {
      if (!presets.has(name)) return `Preset ${name} is not enabled on ${grant.key}.`;
    }
  }
  return null;
}

/** Database calls from an MCP agent_calls payload. `calls` replaces the whole list. */
export function readAgentCallsArgs(args: Record<string, unknown>): { calls: AgentDbCall[] } | { error: string } {
  if (args.calls !== undefined && !Array.isArray(args.calls)) return { error: "Send the database calls." };
  return readAgentDbCallsInput({ database: args.calls });
}

function modelField(
  args: Record<string, unknown>,
): { model?: { provider: string; model: string } } | { error: string } {
  const hasProvider = args.provider !== undefined;
  const hasModel = args.model !== undefined;
  if (!hasProvider && !hasModel) return {};
  if (typeof args.provider !== "string" || typeof args.model !== "string") {
    return { error: "Choose a model from the available list." };
  }
  const provider = args.provider.trim();
  const model = args.model.trim();
  if (!provider || !model) return { error: "Choose a model from the available list." };
  return { model: { provider, model } };
}

function sharingField(value: unknown): { sharing?: AgentSharing } | { error: string } {
  if (value === undefined) return {};
  if (value !== "shared" && value !== "personal") return { error: "Choose shared or personal." };
  return { sharing: value };
}

function toolsField(value: unknown): { tools?: ToolGrantInput[] } | { error: string } {
  if (value === undefined) return {};
  const grants = readToolGrantsInput(value);
  if (!grants) return { error: "Choose tools from the enabled list." };
  return { tools: grants };
}
