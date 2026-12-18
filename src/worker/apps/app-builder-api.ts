import { fieldsFromSchema, readResponseModel, schemaText } from "../../response-model.ts";
import { sectionAccessError } from "../access/builder-access.ts";
import { pickableToolKeySet } from "../access/groups.ts";
import { toolPickerKeysForUser } from "../access/groups-db.ts";
import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import { readAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { readAgentStoreTables } from "../agents/agent-stub.ts";
import { getAgentForOwner, listAgentsForUser } from "../agents/agents-db.ts";
import { loadToolCatalog } from "../tools/tools.ts";
import {
  listAllToolPresets,
  presetCapable,
  presetInputParameters,
} from "../tools/tool-preset.ts";
import { readToolGrantsInput } from "../tools/tool-preset-grants.ts";
import { applyAppDatabaseProposal } from "./app-database.ts";
import {
  readDatabaseProposalContent,
  type DatabaseProposal,
} from "./app-database-proposal.ts";
import { compileInterfaceSource } from "./app-compile.ts";
import {
  interfaceAgentChoices,
  interfaceToolChoices,
  saveInterfaceAgentChoices,
  saveInterfaceToolChoices,
} from "./app-focus.ts";
import { readAgentGrants, type AgentGrantInput } from "./app-selection.ts";
import { listAppWorkflowChoices, saveAppWorkflowChoices } from "../workflows/grants.ts";
import {
  defaultInterfaceName,
  normalizeInterfaceName,
} from "./app-source.ts";
import { planVersionTurn } from "./app-versions.ts";
import { appEditingLockedError } from "./app-editing-locked.ts";
import {
  commitInterfaceTurn,
  insertInterface,
  listApps,
  listAppVersions,
  readApp,
  readAppByAgentId,
  readAppFocus,
  renameApp,
} from "./apps-db.ts";

export {
  APP_BUILDER_MCP_NAMES,
  appsGuideText,
  isAppBuilderMcpName,
  type AppBuilderMcpName,
} from "./app-builder-names.ts";

export async function listOwnedApps(
  env: Env,
  ownerId: string,
): Promise<{ apps: { id: string; name: string }[] }> {
  const apps = await listApps(env, ownerId);
  return { apps: apps.map((app) => ({ id: app.id, name: app.name })) };
}

export async function readOwnedApp(
  env: Env,
  ownerId: string,
  appId: string,
): Promise<
  | {
      id: string;
      name: string;
      source: string;
      editingLocked: boolean;
      input: { name: string; type: string; description: string }[];
      tools: {
        key: string;
        name: string;
        description: string;
        parameters: string[];
        selected: boolean;
        full: boolean;
        presets: {
          name: string;
          key: string;
          description: string;
          parameters: string[];
          selected: boolean;
        }[];
      }[];
      agents: {
        id: string;
        name: string;
        plainLanguage: boolean;
        calls: {
          name: string;
          inputSchema: string;
          outputSchema: string;
          statement: string;
          params: string[];
          granted: boolean;
        }[];
        tables?: { name: string; columns: { name: string; type: string }[] }[];
      }[];
      workflows: { id: string; name: string; description: string; selected: boolean }[];
    }
  | { error: string }
> {
  const app = await readApp(env, ownerId, appId);
  if (!app) return { error: "App not found." };
  const [toolChoices, agentChoices, workflowChoices, catalog, focus, allPresets] = await Promise.all([
    interfaceToolChoices(env, ownerId, appId),
    interfaceAgentChoices(env, ownerId, appId),
    listAppWorkflowChoices(env, ownerId, appId),
    loadToolCatalog(env),
    readAppFocus(env, appId),
    listAllToolPresets(env),
  ]);
  if (!toolChoices || !agentChoices) return { error: "App not found." };
  const byKey = new Map(catalog.tools.map((plugin) => [plugin.key, plugin]));
  const tools = toolChoices.map((tool) => {
    const plugin = byKey.get(tool.key);
    const presetDefs = new Map((allPresets.get(tool.key) ?? []).map((preset) => [preset.name, preset]));
    return {
      key: tool.key,
      name: tool.name,
      description: tool.description,
      parameters: plugin ? Object.keys(plugin.parameters.properties).slice(0, 24) : [],
      selected: tool.selected,
      full: tool.full,
      presets: tool.presets.map((preset) => {
        const def = presetDefs.get(preset.name);
        const params = def ? presetInputParameters(def.inputSchema) : { properties: {} };
        return {
          name: preset.name,
          key: preset.key,
          description: preset.description,
          parameters: Object.keys(params.properties).slice(0, 24),
          selected: preset.selected,
        };
      }),
    };
  });
  const grantedAgentIds = new Set(
    focus?.agentsConfigured
      ? [...focus.agentIds, ...focus.databaseAgentIds, ...focus.fileAgentIds]
      : agentChoices
          .filter((agent) => agent.plainLanguage || agent.calls.some((call) => call.selected))
          .map((agent) => agent.id),
  );
  const agents = await Promise.all(
    agentChoices.map(async (agent) => {
      const calls = await readAgentDbCalls(env, agent.id);
      const enabled = calls.filter((call) => call.enabled);
      const granted = new Set(agent.calls.filter((call) => call.selected).map((call) => call.name));
      const row: {
        id: string;
        name: string;
        plainLanguage: boolean;
        calls: {
          name: string;
          inputSchema: string;
          outputSchema: string;
          statement: string;
          params: string[];
          granted: boolean;
        }[];
        tables?: { name: string; columns: { name: string; type: string }[] }[];
      } = {
        id: agent.id,
        name: agent.name,
        plainLanguage: agent.plainLanguage,
        calls: enabled.map((call) => ({
          name: call.name,
          inputSchema: call.inputSchema,
          outputSchema: call.outputSchema,
          statement: call.statement,
          params: call.params,
          granted: granted.has(call.name),
        })),
      };
      if (grantedAgentIds.has(agent.id) && enabled.length > 0) {
        const tables = await readAgentStoreTables(env, ownerId, agent.id);
        if (tables) row.tables = tables;
      }
      return row;
    }),
  );
  return {
    id: app.id,
    name: app.name,
    source: app.source,
    editingLocked: app.editingLocked,
    input: fieldsFromSchema(app.inputSchema).map((field) => ({
      name: field.name,
      type: field.type,
      description: field.description,
    })),
    tools,
    agents,
    workflows: workflowChoices,
  };
}

export async function saveOwnedApp(
  env: Env,
  ownerId: string,
  input: {
    appId?: string;
    name?: string;
    source?: string;
    inputFields?: unknown;
  },
): Promise<{ appId: string; name: string } | { error: string }> {
  const hasSource = typeof input.source === "string";
  const hasName = typeof input.name === "string";
  const hasInput = input.inputFields !== undefined;
  if (!hasSource && !hasName && !hasInput && !input.appId) {
    return { error: "Send a name, source, or input fields." };
  }

  let inputSchema: string | null = null;
  if (hasInput) {
    const read = readResponseModel(input.inputFields);
    if ("error" in read) return read;
    inputSchema = schemaText(read.fields);
  }

  if (!input.appId) {
    const named = normalizeInterfaceName(
      (typeof input.name === "string" && input.name.trim()) ||
        defaultInterfaceName((await listApps(env, ownerId)).length),
    );
    if ("error" in named) return named;
    const created = await insertInterface(env, ownerId, {
      name: named.name,
      prompt: "",
      html: "",
      css: "",
      js: "",
      provider: "",
      model: "",
    });
    if (!hasSource && inputSchema === null) return { appId: created.id, name: created.name };
    return saveExisting(env, ownerId, created.id, {
      name: hasName ? input.name : undefined,
      source: hasSource ? input.source : undefined,
      inputSchema,
    });
  }

  return saveExisting(env, ownerId, input.appId, {
    name: hasName ? input.name : undefined,
    source: hasSource ? input.source : undefined,
    inputSchema,
  });
}

async function saveExisting(
  env: Env,
  ownerId: string,
  appId: string,
  input: { name?: string; source?: string; inputSchema: string | null },
): Promise<{ appId: string; name: string } | { error: string }> {
  const current = await readApp(env, ownerId, appId);
  if (!current) return { error: "App not found." };
  const editing = appEditingLockedError(current);
  if (editing) return editing;

  let record = current;
  if (typeof input.name === "string") {
    const named = normalizeInterfaceName(input.name);
    if ("error" in named) return named;
    const renamed = await renameApp(env, ownerId, appId, named.name);
    if (!renamed) return { error: "App not found." };
    record = renamed;
  }

  const nextSource = typeof input.source === "string" ? input.source : record.source;
  const nextInput = input.inputSchema !== null ? input.inputSchema : record.inputSchema;
  const sourceChanged = typeof input.source === "string" && input.source !== current.source;
  const inputChanged = input.inputSchema !== null && input.inputSchema !== current.inputSchema;
  if (!sourceChanged && !inputChanged) return { appId: record.id, name: record.name };

  let compiled = record.compiled;
  if (sourceChanged) {
    const result = compileInterfaceSource(nextSource);
    if ("error" in result) return result;
    compiled = result.compiled;
  } else if (inputChanged && nextSource && !compiled) {
    const result = compileInterfaceSource(nextSource);
    if ("error" in result) return result;
    compiled = result.compiled;
  }

  const versions = await listAppVersions(env, appId);
  const plan = planVersionTurn(versions, record.headVersionId, record.source, true);
  const committed = await commitInterfaceTurn(env, ownerId, record, {
    userContent: "Edited the source.",
    assistantContent: "Saved.",
    changed: true,
    source: nextSource,
    compiled,
    provider: record.provider,
    model: record.model,
    priorSource: record.source,
    inputSchema: nextInput,
    versions,
    dropFromMessageId: plan.dropFromMessageId,
    dropVersionIds: plan.dropVersionIds,
    snapshotPriorSource: plan.snapshotPriorSource,
    rewind: null,
  });
  if (!committed) return { error: "App not found." };
  return { appId: committed.record.id, name: committed.record.name };
}

export async function bindOwnedApp(
  env: Env,
  ownerId: string,
  appId: string,
  input: { tools?: unknown; agents?: unknown; workflows?: unknown },
): Promise<{ tools: unknown; agents: unknown; workflows: unknown } | { error: string }> {
  const app = await readApp(env, ownerId, appId);
  if (!app) return { error: "App not found." };
  const editing = appEditingLockedError(app);
  if (editing) return editing;
  if (input.tools === undefined && input.agents === undefined && input.workflows === undefined) {
    return { error: "Send tools, agents, workflows, or a combination." };
  }
  let tools = await interfaceToolChoices(env, ownerId, appId);
  let agents = await interfaceAgentChoices(env, ownerId, appId);
  let workflows = await listAppWorkflowChoices(env, ownerId, appId);
  if (!tools || !agents) return { error: "App not found." };

  if (input.tools !== undefined) {
    const grants = readToolGrantsInput(input.tools);
    if (!grants) return { error: "Choose tools from the enabled list." };
    const [catalog, allPresets, groupKeys] = await Promise.all([
      loadToolCatalog(env),
      listAllToolPresets(env),
      toolPickerKeysForUser(env, ownerId),
    ]);
    const deploymentKeys = catalog.tools
      .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
      .map((plugin) => plugin.key);
    const allowed = pickableToolKeySet(deploymentKeys, groupKeys);
    for (const grant of grants) {
      if (!allowed.has(grant.key)) return { error: "Choose tools from the enabled list." };
      if (grant.presets.length > 0) {
        if (!presetCapable(catalog.instances.get(grant.key))) {
          return { error: `Tool ${grant.key} does not support presets.` };
        }
        const enabledNames = new Set(
          (allPresets.get(grant.key) ?? []).filter((preset) => preset.enabled).map((preset) => preset.name),
        );
        for (const name of grant.presets) {
          if (!enabledNames.has(name)) return { error: `Preset ${name} is not enabled on ${grant.key}.` };
        }
      }
    }
    tools = await saveInterfaceToolChoices(env, ownerId, appId, grants);
    if (!tools) return { error: "App not found." };
  }

  if (input.agents !== undefined) {
    const grants = readAgentGrants(input.agents);
    if (!grants) return { error: "Choose agents this account can open." };
    const visible = await listAgentsForUser(env, ownerId);
    const allowed = new Set(visible.map((agent) => agent.id));
    if (grants.some((grant) => !allowed.has(grant.id))) {
      return { error: "Choose agents this account can open." };
    }
    agents = await saveInterfaceAgentChoices(env, ownerId, appId, grants as AgentGrantInput[]);
    if (!agents) return { error: "App not found." };
  }

  if (input.workflows !== undefined) {
    if (!Array.isArray(input.workflows) || input.workflows.some((id) => typeof id !== "string")) {
      return { error: "Choose workflows you own." };
    }
    workflows = await saveAppWorkflowChoices(env, ownerId, appId, input.workflows);
  }

  return { tools, agents, workflows };
}

export async function applyOwnedAppData(
  env: Env,
  ownerId: string,
  args: Record<string, unknown>,
): Promise<
  | { agentId: string; name: string; calls: { name: string }[]; created: boolean }
  | { error: string; agents?: { id: string; name: string }[] }
> {
  const appId = typeof args.appId === "string" ? args.appId.trim() : "";
  if (!appId) return { error: "Name the app." };
  const app = await readApp(env, ownerId, appId);
  if (!app) return { error: "App not found." };
  const editing = appEditingLockedError(app);
  if (editing) return editing;
  const read = readDatabaseProposalContent(args);
  if ("error" in read) return read;
  const proposal: DatabaseProposal = read.proposal;
  return applyAppDatabaseProposal(env, ownerId, appId, proposal, {
    confirmNew: args.confirmNew === true,
  });
}

export async function readAgentInterface(
  env: Env,
  ownerId: string,
  agentId: string,
): Promise<
  | {
      agentId: string;
      interface: null | {
        appId: string;
        name: string;
        source: string;
        inputSchema: string;
        editingLocked: boolean;
        publicId: string | null;
      };
    }
  | { error: string }
> {
  const closed = await sectionAccessError(env, ownerId, "agents", "read");
  if (closed) return { error: closed };
  const agent = await getAgentForOwner(env, ownerId, agentId);
  if (!agent) return { error: "Agent not found." };
  const app = await readAppByAgentId(env, agentId);
  if (!app) return { agentId, interface: null };
  return {
    agentId,
    interface: {
      appId: app.id,
      name: app.name,
      source: app.source,
      inputSchema: app.inputSchema,
      editingLocked: app.editingLocked,
      publicId: app.publicId,
    },
  };
}

/** Save the React page on an agent this account owns. One interface per agent. */
export async function saveAgentInterface(
  env: Env,
  ownerId: string,
  input: { agentId: string; name?: string; source?: string; inputFields?: unknown },
): Promise<{ agentId: string; appId: string; name: string } | { error: string }> {
  const closed = await sectionAccessError(env, ownerId, "agents", "write");
  if (closed) return { error: closed };
  const agent = await getAgentForOwner(env, ownerId, input.agentId);
  if (!agent) return { error: "Agent not found." };
  const existing = await readAppByAgentId(env, input.agentId);
  const saved = await saveOwnedApp(env, ownerId, {
    appId: existing?.id,
    name: input.name ?? (existing ? undefined : agent.name),
    source: input.source,
    inputFields: input.inputFields,
  });
  if ("error" in saved) return saved;
  if (!existing) {
    await env.DB.prepare("UPDATE apps SET agent_id = ? WHERE id = ? AND owner_id = ?")
      .bind(input.agentId, saved.appId, ownerId)
      .run();
  }
  return { agentId: input.agentId, appId: saved.appId, name: saved.name };
}
