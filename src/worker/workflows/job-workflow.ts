import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { completeWorkflowJob, executeWorkflowStep } from "./execute.ts";
import { mapTemplate } from "./steps.ts";
import { readJob, type JobStepState } from "./store.ts";

export type JobPayload = { jobId: string };

type LoadedStep = { id: string; name: string; toolKey: string; args: unknown; retries: number };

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
        steps: job.steps.map((item) => ({
          id: item.id,
          name: item.name,
          toolKey: item.toolKey,
          args: item.args,
          retries: item.retries,
        })),
      });
    });
    const loaded = unpackJob(packed);
    if (!loaded) return;

    const outputs: Record<string, unknown> = {};
    const defs = loaded.steps;
    for (const def of defs) {
      let packedResult = "";
      try {
        packedResult = await step.do(`step-${def.id}`, stepConfig(def.retries), async () => {
          const current = await readJob(this.env, loaded.jobId);
          if (!current) return JSON.stringify({ ok: false, error: "Job not found.", output: null });
          const ran = await executeWorkflowStep(this.env, current, def, outputs);
          return ran.ok
            ? JSON.stringify({ ok: true, error: "", output: ran.output ?? null })
            : JSON.stringify({ ok: false, error: ran.error, output: null });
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
      outputs[def.id] = result.output;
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

function unpackStep(packed: string): { ok: true; output: unknown } | { ok: false; error: string } {
  try {
    const value = JSON.parse(packed) as { ok?: boolean; error?: string; output?: unknown };
    if (value.ok) return { ok: true, output: value.output ?? null };
    return { ok: false, error: typeof value.error === "string" && value.error ? value.error : "The step failed." };
  } catch {
    return { ok: false, error: "The step failed." };
  }
}

function stepStates(
  current: JobStepState[] | undefined,
  defs: { id: string; name: string; toolKey: string; args: unknown; retries: number }[],
): JobStepState[] {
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

function stepConfig(retries: number) {
  if (retries < 1) return { timeout: "5 minutes" as const };
  return {
    timeout: "5 minutes" as const,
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
