import { agentTriggerFlags, type AgentTriggerFlags } from "../../agent-triggers.ts";
import { applySidebarPlacement, EMPTY_SIDEBAR_PLACEMENT, type SidebarPlacement } from "../shell/sidebar-placement.ts";
import { disableWorkflowTriggersForArchive } from "./triggers.ts";
import type { WorkflowDefinition, WorkflowStepDef } from "./steps.ts";

export type WorkflowTriggerName = "test" | "schedule" | "api" | "agent" | "app" | "mcp" | "workflow";

export type WorkflowRecord = WorkflowDefinition &
  SidebarPlacement & {
    id: string;
    ownerId: string;
    enabled: boolean;
    archived: boolean;
    /** JSON text kept for the test field. Not part of the definition the builder rewrites. */
    testInput: string;
    createdAt: string;
    updatedAt: string;
  };

export type WorkflowListItem = WorkflowRecord & { triggers: AgentTriggerFlags };

export type WorkflowTriggerSettings = {
  scheduleEnabled: boolean;
  scheduleCron: string;
  scheduleInput: string;
  apiEnabled: boolean;
  apiTokenPrefix: string;
  webhookEnabled: boolean;
  webhookUrl: string;
  mcpEnabled: boolean;
};

export type JobStepStatus = "pending" | "running" | "done" | "error";

export type JobStepState = WorkflowStepDef & {
  status: JobStepStatus;
  input: unknown;
  output: unknown;
  error: string | null;
  startedAt: string;
  finishedAt: string;
};

export type WorkflowChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

export type WorkflowJobRecord = {
  id: string;
  workflowId: string;
  ownerId: string;
  userId: string;
  trigger: WorkflowTriggerName;
  status: "running" | "done" | "error";
  input: unknown;
  output: unknown;
  error: string | null;
  steps: JobStepState[];
  outputMap: string;
  createdAt: string;
  finishedAt: string | null;
};

type WorkflowRow = {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  input_schema: string;
  steps: string;
  output_map: string;
  enabled: number;
  folder: string;
  starred: number;
  archived: number;
  test_input: string;
  created_at: string;
  updated_at: string;
};

type JobRow = {
  id: string;
  workflow_id: string;
  owner_id: string;
  user_id: string;
  trigger: string;
  status: string;
  input: string;
  output: string | null;
  error: string | null;
  steps_json: string;
  output_map: string;
  created_at: string;
  finished_at: string | null;
};

const WORKFLOW_COLUMNS = `id, owner_id, name, description, input_schema, steps, output_map, enabled, folder, starred, archived, test_input, created_at, updated_at`;
const WORKFLOW_LIST_COLUMNS = WORKFLOW_COLUMNS.split(", ")
  .map((column) => `w.${column}`)
  .join(", ");

type ListedWorkflowRow = WorkflowRow & {
  schedule_enabled: number;
  api_enabled: number;
  webhook_enabled: number;
  mcp_enabled: number;
};

export async function listWorkflowsForOwner(env: Env, ownerId: string): Promise<WorkflowListItem[]> {
  const result = await env.DB.prepare(
    `SELECT ${WORKFLOW_LIST_COLUMNS},
            COALESCE(t.schedule_enabled, 0) AS schedule_enabled,
            COALESCE(t.api_enabled, 0) AS api_enabled,
            COALESCE(t.webhook_enabled, 0) AS webhook_enabled,
            COALESCE(t.mcp_enabled, 0) AS mcp_enabled
     FROM workflows w
     LEFT JOIN workflow_triggers t ON t.workflow_id = w.id
     WHERE w.owner_id = ?
     ORDER BY w.created_at`,
  )
    .bind(ownerId)
    .all<ListedWorkflowRow>();
  return result.results.map((row) => ({
    ...mapWorkflow(row),
    triggers: agentTriggerFlags(row),
  }));
}

export async function readWorkflow(env: Env, id: string): Promise<WorkflowRecord | null> {
  const row = await env.DB.prepare(`SELECT ${WORKFLOW_COLUMNS} FROM workflows WHERE id = ?`)
    .bind(id)
    .first<WorkflowRow>();
  return row ? mapWorkflow(row) : null;
}

export async function readOwnedWorkflow(env: Env, ownerId: string, id: string): Promise<WorkflowRecord | null> {
  const workflow = await readWorkflow(env, id);
  if (!workflow || workflow.ownerId !== ownerId) return null;
  return workflow;
}

export async function insertWorkflow(env: Env, ownerId: string, definition: WorkflowDefinition): Promise<WorkflowRecord> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO workflows (
       id, owner_id, name, description, input_schema, steps, output_map, enabled, folder, starred, archived, test_input, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, '', 0, 0, '{}', ?, ?)`,
  )
    .bind(id, ownerId, definition.name, definition.description, definition.inputSchema, JSON.stringify(definition.steps), definition.outputMap, now, now)
    .run();
  return {
    ...definition,
    ...EMPTY_SIDEBAR_PLACEMENT,
    id,
    ownerId,
    enabled: true,
    archived: false,
    testInput: "{}",
    createdAt: now,
    updatedAt: now,
  };
}

/** Keep the test field without rewriting the workflow definition. */
export async function saveWorkflowTestInput(
  env: Env,
  ownerId: string,
  id: string,
  testInput: string,
): Promise<WorkflowRecord | null> {
  const current = await readOwnedWorkflow(env, ownerId, id);
  if (!current) return null;
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(`UPDATE workflows SET test_input = ?, updated_at = ? WHERE id = ? AND owner_id = ?`)
    .bind(testInput, updatedAt, id, ownerId)
    .run();
  return { ...current, testInput, updatedAt };
}

export async function updateWorkflow(
  env: Env,
  ownerId: string,
  id: string,
  patch: Partial<WorkflowDefinition> & { enabled?: boolean; folder?: unknown; starred?: unknown; archived?: boolean },
): Promise<WorkflowRecord | { error: string } | null> {
  const current = await readOwnedWorkflow(env, ownerId, id);
  if (!current) return null;
  const placement = applySidebarPlacement(current, patch);
  if ("error" in placement) return placement;
  const next: WorkflowRecord = {
    ...current,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.inputSchema !== undefined ? { inputSchema: patch.inputSchema } : {}),
    ...(patch.steps !== undefined ? { steps: patch.steps } : {}),
    ...(patch.outputMap !== undefined ? { outputMap: patch.outputMap } : {}),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
    folder: placement.folder,
    starred: placement.starred,
    updatedAt: new Date().toISOString(),
  };
  if (next.archived && !current.archived) {
    await disableWorkflowTriggersForArchive(env, id);
  }
  await env.DB.prepare(
    `UPDATE workflows
     SET name = ?, description = ?, input_schema = ?, steps = ?, output_map = ?, enabled = ?, folder = ?, starred = ?, archived = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  )
    .bind(
      next.name,
      next.description,
      next.inputSchema,
      JSON.stringify(next.steps),
      next.outputMap,
      next.enabled ? 1 : 0,
      next.folder,
      next.starred ? 1 : 0,
      next.archived ? 1 : 0,
      next.updatedAt,
      id,
      ownerId,
    )
    .run();
  return next;
}

export async function deleteWorkflow(env: Env, ownerId: string, id: string): Promise<boolean> {
  const current = await readOwnedWorkflow(env, ownerId, id);
  if (!current) return false;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_workflows WHERE workflow_id = ?").bind(id),
    env.DB.prepare("DELETE FROM app_workflows WHERE workflow_id = ?").bind(id),
    env.DB.prepare("DELETE FROM workflow_messages WHERE workflow_id = ?").bind(id),
    env.DB.prepare("DELETE FROM workflow_triggers WHERE workflow_id = ?").bind(id),
    env.DB.prepare("DELETE FROM workflow_jobs WHERE workflow_id = ?").bind(id),
    env.DB.prepare("DELETE FROM workflows WHERE id = ? AND owner_id = ?").bind(id, ownerId),
  ]);
  return true;
}

export async function insertJob(
  env: Env,
  job: {
    id: string;
    workflowId: string;
    ownerId: string;
    userId: string;
    trigger: WorkflowTriggerName;
    input: unknown;
    steps: JobStepState[];
    outputMap: string;
  },
): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO workflow_jobs (
       id, workflow_id, owner_id, user_id, trigger, status, input, output, error, steps_json, output_map, created_at, finished_at
     ) VALUES (?, ?, ?, ?, ?, 'running', ?, NULL, NULL, ?, ?, ?, NULL)`,
  )
    .bind(
      job.id,
      job.workflowId,
      job.ownerId,
      job.userId,
      job.trigger,
      JSON.stringify(job.input),
      JSON.stringify(job.steps),
      job.outputMap,
      now,
    )
    .run();
}

export async function readJob(env: Env, id: string): Promise<WorkflowJobRecord | null> {
  const row = await env.DB.prepare(
    `SELECT id, workflow_id, owner_id, user_id, trigger, status, input, output, error, steps_json, output_map, created_at, finished_at
     FROM workflow_jobs WHERE id = ?`,
  )
    .bind(id)
    .first<JobRow>();
  return row ? mapJob(row) : null;
}

export async function listWorkflowMessages(env: Env, workflowId: string): Promise<WorkflowChatMessage[]> {
  const result = await env.DB.prepare(
    `SELECT id, role, content, created_at
     FROM workflow_messages
     WHERE workflow_id = ?
     ORDER BY created_at`,
  )
    .bind(workflowId)
    .all<{ id: string; role: "user" | "assistant"; content: string; created_at: string }>();
  return result.results.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export async function commitWorkflowChat(
  env: Env,
  workflowId: string,
  input: { userContent: string; assistantContent: string; dropIds: readonly string[] },
): Promise<void> {
  const now = new Date().toISOString();
  const assistantAt = new Date(Date.now() + 1).toISOString();
  await env.DB.batch([
    ...input.dropIds.map((id) =>
      env.DB.prepare("DELETE FROM workflow_messages WHERE workflow_id = ? AND id = ?").bind(workflowId, id),
    ),
    env.DB.prepare(
      `INSERT INTO workflow_messages (id, workflow_id, role, content, created_at)
       VALUES (?, ?, 'user', ?, ?)`,
    ).bind(crypto.randomUUID(), workflowId, input.userContent, now),
    env.DB.prepare(
      `INSERT INTO workflow_messages (id, workflow_id, role, content, created_at)
       VALUES (?, ?, 'assistant', ?, ?)`,
    ).bind(crypto.randomUUID(), workflowId, input.assistantContent, assistantAt),
  ]);
}

export async function listJobs(env: Env, workflowId: string, limit = 20): Promise<WorkflowJobRecord[]> {
  const result = await env.DB.prepare(
    `SELECT id, workflow_id, owner_id, user_id, trigger, status, input, output, error, steps_json, output_map, created_at, finished_at
     FROM workflow_jobs WHERE workflow_id = ? ORDER BY created_at DESC LIMIT ?`,
  )
    .bind(workflowId, limit)
    .all<JobRow>();
  return result.results.map(mapJob);
}

export async function writeJobSteps(env: Env, jobId: string, steps: JobStepState[]): Promise<void> {
  await env.DB.prepare("UPDATE workflow_jobs SET steps_json = ? WHERE id = ? AND status = 'running'")
    .bind(JSON.stringify(steps), jobId)
    .run();
}

export async function finishJobRecord(
  env: Env,
  jobId: string,
  outcome: { status: "done" | "error"; output: unknown; error: string | null; steps: JobStepState[] },
): Promise<void> {
  await env.DB.prepare(
    `UPDATE workflow_jobs
     SET status = ?, output = ?, error = ?, steps_json = ?, finished_at = ?
     WHERE id = ? AND status = 'running'`,
  )
    .bind(
      outcome.status,
      outcome.output === undefined ? null : JSON.stringify(outcome.output),
      outcome.error,
      JSON.stringify(outcome.steps),
      new Date().toISOString(),
      jobId,
    )
    .run();
}

export function pendingSteps(steps: WorkflowStepDef[]): JobStepState[] {
  return steps.map((step) => ({
    ...step,
    status: "pending",
    input: null,
    output: null,
    error: null,
    startedAt: "",
    finishedAt: "",
  }));
}

function mapWorkflow(row: WorkflowRow): WorkflowRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    description: row.description,
    inputSchema: row.input_schema,
    steps: parseSteps(row.steps),
    outputMap: row.output_map,
    enabled: row.enabled === 1,
    folder: row.folder,
    starred: row.starred === 1,
    archived: row.archived === 1,
    testInput: row.test_input ?? "{}",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapJob(row: JobRow): WorkflowJobRecord {
  const status = row.status === "done" || row.status === "error" ? row.status : "running";
  const trigger = isTrigger(row.trigger) ? row.trigger : "test";
  return {
    id: row.id,
    workflowId: row.workflow_id,
    ownerId: row.owner_id,
    userId: row.user_id,
    trigger,
    status,
    input: parseUnknown(row.input, {}),
    output: row.output === null ? null : parseUnknown(row.output, null),
    error: row.error,
    steps: parseJobSteps(row.steps_json),
    outputMap: row.output_map,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function parseSteps(text: string): WorkflowStepDef[] {
  try {
    const value = JSON.parse(text) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(isStepDef);
  } catch {
    return [];
  }
}

function parseJobSteps(text: string): JobStepState[] {
  try {
    const value = JSON.parse(text) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter(isJobStep);
  } catch {
    return [];
  }
}

function isStepDef(value: unknown): value is WorkflowStepDef {
  if (!value || typeof value !== "object") return false;
  const step = value as Partial<WorkflowStepDef>;
  if (typeof step.id !== "string" || typeof step.name !== "string") return false;
  if (typeof step.foreachItems === "string") {
    return Array.isArray(step.foreachSteps);
  }
  if (typeof step.sleepMs === "string" && step.sleepMs) return true;
  if (typeof step.workflowId === "string" && step.workflowId) return true;
  if (typeof step.agentId === "string" && step.agentId) {
    return typeof step.toolKey === "string" && (step.callName === undefined || typeof step.callName === "string");
  }
  return typeof step.toolKey === "string" && step.toolKey.length > 0;
}

function isJobStep(value: unknown): value is JobStepState {
  return isStepDef(value);
}

function parseUnknown(text: string, fallback: unknown): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return fallback;
  }
}

function isTrigger(value: string): value is WorkflowTriggerName {
  return (
    value === "test" ||
    value === "schedule" ||
    value === "api" ||
    value === "agent" ||
    value === "app" ||
    value === "mcp" ||
    value === "workflow"
  );
}
