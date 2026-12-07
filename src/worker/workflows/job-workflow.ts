import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import {
  beginForeachStep,
  completeWorkflowJob,
  executeWorkflowStep,
  finishForeachStep,
  finishSleepStep,
  prepareSleepStep,
} from "./execute.ts";
import {
  isForeachStep,
  isSleepStep,
  mapTemplate,
  resolveForeachItems,
  type WorkflowStepDef,
} from "./steps.ts";
import { readJob, writeJobSteps, type JobStepState, type WorkflowJobRecord } from "./store.ts";
import { packStepOutput } from "./tool-output.ts";

export type JobPayload = { jobId: string; depth?: number; visited?: string[] };

type LoadedStep = WorkflowStepDef;

type LoadedJob = {
  jobId: string;
  outputMap: string;
  steps: LoadedStep[];
};

export class JobWorkflow extends WorkflowEntrypoint<Env, JobPayload> {
  async run(event: WorkflowEvent<JobPayload>, step: WorkflowStep) {
    const packed = await step.do("load-job", async () => {
      const job = await readJob(this.env, event.payload.jobId);
      if (!job || job.status !== "running") return "";
      return JSON.stringify({
        jobId: job.id,
        outputMap: job.outputMap,
        steps: job.steps.map((item) => packStep(item)),
      });
    });
    const loaded = unpackJob(packed);
    if (!loaded) return;

    const outputs: Record<string, unknown> = {};
    const defs = loaded.steps;
    const nest = { depth: event.payload.depth ?? 1, visited: event.payload.visited ?? [] };
    for (const def of defs) {
      if (isForeachStep(def)) {
        const foreachResult = await runForeach(this.env, step, loaded.jobId, def, outputs, nest);
        if (!foreachResult.ok) {
          await step.do(`fail-${def.id}`, async () => {
            const latest = await readJob(this.env, loaded.jobId);
            await completeWorkflowJob(this.env, loaded.jobId, {
              status: "error",
              output: null,
              error: foreachResult.error,
              steps: stepStates(latest?.steps, defs),
            });
            return foreachResult.error;
          });
          return;
        }
        outputs[def.id] = foreachResult.output;
        continue;
      }

      if (isSleepStep(def)) {
        const slept = await runSleep(this.env, step, loaded.jobId, def, outputs);
        if (!slept.ok) {
          await step.do(`fail-${def.id}`, async () => {
            const latest = await readJob(this.env, loaded.jobId);
            await completeWorkflowJob(this.env, loaded.jobId, {
              status: "error",
              output: null,
              error: slept.error,
              steps: stepStates(latest?.steps, defs),
            });
            return slept.error;
          });
          return;
        }
        outputs[def.id] = slept.output;
        continue;
      }

      let packedResult = "";
      try {
        packedResult = await step.do(`step-${def.id}`, stepConfig(def.retries, Boolean(def.workflowId)), async () => {
          const current = await readJob(this.env, loaded.jobId);
          if (!current) return JSON.stringify({ ok: false, error: "Job not found.", output: null });
          const ran = await executeWorkflowStep(this.env, current, def, outputs, undefined, nest);
          if (!ran.ok) return JSON.stringify({ ok: false, error: ran.error, output: null });
          return packStepOutput(ran.output).body;
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "The step failed.";
        const failure = message.slice(0, 500);
        await step.do(`fail-${def.id}`, async () => {
          const current = await readJob(this.env, loaded.jobId);
          const failed = stepStates(current?.steps, defs).map((item) =>
            item.id === def.id ? { ...item, status: "error" as const, error: failure, finishedAt: new Date().toISOString() } : item,
          );
          await completeWorkflowJob(this.env, loaded.jobId, {
            status: "error",
            output: null,
            error: failure,
            steps: failed,
          });
          return failure;
        });
        return;
      }
      const result = unpackStep(packedResult);
      if (!result.ok) {
        const failure = result.error;
        await step.do(`fail-${def.id}`, async () => {
          const latest = await readJob(this.env, loaded.jobId);
          await completeWorkflowJob(this.env, loaded.jobId, {
            status: "error",
            output: null,
            error: failure,
            steps: stepStates(latest?.steps, defs),
          });
          return failure;
        });
        return;
      }
      outputs[def.id] = result.stored
        ? ((await readJob(this.env, loaded.jobId))?.steps.find((item) => item.id === def.id)?.output ?? null)
        : result.output;
    }

    await step.do("finish-job", async () => {
      const latest = await readJob(this.env, loaded.jobId);
      if (!latest || latest.status !== "running") return "skipped";
      const lastId = defs.at(-1)?.id;
      const output = loaded.outputMap.trim()
        ? mapTemplate(parseMap(loaded.outputMap), { input: latest.input, steps: outputs })
        : lastId
          ? outputs[lastId]
          : latest.input;
      await completeWorkflowJob(this.env, loaded.jobId, {
        status: "done",
        output: output ?? null,
        error: null,
        steps: latest.steps,
      });
      return "done";
    });
  }
}

async function runForeach(
  env: Env,
  step: WorkflowStep,
  jobId: string,
  def: LoadedStep,
  prior: Record<string, unknown>,
  nest: { depth: number; visited: string[] },
): Promise<{ ok: true; output: unknown } | { ok: false; error: string }> {
  const itemsPacked = await step.do(`foreach-${def.id}-items`, async () => {
    const current = await readJob(env, jobId);
    if (!current) return JSON.stringify({ ok: false, error: "Job not found.", items: [] });
    await beginForeachStep(env, current, def.id);
    const resolved = resolveForeachItems(def.foreachItems ?? "", { input: current.input, steps: prior });
    if ("error" in resolved) {
      await finishForeachStep(env, jobId, def.id, { ok: false, error: resolved.error });
      return JSON.stringify({ ok: false, error: resolved.error, items: [] });
    }
    return JSON.stringify({ ok: true, error: "", items: resolved.items });
  });
  const itemsResult = unpackItems(itemsPacked);
  if (!itemsResult.ok) return { ok: false, error: itemsResult.error };

  const children = def.foreachSteps ?? [];
  const iterations: { index: number; item: unknown; steps: Record<string, unknown> }[] = [];
  for (let index = 0; index < itemsResult.items.length; index += 1) {
    const item = itemsResult.items[index];
    const childOutputs: Record<string, unknown> = {};
    for (const child of children) {
      if (isSleepStep(child)) {
        const slept = await runSleep(env, step, jobId, child, { ...prior, ...childOutputs }, { item, index });
        if (!slept.ok) {
          await finishForeachStep(env, jobId, def.id, {
            ok: false,
            error: slept.error,
            output: { items: iterations, failedIndex: index },
          });
          return { ok: false, error: slept.error };
        }
        childOutputs[child.id] = slept.output;
        continue;
      }
      let packedResult = "";
      try {
        packedResult = await step.do(
          `foreach-${def.id}-${index}-${child.id}`,
          stepConfig(child.retries, Boolean(child.workflowId)),
          async () => {
            const current = await readJob(env, jobId);
            if (!current) return JSON.stringify({ ok: false, error: "Job not found.", output: null });
            const ran = await executeWorkflowStep(
              env,
              current,
              child,
              { ...prior, ...childOutputs },
              { item, index },
              nest,
            );
            if (!ran.ok) return JSON.stringify({ ok: false, error: ran.error, output: null });
            const packed = packStepOutput(ran.output);
            if (packed.stored) await saveForeachChild(env, jobId, def.id, index, item, child.id, ran.output);
            return packed.body;
          },
        );
      } catch (error) {
        const message = (error instanceof Error ? error.message : "The step failed.").slice(0, 500);
        await finishForeachStep(env, jobId, def.id, {
          ok: false,
          error: message,
          output: { items: iterations, failedIndex: index },
        });
        return { ok: false, error: message };
      }
      const result = unpackStep(packedResult);
      if (!result.ok) {
        await finishForeachStep(env, jobId, def.id, {
          ok: false,
          error: result.error,
          output: { items: iterations, failedIndex: index },
        });
        return { ok: false, error: result.error };
      }
      childOutputs[child.id] = result.stored
        ? storedChildOutput(await readJob(env, jobId), def.id, index, child.id)
        : result.output;
    }
    iterations.push({ index, item, steps: childOutputs });
  }

  const output = { items: iterations };
  await step.do(`foreach-${def.id}-done`, async () => {
    await finishForeachStep(env, jobId, def.id, { ok: true, output });
    return "done";
  });
  return { ok: true, output };
}

function packStep(item: JobStepState | LoadedStep): LoadedStep {
  return {
    id: item.id,
    name: item.name,
    toolKey: item.toolKey,
    ...(item.agentId ? { agentId: item.agentId, callName: item.callName ?? "" } : {}),
    ...(item.workflowId ? { workflowId: item.workflowId } : {}),
    ...(typeof item.foreachItems === "string"
      ? { foreachItems: item.foreachItems, foreachSteps: item.foreachSteps ?? [] }
      : {}),
    ...(typeof item.sleepMs === "string" ? { sleepMs: item.sleepMs } : {}),
    args: item.args,
    retries: item.retries,
  };
}

async function runSleep(
  env: Env,
  step: WorkflowStep,
  jobId: string,
  def: LoadedStep,
  prior: Record<string, unknown>,
  loop?: { item: unknown; index: number },
): Promise<{ ok: true; output: { sleptMs: number } } | { ok: false; error: string }> {
  const label = loop !== undefined ? `sleep-${def.id}-${loop.index}` : `sleep-${def.id}`;
  const begunPacked = await step.do(`${label}-begin`, async () => {
    const current = await readJob(env, jobId);
    if (!current) return JSON.stringify({ ok: false, error: "Job not found." });
    const prep = await prepareSleepStep(env, current, def, prior, loop);
    if (!prep.ok) return JSON.stringify({ ok: false, error: prep.error });
    return JSON.stringify({ ok: true, ms: prep.ms, steps: prep.steps });
  });
  let begun: { ok: boolean; error?: string; ms?: number; steps?: JobStepState[] };
  try {
    begun = JSON.parse(begunPacked) as typeof begun;
  } catch {
    return { ok: false, error: "Sleep failed." };
  }
  if (!begun.ok || typeof begun.ms !== "number") {
    return { ok: false, error: begun.error ?? "Sleep failed." };
  }
  await step.sleep(`${label}-wait`, begun.ms);
  await step.do(`${label}-done`, async () => {
    await finishSleepStep(env, jobId, def.id, begun.ms!, !loop, begun.steps ?? []);
    return "done";
  });
  return { ok: true, output: { sleptMs: begun.ms } };
}

function unpackJob(packed: string): LoadedJob | null {
  if (!packed) return null;
  try {
    const value = JSON.parse(packed) as LoadedJob;
    if (!value || typeof value.jobId !== "string" || !Array.isArray(value.steps)) return null;
    return value;
  } catch {
    return null;
  }
}

function unpackStep(
  packed: string,
): { ok: true; output: unknown; stored: boolean } | { ok: false; error: string } {
  try {
    const value = JSON.parse(packed) as { ok?: boolean; error?: string; output?: unknown; stored?: boolean };
    if (value.ok) return { ok: true, output: value.output ?? null, stored: value.stored === true };
    return { ok: false, error: typeof value.error === "string" && value.error ? value.error : "The step failed." };
  } catch {
    return { ok: false, error: "The step failed." };
  }
}

async function saveForeachChild(
  env: Env,
  jobId: string,
  stepId: string,
  index: number,
  item: unknown,
  childId: string,
  output: unknown,
): Promise<void> {
  const job = await readJob(env, jobId);
  if (!job) return;
  const items = foreachItems(job, stepId);
  const row = items[index];
  const steps =
    row && typeof row === "object" && !Array.isArray(row) && isRecord((row as { steps?: unknown }).steps)
      ? { ...((row as { steps: Record<string, unknown> }).steps) }
      : {};
  steps[childId] = output ?? null;
  items[index] = { index, item, steps };
  await writeJobSteps(
    env,
    jobId,
    job.steps.map((step) => (step.id === stepId ? { ...step, output: { items } } : step)),
  );
}

function storedChildOutput(job: WorkflowJobRecord | null, stepId: string, index: number, childId: string): unknown {
  const row = foreachItems(job, stepId)[index];
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const steps = (row as { steps?: unknown }).steps;
  if (!isRecord(steps)) return null;
  return steps[childId] ?? null;
}

function foreachItems(job: WorkflowJobRecord | null, stepId: string): unknown[] {
  const output = job?.steps.find((step) => step.id === stepId)?.output;
  if (!output || typeof output !== "object" || Array.isArray(output)) return [];
  const items = (output as { items?: unknown }).items;
  return Array.isArray(items) ? [...items] : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function unpackItems(packed: string): { ok: true; items: unknown[] } | { ok: false; error: string } {
  try {
    const value = JSON.parse(packed) as { ok?: boolean; error?: string; items?: unknown };
    if (!value.ok) {
      return { ok: false, error: typeof value.error === "string" && value.error ? value.error : "For each failed." };
    }
    if (!Array.isArray(value.items)) return { ok: false, error: "For each needs an array." };
    return { ok: true, items: value.items };
  } catch {
    return { ok: false, error: "For each failed." };
  }
}

function stepStates(current: JobStepState[] | undefined, defs: LoadedStep[]): JobStepState[] {
  if (current) return current;
  return defs.map((item) => ({
    ...item,
    status: "pending",
    input: null,
    output: null,
    error: null,
    startedAt: "",
    finishedAt: "",
  }));
}

function stepConfig(retries: number, workflowCall = false) {
  const timeout = workflowCall ? ("30 minutes" as const) : ("5 minutes" as const);
  if (retries < 1) return { timeout };
  return {
    timeout,
    retries: { limit: Math.min(retries, 5), delay: "5 seconds" as const, backoff: "exponential" as const },
  };
}

function parseMap(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
