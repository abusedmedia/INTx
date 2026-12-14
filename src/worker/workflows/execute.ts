import { mcpCallTool } from "../../tools/mcp/client.ts";
import { MCP_PLUGIN_KEY } from "../../tools/mcp/key.ts";
import { selectAgentDbCall } from "../agents/agent-db-call.ts";
import { readAgentDbCalls } from "../agents/agent-db-call-db.ts";
import { runAgentDbContract } from "../agents/agent-db-run.ts";
import { selectAgentFileCall } from "../agents/agent-file-call.ts";
import { readAgentFileCalls } from "../agents/agent-file-call-db.ts";
import { runAgentFileContract } from "../agents/agent-file-run.ts";
import { getAgentForOwner } from "../agents/agents-db.ts";
import { cronMatches, scheduleMinute } from "../triggers/cron.ts";
import { readMcpCall, readArgumentsObject } from "../tools/tool-triggers.ts";
import { preparePluginCall, resolveCallablePlugin } from "../tools/tool-preset.ts";
import { finishService, loadToolCatalog, runPlugin } from "../tools/tools.ts";
import { openToolCache } from "../tools/tool-cache.ts";
import { assertToolSpend, recordToolSpend, rollupJobCost } from "../cost/spend.ts";
import { runMcpCall } from "../tools/mcp-client-oauth.ts";
import {
  inputObjectError,
  isForeachStep,
  isSleepStep,
  jsonText,
  mapTemplate,
  MAX_PREVIEW_SLEEP_MS,
  previewForeachIterations,
  resolveForeachItems,
  resolveSleepMs,
  type StepContext,
  type WorkflowStepDef,
} from "./steps.ts";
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
import { runWorkflowCall } from "./nested-call.ts";
import { parseToolOutput, toolResultError } from "./tool-output.ts";
import { claimWorkflowSchedule, deliverWorkflowWebhook, listScheduledWorkflows } from "./triggers.ts";

export const SYNC_WAIT_MS = 20_000;

export type StartJobResult = { jobId: string; status: "running" } | { error: string; status: number };

export async function startWorkflowJob(
  env: Env,
  workflowId: string,
  options: {
    trigger: WorkflowTriggerName;
    input: unknown;
    userId: string;
    nest?: { depth: number; visited: string[] };
  },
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
    await env.WORKFLOW_JOB.create({
      id: jobId,
      params: {
        jobId,
        ...(options.nest ? { depth: options.nest.depth, visited: options.nest.visited } : {}),
      },
    });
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

export type LoopContext = { item: unknown; index: number };

/** Mark a top-level for-each step as running. */
export async function beginForeachStep(
  env: Env,
  job: WorkflowJobRecord,
  stepId: string,
): Promise<JobStepState[]> {
  const steps = mark(job.steps, stepId, {
    status: "running",
    startedAt: new Date().toISOString(),
    error: null,
    input: null,
    output: null,
  });
  await writeJobSteps(env, job.id, steps);
  return steps;
}

/** Finish a top-level for-each with the collected per-item results. */
export async function finishForeachStep(
  env: Env,
  jobId: string,
  stepId: string,
  outcome: { ok: true; output: unknown } | { ok: false; error: string; output?: unknown },
): Promise<JobStepState[]> {
  const job = await readJob(env, jobId);
  if (!job) return [];
  const steps = mark(job.steps, stepId, {
    status: outcome.ok ? "done" : "error",
    output: outcome.ok ? outcome.output : (outcome.output ?? null),
    error: outcome.ok ? null : outcome.error,
    finishedAt: new Date().toISOString(),
  });
  await writeJobSteps(env, jobId, steps);
  return steps;
}

export async function executeWorkflowStep(
  env: Env,
  job: WorkflowJobRecord,
  step: WorkflowStepDef,
  prior: Record<string, unknown>,
  loop?: LoopContext,
  nest?: { depth: number; visited: string[] },
): Promise<{ ok: true; output: unknown; steps: JobStepState[] } | { ok: false; error: string; steps: JobStepState[] }> {
  const trackTopLevel = !loop;
  const running = trackTopLevel
    ? mark(job.steps, step.id, { status: "running", startedAt: new Date().toISOString(), error: null })
    : job.steps;
  if (trackTopLevel) await writeJobSteps(env, job.id, running);
  const context: StepContext = {
    input: job.input,
    steps: prior,
    ...(loop ? { item: loop.item, index: loop.index } : {}),
  };
  const mapped = mapTemplate(step.args, context);
  const args = readArgumentsObject(mapped);
  if ("error" in args) {
    if (!trackTopLevel) return { ok: false, error: args.error, steps: running };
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
    if (!trackTopLevel) return { ok: false, error: storedInput.error, steps: running };
    const steps = mark(running, step.id, {
      status: "error",
      error: storedInput.error,
      finishedAt: new Date().toISOString(),
    });
    await writeJobSteps(env, job.id, steps);
    return { ok: false, error: storedInput.error, steps };
  }
  try {
    const text = step.workflowId
      ? await callStepWorkflow(env, step, args.arguments, job, nest)
      : step.agentId
        ? step.callKind === "files"
          ? await callStepFile(env, step, args.arguments, { ownerId: job.ownerId, userId: job.userId })
          : await callStepDatabase(env, step, args.arguments, { ownerId: job.ownerId, userId: job.userId })
        : await callStepTool(env, step.toolKey, args.arguments, {
            consumerKind: "workflow",
            consumerId: job.workflowId,
            personId: job.userId || job.ownerId,
            trigger: job.trigger,
            parentJobId: job.id,
          });
    const output = parseToolOutput(text);
    const refused = toolResultError(output);
    if (refused) {
      if (!trackTopLevel) return { ok: false, error: refused, steps: running };
      const steps = mark(running, step.id, {
        status: "error",
        input: args.arguments,
        error: refused,
        finishedAt: new Date().toISOString(),
      });
      await writeJobSteps(env, job.id, steps);
      return { ok: false, error: refused, steps };
    }
    if (!trackTopLevel) return { ok: true, output, steps: running };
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
      if (!trackTopLevel) return { ok: false, error: message, steps: running };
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

/** Run one saved step with the given input. A workflow step starts that workflow and waits a short time. */
export async function previewWorkflowStep(
  env: Env,
  userId: string,
  step: WorkflowStepDef,
  context: StepContext,
): Promise<{ input: unknown; output: unknown } | { error: string }> {
  if (isSleepStep(step)) {
    const resolved = resolveSleepMs(step.sleepMs ?? "", context, MAX_PREVIEW_SLEEP_MS);
    if ("error" in resolved) return resolved;
    await sleep(resolved.ms);
    return { input: { sleepMs: resolved.ms }, output: { sleptMs: resolved.ms } };
  }
  if (isForeachStep(step)) {
    const resolved = resolveForeachItems(step.foreachItems ?? "", context);
    if ("error" in resolved) return resolved;
    const ran = await previewForeachIterations(resolved.items, step.foreachSteps ?? [], context, (child, next) =>
      previewWorkflowStep(env, userId, child, next),
    );
    if ("error" in ran) return ran;
    return { input: resolved.items, output: ran };
  }
  const mapped = mapTemplate(step.args, context);
  const args = readArgumentsObject(mapped);
  if ("error" in args) return args;
  try {
    if (step.workflowId) {
      const child = await readWorkflow(env, step.workflowId);
      if (!child || child.ownerId !== userId) return { error: "Each workflow step needs a workflow you own." };
      if (!child.enabled) return { error: "Turn that workflow on before this step can use it." };
      const started = await startWorkflowJob(env, step.workflowId, {
        trigger: "test",
        input: args.arguments,
        userId,
      });
      if ("error" in started) return { error: started.error };
      const childJob = await waitForWorkflowJob(env, started.jobId);
      if (childJob?.status === "error") {
        return { error: (childJob.error || "The workflow failed.").slice(0, 500) };
      }
      return {
        input: args.arguments,
        output: {
          jobId: started.jobId,
          status: childJob?.status ?? "running",
          output: childJob?.output ?? null,
          error: childJob?.error ?? null,
        },
      };
    }
    const text = step.agentId
      ? step.callKind === "files"
        ? await callStepFile(env, step, args.arguments, { ownerId: userId, userId })
        : await callStepDatabase(env, step, args.arguments, { ownerId: userId, userId })
      : await callStepTool(env, step.toolKey, args.arguments, {
          consumerKind: "workflow",
          consumerId: step.workflowId ?? "",
          personId: userId,
          trigger: "test",
        });
    const output = parseToolOutput(text);
    const refused = toolResultError(output);
    if (refused) return { error: refused };
    return { input: args.arguments, output };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The step failed.";
    return { error: message.slice(0, 500) };
  }
}

const MANUAL_STOP_MESSAGE = "Stopped manually. The platform job is no longer running.";

export async function manualStopWorkflowJob(
  env: Env,
  jobId: string,
): Promise<{ job: WorkflowJobRecord } | { error: string; status: number }> {
  const current = await readJob(env, jobId);
  if (!current) return { error: "Job not found.", status: 404 };
  if (current.status !== "running") return { error: "This job is not running.", status: 400 };
  const finishedAt = new Date().toISOString();
  const steps = current.steps.map((step) =>
    step.status === "running"
      ? { ...step, status: "error" as const, error: MANUAL_STOP_MESSAGE, finishedAt }
      : step,
  );
  await completeWorkflowJob(env, jobId, {
    status: "error",
    output: null,
    error: MANUAL_STOP_MESSAGE,
    steps,
  });
  const job = await readJob(env, jobId);
  if (!job) return { error: "Job not found.", status: 404 };
  return { job };
}

export async function completeWorkflowJob(
  env: Env,
  jobId: string,
  outcome: { status: "done" | "error"; output: unknown; error: string | null; steps: JobStepState[] },
): Promise<void> {
  const current = await readJob(env, jobId);
  if (!current || current.status !== "running") return;
  await finishJobRecord(env, jobId, outcome);
  try {
    await rollupJobCost(env, jobId);
  } catch {
    // The job is finished even when the cost rollup cannot be written.
  }
  await deliverWorkflowWebhook(env, current.workflowId, {
    jobId,
    trigger: current.trigger,
    input: current.input,
    output: outcome.output,
    status: outcome.status,
    error: outcome.error,
  });
}

async function callStepWorkflow(
  env: Env,
  step: WorkflowStepDef,
  args: Record<string, unknown>,
  job: WorkflowJobRecord,
  nest: { depth: number; visited: string[] } | undefined,
): Promise<string> {
  const workflowId = step.workflowId ?? "";
  const child = await readWorkflow(env, workflowId);
  if (!child || child.ownerId !== job.ownerId) {
    throw new PermanentStepError("Each workflow step needs a workflow you own.");
  }
  if (!child.enabled) throw new PermanentStepError("Turn that workflow on before this step can use it.");
  const depth = nest?.depth ?? 1;
  const visited = nest?.visited?.length ? nest.visited : [job.workflowId];
  const result = await runWorkflowCall({
    workflowId,
    depth,
    visited,
    start: async () => {
      const started = await startWorkflowJob(env, workflowId, {
        trigger: "workflow",
        input: args,
        userId: job.userId,
        nest: { depth: depth + 1, visited: [...visited, workflowId] },
      });
      if ("error" in started) return { error: started.error };
      return { jobId: started.jobId };
    },
    read: async (jobId) => {
      const current = await readJob(env, jobId);
      if (!current) return null;
      return { status: current.status, output: current.output, error: current.error };
    },
  });
  if (!result.ok) {
    if (result.retry) throw new Error(result.error);
    throw new PermanentStepError(result.error);
  }
  return JSON.stringify(result.output);
}

async function callStepTool(
  env: Env,
  toolKey: string,
  args: Record<string, unknown>,
  spend: { consumerKind: "workflow"; consumerId: string; personId: string; trigger: string; parentJobId?: string },
): Promise<string> {
  const catalog = await loadToolCatalog(env);
  const resolved = await resolveCallablePlugin(env, catalog, toolKey);
  if (!resolved) {
    throw new PermanentStepError("Turn this tool on before this step can run.");
  }
  const { plugin, instanceKey } = resolved;
  const prepared = preparePluginCall(plugin, args);
  if ("error" in prepared) {
    throw new PermanentStepError(prepared.error);
  }
  const cached = await openToolCache(env, {
    toolKey: prepared.instanceKey,
    callKey: prepared.plugin.key,
    userId: spend.personId,
    input: prepared.args,
  });
  if (cached.hit) return cached.output;
  let pricing;
  try {
    pricing = await assertToolSpend(env, spend, instanceKey);
  } catch (error) {
    throw new PermanentStepError(error instanceof Error ? error.message : "This step is over its spending limit.");
  }
  const meta = catalog.instances.get(instanceKey);
  const output =
    meta?.pluginKey === MCP_PLUGIN_KEY
      ? await (async () => {
          const call = readMcpCall(prepared.args);
          if ("error" in call) throw new PermanentStepError(call.error);
          const called = await runMcpCall(
            env,
            instanceKey,
            meta.settings,
            (auth) => mcpCallTool(auth, call.name, call.arguments),
            spend.personId,
          );
          if (typeof called !== "string") throw new PermanentStepError(called.error);
          return finishService(env, instanceKey, called);
        })()
      : await runPlugin(prepared.plugin, prepared.args, env, { userId: spend.personId });
  const toolRunId = crypto.randomUUID();
  await recordToolSpend(env, { ...spend, parentToolRunId: toolRunId }, instanceKey, pricing);
  await cached.store(output);
  return output;
}

async function callStepDatabase(
  env: Env,
  step: WorkflowStepDef,
  args: Record<string, unknown>,
  who: { ownerId: string; userId: string },
): Promise<string> {
  const agentId = step.agentId ?? "";
  const agent = await getAgentForOwner(env, who.ownerId, agentId);
  if (!agent) throw new PermanentStepError("Each database step needs an agent you own.");
  const contract = selectAgentDbCall(await readAgentDbCalls(env, agentId), step.callName ?? "");
  if ("error" in contract) throw new PermanentStepError(contract.error);
  const personId = who.userId || who.ownerId;
  const ran = await runAgentDbContract(env, who.ownerId, agentId, contract, args, personId);
  if ("error" in ran) throw new PermanentStepError(ran.error);
  return ran.result;
}

async function callStepFile(
  env: Env,
  step: WorkflowStepDef,
  args: Record<string, unknown>,
  who: { ownerId: string; userId: string },
): Promise<string> {
  const agentId = step.agentId ?? "";
  const agent = await getAgentForOwner(env, who.ownerId, agentId);
  if (!agent) throw new PermanentStepError("Each file step needs an agent you own.");
  const contract = selectAgentFileCall(await readAgentFileCalls(env, agentId), step.callName ?? "");
  if ("error" in contract) throw new PermanentStepError(contract.error);
  const personId = who.userId || who.ownerId;
  const ran = await runAgentFileContract(env, who.ownerId, agentId, contract, args, personId);
  if ("error" in ran) throw new PermanentStepError(ran.error);
  return ran.result;
}

export class PermanentStepError extends Error {}

/** Resolve sleep duration and mark a top-level step running when there is no for-each context. */
export async function prepareSleepStep(
  env: Env,
  job: WorkflowJobRecord,
  step: WorkflowStepDef,
  prior: Record<string, unknown>,
  loop?: LoopContext,
): Promise<{ ok: true; ms: number; steps: JobStepState[] } | { ok: false; error: string; steps: JobStepState[] }> {
  const trackTopLevel = !loop;
  const running = trackTopLevel
    ? mark(job.steps, step.id, { status: "running", startedAt: new Date().toISOString(), error: null })
    : job.steps;
  if (trackTopLevel) await writeJobSteps(env, job.id, running);
  const context: StepContext = {
    input: job.input,
    steps: prior,
    ...(loop ? { item: loop.item, index: loop.index } : {}),
  };
  const resolved = resolveSleepMs(step.sleepMs ?? "", context);
  if ("error" in resolved) {
    if (!trackTopLevel) return { ok: false, error: resolved.error, steps: running };
    const steps = mark(running, step.id, {
      status: "error",
      error: resolved.error,
      finishedAt: new Date().toISOString(),
    });
    await writeJobSteps(env, job.id, steps);
    return { ok: false, error: resolved.error, steps };
  }
  return { ok: true, ms: resolved.ms, steps: running };
}

export async function finishSleepStep(
  env: Env,
  jobId: string,
  stepId: string,
  ms: number,
  trackTopLevel: boolean,
  steps: JobStepState[],
): Promise<JobStepState[]> {
  if (!trackTopLevel) return steps;
  const finished = mark(steps, stepId, {
    status: "done",
    input: { sleepMs: ms },
    output: { sleptMs: ms },
    error: null,
    finishedAt: new Date().toISOString(),
  });
  await writeJobSteps(env, jobId, finished);
  return finished;
}

function mark(steps: JobStepState[], id: string, patch: Partial<JobStepState>): JobStepState[] {
  return steps.map((step) => (step.id === id ? { ...step, ...patch } : step));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
