import type { AgentTriggerFlags } from "../../agent-triggers.ts";
import type { Hono } from "hono";
import type { AppEnv } from "../auth/auth.ts";
import { userIsAdmin } from "../auth/auth.ts";
import { appEditingLockedError } from "../apps/app-editing-locked.ts";
import { bearerToken, tokenHashMatches } from "../triggers/triggers.ts";
import { listCallableToolsForUser } from "../tools/tools.ts";
import { readApp } from "../apps/apps-db.ts";
import { getAgentForOwner } from "../agents/agents-db.ts";
import { manualStopWorkflowJob, previewWorkflowStep, startWorkflowJob, waitForWorkflowJob } from "./execute.ts";
import {
  listAgentWorkflowChoices,
  listAppWorkflowChoices,
  saveAgentWorkflowChoices,
  saveAppWorkflowChoices,
} from "./grants.ts";
import { listWorkflowDatabaseCalls, listWorkflowFileCalls, workflowPickerToolKeys, workflowStepsError } from "./database-steps.ts";
import { findWorkflowStep, inputObjectError, jsonText, readWorkflowDefinition, workflowTestInputError } from "./steps.ts";
import { MAX_WORKFLOW_MESSAGE } from "./workflow-chat-prompt.ts";
import { replyWorkflowChat } from "./workflow-chat.ts";
import { editMessageId } from "../chat/edit-message.ts";
import {
  deleteWorkflow,
  insertWorkflow,
  listJobs,
  listWorkflowsForOwner,
  listWorkflowMessages,
  readJob,
  readOwnedWorkflow,
  readWorkflow,
  saveWorkflowTestInput,
  updateWorkflow,
  type WorkflowJobRecord,
  type WorkflowRecord,
} from "./store.ts";
import {
  isWorkflowTriggerInput,
  readWorkflowTriggerRow,
  rotateWorkflowApiToken,
  workflowTriggerError,
  workflowTriggerSettings,
  writeWorkflowTriggers,
} from "./triggers.ts";

export function mountWorkflowRoutes(app: Hono<AppEnv>): void {
  app.get("/api/workflows/tools", async (c) => {
    const user = c.get("user");
    return c.json({
      tools: await listCallableToolsForUser(c.env, user.id),
      databaseCalls: await listWorkflowDatabaseCalls(c.env, user.id),
      fileCalls: await listWorkflowFileCalls(c.env, user.id),
    });
  });

  app.get("/api/workflows", async (c) => {
    const workflows = await listWorkflowsForOwner(c.env, c.get("user").id);
    return c.json({ workflows: workflows.map(workflowView) });
  });

  app.post("/api/workflows", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ name?: unknown }>().catch(() => ({ name: undefined }));
    const existing = await listWorkflowsForOwner(c.env, user.id);
    const definition = readWorkflowDefinition({
      name: typeof body.name === "string" && body.name.trim() ? body.name : `Workflow ${existing.length + 1}`,
      description: "",
      inputSchema: "{}",
      steps: [],
      outputMap: "",
    });
    if ("error" in definition) return c.json({ error: definition.error }, 400);
    const workflow = await insertWorkflow(c.env, user.id, definition);
    return c.json({ workflow: workflowView(workflow) }, 201);
  });

  app.get("/api/workflows/:id", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const triggers = workflowTriggerSettings(await readWorkflowTriggerRow(c.env, workflow.id));
    return c.json({ workflow: workflowView(workflow), triggers });
  });

  app.patch("/api/workflows/:id", async (c) => {
    const user = c.get("user");
    const current = await readOwnedWorkflow(c.env, user.id, c.req.param("id"));
    if (!current) return c.json({ error: "Workflow not found." }, 404);
    const body = await c.req.json<Record<string, unknown>>().catch(() => null);
    if (!body) return c.json({ error: "Send the workflow." }, 400);
    const definition = readWorkflowDefinition({
      name: body.name === undefined ? current.name : body.name,
      description: body.description === undefined ? current.description : body.description,
      inputSchema: body.inputSchema === undefined ? current.inputSchema : body.inputSchema,
      steps: body.steps === undefined ? current.steps : body.steps,
      outputMap: body.outputMap === undefined ? current.outputMap : body.outputMap,
    });
    if ("error" in definition) return c.json({ error: definition.error }, 400);
    if (body.steps !== undefined) {
      const allowed = await workflowPickerToolKeys(c.env, user.id, current.steps);
      const invalid = await workflowStepsError(c.env, user.id, definition.steps, allowed, current.id);
      if (invalid) return c.json({ error: invalid }, 400);
    }
    const enabled = body.enabled === undefined ? undefined : body.enabled === true;
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
      return c.json({ error: "Enabled must be on or off." }, 400);
    }
    const archived = body.archived === undefined ? undefined : body.archived === true;
    if (body.archived !== undefined && typeof body.archived !== "boolean") {
      return c.json({ error: "Archived is on or off." }, 400);
    }
    if (body.testInput !== undefined) {
      const invalid = workflowTestInputError(body.testInput);
      if (invalid) return c.json({ error: invalid }, 400);
    }
    const definitionFields =
      body.name !== undefined ||
      body.description !== undefined ||
      body.inputSchema !== undefined ||
      body.steps !== undefined ||
      body.outputMap !== undefined ||
      body.enabled !== undefined ||
      body.folder !== undefined ||
      body.starred !== undefined ||
      body.archived !== undefined;
    if (!definitionFields && typeof body.testInput === "string") {
      const savedTest = await saveWorkflowTestInput(c.env, user.id, current.id, body.testInput);
      if (!savedTest) return c.json({ error: "Workflow not found." }, 404);
      return c.json({ workflow: workflowView(savedTest) });
    }
    const saved = await updateWorkflow(c.env, user.id, current.id, {
      ...definition,
      ...(enabled !== undefined ? { enabled } : {}),
      ...(body.folder !== undefined ? { folder: body.folder } : {}),
      ...(body.starred !== undefined ? { starred: body.starred } : {}),
      ...(archived !== undefined ? { archived } : {}),
    });
    if (!saved) return c.json({ error: "Workflow not found." }, 404);
    if ("error" in saved) return c.json({ error: saved.error }, 400);
    if (typeof body.testInput !== "string") return c.json({ workflow: workflowView(saved) });
    const savedTest = await saveWorkflowTestInput(c.env, user.id, current.id, body.testInput);
    if (!savedTest) return c.json({ error: "Workflow not found." }, 404);
    return c.json({ workflow: workflowView(savedTest) });
  });

  app.get("/api/workflows/:id/messages", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    return c.json({ messages: await listWorkflowMessages(c.env, workflow.id) });
  });

  app.post("/api/workflows/:id/messages", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ content?: unknown; messageId?: unknown; test?: unknown }>().catch(() => null);
    const content = body && typeof body.content === "string" ? body.content.trim() : "";
    if (content.length < 1 || content.length > MAX_WORKFLOW_MESSAGE) {
      return c.json({ error: `Write a message of ${MAX_WORKFLOW_MESSAGE} characters or fewer.` }, 400);
    }
    const edit = editMessageId(body?.messageId);
    if (edit && typeof edit !== "string") return c.json({ error: edit.error }, 400);
    const turned = await replyWorkflowChat(
      c.env,
      user.id,
      c.req.param("id"),
      content,
      edit ?? undefined,
      body?.test,
      c.req.raw.signal,
    );
    if ("error" in turned) {
      const status = turned.error === "Workflow not found." ? 404 : 400;
      return c.json({ error: turned.error }, status);
    }
    return c.json({
      workflow: workflowView(turned.workflow),
      messages: turned.messages,
      stepsChanged: turned.stepsChanged,
    });
  });

  app.delete("/api/workflows/:id", async (c) => {
    const removed = await deleteWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!removed) return c.json({ error: "Workflow not found." }, 404);
    return c.json({ ok: true });
  });

  app.get("/api/workflows/:id/triggers", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    return c.json({ triggers: workflowTriggerSettings(await readWorkflowTriggerRow(c.env, workflow.id)) });
  });

  app.put("/api/workflows/:id/triggers", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const body = await c.req.json().catch(() => null);
    if (!isWorkflowTriggerInput(body)) return c.json({ error: "Send the workflow trigger settings." }, 400);
    const invalid = workflowTriggerError(body);
    if (invalid) return c.json({ error: invalid }, 400);
    const saved = await writeWorkflowTriggers(c.env, workflow.id, body);
    return c.json(saved);
  });

  app.post("/api/workflows/:id/api-token", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const rotated = await rotateWorkflowApiToken(c.env, workflow.id);
    if ("error" in rotated) return c.json({ error: rotated.error }, 400);
    return c.json(rotated);
  });

  app.get("/api/workflows/:id/jobs", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const jobs = await listJobs(c.env, workflow.id, 20);
    return c.json({ jobs: jobs.map(jobView) });
  });

  app.post("/api/workflows/:id/steps/test", async (c) => {
    const user = c.get("user");
    const workflow = await readOwnedWorkflow(c.env, user.id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const body = await c.req
      .json<{ stepId?: unknown; input?: unknown; prior?: unknown; item?: unknown; index?: unknown }>()
      .catch(() => null);
    if (!body || typeof body.stepId !== "string" || !body.stepId.trim()) {
      return c.json({ error: "Name the step." }, 400);
    }
    const input = body.input === undefined ? {} : body.input;
    const invalid = inputObjectError(workflow.inputSchema, input);
    if (invalid) return c.json({ error: invalid }, 400);
    const step = findWorkflowStep(workflow.steps, body.stepId.trim());
    if (!step) return c.json({ error: "Save the step before testing it." }, 400);
    const allowed = await workflowPickerToolKeys(c.env, user.id, workflow.steps);
    const refused = await workflowStepsError(c.env, user.id, [step], allowed, workflow.id);
    if (refused) return c.json({ error: refused }, 400);
    const prior = readPrior(body.prior);
    if ("error" in prior) return c.json({ error: prior.error }, 400);
    if (
      body.index !== undefined &&
      (typeof body.index !== "number" || !Number.isInteger(body.index) || body.index < 0)
    ) {
      return c.json({ error: "Index is a whole number from zero." }, 400);
    }
    const result = await previewWorkflowStep(c.env, user.id, step, {
      input,
      steps: prior,
      ...(body.item !== undefined ? { item: body.item } : {}),
      ...(typeof body.index === "number" ? { index: body.index } : {}),
    });
    if ("error" in result) return c.json({ error: result.error }, 400);
    return c.json(result);
  });

  app.post("/api/workflows/:id/jobs", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const body = await c.req.json<{ input?: unknown }>().catch(() => null);
    const input = body && "input" in body ? body.input : {};
    const started = await startWorkflowJob(c.env, workflow.id, {
      trigger: "test",
      input: input ?? {},
      userId: c.get("user").id,
    });
    if ("error" in started) return c.json({ error: started.error }, started.status as 400 | 403 | 404 | 500);
    return c.json(started, 202);
  });

  app.get("/api/workflows/:id/jobs/:jobId", async (c) => {
    const workflow = await readOwnedWorkflow(c.env, c.get("user").id, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const job = await readJob(c.env, c.req.param("jobId"));
    if (!job || job.workflowId !== workflow.id) return c.json({ error: "Job not found." }, 404);
    return c.json({ job: jobView(job) });
  });

  app.post("/api/workflows/:id/jobs/:jobId/stop", async (c) => {
    const user = c.get("user");
    const workflow = await readWorkflow(c.env, c.req.param("id"));
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    if (workflow.ownerId !== user.id && !userIsAdmin(c.env, user.email)) {
      return c.json({ error: "Workflow not found." }, 404);
    }
    const job = await readJob(c.env, c.req.param("jobId"));
    if (!job || job.workflowId !== workflow.id) return c.json({ error: "Job not found." }, 404);
    const stopped = await manualStopWorkflowJob(c.env, job.id);
    if ("error" in stopped) return c.json({ error: stopped.error }, stopped.status as 400 | 404);
    return c.json({ job: jobView(stopped.job) });
  });

  app.post("/api/workflows/:id/run", async (c) => {
    const id = c.req.param("id");
    const workflow = await readWorkflow(c.env, id);
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const row = await readWorkflowTriggerRow(c.env, id);
    if (!row || row.api_enabled !== 1) return c.json({ error: "This workflow does not accept API calls." }, 403);
    const token = bearerToken(c.req.header("authorization"));
    if (!token || !(await tokenHashMatches(row.api_token_hash, token))) {
      return c.json({ error: "Send the workflow API token as a bearer token." }, 401);
    }
    const body = await c.req.json().catch(() => ({}));
    const started = await startWorkflowJob(c.env, id, { trigger: "api", input: body ?? {}, userId: "" });
    if ("error" in started) return c.json({ error: started.error }, started.status as 400 | 403 | 404 | 500);
    return c.json(started, 202);
  });

  app.get("/api/workflows/:id/runs/:jobId", async (c) => {
    const id = c.req.param("id");
    const workflow = await readWorkflow(c.env, id);
    if (!workflow) return c.json({ error: "Workflow not found." }, 404);
    const row = await readWorkflowTriggerRow(c.env, id);
    if (!row || row.api_enabled !== 1) return c.json({ error: "This workflow does not accept API calls." }, 403);
    const token = bearerToken(c.req.header("authorization"));
    if (!token || !(await tokenHashMatches(row.api_token_hash, token))) {
      return c.json({ error: "Send the workflow API token as a bearer token." }, 401);
    }
    const job = await readJob(c.env, c.req.param("jobId"));
    if (!job || job.workflowId !== id) return c.json({ error: "Job not found." }, 404);
    return c.json({ job: jobView(job) });
  });

  app.get("/api/agents/:agentId/workflows", async (c) => {
    const user = c.get("user");
    const agent = await getAgentForOwner(c.env, user.id, c.req.param("agentId"));
    if (!agent) return c.json({ error: "Agent not found." }, 404);
    return c.json({ workflows: await listAgentWorkflowChoices(c.env, user.id, agent.id) });
  });

  app.put("/api/agents/:agentId/workflows", async (c) => {
    const user = c.get("user");
    const agent = await getAgentForOwner(c.env, user.id, c.req.param("agentId"));
    if (!agent) return c.json({ error: "Agent not found." }, 404);
    const body = await c.req.json<{ ids?: unknown }>().catch(() => null);
    if (!body || !Array.isArray(body.ids) || body.ids.some((id) => typeof id !== "string")) {
      return c.json({ error: "Choose workflows you own." }, 400);
    }
    return c.json({ workflows: await saveAgentWorkflowChoices(c.env, user.id, agent.id, body.ids) });
  });

  app.get("/api/apps/:appId/workflows", async (c) => {
    const user = c.get("user");
    const appRecord = await readApp(c.env, user.id, c.req.param("appId"));
    if (!appRecord) return c.json({ error: "App not found." }, 404);
    return c.json({ workflows: await listAppWorkflowChoices(c.env, user.id, appRecord.id) });
  });

  app.put("/api/apps/:appId/workflows", async (c) => {
    const user = c.get("user");
    const appRecord = await readApp(c.env, user.id, c.req.param("appId"));
    if (!appRecord) return c.json({ error: "App not found." }, 404);
    const editing = appEditingLockedError(appRecord);
    if (editing) return c.json({ error: editing.error }, 403);
    const body = await c.req.json<{ ids?: unknown }>().catch(() => null);
    if (!body || !Array.isArray(body.ids) || body.ids.some((id) => typeof id !== "string")) {
      return c.json({ error: "Choose workflows you own." }, 400);
    }
    return c.json({ workflows: await saveAppWorkflowChoices(c.env, user.id, appRecord.id, body.ids) });
  });
}

export async function workflowJobJson(env: Env, jobId: string): Promise<string> {
  const job = await waitForWorkflowJob(env, jobId);
  if (!job) return JSON.stringify({ jobId, status: "error", output: null, error: "Job not found." });
  return JSON.stringify({
    jobId: job.id,
    status: job.status,
    output: job.output,
    error: job.error,
  });
}

export function jobInputError(schema: string, input: unknown): string | null {
  return inputObjectError(schema, input);
}

function workflowView(workflow: WorkflowRecord & { triggers?: AgentTriggerFlags }) {
  return {
    id: workflow.id,
    name: workflow.name,
    description: workflow.description,
    inputSchema: workflow.inputSchema,
    steps: workflow.steps,
    outputMap: workflow.outputMap,
    enabled: workflow.enabled,
    folder: workflow.folder,
    starred: workflow.starred,
    archived: workflow.archived,
    testInput: workflow.testInput,
    createdAt: workflow.createdAt,
    updatedAt: workflow.updatedAt,
    ...(workflow.triggers ? { triggers: workflow.triggers } : {}),
  };
}

function readPrior(value: unknown): Record<string, unknown> | { error: string } {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "Send earlier step results as an object." };
  }
  const text = jsonText(value);
  if (typeof text !== "string") return text;
  return value as Record<string, unknown>;
}

function jobView(job: WorkflowJobRecord) {
  return {
    id: job.id,
    workflowId: job.workflowId,
    trigger: job.trigger,
    status: job.status,
    input: job.input,
    output: job.output,
    error: job.error,
    steps: job.steps.map((step) => ({
      id: step.id,
      name: step.name,
      toolKey: step.toolKey,
      ...(step.agentId ? { agentId: step.agentId, callName: step.callName ?? "" } : {}),
      ...(step.workflowId ? { workflowId: step.workflowId } : {}),
      ...(typeof step.foreachItems === "string"
        ? { foreachItems: step.foreachItems, foreachSteps: step.foreachSteps ?? [] }
        : {}),
      status: step.status,
      input: step.input,
      output: step.output,
      error: step.error,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
    })),
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}