import { sectionAccessError } from "../access/builder-access.ts";
import { listCallableToolsForUser } from "../tools/tools.ts";
import { listWorkflowDatabaseCalls, listWorkflowFileCalls, workflowPickerToolKeys, workflowStepsError } from "./database-steps.ts";
import { workflowSavePlan } from "./workflow-builder-plan.ts";
import type { WorkflowDefinition } from "./steps.ts";
import {
  insertWorkflow,
  listWorkflowsForOwner,
  readOwnedWorkflow,
  updateWorkflow,
  type WorkflowRecord,
} from "./store.ts";
import {
  isWorkflowTriggerInput,
  readWorkflowTriggerRow,
  rotateWorkflowApiToken,
  workflowTriggerError,
  workflowTriggerSettings,
  writeWorkflowTriggers,
  type WorkflowTriggerInput,
} from "./triggers.ts";

export async function listOwnedWorkflows(
  env: Env,
  userId: string,
): Promise<
  | {
      workflows: { id: string; name: string; description: string; enabled: boolean }[];
      tools: WorkflowToolChoice[];
      databaseCalls: Awaited<ReturnType<typeof listWorkflowDatabaseCalls>>;
      fileCalls: Awaited<ReturnType<typeof listWorkflowFileCalls>>;
    }
  | { error: string }
> {
  const closed = await workflowsOpenError(env, userId);
  if (closed) return { error: closed };
  const [workflows, catalog] = await Promise.all([
    listWorkflowsForOwner(env, userId),
    workflowBuilderCatalog(env, userId),
  ]);
  return {
    workflows: workflows.map((workflow) => ({
      id: workflow.id,
      name: workflow.name,
      description: workflow.description,
      enabled: workflow.enabled,
    })),
    ...catalog,
  };
}

export async function readOwnedWorkflowForBuilder(
  env: Env,
  userId: string,
  workflowId: string,
): Promise<
  | {
      workflow: ReturnType<typeof workflowBuilderView>;
      tools: WorkflowToolChoice[];
      databaseCalls: Awaited<ReturnType<typeof listWorkflowDatabaseCalls>>;
      fileCalls: Awaited<ReturnType<typeof listWorkflowFileCalls>>;
    }
  | { error: string }
> {
  const closed = await workflowsOpenError(env, userId);
  if (closed) return { error: closed };
  const workflow = await readOwnedWorkflow(env, userId, workflowId);
  if (!workflow) return { error: "Workflow not found." };
  return { workflow: workflowBuilderView(workflow), ...(await workflowBuilderCatalog(env, userId)) };
}

export async function saveOwnedWorkflow(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ workflow: ReturnType<typeof workflowBuilderView>; created: boolean } | { error: string }> {
  const closed = await workflowsEditError(env, userId);
  if (closed) return { error: closed };
  if (args.workflowId !== undefined && typeof args.workflowId !== "string") return { error: "Name the workflow." };
  const workflowId = typeof args.workflowId === "string" ? args.workflowId.trim() : "";
  if (!workflowId) return createOwnedWorkflow(env, userId, args);
  const current = await readOwnedWorkflow(env, userId, workflowId);
  if (!current) return { error: "Workflow not found." };
  const plan = workflowSavePlan(current, args);
  if ("error" in plan) return plan;
  const invalid = await stepsError(env, userId, current.id, plan);
  if (invalid) return { error: invalid };
  const saved = await updateWorkflow(env, userId, current.id, {
    ...plan.definition,
    ...(plan.enabled !== undefined ? { enabled: plan.enabled } : {}),
  });
  if (!saved) return { error: "Workflow not found." };
  if ("error" in saved) return saved;
  return { workflow: workflowBuilderView(saved), created: false };
}

async function createOwnedWorkflow(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<{ workflow: ReturnType<typeof workflowBuilderView>; created: boolean } | { error: string }> {
  const plan = workflowSavePlan(null, args);
  if ("error" in plan) return plan;
  const invalid = await stepsError(env, userId, null, plan);
  if (invalid) return { error: invalid };
  const created = await insertWorkflow(env, userId, plan.definition);
  if (plan.enabled !== false) return { workflow: workflowBuilderView(created), created: true };
  const saved = await updateWorkflow(env, userId, created.id, { enabled: false });
  if (!saved) return { error: "Workflow not found." };
  if ("error" in saved) return saved;
  return { workflow: workflowBuilderView(saved), created: true };
}

type WorkflowToolChoice = { key: string; name: string; description: string; parameters: string[] };

async function workflowBuilderCatalog(env: Env, ownerId: string): Promise<{
  tools: WorkflowToolChoice[];
  databaseCalls: Awaited<ReturnType<typeof listWorkflowDatabaseCalls>>;
  fileCalls: Awaited<ReturnType<typeof listWorkflowFileCalls>>;
}> {
  const [tools, databaseCalls, fileCalls] = await Promise.all([
    listCallableToolsForUser(env, ownerId),
    listWorkflowDatabaseCalls(env, ownerId),
    listWorkflowFileCalls(env, ownerId),
  ]);
  return { tools, databaseCalls, fileCalls };
}

async function stepsError(
  env: Env,
  userId: string,
  workflowId: string | null,
  plan: { definition: WorkflowDefinition; stepsSent: boolean },
): Promise<string | null> {
  if (!plan.stepsSent) return null;
  let preserve = null as WorkflowDefinition["steps"] | null;
  if (workflowId) {
    const current = await readOwnedWorkflow(env, userId, workflowId);
    if (current) preserve = current.steps;
  }
  const allowed = await workflowPickerToolKeys(env, userId, preserve);
  return workflowStepsError(env, userId, plan.definition.steps, allowed, workflowId);
}

async function workflowsOpenError(env: Env, userId: string): Promise<string | null> {
  return sectionAccessError(env, userId, "workflows", "read");
}

async function workflowsEditError(env: Env, userId: string): Promise<string | null> {
  return sectionAccessError(env, userId, "workflows", "write");
}

const WORKFLOW_TRIGGER_KEYS = [
  "scheduleEnabled",
  "scheduleCron",
  "scheduleInput",
  "apiEnabled",
  "webhookEnabled",
  "webhookUrl",
  "mcpEnabled",
] as const;

export async function saveOwnedWorkflowTriggers(
  env: Env,
  userId: string,
  args: Record<string, unknown>,
): Promise<
  | { triggers: ReturnType<typeof workflowTriggerSettings>; apiToken?: string }
  | { error: string }
> {
  const writing = WORKFLOW_TRIGGER_KEYS.some((key) => key in args) || args.rotateApiToken === true;
  const closed = writing ? await workflowsEditError(env, userId) : await workflowsOpenError(env, userId);
  if (closed) return { error: closed };
  if (typeof args.workflowId !== "string" || !args.workflowId.trim()) return { error: "Name the workflow." };
  const workflow = await readOwnedWorkflow(env, userId, args.workflowId.trim());
  if (!workflow) return { error: "Workflow not found." };
  if (!writing) return { triggers: workflowTriggerSettings(await readWorkflowTriggerRow(env, workflow.id)) };
  let saved: { triggers: ReturnType<typeof workflowTriggerSettings>; apiToken?: string } = {
    triggers: workflowTriggerSettings(await readWorkflowTriggerRow(env, workflow.id)),
  };
  if (WORKFLOW_TRIGGER_KEYS.some((key) => key in args)) {
    if (!isWorkflowTriggerInput(args)) return { error: "Send the workflow trigger settings." };
    const invalid = workflowTriggerError(args);
    if (invalid) return { error: invalid };
    saved = await writeWorkflowTriggers(env, workflow.id, args as WorkflowTriggerInput);
  }
  if (args.rotateApiToken === true) {
    const rotated = await rotateWorkflowApiToken(env, workflow.id);
    if ("error" in rotated) return rotated;
    return {
      triggers: { ...saved.triggers, apiTokenPrefix: rotated.apiTokenPrefix },
      apiToken: rotated.apiToken,
    };
  }
  return saved;
}

function workflowBuilderView(workflow: WorkflowRecord) {
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    inputSchema: parsedJson(workflow.inputSchema),
    steps: workflow.steps,
    outputMap: workflow.outputMap.trim() ? parsedJson(workflow.outputMap) : "",
    enabled: workflow.enabled,
  };
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
