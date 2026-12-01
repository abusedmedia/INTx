import { isAdminEmail } from "../auth/admins.ts";
import { editingForUser, sectionsForUser } from "../access/groups-db.ts";
import { readUser } from "../access/users-db.ts";
import { isToolEnabled, toolPickerClosed } from "../../tools/select.ts";
import { loadToolCatalog } from "../tools/tools.ts";
import { listWorkflowDatabaseCalls, workflowStepsError } from "./database-steps.ts";
import { workflowSavePlan } from "./workflow-builder-plan.ts";
import type { WorkflowDefinition } from "./steps.ts";
import {
  insertWorkflow,
  listWorkflowsForOwner,
  readOwnedWorkflow,
  updateWorkflow,
  type WorkflowRecord,
} from "./store.ts";

export async function listOwnedWorkflows(
  env: Env,
  userId: string,
): Promise<
  | {
      workflows: { id: string; name: string; description: string; enabled: boolean }[];
      tools: WorkflowToolChoice[];
      databaseCalls: Awaited<ReturnType<typeof listWorkflowDatabaseCalls>>;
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
}> {
  const [catalog, databaseCalls] = await Promise.all([
    loadToolCatalog(env),
    listWorkflowDatabaseCalls(env, ownerId),
  ]);
  const tools = catalog.tools
    .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
    .map((plugin) => ({
      key: plugin.key,
      name: plugin.name,
      description: plugin.description,
      parameters: Object.keys(plugin.parameters.properties).slice(0, 24),
    }));
  return { tools, databaseCalls };
}

async function stepsError(
  env: Env,
  userId: string,
  workflowId: string | null,
  plan: { definition: WorkflowDefinition; stepsSent: boolean },
): Promise<string | null> {
  if (!plan.stepsSent) return null;
  return workflowStepsError(env, userId, plan.definition.steps, await callableToolKeys(env), workflowId);
}

async function callableToolKeys(env: Env): Promise<Set<string>> {
  const catalog = await loadToolCatalog(env);
  return new Set(
    catalog.tools
      .filter((plugin) => isToolEnabled(catalog.enabled, plugin.key) && !toolPickerClosed(plugin.key))
      .map((plugin) => plugin.key),
  );
}

async function workflowsOpenError(env: Env, userId: string): Promise<string | null> {
  const account = await accountAdmin(env, userId);
  if ("error" in account) return account.error;
  const sections = await sectionsForUser(env, userId, account.admin);
  if (!sections.includes("workflows")) return "This section is not open to you.";
  return null;
}

async function workflowsEditError(env: Env, userId: string): Promise<string | null> {
  const account = await accountAdmin(env, userId);
  if ("error" in account) return account.error;
  const editing = await editingForUser(env, userId, account.admin);
  if (!editing.includes("workflows")) return "Editing is not open for this section.";
  return null;
}

async function accountAdmin(env: Env, userId: string): Promise<{ admin: boolean } | { error: string }> {
  const user = await readUser(env, userId);
  if (!user) return { error: "Sign in with Google." };
  return { admin: isAdminEmail(env.ADMIN_EMAILS, user.email) };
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
