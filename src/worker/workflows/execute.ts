import { mcpCallTool } from "../../tools/mcp/client.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { isToolEnabled } from "../../tools/select.ts";
import { cronMatches, scheduleMinute } from "../triggers/cron.ts";
import { readMcpCall, readArgumentsObject } from "../tools/tool-triggers.ts";
import { finishService, loadToolCatalog, runPlugin } from "../tools/tools.ts";
import { runMcpCall } from "../tools/mcp-client-oauth.ts";
import { inputObjectError, jsonText, mapTemplate, type StepContext, type WorkflowStepDef } from "./steps.ts";
import {
  finishJobRecord,
  insertJob,
  pendingSteps,
  readJob,
  readWorkflow,
  writeJobSteps,
  type JobStepState,
  type WorkflowJobRecord,
  type WorkflowTriggerName,
} from "./store.ts";
import { claimWorkflowSchedule, deliverWorkflowWebhook, listScheduledWorkflows } from "./triggers.ts";

export const SYNC_WAIT_MS = 20_000;

export type StartJobResult = { jobId: string; status: "running" } | { error: string; status: number };

export async function startWorkflowJob(
  env: Env,
  workflowId: string,
  options: { trigger: WorkflowTriggerName; input: unknown; userId: string },
): Promise<StartJobResult> {
  const workflow = await readWorkflow(env, workflowId);
  if (!workflow) return { error: "Workflow not found.", status: 404 };
  if (!workflow.enabled) return { error: "Turn this workflow on before running it.", status: 403 };
  const invalid = inputObjectError(workflow.inputSchema, options.input);
  if (invalid) return { error: invalid, status: 400 };
  const steps = pendingSteps(workflow.steps);
  const jobId = crypto.randomUUID();
  await insertJob(env, {
    id: jobId,
    workflowId,
    ownerId: workflow.ownerId,
    userId: options.userId,
    trigger: options.trigger,
    input: options.input,
    steps,
    outputMap: workflow.outputMap,
  });
  try {
    await env.WORKFLOW_JOB.create({ id: jobId, params: { jobId } });
  } catch (error) {
    const message = (error instanceof Error ? error.message : "The job did not start.").slice(0, 500);
    await finishJobRecord(env, jobId, { status: "error", output: null, error: message, steps });
    return { error: message, status: 500 };
  }
  return { jobId, status: "running" };
}

export async function waitForWorkflowJob(env: Env, jobId: string, limitMs = SYNC_WAIT_MS): Promise<WorkflowJobRecord | null> {
  const started = Date.now();
  for (;;) {
    const job = await readJob(env, jobId);
    if (!job || job.status !== "running" || Date.now() - started >= limitMs) return job;
    await sleep(500);
  }
}

export async function runDueWorkflowSchedules(env: Env, when: Date): Promise<void> {
  const minute = scheduleMinute(when);
  const rows = await listScheduledWorkflows(env);
  for (const row of rows) {
    if (!cronMatches(row.cron, when) || row.ranAt === minute) continue;
    const claimed = await claimWorkflowSchedule(env, row.id, minute);
    if (!claimed) continue;
    let input: unknown = {};
    if (row.input.trim()) {
      try {
        input = JSON.parse(row.input) as unknown;
      } catch {
        input = {};
      }
    }
    await startWorkflowJob(env, row.id, { trigger: "schedule", input, userId: "" });
  }
}

export async function executeWorkflowStep(
  env: Env,
  job: WorkflowJobRecord,
  step: WorkflowStepDef,
  prior: Record<string, unknown>,
): Promise<{ ok: true; output: unknown; steps: JobStepState[] } | { ok: false; error: string; steps: JobStepState[] }> {
  const running = mark(job.steps, step.id, { status: "running", startedAt: new Date().toISOString(), error: null });
  await writeJobSteps(env, job.id, running);
  const context: StepContext = { input: job.input, steps: prior };
  const mapped = mapTemplate(step.args, context);
  const args = readArgumentsObject(mapped);
  if ("error" in args) {
    const steps = mark(running, step.id, {
      status: "error",
      error: args.error,
      finishedAt: new Date().toISOString(),
    });
    await writeJobSteps(env, job.id, steps);
    return { ok: false, error: args.error, steps };
  }
  const storedInput = jsonText(args.arguments);
  if (typeof storedInput !== "string") {
    const steps = mark(running, step.id, {
      status: "error",
      error: storedInput.error,
      finishedAt: new Date().toISOString(),
    });
    await writeJobSteps(env, job.id, steps);
    return { ok: false, error: storedInput.error, steps };
  }
  try {
    const text = await callStepTool(env, step.toolKey, args.arguments, job.userId);
    const output = parseToolOutput(text);
    const steps = mark(running, step.id, {
      status: "done",
      input: args.arguments,
      output,
      error: null,
      finishedAt: new Date().toISOString(),
    });
    await writeJobSteps(env, job.id, steps);
    return { ok: true, output, steps };
  } catch (error) {
    if (error instanceof PermanentStepError) {
      const message = error.message.slice(0, 500);
      const steps = mark(running, step.id, {
        status: "error",
        input: args.arguments,
        error: message,
        finishedAt: new Date().toISOString(),
      });
      await writeJobSteps(env, job.id, steps);
      return { ok: false, error: message, steps };
    }
    const message = (error instanceof Error ? error.message : "The tool call failed.").slice(0, 500);
    throw new Error(message);
  }
}

export async function completeWorkflowJob(
  env: Env,
  jobId: string,
  outcome: { status: "done" | "error"; output: unknown; error: string | null; steps: JobStepState[] },
): Promise<void> {
  const current = await readJob(env, jobId);
  if (!current || current.status !== "running") return;
  await finishJobRecord(env, jobId, outcome);
  await deliverWorkflowWebhook(env, current.workflowId, {
    jobId,
    trigger: current.trigger,
    input: current.input,
    output: outcome.output,
    status: outcome.status,
    error: outcome.error,
  });
}

async function callStepTool(env: Env, toolKey: string, args: Record<string, unknown>, userId: string): Promise<string> {
  const catalog = await loadToolCatalog(env);
  const plugin = catalog.tools.find((item) => item.key === toolKey);
  if (!plugin || !isToolEnabled(catalog.enabled, toolKey)) {
    throw new PermanentStepError("Turn this tool on before this step can run.");
  }
  const meta = catalog.instances.get(toolKey);
  if (meta?.pluginKey === MCP_PLUGIN_KEY) {
    const call = readMcpCall(args);
    if ("error" in call) throw new PermanentStepError(call.error);
    const called = await runMcpCall(env, toolKey, meta.settings, (auth) => mcpCallTool(auth, call.name, call.arguments));
    if (typeof called !== "string") throw new PermanentStepError(called.error);
    return finishService(env, toolKey, called);
  }
  return runPlugin(plugin, args, env, { userId });
}

export class PermanentStepError extends Error {}

function parseToolOutput(text: string): unknown {
  const sliced = text.length > 100_000 ? text.slice(0, 100_000) : text;
  try {
    return JSON.parse(sliced) as unknown;
  } catch {
    return sliced;
  }
}

function mark(steps: JobStepState[], id: string, patch: Partial<JobStepState>): JobStepState[] {
  return steps.map((step) => (step.id === id ? { ...step, ...patch } : step));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
