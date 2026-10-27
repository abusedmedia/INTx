import { getCodeApp } from "../../apps/index.ts";
import { listAgentsForUser, type VisibleAgent } from "../agents/agents-db";
import { selectChecked } from "./interface-selection";
import {
  openInterface,
  readCodeAppFocus,
  readInterface,
  readInterfaceFocus,
  writeCodeAppAgents,
  writeCodeAppTools,
  writeInterfaceAgents,
  writeInterfaceTools,
} from "./interfaces-db";
import { isToolEnabled, selectAgentTools } from "../../tools/select.ts";
import type { ToolPlugin } from "../../tools/types.ts";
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
  interfaceId: string,
): Promise<{ tools: ToolPlugin[]; agents: VisibleAgent[] } | null> {
  const opened = await openInterface(env, userId, interfaceId);
  if (!opened || !("record" in opened)) return null;
  const [catalog, agents, focus] = await Promise.all([
    loadToolCatalog(env),
    listAgentsForUser(env, userId),
    opened.kind === "code" ? readCodeAppFocus(env, interfaceId) : readInterfaceFocus(env, interfaceId),
  ]);
  return {
    tools: await expandMcpServers(
      env,
      selectAgentTools(catalog.tools, catalog.enabled, focus?.toolsConfigured ?? false, focus?.toolKeys ?? []),
      catalog,
    ),
    agents: selectChecked(agents, focus?.agentsConfigured ?? false, focus?.agentIds ?? [], (agent) => agent.id),
  };
}

async function focusFor(
  env: Env,
  userId: string,
  interfaceId: string,
): Promise<{ code: boolean } | null> {
  if (getCodeApp(interfaceId)) return { code: true };
  const record = await readInterface(env, userId, interfaceId);
  return record ? { code: false } : null;
}

export async function interfaceToolChoices(env: Env, userId: string, interfaceId: string): Promise<InterfaceToolChoice[] | null> {
  const found = await focusFor(env, userId, interfaceId);
  if (!found) return null;
  const [catalog, focus] = await Promise.all([
    loadToolCatalog(env),
    found.code ? readCodeAppFocus(env, interfaceId) : readInterfaceFocus(env, interfaceId),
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
  interfaceId: string,
  keys: string[],
): Promise<InterfaceToolChoice[] | null> {
  const found = await focusFor(env, userId, interfaceId);
  if (!found) return null;
  const catalog = await loadToolCatalog(env);
  const allowed = new Set(
    catalog.tools.filter((plugin) => isToolEnabled(catalog.enabled, plugin.key)).map((plugin) => plugin.key),
  );
  const chosen: string[] = [];
  for (const key of keys) {
    if (allowed.has(key) && !chosen.includes(key)) chosen.push(key);
  }
  if (found.code) await writeCodeAppTools(env, interfaceId, chosen);
  else await writeInterfaceTools(env, interfaceId, chosen);
  return interfaceToolChoices(env, userId, interfaceId);
}

export async function interfaceAgentChoices(
  env: Env,
  userId: string,
  interfaceId: string,
): Promise<InterfaceAgentChoice[] | null> {
  const found = await focusFor(env, userId, interfaceId);
  if (!found) return null;
  const [agents, focus] = await Promise.all([
    listAgentsForUser(env, userId),
    found.code ? readCodeAppFocus(env, interfaceId) : readInterfaceFocus(env, interfaceId),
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
  interfaceId: string,
  ids: string[],
): Promise<InterfaceAgentChoice[] | null> {
  const found = await focusFor(env, userId, interfaceId);
  if (!found) return null;
  const agents = await listAgentsForUser(env, userId);
  const allowed = new Set(agents.map((agent) => agent.id));
  const chosen: string[] = [];
  for (const id of ids) {
    if (allowed.has(id) && !chosen.includes(id)) chosen.push(id);
  }
  if (found.code) await writeCodeAppAgents(env, interfaceId, chosen);
  else await writeInterfaceAgents(env, interfaceId, chosen);
  return interfaceAgentChoices(env, userId, interfaceId);
}
