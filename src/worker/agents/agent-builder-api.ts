import { isAdminEmail } from "../auth/admins.ts";
import { editingForUser, sectionsForUser } from "../access/groups-db.ts";
import { readUser } from "../access/users-db.ts";
import { findOffer, type LlmModelRef } from "../../llm-providers.ts";
import { isToolEnabled, toolAgentClosed, toolPickerClosed } from "../../tools/select.ts";
import { readLlmOffers } from "../llm/llm-config.ts";
import { listAgentToolViews, loadToolCatalog, saveAgentTools } from "../tools/tools.ts";
import { toolPickerKeysForUser } from "../access/groups-db.ts";
import { toolKeyInPickerGrant } from "../access/groups.ts";
import { listAllToolPresets, presetCallableKey, presetCapable } from "../tools/tool-preset.ts";
import type { ToolGrantInput } from "../tools/tool-preset-grants.ts";
import { readAgentDbCalls, writeAgentDbCalls } from "./agent-db-call-db.ts";
import type { AgentDbCall } from "./agent-db-call.ts";
import { deleteOwnedAgent, ensureAgentChat, readAgentStoreTables } from "./agent-stub.ts";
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
  const [models, toolViews, calls, tables] = await Promise.all([
    readLlmOffers(env),
    listAgentToolViews(env, agentId, userId),
    readAgentDbCalls(env, agentId),
    readAgentStoreTables(env, userId, agentId),
  ]);
  return {
    agent: agentDetailView(
      agent,
      toolViews
        .filter((tool) => tool.selected)
        .map((tool) => ({
          key: tool.key,
          full: tool.full,
          presets: tool.presets.filter((preset) => preset.selected).map((preset) => preset.name),
        })),
      calls,
      tables,
    ),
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
  const account = await accountAdmin(env, userId);
  if ("error" in account) return account.error;
  const sections = await sectionsForUser(env, userId, account.admin);
  if (!sections.includes("agents")) return "This section is not open to you.";
  return null;
}

async function agentsEditError(env: Env, userId: string): Promise<string | null> {
  const account = await accountAdmin(env, userId);
  if ("error" in account) return account.error;
  const editing = await editingForUser(env, userId, account.admin);
  if (!editing.includes("agents")) return "Editing is not open for this section.";
  return null;
}

async function accountAdmin(env: Env, userId: string): Promise<{ admin: boolean } | { error: string }> {
  const user = await readUser(env, userId);
  if (!user) return { error: "Sign in with Google." };
  return { admin: isAdminEmail(env.ADMIN_EMAILS, user.email) };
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

function agentDetailView(agent: AgentRow, tools: ToolGrantInput[], calls: AgentDbCall[], tables: OwnedTable[] | null) {
  return {
    ...agentSaveView(agent, tools),
    calls,
    tables: tables ?? [],
    ...(tables === null ? { tablesError: "The private database could not be read." } : {}),
  };
}
