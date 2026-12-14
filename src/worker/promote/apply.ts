import { writeAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { writeAgentFileCalls } from "../agents/agent-file-call-db.ts";
import { promoteAgentSchema } from "../agents/agent-stub.ts";
import { compileInterfaceSource } from "../apps/app-compile.ts";
import { normalizeEmail } from "../access/users.ts";
import { acceptCraftedCode, acceptParameters } from "../tools/crafted-source.ts";
import { acceptFollowupCode } from "../tools/followup-source.ts";
import { getToolPlugin } from "../../tools/index.ts";
import { isTemplatePlugin, normalizeInstanceSettings, readCodeSecretNames } from "../../tools/instance-settings.ts";
import { readToolPresetInput, writeToolPresets, type ToolPreset } from "../tools/tool-preset.ts";
import { CACHE_TTL_DEFAULT, bumpToolCacheGeneration } from "../tools/tool-cache.ts";
import { readSteps } from "../workflows/steps.ts";
import {
  ownerIdForEmail,
  schemaStatements,
  settleTrigger,
  type PromoteAgent,
  type PromoteAgentLink,
  type PromoteApp,
  type PromoteChange,
  type PromoteDocument,
  type PromotePresetGrant,
  type PromoteTarget,
  type PromoteTool,
  type PromoteTrigger,
  type PromoteWorkflow,
} from "./format.ts";
import { decidePromotion, type PromoteInstancePlugin } from "./plan.ts";

export type PromoteResult = {
  changes: PromoteChange[];
  warnings: string[];
};

/** Upserts configuration by id. Leaves target-only items, chats, and table rows. */
export async function applyPromotion(
  env: Env,
  doc: PromoteDocument,
  options: { dryRun?: boolean } = {},
): Promise<PromoteResult> {
  const target = await loadTarget(env);
  const changes = decidePromotion(doc, target, { instance: instancePlugin });
  const warnings = [...doc.warnings];
  if (options.dryRun) {
    for (const change of changes) warnings.push(...change.warnings);
    return { changes, warnings };
  }
  const byId = new Map(changes.map((change) => [`${change.kind}:${change.id}`, change]));
  for (const tool of doc.tools) {
    const change = byId.get(`tool:${tool.key}`);
    if (!change || change.action === "skip") continue;
    const extra = await writeTool(env, tool);
    change.warnings.push(...extra);
  }
  for (const agent of doc.agents) {
    const change = byId.get(`agent:${agent.id}`);
    if (!change || change.action === "skip") continue;
    const ownerId = ownerIdForEmail(agent.ownerEmail, target.usersByEmail);
    if (!ownerId) continue;
    const extra = await writeAgent(env, agent, ownerId);
    change.warnings.push(...extra);
  }
  for (const workflow of doc.workflows) {
    const change = byId.get(`workflow:${workflow.id}`);
    if (!change || change.action === "skip") continue;
    const ownerId = ownerIdForEmail(workflow.ownerEmail, target.usersByEmail);
    if (!ownerId) continue;
    const extra = await writeWorkflow(env, workflow, ownerId);
    change.warnings.push(...extra);
  }
  for (const app of doc.apps) {
    const change = byId.get(`app:${app.id}`);
    if (!change || change.action === "skip") continue;
    const ownerId = ownerIdForEmail(app.ownerEmail, target.usersByEmail);
    if (!ownerId) continue;
    const extra = await writeApp(env, app, ownerId);
    change.warnings.push(...extra);
  }
  for (const change of changes) warnings.push(...change.warnings);
  return { changes, warnings };
}

function instancePlugin(pluginKey: string): PromoteInstancePlugin | null {
  const plugin = getToolPlugin(pluginKey);
  if (!plugin || !isTemplatePlugin(plugin)) return null;
  return {
    parameters: plugin.parameters,
    normalize(settings) {
      return normalizeInstanceSettings(plugin, settings, "save");
    },
  };
}

async function loadTarget(env: Env): Promise<PromoteTarget> {
  const [users, agents, apps, workflows, instances, crafted] = await Promise.all([
    env.DB.prepare("SELECT id, email FROM users").all<{ id: string; email: string }>(),
    env.DB.prepare(
      "SELECT a.id, u.email AS owner_email FROM agents a LEFT JOIN users u ON u.id = a.owner_id",
    ).all<{ id: string; owner_email: string | null }>(),
    env.DB.prepare(
      "SELECT a.id, u.email AS owner_email FROM apps a LEFT JOIN users u ON u.id = a.owner_id",
    ).all<{ id: string; owner_email: string | null }>(),
    env.DB.prepare(
      "SELECT w.id, u.email AS owner_email FROM workflows w LEFT JOIN users u ON u.id = w.owner_id",
    ).all<{ id: string; owner_email: string | null }>(),
    env.DB.prepare("SELECT key FROM tool_instances").all<{ key: string }>(),
    env.DB.prepare("SELECT key FROM crafted_tools").all<{ key: string }>(),
  ]);
  const usersByEmail = new Map<string, string>();
  for (const row of users.results) {
    const email = normalizeEmail(row.email);
    if (email) usersByEmail.set(email, row.id);
  }
  return {
    usersByEmail,
    agents: ownerMap(agents.results),
    apps: ownerMap(apps.results),
    workflows: ownerMap(workflows.results),
    instances: new Set(instances.results.map((row) => row.key)),
    crafted: new Set(crafted.results.map((row) => row.key)),
  };
}

async function applyToolCache(env: Env, tool: PromoteTool, replaced: boolean): Promise<void> {
  if (tool.cacheEnabled !== undefined || tool.cacheTtlSeconds !== undefined) {
    const sql =
      tool.kind === "code"
        ? "UPDATE crafted_tools SET cache_enabled = ?, cache_ttl_seconds = ? WHERE key = ?"
        : "UPDATE tool_instances SET cache_enabled = ?, cache_ttl_seconds = ? WHERE key = ?";
    await env.DB.prepare(sql)
      .bind(tool.cacheEnabled ? 1 : 0, tool.cacheTtlSeconds ?? CACHE_TTL_DEFAULT, tool.key)
      .run();
  }
  if (replaced) await bumpToolCacheGeneration(env, tool.key);
}

function ownerMap(rows: readonly { id: string; owner_email: string | null }[]): Map<string, { ownerEmail: string }> {
  const map = new Map<string, { ownerEmail: string }>();
  for (const row of rows) map.set(row.id, { ownerEmail: normalizeEmail(row.owner_email ?? "") ?? "" });
  return map;
}

async function writeTool(env: Env, tool: PromoteTool): Promise<string[]> {
  const warnings: string[] = [];
  const now = new Date().toISOString();
  try {
    let replaced = false;
    if (tool.kind === "code") {
      const parameters = acceptParameters(tool.parameters);
      const secrets = readCodeSecretNames(tool.secrets);
      const code = tool.code.trim() ? acceptCraftedCode(tool.code) : { code: "" };
      if ("error" in code || "error" in parameters || "error" in secrets) return warnings;
      const secretNames = "error" in secrets ? [] : secrets.secrets;
      const existing = await env.DB.prepare("SELECT key FROM crafted_tools WHERE key = ?").bind(tool.key).first();
      replaced = Boolean(existing);
      if (existing) {
        await env.DB.prepare(
          `UPDATE crafted_tools
           SET name = ?, description = ?, parameters = ?, code = ?, secrets = ?, enabled = ?, mcp_enabled = ?, folder = ?, starred = ?, updated_at = ?
           WHERE key = ?`,
        )
          .bind(
            tool.name,
            tool.description,
            JSON.stringify(parameters),
            code.code,
            JSON.stringify(secretNames),
            tool.enabled ? 1 : 0,
            tool.mcpEnabled ? 1 : 0,
            tool.folder,
            tool.starred ? 1 : 0,
            now,
            tool.key,
          )
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO crafted_tools (key, name, description, parameters, code, secrets, enabled, mcp_enabled, folder, starred, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            tool.key,
            tool.name,
            tool.description,
            JSON.stringify(parameters),
            code.code,
            JSON.stringify(secretNames),
            tool.enabled ? 1 : 0,
            tool.mcpEnabled ? 1 : 0,
            tool.folder,
            tool.starred ? 1 : 0,
            now,
            now,
          )
          .run();
      }
    } else {
      const plugin = getToolPlugin(tool.pluginKey);
      if (!plugin || !isTemplatePlugin(plugin)) return warnings;
      const settings = normalizeInstanceSettings(plugin, tool.settings, "save");
      if ("error" in settings) return warnings;
      const existing = await env.DB.prepare("SELECT key FROM tool_instances WHERE key = ?").bind(tool.key).first();
      replaced = Boolean(existing);
      if (existing) {
        await env.DB.prepare(
          `UPDATE tool_instances
           SET plugin_key = ?, name = ?, description = ?, settings = ?, enabled = ?, mcp_enabled = ?, folder = ?, starred = ?, updated_at = ?
           WHERE key = ?`,
        )
          .bind(
            tool.pluginKey,
            tool.name,
            tool.description,
            JSON.stringify(settings.values),
            tool.enabled ? 1 : 0,
            tool.mcpEnabled ? 1 : 0,
            tool.folder,
            tool.starred ? 1 : 0,
            now,
            tool.key,
          )
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO tool_instances (key, plugin_key, name, description, settings, enabled, mcp_enabled, folder, starred, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            tool.key,
            tool.pluginKey,
            tool.name,
            tool.description,
            JSON.stringify(settings.values),
            tool.enabled ? 1 : 0,
            tool.mcpEnabled ? 1 : 0,
            tool.folder,
            tool.starred ? 1 : 0,
            now,
            now,
          )
          .run();
      }
      const kept: ToolPreset[] = [];
      for (const preset of tool.presets) {
        const read = readToolPresetInput(preset, plugin.parameters);
        if ("error" in read || !read.preset) continue;
        kept.push(read.preset);
      }
      await writeToolPresets(env, tool.key, kept);
      if (tool.followup === null) {
        await env.DB.prepare("DELETE FROM tool_followups WHERE key = ?").bind(tool.key).run();
      } else {
        const followup = acceptFollowupCode(tool.followup);
        if (!("error" in followup)) {
          await env.DB.prepare(
            `INSERT INTO tool_followups (key, code, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET code = excluded.code, updated_at = excluded.updated_at`,
          )
            .bind(tool.key, followup.code, now)
            .run();
        }
      }
    }
    await applyToolCache(env, tool, replaced);
    const tokenWarning = await missingApiToken(env, "tool_triggers", "tool_key", tool.key, tool.trigger.apiEnabled);
    if (tokenWarning) warnings.push(`${tool.name}: ${tokenWarning}`);
    await writeToolTrigger(env, tool.key, settleTrigger(tool.trigger).trigger);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    warnings.push(
      /UNIQUE constraint failed/i.test(message)
        ? `${tool.name} was left off because that name is already in use.`
        : `${tool.name} could not be saved.`,
    );
  }
  return warnings;
}

async function writeAgent(env: Env, agent: PromoteAgent, ownerId: string): Promise<string[]> {
  const warnings: string[] = [];
  const now = new Date().toISOString();
  const starred = agent.starred ? 1 : 0;
  const archived = agent.archived ? 1 : 0;
  const toolsSet = agent.toolsSet ? 1 : 0;
  const agentsSet = agent.agentsSet ? 1 : 0;
  const existing = await env.DB.prepare("SELECT id FROM agents WHERE id = ?").bind(agent.id).first();
  if (existing) {
    await env.DB.prepare(
      `UPDATE agents
       SET owner_id = ?, name = ?, instructions = ?, provider = ?, model = ?, folder = ?, starred = ?, archived = ?, sharing = ?, tools_set = ?, agents_set = ?
       WHERE id = ?`,
    )
      .bind(
        ownerId,
        agent.name,
        agent.instructions,
        agent.provider,
        agent.model,
        agent.folder,
        starred,
        archived,
        agent.sharing,
        toolsSet,
        agentsSet,
        agent.id,
      )
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO agents (id, owner_id, name, instructions, provider, model, folder, starred, archived, sharing, tools_set, agents_set, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        agent.id,
        ownerId,
        agent.name,
        agent.instructions,
        agent.provider,
        agent.model,
        agent.folder,
        starred,
        archived,
        agent.sharing,
        toolsSet,
        agentsSet,
        now,
      )
      .run();
  }
  await replaceToolGrants(env, "agent_tools", "agent_id", agent.id, agent.toolKeys);
  await replacePresetGrants(env, "agent_tool_presets", "agent_id", agent.id, agent.toolPresets);
  await replaceAgentLinks(env, "agent_agents", "agent_agent_db_calls", "agent_id", "callee_id", agent.id, agent.agents);
  if (agent.files || agent.agents.some((link) => Array.isArray(link.fileCalls))) {
    await replaceFileLinks(env, "agent_agent_file_calls", "agent_id", "callee_id", agent.id, agent.agents);
  }
  await replaceIds(env, "agent_workflows", "agent_id", "workflow_id", agent.id, agent.workflowIds);
  await writeAgentDbCalls(env, agent.id, agent.calls);
  if (agent.files) await writeAgentFileCalls(env, agent.id, agent.files);
  const tokenWarning = await missingApiToken(env, "agent_triggers", "agent_id", agent.id, agent.trigger.apiEnabled);
  if (tokenWarning) warnings.push(`${agent.name}: ${tokenWarning}`);
  await writeAgentTrigger(env, agent.id, settleTrigger(agent.trigger).trigger);
  const schema = schemaStatements(agent.schema).schema;
  const applied = await promoteAgentSchema(env, ownerId, agent.id, schema);
  if ("error" in applied) warnings.push(`${agent.name}: ${applied.error}`);
  else {
    for (const name of applied.mismatched) {
      warnings.push(`${agent.name} left ${name} as it is because that table already has a different shape.`);
    }
  }
  return warnings;
}

async function writeWorkflow(env: Env, workflow: PromoteWorkflow, ownerId: string): Promise<string[]> {
  const steps = readSteps(workflow.steps);
  if ("error" in steps) return [];
  const now = new Date().toISOString();
  const existing = await env.DB.prepare("SELECT id FROM workflows WHERE id = ?").bind(workflow.id).first();
  const values = [
    ownerId,
    workflow.name,
    workflow.description,
    workflow.inputSchema || "{}",
    JSON.stringify(steps),
    workflow.outputMap,
    workflow.enabled ? 1 : 0,
    workflow.folder,
    workflow.starred ? 1 : 0,
    workflow.archived ? 1 : 0,
    workflow.testInput || "{}",
  ];
  if (existing) {
    await env.DB.prepare(
      `UPDATE workflows
       SET owner_id = ?, name = ?, description = ?, input_schema = ?, steps = ?, output_map = ?, enabled = ?, folder = ?, starred = ?, archived = ?, test_input = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(...values, now, workflow.id)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO workflows (
         id, owner_id, name, description, input_schema, steps, output_map, enabled, folder, starred, archived, test_input, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(workflow.id, ...values, now, now)
      .run();
  }
  const warnings: string[] = [];
  const tokenWarning = await missingApiToken(env, "workflow_triggers", "workflow_id", workflow.id, workflow.trigger.apiEnabled);
  if (tokenWarning) warnings.push(`${workflow.name}: ${tokenWarning}`);
  await writeWorkflowTrigger(env, workflow.id, settleTrigger(workflow.trigger).trigger);
  return warnings;
}

async function writeApp(env: Env, app: PromoteApp, ownerId: string): Promise<string[]> {
  let compiled = "";
  if (app.source.trim()) {
    const result = compileInterfaceSource(app.source);
    if ("error" in result) return [];
    compiled = result.compiled;
  }
  const now = new Date().toISOString();
  const existing = await env.DB.prepare("SELECT id FROM apps WHERE id = ?").bind(app.id).first();
  const common = [
    ownerId,
    app.name,
    app.source,
    compiled,
    app.inputSchema,
    app.provider,
    app.model,
    app.toolsSet ? 1 : 0,
    app.agentsSet ? 1 : 0,
    app.editingLocked ? 1 : 0,
    app.folder,
    app.starred ? 1 : 0,
    app.archived ? 1 : 0,
  ];
  if (existing) {
    await env.DB.prepare(
      `UPDATE apps
       SET owner_id = ?, name = ?, source = ?, compiled = ?, input_schema = ?, provider = ?, model = ?,
           tools_set = ?, agents_set = ?, editing_locked = ?, folder = ?, starred = ?, archived = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(...common, now, app.id)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO apps (
         id, owner_id, name, prompt, html, css, js, source, compiled, input_schema, interactive, provider, model,
         tools_set, agents_set, editing_locked, folder, starred, archived, created_at, updated_at
       ) VALUES (?, ?, ?, '', '', '', '', ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(app.id, ...common, now, now)
      .run();
  }
  await replaceToolGrants(env, "app_tools", "app_id", app.id, app.toolKeys);
  await replacePresetGrants(env, "app_tool_presets", "app_id", app.id, app.toolPresets);
  await replaceAgentLinks(env, "app_agents", "app_agent_db_calls", "app_id", "agent_id", app.id, app.agents);
  if (app.agents.some((link) => Array.isArray(link.fileCalls))) {
    await replaceFileLinks(env, "app_agent_file_calls", "app_id", "agent_id", app.id, app.agents);
  }
  await replaceIds(env, "app_workflows", "app_id", "workflow_id", app.id, app.workflowIds);
  return [];
}

async function replaceToolGrants(env: Env, table: "agent_tools" | "app_tools", column: "agent_id" | "app_id", id: string, keys: readonly string[]): Promise<void> {
  const now = new Date().toISOString();
  await runBatch(env, [
    env.DB.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).bind(id),
    ...keys.map((key) =>
      env.DB.prepare(`INSERT INTO ${table} (${column}, tool_key, created_at) VALUES (?, ?, ?)`).bind(id, key, now),
    ),
  ]);
}

async function replacePresetGrants(
  env: Env,
  table: "agent_tool_presets" | "app_tool_presets",
  column: "agent_id" | "app_id",
  id: string,
  grants: readonly PromotePresetGrant[],
): Promise<void> {
  const statements = [env.DB.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).bind(id)];
  for (const grant of grants) {
    for (const preset of grant.presets) {
      statements.push(
        env.DB.prepare(`INSERT INTO ${table} (${column}, tool_key, preset_name) VALUES (?, ?, ?)`).bind(id, grant.toolKey, preset),
      );
    }
  }
  await runBatch(env, statements);
}

async function replaceFileLinks(
  env: Env,
  table: "agent_agent_file_calls" | "app_agent_file_calls",
  column: "agent_id" | "app_id",
  other: "callee_id" | "agent_id",
  id: string,
  links: readonly { id: string; fileCalls?: string[] }[],
): Promise<void> {
  const statements = [env.DB.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).bind(id)];
  for (const link of links) {
    for (const callName of link.fileCalls ?? []) {
      statements.push(
        env.DB.prepare(`INSERT INTO ${table} (${column}, ${other}, call_name) VALUES (?, ?, ?)`).bind(id, link.id, callName),
      );
    }
  }
  await runBatch(env, statements);
}

async function replaceAgentLinks(
  env: Env,
  plainTable: "agent_agents" | "app_agents",
  callTable: "agent_agent_db_calls" | "app_agent_db_calls",
  column: "agent_id" | "app_id",
  other: "callee_id" | "agent_id",
  id: string,
  links: readonly PromoteAgentLink[],
): Promise<void> {
  const now = new Date().toISOString();
  const statements = [
    env.DB.prepare(`DELETE FROM ${plainTable} WHERE ${column} = ?`).bind(id),
    env.DB.prepare(`DELETE FROM ${callTable} WHERE ${column} = ?`).bind(id),
  ];
  for (const link of links) {
    if (link.plainLanguage) {
      statements.push(
        env.DB.prepare(`INSERT INTO ${plainTable} (${column}, ${other}, created_at) VALUES (?, ?, ?)`).bind(id, link.id, now),
      );
    }
    for (const callName of link.calls) {
      statements.push(
        env.DB.prepare(`INSERT INTO ${callTable} (${column}, ${other}, call_name) VALUES (?, ?, ?)`).bind(id, link.id, callName),
      );
    }
  }
  await runBatch(env, statements);
}

async function replaceIds(
  env: Env,
  table: "agent_workflows" | "app_workflows",
  column: "agent_id" | "app_id",
  other: "workflow_id",
  id: string,
  ids: readonly string[],
): Promise<void> {
  const now = new Date().toISOString();
  await runBatch(env, [
    env.DB.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).bind(id),
    ...ids.map((otherId) =>
      env.DB.prepare(`INSERT INTO ${table} (${column}, ${other}, created_at) VALUES (?, ?, ?)`).bind(id, otherId, now),
    ),
  ]);
}

async function missingApiToken(
  env: Env,
  table: "agent_triggers" | "workflow_triggers" | "tool_triggers",
  column: "agent_id" | "workflow_id" | "tool_key",
  id: string,
  apiEnabled: boolean,
): Promise<string | null> {
  if (!apiEnabled) return null;
  const row = await env.DB.prepare(`SELECT api_token_hash FROM ${table} WHERE ${column} = ?`)
    .bind(id)
    .first<{ api_token_hash: string }>();
  if (row?.api_token_hash) return null;
  return "API is on and this deployment has no token yet. Rotate the token here.";
}

async function writeAgentTrigger(env: Env, agentId: string, trigger: PromoteTrigger): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO agent_triggers (
       agent_id, schedule_enabled, schedule_cron, schedule_input, api_enabled, api_token_hash,
       api_token_prefix, api_response_schema, webhook_enabled, webhook_url, function_enabled, function_name,
       function_description, function_parameters, mcp_enabled
     ) VALUES (?, ?, ?, ?, ?, '', '', ?, ?, ?, 0, '', '', '', ?)
     ON CONFLICT(agent_id) DO UPDATE SET
       schedule_enabled = excluded.schedule_enabled,
       schedule_cron = excluded.schedule_cron,
       schedule_input = excluded.schedule_input,
       api_enabled = excluded.api_enabled,
       api_token_hash = CASE WHEN excluded.api_enabled = 1 THEN agent_triggers.api_token_hash ELSE '' END,
       api_token_prefix = CASE WHEN excluded.api_enabled = 1 THEN agent_triggers.api_token_prefix ELSE '' END,
       api_response_schema = excluded.api_response_schema,
       webhook_enabled = excluded.webhook_enabled,
       webhook_url = excluded.webhook_url,
       mcp_enabled = excluded.mcp_enabled`,
  )
    .bind(
      agentId,
      trigger.scheduleEnabled ? 1 : 0,
      trigger.scheduleCron,
      trigger.scheduleInput,
      trigger.apiEnabled ? 1 : 0,
      trigger.apiResponseSchema,
      trigger.webhookEnabled ? 1 : 0,
      trigger.webhookUrl,
      trigger.mcpEnabled ? 1 : 0,
    )
    .run();
}

async function writeWorkflowTrigger(env: Env, workflowId: string, trigger: PromoteTrigger): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO workflow_triggers (
       workflow_id, schedule_enabled, schedule_cron, schedule_input, schedule_ran_at, api_enabled, api_token_hash,
       api_token_prefix, webhook_enabled, webhook_url, mcp_enabled
     ) VALUES (?, ?, ?, ?, '', ?, '', '', ?, ?, ?)
     ON CONFLICT(workflow_id) DO UPDATE SET
       schedule_enabled = excluded.schedule_enabled,
       schedule_cron = excluded.schedule_cron,
       schedule_input = excluded.schedule_input,
       api_enabled = excluded.api_enabled,
       api_token_hash = CASE WHEN excluded.api_enabled = 1 THEN workflow_triggers.api_token_hash ELSE '' END,
       api_token_prefix = CASE WHEN excluded.api_enabled = 1 THEN workflow_triggers.api_token_prefix ELSE '' END,
       webhook_enabled = excluded.webhook_enabled,
       webhook_url = excluded.webhook_url,
       mcp_enabled = excluded.mcp_enabled`,
  )
    .bind(
      workflowId,
      trigger.scheduleEnabled ? 1 : 0,
      trigger.scheduleCron,
      trigger.scheduleInput,
      trigger.apiEnabled ? 1 : 0,
      trigger.webhookEnabled ? 1 : 0,
      trigger.webhookUrl,
      trigger.mcpEnabled ? 1 : 0,
    )
    .run();
}

async function writeToolTrigger(env: Env, toolKey: string, trigger: PromoteTrigger): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO tool_triggers (
       tool_key, schedule_enabled, schedule_cron, schedule_input, api_enabled, api_token_hash,
       api_token_prefix, webhook_enabled, webhook_url, function_enabled
     ) VALUES (?, ?, ?, ?, ?, '', '', ?, ?, 0)
     ON CONFLICT(tool_key) DO UPDATE SET
       schedule_enabled = excluded.schedule_enabled,
       schedule_cron = excluded.schedule_cron,
       schedule_input = excluded.schedule_input,
       api_enabled = excluded.api_enabled,
       api_token_hash = CASE WHEN excluded.api_enabled = 1 THEN tool_triggers.api_token_hash ELSE '' END,
       api_token_prefix = CASE WHEN excluded.api_enabled = 1 THEN tool_triggers.api_token_prefix ELSE '' END,
       webhook_enabled = excluded.webhook_enabled,
       webhook_url = excluded.webhook_url,
       function_enabled = 0`,
  )
    .bind(
      toolKey,
      trigger.scheduleEnabled ? 1 : 0,
      trigger.scheduleCron,
      trigger.scheduleInput,
      trigger.apiEnabled ? 1 : 0,
      trigger.webhookEnabled ? 1 : 0,
      trigger.webhookUrl,
    )
    .run();
}

async function runBatch(env: Env, statements: D1PreparedStatement[]): Promise<void> {
  for (let index = 0; index < statements.length; index += 40) {
    const chunk = statements.slice(index, index + 40);
    if (chunk.length > 0) await env.DB.batch(chunk);
  }
}
