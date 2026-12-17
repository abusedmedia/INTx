import type { FunctionParameters } from "../triggers/triggers.ts";
import type { FunctionTool } from "../triggers/triggers-db.ts";
import { parametersFromSchema } from "./steps.ts";
import { listWorkflowsForOwner, type WorkflowRecord } from "./store.ts";

export type WorkflowChoice = {
  id: string;
  name: string;
  description: string;
  selected: boolean;
};

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

export async function listAgentWorkflowChoices(env: Env, ownerId: string, agentId: string): Promise<WorkflowChoice[]> {
  const [workflows, selected] = await Promise.all([
    listWorkflowsForOwner(env, ownerId),
    readAgentWorkflowIds(env, agentId),
  ]);
  return workflows
    .filter((workflow) => workflow.enabled && (!workflow.archived || selected.has(workflow.id)))
    .map((workflow) => choice(workflow, selected));
}

export async function saveAgentWorkflowChoices(
  env: Env,
  ownerId: string,
  agentId: string,
  ids: string[],
): Promise<WorkflowChoice[]> {
  const allowed = new Set(
    (await listWorkflowsForOwner(env, ownerId))
      .filter((workflow) => workflow.enabled && !workflow.archived)
      .map((workflow) => workflow.id),
  );
  const chosen = unique(ids.filter((id) => allowed.has(id)));
  await replaceAgentWorkflows(env, agentId, chosen);
  return listAgentWorkflowChoices(env, ownerId, agentId);
}

export async function listAppWorkflowChoices(env: Env, ownerId: string, appId: string): Promise<WorkflowChoice[]> {
  const [workflows, selected] = await Promise.all([
    listWorkflowsForOwner(env, ownerId),
    readAppWorkflowIds(env, appId),
  ]);
  return workflows
    .filter((workflow) => workflow.enabled && (!workflow.archived || selected.has(workflow.id)))
    .map((workflow) => choice(workflow, selected));
}

export async function saveAppWorkflowChoices(env: Env, ownerId: string, appId: string, ids: string[]): Promise<WorkflowChoice[]> {
  const allowed = new Set(
    (await listWorkflowsForOwner(env, ownerId))
      .filter((workflow) => workflow.enabled && !workflow.archived)
      .map((workflow) => workflow.id),
  );
  const chosen = unique(ids.filter((id) => allowed.has(id)));
  await replaceAppWorkflows(env, appId, chosen);
  return listAppWorkflowChoices(env, ownerId, appId);
}

export async function agentMayRunWorkflow(env: Env, ownerId: string, agentId: string, workflowId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT w.id
     FROM agent_workflows g
     JOIN workflows w ON w.id = g.workflow_id
     WHERE g.agent_id = ? AND g.workflow_id = ? AND w.owner_id = ? AND w.enabled = 1`,
  )
    .bind(agentId, workflowId, ownerId)
    .first<{ id: string }>();
  return Boolean(row);
}

export async function workflowsForAgent(
  env: Env,
  agentId: string,
): Promise<{ id: string; name: string; inputSchema: string }[]> {
  const result = await env.DB.prepare(
    `SELECT w.id, w.name, w.input_schema
     FROM agent_workflows g
     JOIN workflows w ON w.id = g.workflow_id
     WHERE g.agent_id = ? AND w.enabled = 1
     ORDER BY w.created_at`,
  )
    .bind(agentId)
    .all<{ id: string; name: string; input_schema: string }>();
  return result.results.map((row) => ({ id: row.id, name: row.name, inputSchema: row.input_schema }));
}

export async function appMayRunWorkflow(env: Env, appId: string, workflowId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT w.id
     FROM app_workflows g
     JOIN workflows w ON w.id = g.workflow_id
     JOIN apps a ON a.id = g.app_id
     WHERE g.app_id = ? AND g.workflow_id = ? AND w.owner_id = a.owner_id AND w.enabled = 1`,
  )
    .bind(appId, workflowId)
    .first<{ id: string }>();
  if (row) return true;
  const host = await env.DB.prepare("SELECT agent_id, owner_id FROM apps WHERE id = ?")
    .bind(appId)
    .first<{ agent_id: string | null; owner_id: string }>();
  if (!host?.agent_id) return false;
  return agentMayRunWorkflow(env, host.owner_id, host.agent_id, workflowId);
}

export async function workflowsForApp(
  env: Env,
  appId: string,
): Promise<{ id: string; name: string; inputSchema: string }[]> {
  const result = await env.DB.prepare(
    `SELECT w.id, w.name, w.input_schema
     FROM app_workflows g
     JOIN workflows w ON w.id = g.workflow_id
     WHERE g.app_id = ? AND w.enabled = 1
     ORDER BY w.created_at`,
  )
    .bind(appId)
    .all<{ id: string; name: string; input_schema: string }>();
  return result.results.map((row) => ({ id: row.id, name: row.name, inputSchema: row.input_schema }));
}

export async function listSelectedWorkflowTools(
  env: Env,
  ownerId: string,
  agentId: string,
  taken: Set<string>,
): Promise<FunctionTool[]> {
  const result = await env.DB.prepare(
    `SELECT w.id, w.name, w.description, w.input_schema
     FROM agent_workflows g
     JOIN workflows w ON w.id = g.workflow_id
     WHERE g.agent_id = ? AND w.owner_id = ? AND w.enabled = 1
     ORDER BY w.created_at`,
  )
    .bind(agentId, ownerId)
    .all<{ id: string; name: string; description: string; input_schema: string }>();
  return result.results.map((row) => ({
    agentId: row.id,
    agentName: row.name,
    name: uniqueName(slug(row.name), row.id, taken),
    description: `Run the ${row.name} workflow. Returns JSON with jobId, status, output, and error. ${row.description}`.replace(/\s+/g, " ").trim().slice(0, 500),
    parameters: parametersFromSchema(row.input_schema) satisfies FunctionParameters,
    workflowId: row.id,
  }));
}

async function readAgentWorkflowIds(env: Env, agentId: string): Promise<Set<string>> {
  const result = await env.DB.prepare("SELECT workflow_id FROM agent_workflows WHERE agent_id = ?")
    .bind(agentId)
    .all<{ workflow_id: string }>();
  return new Set(result.results.map((row) => row.workflow_id));
}

async function readAppWorkflowIds(env: Env, appId: string): Promise<Set<string>> {
  const result = await env.DB.prepare("SELECT workflow_id FROM app_workflows WHERE app_id = ?")
    .bind(appId)
    .all<{ workflow_id: string }>();
  return new Set(result.results.map((row) => row.workflow_id));
}

async function replaceAgentWorkflows(env: Env, agentId: string, ids: string[]): Promise<void> {
  const now = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM agent_workflows WHERE agent_id = ?").bind(agentId)];
  for (const id of ids) {
    statements.push(
      env.DB.prepare("INSERT INTO agent_workflows (agent_id, workflow_id, created_at) VALUES (?, ?, ?)").bind(agentId, id, now),
    );
  }
  await env.DB.batch(statements);
}

async function replaceAppWorkflows(env: Env, appId: string, ids: string[]): Promise<void> {
  const now = new Date().toISOString();
  const statements = [env.DB.prepare("DELETE FROM app_workflows WHERE app_id = ?").bind(appId)];
  for (const id of ids) {
    statements.push(
      env.DB.prepare("INSERT INTO app_workflows (app_id, workflow_id, created_at) VALUES (?, ?, ?)").bind(appId, id, now),
    );
  }
  await env.DB.batch(statements);
}

function choice(workflow: WorkflowRecord, selected: Set<string>): WorkflowChoice {
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    selected: selected.has(workflow.id),
  };
}

function unique(ids: string[]): string[] {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  return next;
}

function slug(name: string): string {
  const lowered = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const start = lowered.replace(/^[^a-z]+/, "").replace(/_+$/g, "");
  return (start || "workflow").slice(0, 40).replace(/_+$/g, "") || "workflow";
}

function uniqueName(preferred: string, id: string, taken: Set<string>): string {
  const stem = TOOL_NAME.test(preferred) ? preferred : "workflow";
  if (!taken.has(stem)) {
    taken.add(stem);
    return stem;
  }
  const suffix = id.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8) || "2";
  let name = `${stem}_${suffix}`.slice(0, 64);
  let n = 2;
  while (taken.has(name) || !TOOL_NAME.test(name)) {
    name = `${stem.slice(0, 40)}_${suffix}_${n}`.slice(0, 64);
    n += 1;
  }
  taken.add(name);
  return name;
}
