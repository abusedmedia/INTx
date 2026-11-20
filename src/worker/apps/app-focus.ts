import { getCodeApp } from "../../apps/index.ts";
import { readAgentDbCalls } from "../agents/agent-db-call-db";
import { readAppAgentDbCalls, writeAppAgentDbCalls } from "../agents/agent-db-call-grants";
import { selectConfiguredAgents } from "../agents/agent-functions";
import { listAgentsForUser, type VisibleAgent } from "../agents/agents-db";
import { getToolPlugin } from "../../tools/index.ts";
import { INTERFACE_STORE_KEY } from "../../tools/interface-store/tool.ts";
import { isToolEnabled, selectAgentTools, toolPickerClosed } from "../../tools/select.ts";
import type { ToolPlugin } from "../../tools/types.ts";
import { expandMcpServers, loadToolCatalog } from "../tools/tools";
import { readTriggers } from "../triggers/triggers-db";
import type { AgentGrantInput } from "./app-selection";
import {
  openInterface,
  readCodeAppFocus,
  readApp,
  readAppFocus,
  writeCodeAppAgents,
  writeCodeAppTools,
  writeAppAgents,
  writeAppTools,
} from "./apps-db";

export type FocusDbCall = {
  name: string;
  inputSchema: string;
  outputSchema: string;
};

export type FocusAgent = VisibleAgent & {
  apiResponseSchema: string;
  dbCalls: FocusDbCall[];
};

export type InterfaceToolChoice = {
  key: string;
  name: string;
  description: string;
  selected: boolean;
};

export type InterfaceAgentCallChoice = {
  name: string;
  selected: boolean;
};

export type InterfaceAgentChoice = {
  id: string;
  name: string;
  selected: boolean;
  shared: boolean;
  calls: InterfaceAgentCallChoice[];
};

export async function interfaceFocus(
  env: Env,
  userId: string,
  appId: string,
): Promise<{
  tools: ToolPlugin[];
  agents: FocusAgent[];
  databaseAgentIds: string[];
  databaseCalls: Map<string, string[]>;
  ownerId: string;
} | null> {
  const opened = await openInterface(env, userId, appId);
  if (!opened || !("record" in opened)) return null;
  const [catalog, agents, focus] = await Promise.all([
    loadToolCatalog(env),
    listAgentsForUser(env, userId),
    opened.kind === "code" ? readCodeAppFocus(env, appId) : readAppFocus(env, appId),
  ]);
  const selected = selectAgentTools(
    catalog.tools,
    catalog.enabled,
    focus?.toolsConfigured ?? false,
    focus?.toolKeys ?? [],
  );
  const tools = await expandMcpServers(env, withImplicitStore(selected), catalog);
  const callable = selectConfiguredAgents(
    agents,
    focus?.agentsConfigured ?? false,
    focus?.agentIds ?? [],
    (agent) => agent.id,
  );
  const agentIds = callable.map((agent) => agent.id);
  const [triggerRows, dbCalls, grantedCalls] = await Promise.all([
    Promise.all(callable.map((agent) => readTriggers(env, agent.id))),
    Promise.all(callable.map((agent) => readAgentDbCalls(env, agent.id))),
    focus?.agentsConfigured ? readAppAgentDbCalls(env, appId, agentIds) : Promise.resolve(new Map<string, string[]>()),
  ]);
  return {
    tools,
    agents: callable.map((agent, index) => {
      const triggers = triggerRows[index]!;
      const database = dbCalls[index] ?? [];
      const allowed = new Set(grantedCalls.get(agent.id) ?? []);
      return {
        ...agent,
        apiResponseSchema: triggers.apiEnabled ? triggers.apiResponseSchema : "",
        dbCalls: database
          .filter((call) => call.enabled && call.outputSchema.trim() && allowed.has(call.name))
          .map((call) => ({
            name: call.name,
            inputSchema: call.inputSchema,
            outputSchema: call.outputSchema,
          })),
      };
    }),
    databaseAgentIds: focus?.agentsConfigured ? focus.agentIds : [],
    databaseCalls: grantedCalls,
    ownerId: opened.ownerId,
  };
}

function withImplicitStore(tools: ToolPlugin[]): ToolPlugin[] {
  if (tools.some((tool) => tool.key === INTERFACE_STORE_KEY)) return tools;
  const store = getToolPlugin(INTERFACE_STORE_KEY);
  return store ? [...tools, store] : tools;
}

async function focusFor(
  env: Env,
  userId: string,
  appId: string,
): Promise<{ code: boolean } | null> {
  if (getCodeApp(appId)) return { code: true };
  const record = await readApp(env, userId, appId);
  return record ? { code: false } : null;
}

export async function interfaceToolChoices(env: Env, userId: string, appId: string): Promise<InterfaceToolChoice[] | null> {
  const found = await focusFor(env, userId, appId);
  if (!found) return null;
  const [catalog, focus] = await Promise.all([
    loadToolCatalog(env),
    found.code ? readCodeAppFocus(env, appId) : readAppFocus(env, appId),
  ]);
  const selected = new Set(
    selectAgentTools(catalog.tools, catalog.enabled, focus?.toolsConfigured ?? false, focus?.toolKeys ?? []).map(
      (plugin) => plugin.key,
    ),
  );
  return catalog.tools
    .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
    .map((plugin) => ({
      key: plugin.key,
      name: plugin.name,
      description: plugin.description,
      selected: selected.has(plugin.key),
    }));
}

export async function saveInterfaceToolChoices(
  env: Env,
  userId: string,
  appId: string,
  keys: string[],
): Promise<InterfaceToolChoice[] | null> {
  const found = await focusFor(env, userId, appId);
  if (!found) return null;
  const catalog = await loadToolCatalog(env);
  const allowed = new Set(
    catalog.tools
      .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
      .map((plugin) => plugin.key),
  );
  const chosen: string[] = [];
  for (const key of keys) {
    if (allowed.has(key) && !chosen.includes(key)) chosen.push(key);
  }
  if (found.code) await writeCodeAppTools(env, appId, chosen);
  else await writeAppTools(env, appId, chosen);
  return interfaceToolChoices(env, userId, appId);
}

export async function interfaceAgentChoices(
  env: Env,
  userId: string,
  appId: string,
): Promise<InterfaceAgentChoice[] | null> {
  const found = await focusFor(env, userId, appId);
  if (!found) return null;
  const [agents, focus] = await Promise.all([
    listAgentsForUser(env, userId),
    found.code ? readCodeAppFocus(env, appId) : readAppFocus(env, appId),
  ]);
  const selectedIds = selectConfiguredAgents(
    agents,
    focus?.agentsConfigured ?? false,
    focus?.agentIds ?? [],
    (agent) => agent.id,
  ).map((agent) => agent.id);
  const selected = new Set(selectedIds);
  const [dbCalls, granted] = await Promise.all([
    Promise.all(agents.map((agent) => readAgentDbCalls(env, agent.id))),
    focus?.agentsConfigured
      ? readAppAgentDbCalls(env, appId, selectedIds)
      : Promise.resolve(new Map<string, string[]>()),
  ]);
  return agents.map((agent, index) => {
    const enabled = (dbCalls[index] ?? []).filter((call) => call.enabled);
    const grantedNames = new Set(granted.get(agent.id) ?? []);
    return {
      id: agent.id,
      name: agent.name,
      selected: selected.has(agent.id),
      shared: agent.role === "member",
      calls: enabled.map((call) => ({
        name: call.name,
        selected: selected.has(agent.id) && grantedNames.has(call.name),
      })),
    };
  });
}

export async function saveInterfaceAgentChoices(
  env: Env,
  userId: string,
  appId: string,
  grants: AgentGrantInput[],
): Promise<InterfaceAgentChoice[] | null> {
  const found = await focusFor(env, userId, appId);
  if (!found) return null;
  const agents = await listAgentsForUser(env, userId);
  const allowed = new Set(agents.map((agent) => agent.id));
  const chosen: AgentGrantInput[] = [];
  for (const grant of grants) {
    if (!allowed.has(grant.id) || chosen.some((item) => item.id === grant.id)) continue;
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
  const normalized = chosen.map((grant) => ({
    agentId: grant.id,
    calls: grant.calls.filter((name) => enabledByAgent.get(grant.id)?.has(name)),
  }));
  const ids = normalized.map((item) => item.agentId);
  if (found.code) await writeCodeAppAgents(env, appId, ids);
  else await writeAppAgents(env, appId, ids);
  await writeAppAgentDbCalls(env, appId, normalized);
  return interfaceAgentChoices(env, userId, appId);
}
