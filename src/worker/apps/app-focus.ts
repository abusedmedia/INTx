import { getCodeApp } from "../../apps/index.ts";
import { mayCallAgents, offeredAgents } from "../agents/agent-functions";
import { listAgentsForUser, type VisibleAgent } from "../agents/agents-db";
import { selectChecked } from "./app-selection";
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
import { isToolEnabled, selectAgentTools } from "../../tools/select.ts";
import type { ToolPlugin } from "../../tools/types.ts";
import { listFunctionTools, type FunctionTool } from "../triggers/triggers-db";
import { expandMcpServers, loadToolCatalog } from "../tools/tools";

export type InterfaceToolChoice = {
  key: string;
  name: string;
  description: string;
  selected: boolean;
};

export type InterfaceAgentChoice = {
  id: string;
  name: string;
  selected: boolean;
  shared: boolean;
};

export async function interfaceFocus(
  env: Env,
  userId: string,
  appId: string,
): Promise<{ tools: ToolPlugin[]; agents: VisibleAgent[]; functions: FunctionTool[]; ownerId: string } | null> {
  const opened = await openInterface(env, userId, appId);
  if (!opened || !("record" in opened)) return null;
  const [catalog, agents, focus] = await Promise.all([
    loadToolCatalog(env),
    listAgentsForUser(env, userId),
    opened.kind === "code" ? readCodeAppFocus(env, appId) : readAppFocus(env, appId),
  ]);
  const tools = await expandMcpServers(
    env,
    selectAgentTools(catalog.tools, catalog.enabled, focus?.toolsConfigured ?? false, focus?.toolKeys ?? []),
    catalog,
  );
  const callable = offeredAgents(
    tools,
    selectChecked(agents, focus?.agentsConfigured ?? false, focus?.agentIds ?? [], (agent) => agent.id),
  );
  const functions = mayCallAgents(tools) ? await listFunctionTools(env, opened.ownerId, []) : [];
  return { tools, agents: callable, functions, ownerId: opened.ownerId };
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
    .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key))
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
    catalog.tools.filter((plugin) => isToolEnabled(catalog.enabled, plugin.key)).map((plugin) => plugin.key),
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
  const selected = new Set(
    selectChecked(agents, focus?.agentsConfigured ?? false, focus?.agentIds ?? [], (agent) => agent.id).map(
      (agent) => agent.id,
    ),
  );
  return agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    selected: selected.has(agent.id),
    shared: agent.role === "member",
  }));
}

export async function saveInterfaceAgentChoices(
  env: Env,
  userId: string,
  appId: string,
  ids: string[],
): Promise<InterfaceAgentChoice[] | null> {
  const found = await focusFor(env, userId, appId);
  if (!found) return null;
  const agents = await listAgentsForUser(env, userId);
  const allowed = new Set(agents.map((agent) => agent.id));
  const chosen: string[] = [];
  for (const id of ids) {
    if (allowed.has(id) && !chosen.includes(id)) chosen.push(id);
  }
  if (found.code) await writeCodeAppAgents(env, appId, chosen);
  else await writeAppAgents(env, appId, chosen);
  return interfaceAgentChoices(env, userId, appId);
}
