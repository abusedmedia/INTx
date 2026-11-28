import { readAgentDbCalls } from "../agents/agent-db-call-db";
import { readAppAgentDbCalls, writeAppAgentDbCalls } from "../agents/agent-db-call-grants";
import { selectConfiguredAgents } from "../agents/agent-functions";
import { getAgentById, listAgentsForUser } from "../agents/agents-db";
import { getToolPlugin } from "../../tools/index.ts";
import { INTERFACE_STORE_KEY } from "../../tools/interface-store/tool.ts";
import { isToolEnabled, selectAgentTools, toolPickerClosed } from "../../tools/select.ts";
import type { ToolPlugin } from "../../tools/types.ts";
import { expandMcpServers, loadToolCatalog } from "../tools/tools";
import { readTriggers } from "../triggers/triggers-db";
import type { AgentGrantInput } from "./app-selection";
import { openInterface, readApp, readAppFocus, writeAppAgents, writeAppTools } from "./apps-db";
import { workflowsForApp } from "../workflows/grants";

export type FocusDbCall = {
  name: string;
  inputSchema: string;
  outputSchema: string;
};

/** Agents checked on the app. Openable without a group agent grant when the person can open the app. */
export type FocusAgent = {
  id: string;
  name: string;
  /** When true, the page may start a model turn with intx.callAgent. */
  plainLanguage: boolean;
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
  plainLanguage: boolean;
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
  workflows: { id: string; name: string; inputSchema: string }[];
  ownerId: string;
} | null> {
  const opened = await openInterface(env, userId, appId);
  if (!opened || !("record" in opened)) return null;
  const [catalog, focus] = await Promise.all([loadToolCatalog(env), readAppFocus(env, appId)]);
  const selected = selectAgentTools(
    catalog.tools,
    catalog.enabled,
    focus?.toolsConfigured ?? false,
    focus?.toolKeys ?? [],
  );
  const tools = await expandMcpServers(env, withImplicitStore(selected), catalog);
  const plainIds = focus?.agentsConfigured ? focus.agentIds : [];
  const databaseAgentIds = focus?.agentsConfigured ? focus.databaseAgentIds : [];
  const boundIds = [...new Set([...plainIds, ...databaseAgentIds])];
  const plain = new Set(plainIds);
  const bound = (
    await Promise.all(boundIds.map((agentId) => getAgentById(env, agentId)))
  ).filter((agent): agent is NonNullable<typeof agent> => agent !== null);
  const [triggerRows, dbCalls, grantedCalls] = await Promise.all([
    Promise.all(bound.map((agent) => readTriggers(env, agent.id))),
    Promise.all(bound.map((agent) => readAgentDbCalls(env, agent.id))),
    focus?.agentsConfigured
      ? readAppAgentDbCalls(env, appId, databaseAgentIds)
      : Promise.resolve(new Map<string, string[]>()),
  ]);
  return {
    tools,
    agents: bound.map((agent, index) => {
      const triggers = triggerRows[index]!;
      const database = dbCalls[index] ?? [];
      const allowed = new Set(grantedCalls.get(agent.id) ?? []);
      return {
        id: agent.id,
        name: agent.name,
        plainLanguage: plain.has(agent.id),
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
    databaseAgentIds,
    databaseCalls: grantedCalls,
    workflows: await workflowsForApp(env, appId),
    ownerId: opened.ownerId,
  };
}

function withImplicitStore(tools: ToolPlugin[]): ToolPlugin[] {
  if (tools.some((tool) => tool.key === INTERFACE_STORE_KEY)) return tools;
  const store = getToolPlugin(INTERFACE_STORE_KEY);
  return store ? [...tools, store] : tools;
}

async function focusOwned(env: Env, userId: string, appId: string): Promise<boolean> {
  return (await readApp(env, userId, appId)) !== null;
}

export async function interfaceToolChoices(env: Env, userId: string, appId: string): Promise<InterfaceToolChoice[] | null> {
  if (!(await focusOwned(env, userId, appId))) return null;
  const [catalog, focus] = await Promise.all([loadToolCatalog(env), readAppFocus(env, appId)]);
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
  if (!(await focusOwned(env, userId, appId))) return null;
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
  await writeAppTools(env, appId, chosen);
  return interfaceToolChoices(env, userId, appId);
}

export async function interfaceAgentChoices(
  env: Env,
  userId: string,
  appId: string,
): Promise<InterfaceAgentChoice[] | null> {
  if (!(await focusOwned(env, userId, appId))) return null;
  const [agents, focus] = await Promise.all([listAgentsForUser(env, userId), readAppFocus(env, appId)]);
  const plainIds = selectConfiguredAgents(
    agents,
    focus?.agentsConfigured ?? false,
    focus?.agentIds ?? [],
    (agent) => agent.id,
  ).map((agent) => agent.id);
  const plain = new Set(plainIds);
  const grantIds = focus?.agentsConfigured
    ? [...new Set([...plainIds, ...(focus.databaseAgentIds ?? [])])]
    : [];
  const [dbCalls, granted] = await Promise.all([
    Promise.all(agents.map((agent) => readAgentDbCalls(env, agent.id))),
    focus?.agentsConfigured
      ? readAppAgentDbCalls(env, appId, grantIds)
      : Promise.resolve(new Map<string, string[]>()),
  ]);
  return agents.map((agent, index) => {
    const enabled = (dbCalls[index] ?? []).filter((call) => call.enabled);
    const grantedNames = new Set(granted.get(agent.id) ?? []);
    return {
      id: agent.id,
      name: agent.name,
      plainLanguage: plain.has(agent.id),
      shared: agent.role === "member",
      calls: enabled.map((call) => ({
        name: call.name,
        selected: grantedNames.has(call.name),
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
  if (!(await focusOwned(env, userId, appId))) return null;
  const agents = await listAgentsForUser(env, userId);
  const allowed = new Set(agents.map((agent) => agent.id));
  const chosen: AgentGrantInput[] = [];
  for (const grant of grants) {
    if (!allowed.has(grant.id) || chosen.some((item) => item.id === grant.id)) continue;
    if (!grant.plainLanguage && grant.calls.length === 0) continue;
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
  const plainIds = chosen.filter((grant) => grant.plainLanguage).map((grant) => grant.id);
  await writeAppAgents(env, appId, plainIds);
  await writeAppAgentDbCalls(env, appId, normalized);
  return interfaceAgentChoices(env, userId, appId);
}
