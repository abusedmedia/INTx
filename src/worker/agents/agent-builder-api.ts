import { sectionAccessError } from "../access/builder-access.ts";
import { readUser } from "../access/users-db.ts";
import { findOffer, type LlmModelRef } from "../../llm-providers.ts";
import { isToolEnabled, toolAgentClosed, toolPickerClosed } from "../../tools/select.ts";
import { readLlmOffers } from "../llm/llm-config.ts";
import { listAgentToolViews, loadToolCatalog, saveAgentTools } from "../tools/tools.ts";
import { toolPickerKeysForUser } from "../access/groups-db.ts";
import { toolKeyInPickerGrant } from "../access/groups.ts";
import { listAllToolPresets, presetCallableKey, presetCapable } from "../tools/tool-preset.ts";
import type { ToolGrantInput } from "../tools/tool-preset-grants.ts";
import { readAgentGrants } from "../apps/app-selection.ts";
import { readConnection } from "../tools/tool-connection.ts";
import { readTriggers, rotateApiToken } from "../triggers/triggers-db.ts";
import { saveAndSyncTriggers } from "../triggers/trigger-settings.ts";
import { isTriggerInput, type TriggerInput } from "../triggers/triggers.ts";
import { listAgentWorkflowChoices, saveAgentWorkflowChoices } from "../workflows/grants.ts";
import { readAgentDbCalls, writeAgentDbCalls } from "./agent-db-call-db.ts";
import type { AgentDbCall } from "./agent-db-call.ts";
import { listAgentCallableChoices, saveAgentCallableChoices } from "./agent-callables.ts";
import { readAgentFileCalls, writeAgentFileCalls } from "./agent-file-call-db.ts";
import { readAgentFileCallsInput } from "./agent-file-call.ts";
import { ownedSchemaChangeError, STORE_SCHEMA } from "./agent-store.ts";
import { deleteOwnedAgent, ensureAgentChat, readAgentStoreTables, runAgentStore } from "./agent-stub.ts";
import {
  agentSavePlan,
  agentToolGrantsError,
  readAgentCallsArgs,
  type AgentSavePlan,
} from "./agent-builder-plan.ts";
import { readAgentPrompt, resolveStoredAgentModel } from "./agent-settings.ts";
import type { AgentSharing } from "./agent-sharing.ts";
import { createAgent, getAgentForOwner, updateAgentForOwner, listAgentsForOwner, type AgentRow } from "./agents-db.ts";
import type { OwnedTable } from "./agent-store.ts";

type ToolPresetInfo = { name: string; key: string; description: string };
type ToolChoice = { key: string; name: string; description: string; presets: ToolPresetInfo[] };

export async function listOwnedAgents(
  env: Env,
  userId: string,
): Promise<
  | {
      agents: { id: string; name: string; provider: string; model: string; sharing: AgentSharing }[];
      models: LlmModelRef[];
      tools: ToolChoice[];
    }
  | { error: string }
> {
  const closed = await agentsOpenError(env, userId);
  if (closed) return { error: closed };
  const [agents, models, tools] = await Promise.all([
    listAgentsForOwner(env, userId),
    readLlmOffers(env),
    offeredTools(env, userId),
  ]);
  return {
    agents: agents.map((agent) => ({
      id: agent.id,
      name: agent.name,
      provider: agent.provider,
      model: agent.model,
      sharing: agent.sharing,
    })),
    models,
    tools,
  };
}

export async function readOwnedAgentForBuilder(
  env: Env,
  userId: string,
  agentId: string,
): Promise<
  | {
      agent: ReturnType<typeof agentDetailView>;
      models: LlmModelRef[];
      tools: ToolChoice[];
    }
  | { error: string }
> {
  const closed = await agentsOpenError(env, userId);
  if (closed) return { error: closed };
  const agent = await getAgentForOwner(env, userId, agentId);
  if (!agent) return { error: "Agent not found." };
  const [models, toolViews, calls, tables, triggers, files, agents, workflows, user] = await Promise.all([
    readLlmOffers(env),
    listAgentToolViews(env, agentId, userId),
    readAgentDbCalls(env, agentId),
    readAgentStoreTables(env, userId, agentId),
    readTriggers(env, agentId),
    readAgentFileCalls(env, agentId),
    listAgentCallableChoices(env, userId, agentId),
    listAgentWorkflowChoices(env, userId, agentId),
    readUser(env, userId),
  ]);
  const grants = toolViews
    .filter((tool) => tool.selected)
    .map((tool) => ({
      key: tool.key,
      full: tool.full,
      presets: tool.presets.filter((preset) => preset.selected).map((preset) => preset.name),
    }));
  const connections = user
    ? await connectionViews(
        env,
        user,
        agentId,
        grants.map((tool) => tool.key),
      )
    : [];
  return {
    agent: agentDetailView(agent, grants, calls, tables, {
      triggers,
      files,
      agents,
      workflows,
      connections,
    }),
    models,
    tools: toolViews.map((tool) => ({
      key: tool.key,
      name: tool.name,
      description: tool.description,
      presets: tool.presets.map((preset) => ({
        name: preset.name,
        key: preset.key,
        description: preset.description,
      })),
    })),
  };
}

export async function saveOwnedAgent(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ agent: ReturnType<typeof agentSaveView>; created: boolean } | { error: string }> {
  const closed = await agentsEditError(env, userId);
  if (closed) return { error: closed };
  if (args.agentId !== undefined && typeof args.agentId !== "string") return { error: "Name the agent." };
  const agentId = typeof args.agentId === "string" ? args.agentId.trim() : "";
  const current = agentId ? await getAgentForOwner(env, userId, agentId) : null;
  if (agentId && !current) return { error: "Agent not found." };
  const plan = agentSavePlan(current, args);
  if ("error" in plan) return plan;
  const model = await chosenModel(env, plan);
  if (model && "error" in model) return model;
  const tools = await offeredTools(env, userId);
  if (plan.tools) {
    const allowed = new Map(tools.map((tool) => [tool.key, new Set(tool.presets.map((preset) => preset.name))]));
    const invalid = agentToolGrantsError(plan.tools, allowed);
    if (invalid) return { error: invalid };
  }
  if (!current) return createOwnedAgent(env, userId, plan, model);
  return updateOwnedAgent(env, userId, current, plan, model);
}

export async function saveOwnedAgentCalls(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ calls: AgentDbCall[] } | { error: string }> {
  const closed = await agentsEditError(env, userId);
  if (closed) return { error: closed };
  if (typeof args.agentId !== "string" || !args.agentId.trim()) return { error: "Name the agent." };
  const agentId = args.agentId.trim();
  const agent = await getAgentForOwner(env, userId, agentId);
  if (!agent) return { error: "Agent not found." };
  const read = readAgentCallsArgs(args);
  if ("error" in read) return read;
  await writeAgentDbCalls(env, agent.id, read.calls);
  return { calls: read.calls };
}

async function createOwnedAgent(
  env: Env,
  userId: string,
  plan: AgentSavePlan,
  model: LlmModelRef | null,
): Promise<{ agent: ReturnType<typeof agentSaveView>; created: boolean } | { error: string }> {
  const resolved = model ?? (await resolveStoredAgentModel(env));
  const instructions = plan.instructions ?? (await readAgentPrompt(env));
  const agent = await createAgent(env, userId, plan.name, instructions, resolved.provider, resolved.model);
  try {
    await ensureAgentChat(env, userId, agent.id);
    let saved = agent;
    if (plan.sharing && plan.sharing !== saved.sharing) {
      const updated = await updateAgentForOwner(env, userId, agent.id, { sharing: plan.sharing });
      if (!updated || "error" in updated) {
        await deleteOwnedAgent(env, userId, agent.id).catch(() => false);
        return { error: updated && "error" in updated ? updated.error : "The agent could not be created." };
      }
      saved = updated;
    }
    if (plan.tools) await saveAgentTools(env, agent.id, plan.tools, userId);
    return { agent: agentSaveView(saved, plan.tools ?? []), created: true };
  } catch (error) {
    await deleteOwnedAgent(env, userId, agent.id).catch(() => false);
    const message = error instanceof Error ? error.message : "The agent could not be created.";
    return { error: message };
  }
}

async function updateOwnedAgent(
  env: Env,
  userId: string,
  current: AgentRow,
  plan: AgentSavePlan,
  model: LlmModelRef | null,
): Promise<{ agent: ReturnType<typeof agentSaveView>; created: boolean } | { error: string }> {
  const patch: {
    name?: string;
    instructions?: string;
    provider?: string;
    model?: string;
    sharing?: AgentSharing;
  } = {};
  if (plan.name !== current.name) patch.name = plan.name;
  if (plan.instructions !== undefined) patch.instructions = plan.instructions;
  if (model) {
    patch.provider = model.provider;
    patch.model = model.model;
  }
  if (plan.sharing) patch.sharing = plan.sharing;
  let saved = current;
  if (Object.keys(patch).length > 0) {
    const updated = await updateAgentForOwner(env, userId, current.id, patch);
    if (!updated) return { error: "Agent not found." };
    if ("error" in updated) return updated;
    saved = updated;
  }
  if (plan.tools) await saveAgentTools(env, saved.id, plan.tools, userId);
  const tools = plan.tools ?? (await selectedToolGrants(env, userId, saved.id));
  return { agent: agentSaveView(saved, tools), created: false };
}

async function chosenModel(
  env: Env,
  plan: AgentSavePlan,
): Promise<LlmModelRef | null | { error: string }> {
  if (!plan.model) return null;
  const offers = await readLlmOffers(env);
  const found = findOffer(offers, plan.model.provider, plan.model.model);
  if (!found) return { error: "Choose a model from the available list." };
  return found;
}

async function offeredTools(env: Env, userId: string): Promise<ToolChoice[]> {
  const [catalog, allPresets, groupKeys] = await Promise.all([
    loadToolCatalog(env),
    listAllToolPresets(env),
    toolPickerKeysForUser(env, userId),
  ]);
  return catalog.tools
    .filter(
      (plugin) =>
        isToolEnabled(catalog.enabled, plugin.key) &&
        !toolAgentClosed(plugin.key) &&
        !toolPickerClosed(plugin.key) &&
        toolKeyInPickerGrant(plugin.key, groupKeys),
    )
    .map((plugin) => {
      const enabledPresets = presetCapable(catalog.instances.get(plugin.key))
        ? (allPresets.get(plugin.key) ?? []).filter((preset) => preset.enabled)
        : [];
      return {
        key: plugin.key,
        name: plugin.name,
        description: plugin.description,
        presets: enabledPresets.map((preset) => ({
          name: preset.name,
          key: presetCallableKey(plugin.key, preset.name),
          description: preset.description,
        })),
      };
    });
}

async function selectedToolGrants(env: Env, userId: string, agentId: string): Promise<ToolGrantInput[]> {
  const views = await listAgentToolViews(env, agentId, userId);
  return views
    .filter((tool) => tool.selected)
    .map((tool) => ({
      key: tool.key,
      full: tool.full,
      presets: tool.presets.filter((preset) => preset.selected).map((preset) => preset.name),
    }));
}

async function agentsOpenError(env: Env, userId: string): Promise<string | null> {
  return sectionAccessError(env, userId, "agents", "read");
}

async function agentsEditError(env: Env, userId: string): Promise<string | null> {
  return sectionAccessError(env, userId, "agents", "write");
}

const TRIGGER_KEYS = [
  "scheduleEnabled",
  "scheduleCron",
  "scheduleInput",
  "apiEnabled",
  "apiResponseSchema",
  "webhookEnabled",
  "webhookUrl",
  "mcpEnabled",
] as const;

export async function saveOwnedAgentAgents(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ agents: Awaited<ReturnType<typeof listAgentCallableChoices>> } | { error: string }> {
  const owned = await ownedAgent(env, userId, args.agentId, "write");
  if ("error" in owned) return owned;
  const grants = readAgentGrants(args.agents);
  if (!grants) return { error: "Choose agents from the open list." };
  return { agents: await saveAgentCallableChoices(env, userId, owned.agent.id, grants) };
}

export async function saveOwnedAgentWorkflows(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ workflows: Awaited<ReturnType<typeof listAgentWorkflowChoices>> } | { error: string }> {
  const owned = await ownedAgent(env, userId, args.agentId, "write");
  if ("error" in owned) return owned;
  if (!Array.isArray(args.ids) || args.ids.some((id) => typeof id !== "string")) {
    return { error: "Choose workflows you own." };
  }
  return { workflows: await saveAgentWorkflowChoices(env, userId, owned.agent.id, args.ids) };
}

export async function saveOwnedAgentTriggers(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ triggers: Awaited<ReturnType<typeof readTriggers>>; apiToken?: string } | { error: string }> {
  const writing = wantsTriggerWrite(args);
  const owned = await ownedAgent(env, userId, args.agentId, writing ? "write" : "read");
  if ("error" in owned) return owned;
  if (!writing) return { triggers: await readTriggers(env, owned.agent.id) };
  let saved: { triggers: Awaited<ReturnType<typeof readTriggers>>; apiToken?: string } | { error: string } = {
    triggers: await readTriggers(env, owned.agent.id),
  };
  if (triggerFieldsPresent(args)) {
    if (!isTriggerInput(args)) return { error: "Send the agent trigger settings." };
    const wrote = await saveAndSyncTriggers(env, userId, owned.agent.id, args as TriggerInput);
    if ("error" in wrote) return wrote;
    saved = wrote;
  }
  if (args.rotateApiToken === true) {
    const current = "triggers" in saved ? saved.triggers : await readTriggers(env, owned.agent.id);
    if (!current.apiEnabled) return { error: "Turn on the API and save before creating a token." };
    const rotated = await rotateApiToken(env, owned.agent.id);
    return { triggers: { ...current, apiTokenPrefix: rotated.apiTokenPrefix }, apiToken: rotated.apiToken };
  }
  return saved;
}

export async function saveOwnedAgentFiles(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ files: Awaited<ReturnType<typeof readAgentFileCalls>> } | { error: string }> {
  const owned = await ownedAgent(env, userId, args.agentId, "write");
  if ("error" in owned) return owned;
  const read = readAgentFileCallsInput({ files: args.calls });
  if ("error" in read) return read;
  await writeAgentFileCalls(env, owned.agent.id, read.calls);
  return { files: read.calls };
}

export async function saveOwnedAgentSchema(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ result: unknown } | { error: string }> {
  const owned = await ownedAgent(env, userId, args.agentId, "write");
  if ("error" in owned) return owned;
  const statement = typeof args.statement === "string" ? args.statement : "";
  const invalid = ownedSchemaChangeError(statement);
  if (invalid) return { error: invalid };
  const text = await runAgentStore(env, userId, owned.agent.id, STORE_SCHEMA, { statement });
  if (text === null) return { error: "Write one SQL statement." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { error: "The statement failed." };
  }
  if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string") {
    return { error: parsed.error };
  }
  return { result: parsed };
}

async function ownedAgent(
  env: Env,
  userId: string,
  agentId: unknown,
  mode: "read" | "write",
): Promise<{ agent: AgentRow } | { error: string }> {
  const closed = mode === "write" ? await agentsEditError(env, userId) : await agentsOpenError(env, userId);
  if (closed) return { error: closed };
  if (typeof agentId !== "string" || !agentId.trim()) return { error: "Name the agent." };
  const agent = await getAgentForOwner(env, userId, agentId.trim());
  if (!agent) return { error: "Agent not found." };
  return { agent };
}

function triggerFieldsPresent(args: Record<string, unknown>): boolean {
  return TRIGGER_KEYS.some((key) => key in args);
}

function wantsTriggerWrite(args: Record<string, unknown>): boolean {
  return triggerFieldsPresent(args) || args.rotateApiToken === true;
}

async function connectionViews(
  env: Env,
  user: { id: string; email: string },
  agentId: string,
  keys: string[],
): Promise<
  {
    toolKey: string;
    name: string;
    mode: string;
    connected: boolean;
    usingSecret: boolean;
    canConnect: boolean;
    connectedBy: { name: string; email: string } | null;
  }[]
> {
  const views = [];
  for (const key of keys) {
    const status = await readConnection(env, user, key, "", agentId);
    if ("error" in status) continue;
    views.push({
      toolKey: status.toolKey,
      name: status.name,
      mode: status.mode,
      connected: status.connected,
      usingSecret: status.usingSecret,
      canConnect: status.canConnect,
      connectedBy: status.connectedBy,
    });
  }
  return views;
}

function agentSaveView(agent: AgentRow, tools: ToolGrantInput[]) {
  return {
    id: agent.id,
    name: agent.name,
    instructions: agent.instructions,
    provider: agent.provider,
    model: agent.model,
    sharing: agent.sharing,
    tools,
  };
}

function agentDetailView(
  agent: AgentRow,
  tools: ToolGrantInput[],
  calls: AgentDbCall[],
  tables: OwnedTable[] | null,
  extra: {
    triggers: Awaited<ReturnType<typeof readTriggers>>;
    files: Awaited<ReturnType<typeof readAgentFileCalls>>;
    agents: Awaited<ReturnType<typeof listAgentCallableChoices>>;
    workflows: Awaited<ReturnType<typeof listAgentWorkflowChoices>>;
    connections: Awaited<ReturnType<typeof connectionViews>>;
  },
) {
  return {
    ...agentSaveView(agent, tools),
    calls,
    tables: tables ?? [],
    ...(tables === null ? { tablesError: "The private database could not be read." } : {}),
    triggers: extra.triggers,
    files: extra.files,
    agents: extra.agents,
    workflows: extra.workflows,
    connections: extra.connections,
  };
}
