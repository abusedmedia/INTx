import { readAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { listAgentAgentDbGrantCalleeIds, readAgentAgentDbCalls } from "../agents/agent-db-call-grants.ts";
import { readAppAgentDbCalls } from "../agents/agent-db-call-grants.ts";
import { readAgentFileCalls } from "../agents/agent-file-call-db.ts";
import {
  listAgentAgentFileGrantCalleeIds,
  readAgentAgentFileCalls,
} from "../agents/agent-file-call-grants.ts";
import { readAppAgentFileCalls } from "../agents/agent-file-call-grants.ts";
import { getAgentForOwner } from "../agents/agents-db.ts";
import { agentStub } from "../agents/agent-stub.ts";
import { readApp, readAppFocus } from "../apps/apps-db.ts";
import { readAgentAgentSelection, readAgentToolSelection } from "../tools/tools-db.ts";
import { loadToolCatalog } from "../tools/tools.ts";
import { readOwnedWorkflow, type WorkflowRecord } from "../workflows/store.ts";
import type { WorkflowStepDef } from "../workflows/steps.ts";
import {
  assembleBundle,
  type AgentExportSource,
  type AgentGrantSource,
  type AppExportSource,
  type ExportSources,
  type WorkflowExportSource,
} from "./bundle.ts";
import type { ExportDocument, ItemKind, ToolRef } from "./format.ts";
import { describeCatalogTool } from "./tool-resolve.ts";

export async function exportOwnedBundle(
  env: Env,
  userId: string,
  primary: { kind: ItemKind; id: string },
  bundle: boolean,
): Promise<ExportDocument | { error: string }> {
  const loaded = await loadClosure(env, userId, primary, bundle);
  if ("error" in loaded) return loaded;
  const catalog = await loadToolCatalog(env);
  const tools = new Map<string, ToolRef>();
  for (const key of toolKeysIn(loaded)) {
    const ref = describeCatalogTool(catalog, key);
    if (ref) tools.set(key, ref);
  }
  return assembleBundle({ ...loaded, tools }, primary, bundle);
}

async function loadClosure(
  env: Env,
  userId: string,
  primary: { kind: ItemKind; id: string },
  bundle: boolean,
): Promise<Omit<ExportSources, "tools"> | { error: string }> {
  const agents = new Map<string, AgentExportSource>();
  const apps = new Map<string, AppExportSource>();
  const workflows = new Map<string, WorkflowExportSource>();
  const queue: { kind: ItemKind; id: string }[] = [primary];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const next = queue.shift()!;
    const mark = `${next.kind}:${next.id}`;
    if (seen.has(mark)) continue;
    seen.add(mark);
    if (next.kind === "agent") {
      const agent = await loadAgent(env, userId, next.id);
      if ("error" in agent) {
        if (mark === `${primary.kind}:${primary.id}` || !missingOwned(agent.error)) return agent;
        continue;
      }
      agents.set(agent.id, agent);
      if (!bundle) continue;
      for (const grant of agent.agents) queue.push({ kind: "agent", id: grant.id });
      for (const id of agent.workflowIds) queue.push({ kind: "workflow", id });
      continue;
    }
    if (next.kind === "app") {
      const app = await loadApp(env, userId, next.id);
      if ("error" in app) {
        if (mark === `${primary.kind}:${primary.id}` || !missingOwned(app.error)) return app;
        continue;
      }
      apps.set(app.id, app);
      if (!bundle) continue;
      for (const grant of app.agents) queue.push({ kind: "agent", id: grant.id });
      for (const id of app.workflowIds) queue.push({ kind: "workflow", id });
      continue;
    }
    const workflow = await loadWorkflow(env, userId, next.id);
    if ("error" in workflow) {
      if (mark === `${primary.kind}:${primary.id}` || !missingOwned(workflow.error)) return workflow;
      continue;
    }
    workflows.set(workflow.id, workflow);
    if (!bundle) continue;
    for (const id of agentIdsInSteps(workflow.steps)) queue.push({ kind: "agent", id });
    for (const id of workflowIdsInSteps(workflow.steps)) queue.push({ kind: "workflow", id });
  }
  if (primary.kind === "agent" && !agents.has(primary.id)) return { error: "Agent not found." };
  if (primary.kind === "app" && !apps.has(primary.id)) return { error: "App not found." };
  if (primary.kind === "workflow" && !workflows.has(primary.id)) return { error: "Workflow not found." };
  return { agents: [...agents.values()], apps: [...apps.values()], workflows: [...workflows.values()] };
}

async function loadAgent(env: Env, userId: string, agentId: string): Promise<AgentExportSource | { error: string }> {
  const agent = await getAgentForOwner(env, userId, agentId);
  if (!agent) return { error: "Agent not found." };
  const [calls, files, tools, selection, workflowIds] = await Promise.all([
    readAgentDbCalls(env, agentId),
    readAgentFileCalls(env, agentId),
    readAgentToolSelection(env, agentId),
    readAgentAgentSelection(env, agentId),
    readWorkflowIds(env, "agent_workflows", "agent_id", agentId),
  ]);
  let schema: string[] = [];
  try {
    schema = await (await agentStub(env, userId, agentId)).readStoreCreates();
  } catch {
    return { error: "The private database could not be read." };
  }
  const agents = selection.configured ? await agentGrants(env, agentId, selection.ids) : [];
  return {
    id: agent.id,
    name: agent.name,
    instructions: agent.instructions,
    provider: agent.provider,
    model: agent.model,
    sharing: agent.sharing,
    calls,
    ...(files.length > 0 ? { files } : {}),
    schema,
    toolKeys: tools.configured ? tools.keys : [],
    agents,
    workflowIds,
  };
}

async function agentGrants(env: Env, agentId: string, plainIds: readonly string[]): Promise<AgentGrantSource[]> {
  const [dbIds, fileIds] = await Promise.all([
    listAgentAgentDbGrantCalleeIds(env, agentId),
    listAgentAgentFileGrantCalleeIds(env, agentId),
  ]);
  const ids = [...new Set([...plainIds, ...dbIds, ...fileIds])].filter((id) => id !== agentId);
  const [granted, fileGranted] = await Promise.all([
    readAgentAgentDbCalls(env, agentId, ids),
    readAgentAgentFileCalls(env, agentId, ids),
  ]);
  const plain = new Set(plainIds);
  return ids
    .map((id) => {
      const fileCalls = fileGranted.get(id) ?? [];
      return {
        id,
        plainLanguage: plain.has(id),
        calls: granted.get(id) ?? [],
        ...(fileCalls.length > 0 ? { fileCalls } : {}),
      };
    })
    .filter((grant) => grant.plainLanguage || grant.calls.length > 0 || (grant.fileCalls?.length ?? 0) > 0);
}

async function loadApp(env: Env, userId: string, appId: string): Promise<AppExportSource | { error: string }> {
  const app = await readApp(env, userId, appId);
  if (!app) return { error: "App not found." };
  const focus = await readAppFocus(env, appId);
  if (!focus) return { error: "App not found." };
  const agentIds = focus.agentsConfigured
    ? [...new Set([...focus.agentIds, ...focus.databaseAgentIds, ...focus.fileAgentIds])]
    : [];
  const granted = focus.agentsConfigured ? await readAppAgentDbCalls(env, appId, agentIds) : new Map<string, string[]>();
  const fileGranted = focus.agentsConfigured ? await readAppAgentFileCalls(env, appId, agentIds) : new Map<string, string[]>();
  const plain = new Set(focus.agentIds);
  const agents = agentIds
    .map((id) => {
      const fileCalls = fileGranted.get(id) ?? [];
      return {
        id,
        plainLanguage: plain.has(id),
        calls: granted.get(id) ?? [],
        ...(fileCalls.length > 0 ? { fileCalls } : {}),
      };
    })
    .filter((grant) => grant.plainLanguage || grant.calls.length > 0 || (grant.fileCalls?.length ?? 0) > 0);
  return {
    id: app.id,
    name: app.name,
    source: app.source,
    inputSchema: app.inputSchema,
    provider: app.provider,
    model: app.model,
    toolKeys: focus.toolsConfigured ? focus.toolKeys : [],
    agents,
    workflowIds: await readWorkflowIds(env, "app_workflows", "app_id", appId),
  };
}

async function loadWorkflow(
  env: Env,
  userId: string,
  workflowId: string,
): Promise<WorkflowExportSource | { error: string }> {
  const workflow = await readOwnedWorkflow(env, userId, workflowId);
  if (!workflow) return { error: "Workflow not found." };
  return workflowSource(workflow);
}

function workflowSource(workflow: WorkflowRecord): WorkflowExportSource {
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    inputSchema: workflow.inputSchema,
    outputMap: workflow.outputMap,
    enabled: workflow.enabled,
    steps: workflow.steps,
  };
}

async function readWorkflowIds(env: Env, table: "agent_workflows" | "app_workflows", column: string, id: string): Promise<string[]> {
  const result = await env.DB.prepare(`SELECT workflow_id FROM ${table} WHERE ${column} = ?`).bind(id).all<{
    workflow_id: string;
  }>();
  return result.results.map((row) => row.workflow_id);
}

function missingOwned(error: string): boolean {
  return error === "Agent not found." || error === "App not found." || error === "Workflow not found.";
}

function toolKeysIn(sources: Omit<ExportSources, "tools">): string[] {
  const keys = new Set<string>();
  for (const agent of sources.agents) for (const key of agent.toolKeys) keys.add(key);
  for (const app of sources.apps) for (const key of app.toolKeys) keys.add(key);
  for (const workflow of sources.workflows) for (const key of toolKeysInSteps(workflow.steps)) keys.add(key);
  return [...keys];
}

function toolKeysInSteps(steps: readonly WorkflowStepDef[]): string[] {
  const keys: string[] = [];
  for (const step of steps) {
    if (step.toolKey && !step.agentId && !step.workflowId && typeof step.foreachItems !== "string" && typeof step.sleepMs !== "string") {
      keys.push(step.toolKey);
    }
    if (step.foreachSteps) keys.push(...toolKeysInSteps(step.foreachSteps));
  }
  return keys;
}

function agentIdsInSteps(steps: readonly WorkflowStepDef[]): string[] {
  const ids: string[] = [];
  for (const step of steps) {
    if (step.agentId) ids.push(step.agentId);
    if (step.foreachSteps) ids.push(...agentIdsInSteps(step.foreachSteps));
  }
  return ids;
}

function workflowIdsInSteps(steps: readonly WorkflowStepDef[]): string[] {
  const ids: string[] = [];
  for (const step of steps) {
    if (step.workflowId) ids.push(step.workflowId);
    if (step.foreachSteps) ids.push(...workflowIdsInSteps(step.foreachSteps));
  }
  return ids;
}
