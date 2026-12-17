import { filterPickerToolRows, pickableToolKeySet } from "../access/groups.ts";
import { toolPickerKeysForUser } from "../access/groups-db.ts";
import { readAgentDbCalls } from "../agents/agent-db-call-db";
import { readAgentAgentSelection, readAgentToolSelection } from "../tools/tools-db";
import {
  listAgentAgentDbGrantCalleeIds,
  readAgentAgentDbCalls,
  readAppAgentDbCalls,
  writeAppAgentDbCalls,
} from "../agents/agent-db-call-grants";
import { readAgentFileCalls } from "../agents/agent-file-call-db";
import {
  listAgentAgentFileGrantCalleeIds,
  readAgentAgentFileCalls,
  readAppAgentFileCalls,
  writeAppAgentFileCalls,
} from "../agents/agent-file-call-grants";
import { artifactsEnabled } from "../../tools/artifacts/binding";
import { selectConfiguredAgents } from "../agents/agent-functions";
import { getAgentById, listAgentsForUser } from "../agents/agents-db";
import { isToolEnabled, selectAgentTools, toolPickerClosed } from "../../tools/select.ts";
import type { ToolPlugin } from "../../tools/types.ts";
import { expandMcpServers, loadToolCatalog, type ToolPresetChoice } from "../tools/tools";
import { buildPresetPlugin, listAllToolPresets, presetCallableKey, presetCapable } from "../tools/tool-preset.ts";
import { readAgentToolPresets, readAppToolPresets, writeAppToolPresets, type ToolGrantInput } from "../tools/tool-preset-grants.ts";
import { readTriggers } from "../triggers/triggers-db";
import type { AgentGrantInput } from "./app-selection";
import { openInterface, readApp, readAppFocus, readAppHostAgentId, writeAppAgents, writeAppTools, type AppFocusRows } from "./apps-db";
import { workflowsForAgent, workflowsForApp } from "../workflows/grants";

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
  fileCalls: FocusDbCall[];
};

export type InterfaceToolChoice = {
  key: string;
  name: string;
  description: string;
  selected: boolean;
  full: boolean;
  presets: ToolPresetChoice[];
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
  fileCalls: InterfaceAgentCallChoice[];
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
  fileAgentIds: string[];
  fileCalls: Map<string, string[]>;
  workflows: { id: string; name: string; inputSchema: string }[];
  ownerId: string;
} | null> {
  const opened = await openInterface(env, userId, appId);
  if (!opened || !("record" in opened)) return null;
  const hostId = await readAppHostAgentId(env, appId);
  const [catalog, appFocus, allPresets, appPresets] = await Promise.all([
    loadToolCatalog(env),
    readAppFocus(env, appId),
    listAllToolPresets(env),
    readAppToolPresets(env, appId),
  ]);
  const host = hostId ? await hostFocusRows(env, hostId) : null;
  const focus = host?.rows ?? appFocus;
  const grantedPresets = host?.presets ?? appPresets;
  const selected = selectAgentTools(
    catalog.tools,
    catalog.enabled,
    focus?.toolsConfigured ?? false,
    focus?.toolKeys ?? [],
  );
  const expanded = await expandMcpServers(env, selected, catalog, userId);
  const presetPlugins: ToolPlugin[] = [];
  if (focus?.toolsConfigured) {
    const enabledByKey = new Map(
      catalog.tools
        .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
        .map((plugin) => [plugin.key, plugin]),
    );
    for (const [toolKey, names] of grantedPresets) {
      const base = enabledByKey.get(toolKey);
      if (!base || !presetCapable(catalog.instances.get(toolKey))) continue;
      const available = new Map(
        (allPresets.get(toolKey) ?? []).filter((preset) => preset.enabled).map((preset) => [preset.name, preset]),
      );
      for (const name of names) {
        const preset = available.get(name);
        if (preset) presetPlugins.push(buildPresetPlugin(base, preset));
      }
    }
  }
  const tools = [...expanded, ...presetPlugins];
  const plainIds = focus?.agentsConfigured ? focus.agentIds : [];
  const databaseAgentIds = focus?.agentsConfigured ? focus.databaseAgentIds : [];
  const fileAgentIds = focus?.agentsConfigured ? focus.fileAgentIds : [];
  const boundIds = [...new Set([...plainIds, ...databaseAgentIds, ...fileAgentIds])];
  const plain = new Set(plainIds);
  const bound = (
    await Promise.all(boundIds.map((agentId) => getAgentById(env, agentId)))
  ).filter((agent): agent is NonNullable<typeof agent> => agent !== null);
  const filesOn = artifactsEnabled(env);
  const otherDbIds = hostId ? databaseAgentIds.filter((id) => id !== hostId) : [];
  const otherFileIds = hostId ? fileAgentIds.filter((id) => id !== hostId) : [];
  const [triggerRows, dbCalls, appGrantedCalls, agentFileCalls, appGrantedFiles, hostDbGrants, hostFileGrants] =
    await Promise.all([
      Promise.all(bound.map((agent) => readTriggers(env, agent.id))),
      Promise.all(bound.map((agent) => readAgentDbCalls(env, agent.id))),
      !hostId && focus?.agentsConfigured
        ? readAppAgentDbCalls(env, appId, databaseAgentIds)
        : Promise.resolve(new Map<string, string[]>()),
      filesOn
        ? Promise.all(bound.map((agent) => readAgentFileCalls(env, agent.id)))
        : Promise.resolve(bound.map(() => [])),
      !hostId && focus?.agentsConfigured && filesOn
        ? readAppAgentFileCalls(env, appId, fileAgentIds)
        : Promise.resolve(new Map<string, string[]>()),
      hostId ? readAgentAgentDbCalls(env, hostId, otherDbIds) : Promise.resolve(new Map<string, string[]>()),
      hostId && filesOn
        ? readAgentAgentFileCalls(env, hostId, otherFileIds)
        : Promise.resolve(new Map<string, string[]>()),
    ]);
  const grantedCalls = hostId ? hostCallMap(hostId, bound, dbCalls, hostDbGrants) : appGrantedCalls;
  const grantedFileCalls = hostId ? hostCallMap(hostId, bound, agentFileCalls, hostFileGrants) : appGrantedFiles;
  return {
    tools,
    agents: bound.map((agent, index) => {
      const triggers = triggerRows[index]!;
      const database = dbCalls[index] ?? [];
      const files = agentFileCalls[index] ?? [];
      const allowed = new Set(grantedCalls.get(agent.id) ?? []);
      const allowedFiles = new Set(grantedFileCalls.get(agent.id) ?? []);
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
        fileCalls: files
          .filter((call) => call.enabled && call.outputSchema.trim() && allowedFiles.has(call.name))
          .map((call) => ({
            name: call.name,
            inputSchema: call.inputSchema,
            outputSchema: call.outputSchema,
          })),
      };
    }),
    databaseAgentIds,
    databaseCalls: grantedCalls,
    fileAgentIds,
    fileCalls: grantedFileCalls,
    workflows: hostId ? await workflowsForAgent(env, hostId) : await workflowsForApp(env, appId),
    ownerId: opened.ownerId,
  };
}

async function hostFocusRows(
  env: Env,
  hostId: string,
): Promise<{ rows: AppFocusRows; presets: Map<string, string[]> } | null> {
  const agent = await getAgentById(env, hostId);
  if (!agent) return null;
  const [tools, presets, others, dbCallees, fileCallees] = await Promise.all([
    readAgentToolSelection(env, hostId),
    readAgentToolPresets(env, hostId),
    readAgentAgentSelection(env, hostId),
    listAgentAgentDbGrantCalleeIds(env, hostId),
    listAgentAgentFileGrantCalleeIds(env, hostId),
  ]);
  const plainIds = others.configured ? others.ids.filter((id) => id !== hostId) : [];
  return {
    presets,
    rows: {
      toolsConfigured: tools.configured,
      toolKeys: tools.keys,
      agentsConfigured: true,
      agentIds: plainIds,
      databaseAgentIds: [hostId, ...dbCallees.filter((id) => id !== hostId)],
      fileAgentIds: [hostId, ...fileCallees.filter((id) => id !== hostId)],
    },
  };
}

function hostCallMap(
  hostId: string,
  agents: { id: string }[],
  calls: { name: string; enabled: boolean; outputSchema: string }[][],
  otherGrants: Map<string, string[]>,
): Map<string, string[]> {
  const map = new Map(otherGrants);
  const hostIndex = agents.findIndex((agent) => agent.id === hostId);
  const hostCalls = hostIndex >= 0 ? (calls[hostIndex] ?? []) : [];
  map.set(
    hostId,
    hostCalls.filter((call) => call.enabled && call.outputSchema.trim()).map((call) => call.name),
  );
  return map;
}

async function focusOwned(env: Env, userId: string, appId: string): Promise<boolean> {
  return (await readApp(env, userId, appId)) !== null;
}

export async function interfaceToolChoices(env: Env, userId: string, appId: string): Promise<InterfaceToolChoice[] | null> {
  if (!(await focusOwned(env, userId, appId))) return null;
  const [catalog, focus, allPresets, grantedPresets, groupKeys] = await Promise.all([
    loadToolCatalog(env),
    readAppFocus(env, appId),
    listAllToolPresets(env),
    readAppToolPresets(env, appId),
    toolPickerKeysForUser(env, userId),
  ]);
  const fullSelected = new Set(
    selectAgentTools(catalog.tools, catalog.enabled, focus?.toolsConfigured ?? false, focus?.toolKeys ?? []).map(
      (plugin) => plugin.key,
    ),
  );
  const choices = catalog.tools
    .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
    .map((plugin) => {
      const meta = catalog.instances.get(plugin.key);
      const enabledPresets = presetCapable(meta)
        ? (allPresets.get(plugin.key) ?? []).filter((preset) => preset.enabled)
        : [];
      const granted = new Set(focus?.toolsConfigured ? (grantedPresets.get(plugin.key) ?? []) : []);
      const presets: ToolPresetChoice[] = enabledPresets.map((preset) => ({
        name: preset.name,
        key: presetCallableKey(plugin.key, preset.name),
        description: preset.description,
        selected: granted.has(preset.name),
      }));
      const full = fullSelected.has(plugin.key);
      return {
        key: plugin.key,
        name: plugin.name,
        description: plugin.description,
        full,
        selected: full || presets.some((preset) => preset.selected),
        presets,
      };
    });
  return filterPickerToolRows(choices, groupKeys);
}

export async function saveInterfaceToolChoices(
  env: Env,
  userId: string,
  appId: string,
  input: readonly ToolGrantInput[] | readonly string[],
): Promise<InterfaceToolChoice[] | null> {
  if (!(await focusOwned(env, userId, appId))) return null;
  const [catalog, allPresets, groupKeys] = await Promise.all([
    loadToolCatalog(env),
    listAllToolPresets(env),
    toolPickerKeysForUser(env, userId),
  ]);
  const deploymentKeys = catalog.tools
    .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
    .map((plugin) => plugin.key);
  const allowed = pickableToolKeySet(deploymentKeys, groupKeys);
  const grants: ToolGrantInput[] = input.map((item) =>
    typeof item === "string" ? { key: item, full: true, presets: [] } : item,
  );
  const fullKeys: string[] = [];
  const presetGrants: { key: string; presets: string[] }[] = [];
  const seen = new Set<string>();
  for (const grant of grants) {
    if (!allowed.has(grant.key) || seen.has(grant.key)) continue;
    seen.add(grant.key);
    if (grant.full) fullKeys.push(grant.key);
    const meta = catalog.instances.get(grant.key);
    if (presetCapable(meta) && grant.presets.length > 0) {
      const enabledNames = new Set(
        (allPresets.get(grant.key) ?? []).filter((preset) => preset.enabled).map((preset) => preset.name),
      );
      const chosenPresets: string[] = [];
      for (const name of grant.presets) {
        if (enabledNames.has(name) && !chosenPresets.includes(name)) chosenPresets.push(name);
      }
      if (chosenPresets.length > 0) presetGrants.push({ key: grant.key, presets: chosenPresets });
    }
  }
  await writeAppTools(env, appId, fullKeys);
  await writeAppToolPresets(env, appId, presetGrants);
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
    ? [...new Set([...plainIds, ...(focus.databaseAgentIds ?? []), ...(focus.fileAgentIds ?? [])])]
    : [];
  const filesOn = artifactsEnabled(env);
  const [dbCalls, granted, fileRows, fileGranted] = await Promise.all([
    Promise.all(agents.map((agent) => readAgentDbCalls(env, agent.id))),
    focus?.agentsConfigured
      ? readAppAgentDbCalls(env, appId, grantIds)
      : Promise.resolve(new Map<string, string[]>()),
    filesOn
      ? Promise.all(agents.map((agent) => readAgentFileCalls(env, agent.id)))
      : Promise.resolve(agents.map(() => [])),
    focus?.agentsConfigured && filesOn
      ? readAppAgentFileCalls(env, appId, grantIds)
      : Promise.resolve(new Map<string, string[]>()),
  ]);
  return agents.map((agent, index) => {
    const enabled = (dbCalls[index] ?? []).filter((call) => call.enabled);
    const enabledFiles = (fileRows[index] ?? []).filter((call) => call.enabled);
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
    if (!grant.plainLanguage && grant.calls.length === 0 && (grant.fileCalls ?? []).length === 0) continue;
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
  const enabledFilesByAgent = new Map(
    await Promise.all(
      chosen.map(async (grant) => {
        const calls = artifactsEnabled(env) ? await readAgentFileCalls(env, grant.id) : [];
        return [grant.id, new Set(calls.filter((call) => call.enabled).map((call) => call.name))] as const;
      }),
    ),
  );
  const fileNormalized = chosen.map((grant) => ({
    agentId: grant.id,
    calls: (grant.fileCalls ?? []).filter((name) => enabledFilesByAgent.get(grant.id)?.has(name)),
  }));
  const plainIds = chosen.filter((grant) => grant.plainLanguage).map((grant) => grant.id);
  await writeAppAgents(env, appId, plainIds);
  await writeAppAgentDbCalls(env, appId, normalized);
  await writeAppAgentFileCalls(env, appId, fileNormalized);
  return interfaceAgentChoices(env, userId, appId);
}
