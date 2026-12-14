import { withReplyShape } from "../../response-model.ts";
import { readAgentDbCalls } from "./agent-db-call-db.ts";
import {
  listAgentAgentDbGrantCalleeIds,
  readAgentAgentDbCalls,
  writeAgentAgentDbCalls,
} from "./agent-db-call-grants.ts";
import { readAgentFileCalls } from "./agent-file-call-db.ts";
import {
  listAgentAgentFileGrantCalleeIds,
  readAgentAgentFileCalls,
  writeAgentAgentFileCalls,
} from "./agent-file-call-grants.ts";
import { artifactsEnabled } from "../../tools/artifacts/binding.ts";
import { AGENT_FILES } from "./agent-files.ts";
import type { AgentGrantInput } from "../apps/app-selection.ts";
import { readAgentAgentSelection, writeAgentAgentSelection } from "../tools/tools-db.ts";
import {
  DEFAULT_FUNCTION_PARAMETERS,
  type FunctionParameters,
} from "../triggers/triggers.ts";
import type { FunctionTool } from "../triggers/triggers-db.ts";
import { listAgentsForUser } from "./agents-db.ts";

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

export type AgentCallableCallChoice = {
  name: string;
  selected: boolean;
};

export type AgentCallableChoice = {
  id: string;
  name: string;
  plainLanguage: boolean;
  shared: boolean;
  calls: AgentCallableCallChoice[];
  fileCalls: AgentCallableCallChoice[];
};

/** Agents this owner can open, excluding the caller. */
export async function listAgentCallableChoices(
  env: Env,
  ownerId: string,
  agentId: string,
): Promise<AgentCallableChoice[]> {
  const [agents, selection, dbCalleeIds, fileCalleeIds] = await Promise.all([
    listAgentsForUser(env, ownerId),
    readAgentAgentSelection(env, agentId),
    listAgentAgentDbGrantCalleeIds(env, agentId),
    listAgentAgentFileGrantCalleeIds(env, agentId),
  ]);
  const plainIds = selection.configured ? selection.ids.filter((id) => id !== agentId) : [];
  const plain = new Set(plainIds);
  const grantIds = selection.configured
    ? [...new Set([...plainIds, ...dbCalleeIds.filter((id) => id !== agentId), ...fileCalleeIds.filter((id) => id !== agentId)])]
    : [];
  const visible = new Set(grantIds);
  const others = agents.filter(
    (agent) => agent.id !== agentId && (!agent.archived || visible.has(agent.id) || plain.has(agent.id)),
  );
  const filesOn = artifactsEnabled(env);
  const [dbCalls, fileCalls, granted, fileGranted] = await Promise.all([
    Promise.all(others.map((agent) => readAgentDbCalls(env, agent.id))),
    filesOn
      ? Promise.all(others.map((agent) => readAgentFileCalls(env, agent.id)))
      : Promise.resolve(others.map(() => [])),
    selection.configured
      ? readAgentAgentDbCalls(env, agentId, grantIds)
      : Promise.resolve(new Map<string, string[]>()),
    selection.configured && filesOn
      ? readAgentAgentFileCalls(env, agentId, grantIds)
      : Promise.resolve(new Map<string, string[]>()),
  ]);
  return others.map((agent, index) => {
    const enabled = (dbCalls[index] ?? []).filter((call) => call.enabled);
    const enabledFiles = (fileCalls[index] ?? []).filter((call) => call.enabled);
    const grantedNames = new Set(granted.get(agent.id) ?? []);
    const grantedFiles = new Set(fileGranted.get(agent.id) ?? []);
    return {
      id: agent.id,
      name: agent.name,
      plainLanguage: plain.has(agent.id),
      shared: agent.role === "member",
      calls: enabled.map((call) => ({
        name: call.name,
        selected: grantedNames.has(call.name),
      })),
      fileCalls: enabledFiles.map((call) => ({
        name: call.name,
        selected: grantedFiles.has(call.name),
      })),
    };
  });
}

export async function saveAgentCallableChoices(
  env: Env,
  ownerId: string,
  agentId: string,
  grants: AgentGrantInput[],
): Promise<AgentCallableChoice[]> {
  const agents = await listAgentsForUser(env, ownerId);
  const allowed = new Set(
    agents.filter((agent) => agent.id !== agentId && !agent.archived).map((agent) => agent.id),
  );
  const chosen: AgentGrantInput[] = [];
  for (const grant of grants) {
    if (!allowed.has(grant.id) || chosen.some((item) => item.id === grant.id)) continue;
    const fileCalls = grant.fileCalls ?? [];
    if (!grant.plainLanguage && grant.calls.length === 0 && fileCalls.length === 0) continue;
    chosen.push(grant);
  }
  const enabledByAgent = new Map(
    await Promise.all(
      chosen.map(async (grant) => {
        const calls = await readAgentDbCalls(env, grant.id);
        return [grant.id, new Set(calls.filter((call) => call.enabled).map((call) => call.name))] as const;
      }),
    ),
  );
  const enabledFilesByAgent = new Map(
    await Promise.all(
      chosen.map(async (grant) => {
        const calls = artifactsEnabled(env) ? await readAgentFileCalls(env, grant.id) : [];
        return [grant.id, new Set(calls.filter((call) => call.enabled).map((call) => call.name))] as const;
      }),
    ),
  );
  const normalized = chosen.map((grant) => ({
    calleeId: grant.id,
    calls: grant.calls.filter((name) => enabledByAgent.get(grant.id)?.has(name)),
  }));
  const fileNormalized = chosen.map((grant) => ({
    calleeId: grant.id,
    calls: (grant.fileCalls ?? []).filter((name) => enabledFilesByAgent.get(grant.id)?.has(name)),
  }));
  const plainIds = chosen.filter((grant) => grant.plainLanguage).map((grant) => grant.id);
  await writeAgentAgentSelection(env, agentId, plainIds);
  await writeAgentAgentDbCalls(env, agentId, normalized);
  await writeAgentAgentFileCalls(env, agentId, fileNormalized);
  return listAgentCallableChoices(env, ownerId, agentId);
}

/** Selected callees as LLM tools for an agent turn (plain language and/or granted DB calls). */
export async function listSelectedAgentTools(
  env: Env,
  ownerId: string,
  agentId: string,
  exceptAgentIds: readonly string[],
): Promise<FunctionTool[]> {
  const [selection, dbCalleeIds, fileCalleeIds] = await Promise.all([
    readAgentAgentSelection(env, agentId),
    listAgentAgentDbGrantCalleeIds(env, agentId),
    listAgentAgentFileGrantCalleeIds(env, agentId),
  ]);
  if (!selection.configured) return [];
  const plain = new Set(selection.ids);
  const hidden = new Set([...exceptAgentIds, agentId]);
  const agents = await listAgentsForUser(env, ownerId);
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const calleeIds = [...new Set([...selection.ids, ...dbCalleeIds, ...fileCalleeIds])].filter(
    (id) => !hidden.has(id) && byId.has(id),
  );
  if (calleeIds.length === 0) return [];
  const filesOn = artifactsEnabled(env);
  const [granted, dbCalls, fileGranted, fileCalls] = await Promise.all([
    readAgentAgentDbCalls(env, agentId, calleeIds),
    Promise.all(calleeIds.map((id) => readAgentDbCalls(env, id))),
    filesOn ? readAgentAgentFileCalls(env, agentId, calleeIds) : Promise.resolve(new Map<string, string[]>()),
    filesOn
      ? Promise.all(calleeIds.map((id) => readAgentFileCalls(env, id)))
      : Promise.resolve(calleeIds.map(() => [])),
  ]);
  const taken = new Set<string>([AGENT_FILES]);
  const tools: FunctionTool[] = [];
  for (let index = 0; index < calleeIds.length; index += 1) {
    const calleeId = calleeIds[index]!;
    const agent = byId.get(calleeId);
    if (!agent) continue;
    if (plain.has(calleeId)) {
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
    const allowed = new Set(granted.get(calleeId) ?? []);
    for (const call of dbCalls[index] ?? []) {
      if (!call.enabled || !allowed.has(call.name)) continue;
      const callToolName = uniqueName(slug(`${agent.name}_${call.name}`), `${agent.id}_${call.name}`, taken);
      tools.push({
        agentId: agent.id,
        agentName: agent.name,
        name: callToolName,
        description: `Database call ${call.name} on ${agent.name}. Returns JSON matching that call's output. Does not start a model turn.`,
        parameters: parametersFromInputSchema(call.inputSchema),
        dbCallName: call.name,
      });
    }
    const allowedFiles = new Set(fileGranted.get(calleeId) ?? []);
    for (const call of fileCalls[index] ?? []) {
      if (!call.enabled || !allowedFiles.has(call.name)) continue;
      const callToolName = uniqueName(slug(`${agent.name}_${call.name}_files`), `${agent.id}_${call.name}`, taken);
      tools.push({
        agentId: agent.id,
        agentName: agent.name,
        name: callToolName,
        description: `File call ${call.name} on ${agent.name}. Returns JSON matching that call's output. Does not start a model turn.`,
        parameters: parametersFromInputSchema(call.inputSchema),
        fileCallName: call.name,
      });
    }
  }
  return tools;
}

function parametersFromInputSchema(inputSchema: string): FunctionParameters {
  try {
    const parsed = JSON.parse(inputSchema) as {
      type?: unknown;
      properties?: Record<string, { type?: unknown; description?: unknown }>;
      required?: unknown;
    };
    if (parsed.type !== "object" || !parsed.properties || typeof parsed.properties !== "object") {
      return { type: "object", properties: {}, required: [] };
    }
    const properties: FunctionParameters["properties"] = {};
    for (const [key, value] of Object.entries(parsed.properties)) {
      if (!TOOL_NAME.test(key) && !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key)) continue;
      const type = typeof value?.type === "string" ? value.type : "string";
      properties[key] = {
        type,
        ...(typeof value?.description === "string" ? { description: value.description } : {}),
      };
    }
    const required = Array.isArray(parsed.required)
      ? parsed.required.filter((item): item is string => typeof item === "string" && item in properties)
      : [];
    return { type: "object", properties, required };
  } catch {
    return { type: "object", properties: {}, required: [] };
  }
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
