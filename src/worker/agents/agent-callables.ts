import { withReplyShape } from "../../response-model.ts";
import { readAgentAgentSelection, writeAgentAgentSelection } from "../tools/tools-db.ts";
import { DEFAULT_FUNCTION_PARAMETERS, type FunctionParameters } from "../triggers/triggers.ts";
import type { FunctionTool } from "../triggers/triggers-db.ts";
import { listAgentsForUser } from "./agents-db.ts";

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

export type AgentCallableChoice = {
  id: string;
  name: string;
  selected: boolean;
  shared: boolean;
};

/** Agents this owner can open, excluding the caller. */
export async function listAgentCallableChoices(
  env: Env,
  ownerId: string,
  agentId: string,
): Promise<AgentCallableChoice[]> {
  const [agents, selection] = await Promise.all([
    listAgentsForUser(env, ownerId),
    readAgentAgentSelection(env, agentId),
  ]);
  const selected = new Set(selection.configured ? selection.ids.filter((id) => id !== agentId) : []);
  return agents
    .filter((agent) => agent.id !== agentId)
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      selected: selected.has(agent.id),
      shared: agent.role === "member",
    }));
}

export async function saveAgentCallableChoices(
  env: Env,
  ownerId: string,
  agentId: string,
  ids: string[],
): Promise<AgentCallableChoice[]> {
  const agents = await listAgentsForUser(env, ownerId);
  const allowed = new Set(agents.filter((agent) => agent.id !== agentId).map((agent) => agent.id));
  const chosen: string[] = [];
  for (const id of ids) {
    if (allowed.has(id) && !chosen.includes(id)) chosen.push(id);
  }
  await writeAgentAgentSelection(env, agentId, chosen);
  return listAgentCallableChoices(env, ownerId, agentId);
}

/** Selected callees as LLM tools for an agent turn. */
export async function listSelectedAgentTools(
  env: Env,
  ownerId: string,
  agentId: string,
  exceptAgentIds: readonly string[],
): Promise<FunctionTool[]> {
  const selection = await readAgentAgentSelection(env, agentId);
  if (!selection.configured || selection.ids.length === 0) return [];
  const hidden = new Set([...exceptAgentIds, agentId]);
  const agents = await listAgentsForUser(env, ownerId);
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const taken = new Set<string>();
  const tools: FunctionTool[] = [];
  for (const calleeId of selection.ids) {
    if (hidden.has(calleeId)) continue;
    const agent = byId.get(calleeId);
    if (!agent) continue;
    const name = uniqueName(slug(agent.name), agent.id, taken);
    const description = withReplyShape(
      (agent.instructions.trim() || `Ask ${agent.name}.`).replace(/\s+/g, " ").trim().slice(0, 500),
      "widget",
    );
    tools.push({
      agentId: agent.id,
      agentName: agent.name,
      name,
      description,
      parameters: DEFAULT_FUNCTION_PARAMETERS satisfies FunctionParameters,
    });
  }
  return tools;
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
