import { openInterface } from "../apps/apps-db.ts";
import { interfaceAgentChoices, interfaceToolChoices } from "../apps/app-focus.ts";
import { listAdminTools, listAgentToolViews } from "../tools/tools.ts";
import { readToolTriggerView } from "../tools/tool-trigger-run.ts";
import { readTriggers } from "../triggers/triggers-db.ts";
import {
  agentEntityConfig,
  appEntityConfig,
  toolEntityConfig,
  type AgentEntityConfig,
  type AppEntityConfig,
  type ToolEntityConfig,
} from "./entity-config.ts";

export async function loadToolEntityConfig(env: Env, key: string): Promise<ToolEntityConfig | null> {
  const tools = await listAdminTools(env);
  const tool = tools.find((item) => item.key === key);
  if (!tool) return null;
  const triggers = tool.private ? null : await readToolTriggerView(env, key);
  return toolEntityConfig(tool, triggers);
}

export async function loadAgentEntityConfig(
  env: Env,
  userId: string,
  agentId: string,
  agent: {
    name: string;
    provider: string;
    model: string;
  },
): Promise<AgentEntityConfig> {
  const [tools, triggers] = await Promise.all([
    listAgentToolViews(env, agentId, userId),
    readTriggers(env, agentId),
  ]);
  return agentEntityConfig(agent, tools, triggers);
}

export async function loadAppEntityConfig(env: Env, userId: string, appId: string): Promise<AppEntityConfig | null> {
  const opened = await openInterface(env, userId, appId);
  if (!opened || !("record" in opened)) return null;
  const [tools, agents] = await Promise.all([
    interfaceToolChoices(env, userId, appId),
    interfaceAgentChoices(env, userId, appId),
  ]);
  if (!tools || !agents) return null;
  return appEntityConfig(
    opened.record,
    tools,
    agents.map((agent) => ({
      name: agent.name,
      selected: agent.plainLanguage || agent.calls.some((call) => call.selected),
    })),
  );
}
