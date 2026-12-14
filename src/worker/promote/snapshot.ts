import { readAgentDbCallsInput, type AgentDbCall } from "../agents/agent-db-call.ts";
import { agentStub } from "../agents/agent-stub.ts";
import { agentSharing } from "../agents/agent-sharing.ts";
import { normalizeEmail } from "../access/users.ts";
import { readSteps } from "../workflows/steps.ts";
import {
  emptyPromoteTrigger,
  schemaStatements,
  type PromoteAgent,
  type PromoteAgentLink,
  type PromoteApp,
  type PromoteDocument,
  type PromotePresetGrant,
  type PromoteTool,
  type PromoteTrigger,
  type PromoteWorkflow,
} from "./format.ts";

/** Configuration for this deployment. Chats, rows, secret values, and tokens stay out. */
export async function snapshotPromotion(env: Env): Promise<PromoteDocument | { error: string }> {
  const warnings: string[] = [];
  const [
    agentRows,
    appRows,
    workflowRows,
    instanceRows,
    craftedRows,
    followups,
    presets,
    agentTools,
    agentToolPresets,
    agentAgents,
    agentDbGrants,
    agentWorkflows,
    agentCalls,
    agentFileCalls,
    agentFileGrants,
    agentTriggers,
    appTools,
    appToolPresets,
    appAgents,
    appDbGrants,
    appFileGrants,
    appWorkflows,
    workflowTriggers,
    toolTriggers,
  ] = await Promise.all([
    all<{
      id: string;
      owner_id: string;
      email: string | null;
      name: string;
      instructions: string;
      provider: string;
      model: string;
      folder: string;
      starred: number;
      archived: number;
      sharing: string;
      tools_set: number;
      agents_set: number;
    }>(
      env,
      `SELECT a.id, a.owner_id, u.email, a.name, a.instructions, a.provider, a.model, a.folder, a.starred, a.archived, a.sharing, a.tools_set, a.agents_set
       FROM agents a LEFT JOIN users u ON u.id = a.owner_id ORDER BY a.created_at`,
    ),
    all<{
      id: string;
      email: string | null;
      name: string;
      source: string;
      input_schema: string;
      provider: string;
      model: string;
      folder: string;
      starred: number;
      archived: number;
      editing_locked: number;
      tools_set: number;
      agents_set: number;
    }>(
      env,
      `SELECT a.id, u.email, a.name, a.source, a.input_schema, a.provider, a.model, a.folder, a.starred, a.archived, a.editing_locked, a.tools_set, a.agents_set
       FROM apps a LEFT JOIN users u ON u.id = a.owner_id ORDER BY a.created_at`,
    ),
    all<{
      id: string;
      email: string | null;
      name: string;
      description: string;
      input_schema: string;
      output_map: string;
      enabled: number;
      folder: string;
      starred: number;
      archived: number;
      test_input: string;
      steps: string;
    }>(
      env,
      `SELECT w.id, u.email, w.name, w.description, w.input_schema, w.output_map, w.enabled, w.folder, w.starred, w.archived, w.test_input, w.steps
       FROM workflows w LEFT JOIN users u ON u.id = w.owner_id ORDER BY w.created_at`,
    ),
    all<{
      key: string;
      plugin_key: string;
      name: string;
      description: string;
      settings: string;
      enabled: number;
      mcp_enabled: number;
      folder: string;
      starred: number;
      cache_enabled: number;
      cache_ttl_seconds: number;
    }>(
      env,
      `SELECT key, plugin_key, name, description, settings, enabled, mcp_enabled, folder, starred, cache_enabled, cache_ttl_seconds
       FROM tool_instances ORDER BY created_at`,
    ),
    all<{
      key: string;
      name: string;
      description: string;
      parameters: string;
      code: string;
      secrets: string;
      enabled: number;
      mcp_enabled: number;
      folder: string;
      starred: number;
      cache_enabled: number;
      cache_ttl_seconds: number;
    }>(
      env,
      `SELECT key, name, description, parameters, code, secrets, enabled, mcp_enabled, folder, starred, cache_enabled, cache_ttl_seconds
       FROM crafted_tools ORDER BY created_at`,
    ),
    all<{ key: string; code: string }>(env, "SELECT key, code FROM tool_followups"),
    all<{
      tool_key: string;
      name: string;
      enabled: number;
      description: string;
      input_schema: string;
      fixed_payload: string;
    }>(env, "SELECT tool_key, name, enabled, description, input_schema, fixed_payload FROM tool_presets ORDER BY name"),
    all<{ agent_id: string; tool_key: string }>(env, "SELECT agent_id, tool_key FROM agent_tools ORDER BY tool_key"),
    all<{ agent_id: string; tool_key: string; preset_name: string }>(
      env,
      "SELECT agent_id, tool_key, preset_name FROM agent_tool_presets ORDER BY tool_key, preset_name",
    ),
    all<{ agent_id: string; callee_id: string }>(env, "SELECT agent_id, callee_id FROM agent_agents"),
    all<{ agent_id: string; callee_id: string; call_name: string }>(
      env,
      "SELECT agent_id, callee_id, call_name FROM agent_agent_db_calls ORDER BY call_name",
    ),
    all<{ agent_id: string; workflow_id: string }>(env, "SELECT agent_id, workflow_id FROM agent_workflows"),
    all<{
      agent_id: string;
      name: string;
      enabled: number;
      input_schema: string;
      output_schema: string;
      statement: string;
      params: string;
    }>(
      env,
      "SELECT agent_id, name, enabled, input_schema, output_schema, statement, params FROM agent_db_calls ORDER BY name",
    ),
    all<{
      agent_id: string;
      name: string;
      enabled: number;
      operation: string;
      input_schema: string;
      output_schema: string;
      literals: string;
      params: string;
    }>(
      env,
      "SELECT agent_id, name, enabled, operation, input_schema, output_schema, literals, params FROM agent_file_calls ORDER BY name",
    ),
    all<{ agent_id: string; callee_id: string; call_name: string }>(
      env,
      "SELECT agent_id, callee_id, call_name FROM agent_agent_file_calls ORDER BY call_name",
    ),
    all<TriggerRow & { agent_id: string; api_response_schema: string }>(
      env,
      `SELECT agent_id, schedule_enabled, schedule_cron, schedule_input, api_enabled, webhook_enabled, webhook_url, mcp_enabled, api_response_schema
       FROM agent_triggers`,
    ),
    all<{ app_id: string; tool_key: string }>(env, "SELECT app_id, tool_key FROM app_tools ORDER BY tool_key"),
    all<{ app_id: string; tool_key: string; preset_name: string }>(
      env,
      "SELECT app_id, tool_key, preset_name FROM app_tool_presets ORDER BY tool_key, preset_name",
    ),
    all<{ app_id: string; agent_id: string }>(env, "SELECT app_id, agent_id FROM app_agents"),
    all<{ app_id: string; agent_id: string; call_name: string }>(
      env,
      "SELECT app_id, agent_id, call_name FROM app_agent_db_calls ORDER BY call_name",
    ),
    all<{ app_id: string; agent_id: string; call_name: string }>(
      env,
      "SELECT app_id, agent_id, call_name FROM app_agent_file_calls ORDER BY call_name",
    ),
    all<{ app_id: string; workflow_id: string }>(env, "SELECT app_id, workflow_id FROM app_workflows"),
    all<TriggerRow & { workflow_id: string }>(
      env,
      `SELECT workflow_id, schedule_enabled, schedule_cron, schedule_input, api_enabled, webhook_enabled, webhook_url, mcp_enabled
       FROM workflow_triggers`,
    ),
    all<TriggerRow & { tool_key: string }>(
      env,
      `SELECT tool_key, schedule_enabled, schedule_cron, schedule_input, api_enabled, webhook_enabled, webhook_url, 0 AS mcp_enabled
       FROM tool_triggers`,
    ),
  ]);

  const followupByKey = new Map(followups.map((row) => [row.key, row.code]));
  const presetsByTool = group(presets, (row) => row.tool_key);
  const tools: PromoteTool[] = [];
  for (const row of instanceRows) {
    let settings: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.settings) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) settings = parsed as Record<string, unknown>;
    } catch {
      warnings.push(`${row.name} left out settings that could not be read.`);
    }
    tools.push({
      kind: "instance",
      key: row.key,
      pluginKey: row.plugin_key,
      name: row.name,
      description: row.description,
      settings,
      enabled: row.enabled === 1,
      mcpEnabled: row.mcp_enabled === 1,
      folder: row.folder,
      starred: row.starred === 1,
      followup: followupByKey.get(row.key) ?? null,
      cacheEnabled: row.cache_enabled === 1,
      cacheTtlSeconds: row.cache_ttl_seconds,
      presets: (presetsByTool.get(row.key) ?? []).map((preset) => ({
        name: preset.name,
        enabled: preset.enabled === 1,
        description: preset.description,
        inputSchema: preset.input_schema,
        fixedPayload: preset.fixed_payload,
      })),
      trigger: triggerFrom(toolTriggers.find((item) => item.tool_key === row.key)),
    });
  }
  for (const row of craftedRows) {
    let parameters: unknown = {};
    let secrets: string[] = [];
    try {
      parameters = JSON.parse(row.parameters) as unknown;
    } catch {
      warnings.push(`${row.name} left out parameters that could not be read.`);
    }
    try {
      const parsed = JSON.parse(row.secrets) as unknown;
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) secrets = parsed;
    } catch {
      warnings.push(`${row.name} left out secret names that could not be read.`);
    }
    tools.push({
      kind: "code",
      key: row.key,
      name: row.name,
      description: row.description,
      parameters,
      code: row.code,
      secrets,
      enabled: row.enabled === 1,
      mcpEnabled: row.mcp_enabled === 1,
      folder: row.folder,
      starred: row.starred === 1,
      cacheEnabled: row.cache_enabled === 1,
      cacheTtlSeconds: row.cache_ttl_seconds,
      trigger: triggerFrom(toolTriggers.find((item) => item.tool_key === row.key)),
    });
  }

  const agents: PromoteAgent[] = [];
  for (const row of agentRows) {
    const ownerEmail = normalizeEmail(row.email ?? "");
    if (!ownerEmail) {
      warnings.push(`${row.name} was left out because its owner is not on the user list.`);
      continue;
    }
    const calls = callsFor(agentCalls, row.id);
    const readCalls = readAgentDbCallsInput({ database: calls });
    if ("error" in readCalls) {
      warnings.push(`${row.name} was left out because its database calls could not be read.`);
      continue;
    }
    let schema: string[] = [];
    try {
      const creates = await (await agentStub(env, row.owner_id, row.id)).readStoreCreates();
      const accepted = schemaStatements(creates);
      schema = accepted.schema;
      if (accepted.dropped > 0) warnings.push(`${row.name} left out schema this file cannot recreate.`);
      if (schema.length === 0 && readCalls.calls.length > 0) {
        warnings.push(`${row.name} left out its tables because the private database did not return them.`);
      }
    } catch {
      warnings.push(`${row.name} left out its schema because the private database could not be read.`);
    }
    const triggerRow = agentTriggers.find((item) => item.agent_id === row.id);
    agents.push({
      id: row.id,
      ownerEmail,
      name: row.name,
      instructions: row.instructions,
      provider: row.provider,
      model: row.model,
      folder: row.folder,
      starred: row.starred === 1,
      archived: row.archived === 1,
      sharing: agentSharing(row.sharing),
      toolsSet: row.tools_set === 1,
      agentsSet: row.agents_set === 1,
      toolKeys: idsFor(agentTools, row.id, "agent_id", "tool_key"),
      toolPresets: presetGrants(agentToolPresets, row.id, "agent_id"),
      agents: linksFor(agentAgents, agentDbGrants, row.id, "agent_id", "callee_id", agentFileGrants),
      workflowIds: idsFor(agentWorkflows, row.id, "agent_id", "workflow_id"),
      calls: readCalls.calls,
      files: fileCallsFor(agentFileCalls, row.id),
      schema,
      trigger: triggerFrom(triggerRow, triggerRow?.api_response_schema ?? ""),
    });
  }

  const workflows: PromoteWorkflow[] = [];
  for (const row of workflowRows) {
    const ownerEmail = normalizeEmail(row.email ?? "");
    if (!ownerEmail) {
      warnings.push(`${row.name} was left out because its owner is not on the user list.`);
      continue;
    }
    let steps: unknown[] = [];
    try {
      const parsed = JSON.parse(row.steps) as unknown;
      const read = readSteps(parsed);
      if ("error" in read) {
        warnings.push(`${row.name} was left out because its steps could not be read.`);
        continue;
      }
      steps = read;
    } catch {
      warnings.push(`${row.name} was left out because its steps could not be read.`);
      continue;
    }
    workflows.push({
      id: row.id,
      ownerEmail,
      name: row.name,
      description: row.description,
      inputSchema: row.input_schema,
      outputMap: row.output_map,
      enabled: row.enabled === 1,
      folder: row.folder,
      starred: row.starred === 1,
      archived: row.archived === 1,
      testInput: row.test_input,
      steps,
      trigger: triggerFrom(workflowTriggers.find((item) => item.workflow_id === row.id)),
    });
  }

  const apps: PromoteApp[] = [];
  for (const row of appRows) {
    const ownerEmail = normalizeEmail(row.email ?? "");
    if (!ownerEmail) {
      warnings.push(`${row.name} was left out because its owner is not on the user list.`);
      continue;
    }
    apps.push({
      id: row.id,
      ownerEmail,
      name: row.name,
      source: row.source,
      inputSchema: row.input_schema,
      provider: row.provider,
      model: row.model,
      folder: row.folder,
      starred: row.starred === 1,
      archived: row.archived === 1,
      editingLocked: row.editing_locked === 1,
      toolsSet: row.tools_set === 1,
      agentsSet: row.agents_set === 1,
      toolKeys: idsFor(appTools, row.id, "app_id", "tool_key"),
      toolPresets: presetGrants(appToolPresets, row.id, "app_id"),
      agents: linksFor(appAgents, appDbGrants, row.id, "app_id", "agent_id", appFileGrants),
      workflowIds: idsFor(appWorkflows, row.id, "app_id", "workflow_id"),
    });
  }

  if (agents.length > 500 || apps.length > 500 || workflows.length > 500 || tools.length > 500) {
    return { error: "This deployment has too many items to promote at once." };
  }
  return {
    format: "intx.promote",
    version: 1,
    exportedAt: new Date().toISOString(),
    agents,
    apps,
    workflows,
    tools,
    warnings,
  };
}

type TriggerRow = {
  schedule_enabled: number;
  schedule_cron: string;
  schedule_input: string;
  api_enabled: number;
  webhook_enabled: number;
  webhook_url: string;
  mcp_enabled: number;
};

function triggerFrom(row: TriggerRow | undefined, apiResponseSchema = ""): PromoteTrigger {
  if (!row) return { ...emptyPromoteTrigger(), apiResponseSchema };
  return {
    scheduleEnabled: row.schedule_enabled === 1,
    scheduleCron: row.schedule_cron,
    scheduleInput: row.schedule_input,
    apiEnabled: row.api_enabled === 1,
    webhookEnabled: row.webhook_enabled === 1,
    webhookUrl: row.webhook_url,
    mcpEnabled: row.mcp_enabled === 1,
    apiResponseSchema,
  };
}

function callsFor(
  rows: readonly {
    agent_id: string;
    name: string;
    enabled: number;
    input_schema: string;
    output_schema: string;
    statement: string;
    params: string;
  }[],
  agentId: string,
): AgentDbCall[] {
  const calls: AgentDbCall[] = [];
  for (const row of rows) {
    if (row.agent_id !== agentId) continue;
    let params: string[] = [];
    try {
      const parsed = JSON.parse(row.params) as unknown;
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) params = parsed;
    } catch {
      continue;
    }
    calls.push({
      name: row.name,
      enabled: row.enabled === 1,
      inputSchema: row.input_schema,
      outputSchema: row.output_schema,
      statement: row.statement,
      params,
    });
  }
  return calls;
}

function fileCallsFor(
  rows: readonly {
    agent_id: string;
    name: string;
    enabled: number;
    operation: string;
    input_schema: string;
    output_schema: string;
    literals: string;
    params: string;
  }[],
  agentId: string,
) {
  const calls = [];
  for (const row of rows) {
    if (row.agent_id !== agentId) continue;
    if (row.operation !== "listTree" && row.operation !== "readFile" && row.operation !== "writeFile" && row.operation !== "search") {
      continue;
    }
    let literals: Record<string, string> = {};
    let params: Record<string, string> = {};
    try {
      const parsedLiterals = JSON.parse(row.literals) as unknown;
      const parsedParams = JSON.parse(row.params) as unknown;
      if (!parsedLiterals || typeof parsedLiterals !== "object" || Array.isArray(parsedLiterals)) continue;
      if (!parsedParams || typeof parsedParams !== "object" || Array.isArray(parsedParams)) continue;
      literals = parsedLiterals as Record<string, string>;
      params = parsedParams as Record<string, string>;
    } catch {
      continue;
    }
    calls.push({
      name: row.name,
      enabled: row.enabled === 1,
      operation: row.operation as "listTree" | "readFile" | "writeFile" | "search",
      inputSchema: row.input_schema,
      outputSchema: row.output_schema,
      literals,
      params,
    });
  }
  return calls;
}

function linksFor(
  plain: readonly Record<string, string>[],
  calls: readonly Record<string, string>[],
  id: string,
  idColumn: string,
  otherColumn: string,
  fileGrants: readonly Record<string, string>[] = [],
): PromoteAgentLink[] {
  const byId = new Map<string, PromoteAgentLink>();
  for (const row of plain) {
    if (row[idColumn] !== id) continue;
    const other = row[otherColumn] ?? "";
    if (!other) continue;
    byId.set(other, { id: other, plainLanguage: true, calls: [], fileCalls: [] });
  }
  for (const row of calls) {
    if (row[idColumn] !== id) continue;
    const other = row[otherColumn] ?? "";
    const name = row.call_name ?? "";
    if (!other || !name) continue;
    const link = byId.get(other) ?? { id: other, plainLanguage: false, calls: [], fileCalls: [] };
    if (!link.calls.includes(name)) link.calls.push(name);
    byId.set(other, link);
  }
  for (const row of fileGrants) {
    if (row[idColumn] !== id) continue;
    const other = row[otherColumn] ?? "";
    const name = row.call_name ?? "";
    if (!other || !name) continue;
    const link = byId.get(other) ?? { id: other, plainLanguage: false, calls: [], fileCalls: [] };
    link.fileCalls = link.fileCalls ?? [];
    if (!link.fileCalls.includes(name)) link.fileCalls.push(name);
    byId.set(other, link);
  }
  return [...byId.values()];
}

function presetGrants(
  rows: readonly { tool_key: string; preset_name: string }[],
  id: string,
  idColumn: "agent_id" | "app_id",
): PromotePresetGrant[] {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    if ((row as Record<string, string>)[idColumn] !== id) continue;
    const list = map.get(row.tool_key) ?? [];
    list.push(row.preset_name);
    map.set(row.tool_key, list);
  }
  return [...map.entries()].map(([toolKey, presets]) => ({ toolKey, presets }));
}

function idsFor(rows: readonly Record<string, string>[], id: string, idColumn: string, valueColumn: string): string[] {
  const values: string[] = [];
  for (const row of rows) {
    if (row[idColumn] !== id) continue;
    const value = row[valueColumn];
    if (value && !values.includes(value)) values.push(value);
  }
  return values;
}

function group<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(key(row)) ?? [];
    list.push(row);
    map.set(key(row), list);
  }
  return map;
}

async function all<T>(env: Env, sql: string): Promise<T[]> {
  const result = await env.DB.prepare(sql).all<T>();
  return result.results;
}
